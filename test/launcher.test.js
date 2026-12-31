// node --test test/launcher.test.js
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const launcher = require('../pinokio.js')
const { windowsPath, parseDistros, supported, parseEnv, answer } = require('../windows/bridge.js')
const { median, difference, riskyTime } = require('../windows/measure.js')

const info = ({ installed = true, library = true, running = [], url } = {}) => ({
  exists: (file) => (file === 'cache/library' ? library : installed), running: (file) => running.includes(file), local: () => ({ url }),
})
const menu = (state) => launcher.menu({ platform: 'win32' }, info(state))
const main = async (state) => (await menu(state)).find((item) => item.default)

test('el menú ofrece la acción correcta en cada estado', async () => {
  assert.equal((await main({ installed: false })).href, 'install.js')
  assert.equal((await main({ library: false })).href, 'library.js')
  assert.equal((await main()).href, 'start.js')
  assert.equal((await main({ running: ['library.js'] })).href, 'library.js')
  assert.equal((await main({ running: ['start.js'] })).text, 'Terminal')
  assert.equal((await main({ running: ['start.js'], url: 'http://localhost:2283' })).href, 'http://localhost:2283')
})
test('todos los scripts del menú existen', async () => {
  for (const state of [{ installed: false }, { library: false }, {}, { running: ['start.js'] }]) {
    for (const item of (await menu(state)).flatMap((entry) => entry.menu || entry)) assert.ok(fs.existsSync(path.join(root, item.href)), item.href)
  }
})
test('Pinokio reconoce la dirección y no corta con los registros de Immich', () => {
  const handlers = require('../start.js').run[0].params.on
  const [, source, flags] = /^\/(.+)\/([a-z]*)$/s.exec(handlers[0].event)
  assert.equal('[immich] Immich está listo: http://localhost:2283\r\n'.match(new RegExp(source, flags))[1], 'http://localhost:2283')
  assert.ok(handlers.some((item) => item.event === '/error:/i' && item.break === false))
})
test('traduce las carpetas de Windows tal como las muestra Docker Desktop', () => {
  assert.equal(windowsPath('/run/desktop/mnt/host/d/Mis Fotos'), 'D:\\Mis Fotos')
  assert.equal(windowsPath('/host_mnt/c/Users/x'), 'C:\\Users\\x')
  assert.equal(windowsPath('E:\\Camara'), 'E:\\Camara')
  assert.equal(windowsPath('/var/lib/docker/volumes/x/_data'), null)
})
test('entiende las carpetas que Docker guarda como ruta de Windows', () => {
  assert.equal(windowsPath('D:\\immich\\library'), 'D:\\immich\\library')
  assert.equal(windowsPath('d:/immich/library'), 'd:\\immich\\library')
})
test('lee la lista de WSL en cualquier idioma y descarta las de Docker', () => {
  const text = '  NOMBRE            ESTADO           VERSIÓN\r\n* Ubuntu-24.04      En ejecución     2\r\n  docker-desktop    Running          2\r\n  Vieja             Detenida         1\r\n'
  assert.deepEqual(parseDistros(text), [{ name: 'Ubuntu-24.04', version: 2 }, { name: 'Vieja', version: 1 }])
})
test('solo admite distribuciones con paquetes bastante recientes', () => {
  assert.ok(supported(parseEnv('ID=ubuntu\nVERSION_ID="24.04"')))
  assert.ok(supported(parseEnv('ID=debian\nVERSION_ID="12"')))
  assert.ok(!supported(parseEnv('ID=ubuntu\nVERSION_ID="22.04"')))
  assert.ok(!supported(parseEnv('ID=alpine\nVERSION_ID=3.20')))
})
test('una pregunta sin contestar no cuenta como respuesta', () => {
  process.env.PRUEBA_RESPUESTA = '{{input.mode}}'
  assert.equal(answer('PRUEBA_RESPUESTA'), '')
  process.env.PRUEBA_RESPUESTA = 'import'
  assert.equal(answer('PRUEBA_RESPUESTA'), 'import')
})
test('la comparación no afirma diferencias que las medidas no muestran', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 2, 3]), 2.5)
  assert.equal(difference([10, 11, 12], [5, 5.5, 6]), '50 % menos')
  assert.equal(difference([5, 5.5, 6], [10, 11, 12]), '100 % más')
  assert.equal(difference([10, 11, 12], [9, 10.5, 11]), 'sin diferencia clara')
})
test('la búsqueda al arrancar respeta la línea añadida a mano', () => {
  const { preloads } = require('../windows/bridge.js')
  assert.ok(preloads({ MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL: 'ViT-B-32__openai', PRELOAD_SEARCH: 'no' }))
  assert.ok(preloads({ PRELOAD_SEARCH: 'yes' }))
  assert.ok(!preloads({ MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL: '', PRELOAD_SEARCH: 'no' }))
  assert.ok(!preloads({}))
})
test('no abre el Immich de Docker a la hora de sus tareas nocturnas', () => {
  const at = (time) => new Date(`2026-12-30T${time}:00Z`)
  for (const time of ['23:30', '00:05', '01:45']) assert.ok(riskyTime(at(time), 'UTC'), time)
  for (const time of ['19:00', '00:30', '03:00']) assert.ok(!riskyTime(at(time), 'UTC'), time)
  assert.ok(riskyTime(at('22:45'), 'Europe/Madrid'))
  assert.ok(riskyTime(at('23:30'), 'Zona/Inventada'))
})
const photos = require('../windows/photos.js')
const os = require('node:os')
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'immich-fotos-'))
const write = (folder, name, text, time) => {
  const file = path.join(folder, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  if (time) fs.utimesSync(file, time, time)
}
test('la copia añade y actualiza, conserva fechas y no borra nada', async () => {
  const [from, to] = [temp(), temp()]
  write(from, 'upload/a.jpg', 'foto', 1e9)
  write(from, 'library/año/b.jpg', 'nueva', 1.1e9)
  write(to, 'library/año/b.jpg', 'vieja', 1e9)
  write(to, 'upload/borrada.jpg', 'x')
  await photos.sync(from, to, { replace: true })
  assert.equal(fs.readFileSync(path.join(to, 'library/año/b.jpg'), 'utf8'), 'nueva')
  assert.equal(fs.statSync(path.join(to, 'upload/a.jpg')).mtimeMs, 1e12)
  assert.ok(fs.existsSync(path.join(to, 'upload/borrada.jpg')))
  let copied = false
  await photos.sync(from, to, { replace: true, begin: () => { copied = true } })
  assert.ok(!copied, 'la segunda vez no hay nada que copiar')
})
test('restaurar no reemplaza lo que ya está ni copia restos de la copia', async () => {
  const [from, to] = [temp(), temp()]
  write(from, 'upload/a.jpg', 'antigua', 1e9)
  write(from, 'upload/c.jpg', 'c')
  write(from, 'upload/d.jpg.immich-parcial', 'd')
  write(from, photos.MARK, '{}')
  write(to, 'upload/a.jpg', 'editada')
  await photos.sync(from, to, { replace: false })
  assert.equal(fs.readFileSync(path.join(to, 'upload/a.jpg'), 'utf8'), 'editada')
  assert.deepEqual(fs.readdirSync(path.join(to, 'upload')).sort(), ['a.jpg', 'c.jpg'])
  assert.ok(!fs.existsSync(path.join(to, photos.MARK)))
})
test('distingue una carpeta nueva, una copia, una biblioteca y otra cosa', () => {
  const folder = temp()
  assert.equal(photos.kind(path.join(folder, 'no-existe')), 'nueva')
  assert.equal(photos.kind(folder), 'nueva')
  write(folder, 'notas.txt', 'x')
  assert.equal(photos.kind(folder), 'otra')
  write(folder, 'upload/a.jpg', 'x')
  assert.equal(photos.kind(folder), 'biblioteca')
  write(folder, photos.MARK, '{"estado":"en cur')
  assert.equal(photos.kind(folder), 'copia')
  assert.notEqual(photos.readMark(folder).estado, 'completa')
})
test('entiende las carpetas de fotos escritas a mano', () => {
  assert.equal(photos.parseFolder('"e:/Fotos/Immich/"'), 'e:\\Fotos\\Immich')
  for (const bad of ['E:', 'E:\\', 'Fotos', '\\\\nas\\fotos']) assert.throws(() => photos.parseFolder(bad), undefined, bad)
  assert.ok(photos.same('D:\\Immich', 'd:/immich/'))
  assert.ok(photos.inside('D:\\Immich\\copia', 'd:\\immich'))
  assert.ok(!photos.inside('D:\\Immich-copia', 'D:\\Immich'))
})
test('lista los discos con espacio, sea uno o varios', () => {
  const disk = (DeviceID, DriveType, Size, FreeSpace) => ({ DeviceID, VolumeName: null, DriveType, FileSystem: 'NTFS', Size, FreeSpace })
  assert.deepEqual(photos.parseDisks(JSON.stringify([disk('C:', 3, 10, 1), disk('E:', 3, 20, 9), disk('F:', 2, null, null), disk('G:', 5, 5, 0)])).map((item) => item.root), ['E:', 'C:'])
  assert.equal(photos.parseDisks(JSON.stringify(disk('C:', 3, 10, 1))).length, 1)
  assert.deepEqual(photos.parseDisks(''), [])
})
test('las ventanas propias no cuelgan del terminal de Pinokio, que las cerraría', () => {
  for (const file of ['config.js', 'medir.js']) assert.match(require(`../${file}`).run[0].params.message, /^cmd \/c start "[^"]*" /, file)
})
