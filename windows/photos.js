// Copia las fotos a otro disco, las restaura y cambia la carpeta en la que Immich las guarda.
// Nunca borra fotos: ni en la carpeta de origen ni en la copia.
'use strict'
const fs = require('fs')
const path = require('path')
const bridge = require('./bridge.js')
const { log, fail } = bridge

const MARK = 'immich-copia.json' // distingue una copia de la carpeta en uso; wsl/immichctl también lo mira
const PARTIAL = '.immich-parcial'
const KNOWN = 'copias.json'
const win = path.win32
const day = (value) => new Date(value).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })
const size = (bytes) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : bridge.human(bytes))

// ---------- carpetas ----------
function parseFolder(text) {
  const folder = text.trim().replace(/^"(.*)"$/, '$1')
  if (!/^[A-Za-z]:[\\/]/.test(folder)) fail(`"${folder}" no es una carpeta completa de Windows, por ejemplo E:\\Immich-copia`)
  const full = win.normalize(folder).replace(/\\+$/, '')
  if (/^[A-Za-z]:$/.test(full)) fail(`Indica una carpeta dentro del disco, por ejemplo ${full}\\Immich-copia`)
  return full
}
const key = (folder) => win.normalize(folder).replace(/\\+$/, '').toLowerCase()
const same = (a, b) => key(a) === key(b)
const inside = (child, parent) => key(child).startsWith(`${key(parent)}\\`)
const drive = (folder) => win.parse(folder).root.toLowerCase()
function separate(a, b) {
  if (same(a, b)) fail(`El origen y el destino son la misma carpeta: ${a}`)
  if (inside(a, b) || inside(b, a)) fail(`Una carpeta no puede estar dentro de la otra: ${a} y ${b}`)
}
function readMark(folder) {
  let text
  try { text = fs.readFileSync(path.join(folder, MARK), 'utf8') } catch { return null }
  try { return JSON.parse(text) || {} } catch { return {} } // un apagón pudo dejarlo a medias: cuenta como sin terminar
}
const writeMark = (folder, mark) => fs.writeFileSync(path.join(folder, MARK), JSON.stringify(mark, null, 2))
const clearMark = (folder) => fs.rmSync(path.join(folder, MARK), { force: true })
const isDir = (folder) => { try { return fs.statSync(folder).isDirectory() } catch { return false } }
const isLibrary = (folder) => ['upload', 'library', 'thumbs'].some((name) => isDir(path.join(folder, name)))
function kind(folder) { // nueva, copia, biblioteca u otra
  let names
  try { names = fs.readdirSync(folder) } catch (error) {
    if (error.code === 'ENOENT') return 'nueva'
    return fail(`No se puede leer ${folder} (${error.code}).`)
  }
  if (names.includes(MARK)) return 'copia'
  if (!names.length) return 'nueva'
  return isLibrary(folder) ? 'biblioteca' : 'otra'
}
function createFolder(folder) {
  if (process.platform === 'win32' && !fs.existsSync(win.parse(folder).root)) fail(`No encuentro el disco ${win.parse(folder).root}. Conéctalo y vuelve a intentarlo.`)
  try { fs.mkdirSync(folder, { recursive: true }) } catch (error) { fail(`No se puede crear ${folder} (${error.code}).`) }
}
function current() { // dónde están ahora las fotos, visto desde Windows
  const folder = bridge.config().UPLOAD_LOCATION
  return folder ? { folder: win.normalize(folder).replace(/\\+$/, ''), windows: /^[A-Za-z]:/.test(folder) } : { folder: bridge.captureCtl('library-path'), windows: false }
}
function requireLibrary(folder) {
  if (!isDir(folder)) fail(`No encuentro la carpeta de fotos ${folder}. Si el disco ya no está, usa "Restaurar una copia".`)
  if (!isLibrary(folder)) fail(`${folder} no contiene fotos de Immich (faltan upload, library y thumbs).`)
}

// ---------- copia ----------
async function walk(root) {
  const files = []
  const pending = ['']
  while (pending.length) {
    const folder = pending.pop()
    for (const item of await fs.promises.readdir(path.join(root, folder), { withFileTypes: true })) {
      const rel = path.join(folder, item.name)
      if (item.isDirectory()) pending.push(rel)
      else if (item.isFile() && rel !== MARK && !rel.endsWith(PARTIAL)) files.push(rel)
    }
  }
  return files.sort()
}
const stat = async (file) => { try { return await fs.promises.stat(file) } catch (error) { if (error.code === 'ENOENT') return null; throw error } }
// replace: actualiza en el destino lo que haya cambiado; sin él solo se añade lo que falta
async function sync(from, to, { replace, begin = () => {} }) {
  log(`Comparando ${from} con ${to}`)
  const names = await walk(from)
  const todo = []
  let total = 0
  let pending = 0
  let kept = 0
  for (const name of names) {
    const source = await fs.promises.stat(path.join(from, name))
    const target = await stat(path.join(to, name))
    total += source.size
    // exFAT y FAT32 redondean la hora a 2 segundos
    if (target && target.size === source.size && Math.abs(target.mtimeMs - source.mtimeMs) <= 2000) continue
    if (target && !replace) { kept++; continue }
    todo.push({ name, source })
    pending += source.size
  }
  const { bavail, bsize } = fs.statfsSync(to)
  if (bavail * bsize < pending * 1.01) fail(`No caben: hacen falta ${size(pending * 1.01)} libres en ${to} y solo hay ${size(bavail * bsize)}.`)
  log(`${names.length} archivos, ${size(total)}. Por copiar: ${todo.length} archivos, ${size(pending)}`)
  if (todo.length) begin()

  const failed = []
  let done = 0
  let last = Date.now()
  for (const { name, source } of todo) {
    const target = path.join(to, name)
    const partial = target + PARTIAL
    try {
      await fs.promises.mkdir(path.dirname(target), { recursive: true })
      // con otro nombre hasta terminar: un corte nunca deja una foto a medias
      await fs.promises.copyFile(path.join(from, name), partial)
      const copied = await fs.promises.stat(partial)
      if (copied.size !== source.size) throw Object.assign(new Error('tamaño distinto'), { code: 'tamaño distinto' })
      await fs.promises.utimes(partial, source.atime, source.mtime)
      await fs.promises.rename(partial, target)
    } catch (error) {
      await fs.promises.rm(partial, { force: true }).catch(() => {})
      if (error.code === 'ENOSPC') fail(`El disco de ${to} se ha llenado.`)
      if (!isDir(from) || !isDir(to)) fail('Se ha desconectado uno de los discos. Conéctalo y repite: seguirá por donde iba.')
      failed.push(name)
      if (failed.length <= 10) log(`No se pudo copiar ${name} (${error.code || error.message})`)
      if (failed.length === 100) fail('Fallan demasiados archivos. Revisa los dos discos y repite: seguirá por donde iba.')
    }
    done += source.size
    if (Date.now() - last > 3000) {
      last = Date.now()
      log(`${size(done)} de ${size(pending)} (${Math.min(99, Math.floor((done / pending) * 100))} %)`)
    }
  }
  if (failed.length) fail(`${failed.length} archivos no se han podido copiar. Repite para intentar solo esos.`)
  for (const { name, source } of todo) {
    if ((await stat(path.join(to, name)))?.size !== source.size) fail(`La copia de ${name} no coincide con el original. Repite la copia.`)
  }
  log(`Comprobado: ${names.length} archivos en el destino, ${size(total)}`)
  if (kept) log(`${kept} archivos ya estaban en el destino con otro contenido o fecha; se han dejado como estaban`)
  return { files: names.length, bytes: total }
}
function remember(folder) {
  bridge.writeCache(KNOWN, [folder, ...known().filter((item) => !same(item, folder))].slice(0, 10))
}
function known() {
  try { return JSON.parse(fs.readFileSync(path.join(bridge.CACHE, KNOWN), 'utf8')) } catch { return [] }
}
async function copyTo(from, to) { // crea la copia o la pone al día
  const previous = readMark(to)
  const mark = { aviso: 'Copia de las fotos de Immich. No borres este archivo.', completa: previous?.completa || null }
  createFolder(to)
  writeMark(to, { ...mark, estado: 'en curso' })
  remember(to)
  const result = await sync(from, to, { replace: true })
  return { ...mark, estado: 'completa', completa: new Date().toISOString(), archivos: result.files, bytes: result.bytes }
}

// ---------- menús ----------
function parseDisks(text) {
  let list
  try { list = JSON.parse(text) } catch { return [] }
  return [].concat(list || []).filter((item) => (item.DriveType === 2 || item.DriveType === 3) && item.Size)
    .map((item) => ({ root: item.DeviceID, name: item.VolumeName || '', format: item.FileSystem || '', size: Number(item.Size), free: Number(item.FreeSpace) }))
    .sort((a, b) => b.free - a.free)
}
function disks() {
  const query = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,FileSystem,Size,FreeSpace | ConvertTo-Json -Compress'
  return parseDisks(bridge.capture('powershell.exe', ['-NoProfile', '-Command', query]).out)
}
const diskText = (disk) => bridge.html(`${disk.name ? `${disk.name}, ` : ''}${size(disk.free)} libres de ${size(disk.size)}${disk.format === 'FAT32' ? ', FAT32: no admite vídeos de más de 4 GB' : ''}`)
const markText = (mark) => (mark.estado === 'completa' ? `copia del ${day(mark.completa)}` : `copia sin terminar${mark.completa ? `; la anterior es del ${day(mark.completa)}` : ''}`)
function findCopies(list, live) {
  // la letra del disco puede cambiar al reconectarlo
  const tails = ['\\Immich-copia', ...known().map((folder) => folder.slice(2))]
  const folders = new Map()
  for (const { root } of list) for (const tail of tails) folders.set(key(root + tail), root + tail)
  return [...folders.values()].filter((folder) => !same(folder, live)).map((folder) => ({ folder, mark: readMark(folder) }))
    .filter((item) => item.mark).sort((a, b) => String(b.mark.completa || '').localeCompare(String(a.mark.completa || '')))
}
function lastDump(folder) {
  try {
    const dir = path.join(folder, 'backups')
    return Math.max(...fs.readdirSync(dir).filter((name) => name.endsWith('.sql.gz')).map((name) => fs.statSync(path.join(dir, name)).mtimeMs))
  } catch { return -Infinity }
}
function scan() { // prepara las preguntas; no cambia nada
  const list = disks()
  const { folder, windows } = current()
  const found = isDir(folder)
  const copies = findCopies(list, folder)
  const dump = found ? lastDump(folder) : -Infinity
  const none = (text) => [{ value: 'ninguna', text }]
  const others = list.filter(({ root }) => !windows || drive(`${root}\\`) !== drive(folder))
  const target = (name) => others.map((disk) => {
    const place = `${disk.root}\\${name}`
    const mark = readMark(place)
    return { value: place, text: `${place} (${diskText(disk)}${mark ? `; actualiza la ${markText(mark)}` : ''})` }
  })
  const rows = [`<b>Fotos:</b> ${bridge.html(folder)}${found ? '' : '. <b>Ahora mismo no se encuentra esa carpeta</b>'}`]
  if (found) rows.push(`<b>Última copia de la base de datos:</b> ${Number.isFinite(dump) ? day(dump) : 'ninguna'}`)
  for (const copy of copies) rows.push(`<b>${bridge.html(copy.folder)}:</b> ${markText(copy.mark)}`)
  for (const row of rows) log(row.replace(/<[^>]+>/g, ''))

  const back = windows && list.some(({ root }) => drive(`${root}\\`) === drive(folder)) ? [{ value: folder, text: `${bridge.html(folder)} (la carpeta de ahora)` }] : []
  const fill = (items, text) => (items.length ? items : none(text))
  const noDisk = 'No veo otro disco: conéctalo y vuelve a entrar, o escribe la carpeta abajo'
  bridge.writeCache('fotos.json', {
    html: rows.join('<br>'),
    copyTo: fill(target('Immich-copia'), noDisk),
    moveTo: fill(target('Immich'), noDisk),
    copies: fill(copies.map((copy) => ({ value: copy.folder, text: `${bridge.html(copy.folder)} (${markText(copy.mark)})` })), 'No encuentro ninguna copia: conecta el disco, o escribe la carpeta abajo'),
    restoreTo: fill([...back, ...target('Immich')], noDisk),
  })
}
function chosen(name) { // la carpeta escrita a mano manda sobre la elegida en la lista
  const picked = bridge.answer(`IMMICH_CHOICE_${name}`)
  if (!picked) return null // se cerró la pregunta sin contestar
  const typed = bridge.answer(`IMMICH_CHOICE_${name}_OTHER`)
  if (!typed && picked === 'ninguna') fail('No has elegido ninguna carpeta.')
  return parseFolder(typed || picked)
}
function requireCurrent() {
  const { folder } = current()
  requireLibrary(folder)
  if (readMark(folder)?.estado === 'en curso') fail(`Las fotos de ${folder} están a medio restaurar. Termina antes la restauración.`)
  return folder
}
const unchanged = () => log('No se ha cambiado nada.')
function warnExternal() {
  if ((bridge.config().EXTERNAL_LIBRARIES || '').trim()) log('Tus bibliotecas externas no se incluyen: cópialas aparte.')
}

// ---------- órdenes ----------
async function copy() {
  const to = chosen('TO')
  if (!to) return unchanged()
  const from = requireCurrent()
  separate(from, to)
  const what = kind(to)
  if (what === 'biblioteca') fail(`${to} ya es una carpeta de fotos de Immich, no una copia. Elige otra para no mezclarlas.`)
  if (what === 'otra') fail(`${to} contiene otros archivos. Elige una carpeta vacía o nueva.`)
  if (drive(from) === drive(to)) log('Aviso: la copia queda en el mismo disco que las fotos. No te protege si ese disco se estropea.')
  await bridge.runCtl('stop')
  writeMark(to, await copyTo(from, to))
  warnExternal()
  log(`COPIA TERMINADA en ${to}. Expulsa el disco desde Windows antes de desconectarlo.`)
}
async function restore() {
  const from = chosen('FROM')
  const to = from && chosen('TO')
  if (!to) return unchanged()
  separate(from, to)
  requireLibrary(from)
  const mark = readMark(from)
  if (mark && mark.estado !== 'completa') log('Aviso: esa copia no llegó a terminar. Se restaurará lo que contenga.')
  const what = kind(to)
  if (what === 'otra' || (what === 'biblioteca' && !same(to, current().folder))) fail(`${to} ya contiene archivos. Elige una carpeta vacía o nueva.`)
  await bridge.runCtl('stop')
  createFolder(to)
  await bridge.runCtl('check-folder', bridge.slashes(to))
  // antes de copiar horas de fotos: ¿son las de esta base de datos?
  await bridge.runCtl('check-photos', bridge.slashes(from), bridge.slashes(to))
  // la marca impide que Immich arranque con las fotos a medias
  await sync(from, to, { replace: false, begin: () => writeMark(to, { aviso: 'Restauración de fotos de Immich sin terminar.', estado: 'en curso', completa: null }) })
  await use(to)
  remember(from)
  log(`RESTAURACIÓN TERMINADA. Immich guarda las fotos en ${to}. Pulsa Iniciar y compruébalas.`)
}
async function use(folder) {
  await bridge.runCtl('check-library', bridge.slashes(folder))
  clearMark(folder)
  bridge.setConfig('UPLOAD_LOCATION', folder)
}
async function move() {
  const mode = bridge.answer('IMMICH_CHOICE_MODE')
  const to = /^(copy|use)$/.test(mode) && chosen('TO')
  if (!to) return unchanged()
  await bridge.runCtl('stop')
  if (mode === 'use') {
    requireLibrary(to)
    const mark = readMark(to)
    if (mark && mark.estado !== 'completa') fail(`Las fotos de ${to} están a medias. Termina antes la copia o la restauración.`)
    await bridge.runCtl('check-photos', bridge.slashes(to), bridge.slashes(to))
    await use(to)
    if (mark) log('Esa carpeta deja de ser una copia de seguridad: ahora es la que usa Immich. Haz otra copia en un disco distinto.')
    return log(`CARPETA CAMBIADA. Immich guarda las fotos en ${to}. Pulsa Iniciar y compruébalas.`)
  }
  const from = requireCurrent()
  separate(from, to)
  const what = kind(to)
  if (what === 'biblioteca' || what === 'otra') fail(`${to} ya contiene archivos. Elige una carpeta vacía o nueva${what === 'biblioteca' ? ', o la opción de usar una carpeta que ya tiene las fotos' : ''}.`)
  createFolder(to)
  await bridge.runCtl('check-folder', bridge.slashes(to))
  const mark = await copyTo(from, to)
  await use(to)
  // la carpeta anterior queda como copia, para poder actualizarla o restaurarla
  try { writeMark(from, mark); remember(from) } catch { /* dentro de WSL no se puede escribir desde Windows */ }
  warnExternal()
  log(`CARPETA CAMBIADA. Immich guarda las fotos en ${to}. Pulsa Iniciar y compruébalas.`)
  log(`Las fotos anteriores siguen en ${from}. Bórralas tú cuando hayas comprobado las nuevas.`)
}

module.exports = { scan, copy, restore, move, sync, parseFolder, parseDisks, same, inside, kind, readMark, MARK }
