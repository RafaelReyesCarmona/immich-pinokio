// Puente entre Pinokio (Windows) e Immich (WSL2). Solo usa módulos incluidos en Node.
'use strict'
const { spawn, spawnSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')
const { Transform } = require('stream')
const { pipeline } = require('stream/promises')

const ROOT = path.resolve(__dirname, '..')
const OWN_DISTRO = 'immich-pinokio'
let DISTRO = OWN_DISTRO // se elige al instalar y queda en WSL_DISTRO, en config.env
const INTERNAL_PORT = 12283
const ENV = { ...process.env, WSL_UTF8: '1' }

const log = (text) => console.log(`[immich] ${text}`)
class UserError extends Error {}
const fail = (text) => { throw new UserError(text) }

// ---------- configuración ----------
const readEnvFile = (file) => parseEnv(fs.readFileSync(file, 'utf8'))
function parseEnv(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_]\w*)=(.*)$/.exec(line)
    if (match) values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  return values
}
const CONFIG_FILE = path.join(ROOT, 'config.env')
function config() {
  if (!fs.existsSync(CONFIG_FILE)) fs.copyFileSync(path.join(ROOT, 'config.example.env'), CONFIG_FILE)
  return { ...readEnvFile(path.join(ROOT, 'versions.env')), ...readEnvFile(CONFIG_FILE) }
}
function setConfig(key, value) {
  config()
  const text = fs.readFileSync(CONFIG_FILE, 'utf8')
  const line = new RegExp(`^${key}=.*$`, 'm')
  fs.writeFileSync(CONFIG_FILE, line.test(text) ? text.replace(line, () => `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`)
}
// respuesta de un formulario de Pinokio; si la pregunta no llegó a hacerse, Pinokio deja la plantilla sin rellenar
const answer = (name) => (/^\{\{/.test(process.env[name] || '') ? '' : (process.env[name] || '').trim())
const CACHE = path.join(ROOT, 'cache')
function writeCache(name, content) {
  fs.mkdirSync(CACHE, { recursive: true })
  fs.writeFileSync(path.join(CACHE, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}
const html = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function publicPort() {
  const port = Number(config().IMMICH_PORT || 2283)
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === INTERNAL_PORT) fail(`IMMICH_PORT no es válido: ${config().IMMICH_PORT}`)
  return port
}

// ---------- procesos ----------
function capture(command, args) {
  const result = spawnSync(command, args, { env: ENV, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return { ok: result.status === 0, code: result.status, out: (result.stdout || '').replace(/\0/g, '').trim(), err: (result.stderr || '').replace(/\0/g, '').trim(), missing: result.error?.code === 'ENOENT' }
}
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: ENV, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, ...options })
    child.on('error', reject)
    child.on('close', (code) => resolve(code))
  })
}

// ---------- WSL ----------
const WSL = 'wsl.exe'
const inDistro = (...args) => ['-d', DISTRO, '-u', 'root', '--cd', '/', '--exec', ...args]
function distroExists() {
  const list = capture(WSL, ['--list', '--quiet'])
  return list.out.split(/\r?\n/).some((name) => name.trim() === DISTRO)
}
let scriptPath
function ctl(...args) {
  if (!scriptPath) {
    const file = path.join(ROOT, 'wsl', 'immichctl').replace(/\\/g, '/')
    const result = capture(WSL, inDistro('wslpath', '-a', file))
    if (!result.ok || !result.out) fail(`WSL no puede leer la carpeta de la aplicación: ${result.err || result.out}`)
    scriptPath = result.out
  }
  return inDistro('bash', scriptPath, ...args)
}
async function runCtl(...args) {
  const code = await run(WSL, ctl(...args))
  if (code !== 0) fail(`Ha fallado el paso "${args[0]}". El motivo está en las líneas anteriores.`)
}
function captureCtl(...args) {
  const result = capture(WSL, ctl(...args))
  if (!result.ok) fail(result.err || result.out || `Ha fallado el paso "${args[0]}"`)
  return result.out
}
function requireInstalled() {
  if (!distroExists()) fail('Immich todavía no está instalado. Pulsa Instalar.')
}

async function download(url, sha256, file) {
  const hashFile = async () => {
    const hash = crypto.createHash('sha256')
    await pipeline(fs.createReadStream(file), hash)
    return hash.digest('hex')
  }
  if (fs.existsSync(file) && (await hashFile()) === sha256) return
  log(`Descargando Ubuntu 24.04 desde ${new URL(url).host}`)
  const response = await fetch(url)
  if (!response.ok) fail(`No se pudo descargar Ubuntu: HTTP ${response.status}`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  await pipeline(response.body, progress(Number(response.headers.get('content-length'))), fs.createWriteStream(file))
  if ((await hashFile()) !== sha256) {
    fs.unlinkSync(file)
    fail('La descarga de Ubuntu no coincide con la suma esperada. Vuelve a intentarlo.')
  }
}
function requireWsl() {
  if (process.platform !== 'win32' || capture(WSL, ['--status']).ok) return
  log('Falta WSL2. Windows te pedirá permiso para instalarlo.')
  capture('powershell.exe', ['-NoProfile', '-Command', "Start-Process wsl.exe -Verb RunAs -Wait -ArgumentList '--install','--no-distribution'"])
  fail('Cuando termine la instalación de WSL, reinicia Windows y vuelve a pulsar Instalar.')
}
// "* Ubuntu-24.04   En ejecución   2": el estado cambia con el idioma de Windows; el nombre y la versión, no
function parseDistros(text) {
  return text.split(/\r?\n/).map((line) => /^[*\s]\s*(\S+)\s+.*\s([12])\s*$/.exec(line)).filter(Boolean)
    .map(([, name, version]) => ({ name, version: Number(version) }))
    .filter(({ name }) => !/^docker-desktop/i.test(name))
}
function supported(release) {
  const major = Number.parseInt(release.VERSION_ID, 10)
  return (release.ID === 'ubuntu' && major >= 24) || (release.ID === 'debian' && major >= 12)
}
async function distros() {
  requireWsl()
  config()
  const items = []
  for (const { name, version } of parseDistros(capture(WSL, ['--list', '--verbose']).out)) {
    if (version !== 2) { log(`${name}: no sirve, usa WSL1`); continue }
    const exec = (...args) => capture(WSL, ['-d', name, '-u', 'root', '--cd', '/', '--exec', ...args])
    const release = parseEnv(exec('cat', '/etc/os-release').out)
    if (!supported(release)) { log(`${name}: no sirve (${release.PRETTY_NAME || 'sistema desconocido'}). Hace falta Ubuntu 24.04 o Debian 12, o posterior.`); continue }
    const used = exec('test', '-s', '/var/lib/immich/postgres/PG_MAJOR').ok
    log(`${name}: ${release.PRETTY_NAME}${used ? ', ya contiene datos de este Immich' : ''}`)
    items.push({ value: name, used, text: `${name} (${release.PRETTY_NAME})${used ? ', con tus datos de Immich' : ''}` })
  }
  const best = items.find((item) => item.used) || items.find((item) => item.value === config().WSL_DISTRO) || items.find((item) => /^Ubuntu/i.test(item.value)) || items[0]
  if (!items.some((item) => item.value === OWN_DISTRO)) items.push({ value: OWN_DISTRO, text: 'Crear una nueva solo para Immich (ocupa unos 2 GB más)' })
  // el formulario marca la primera opción: la recomendada va delante
  items.sort((a, b) => Number(b === best) - Number(a === best))
  const preload = [{ value: 'no', text: 'No, con la primera búsqueda' }, { value: 'yes', text: 'Sí, al iniciar Immich' }]
  if (preloads(config())) preload.reverse()
  writeCache('distros.json', { items, default: items[0].value, preload })
}
async function ensureDistro() {
  requireWsl()
  if (distroExists()) return
  if (DISTRO !== OWN_DISTRO) fail(`No encuentro la distribución WSL "${DISTRO}". Revisa WSL_DISTRO en config.env.`)
  const cfg = config()
  const arch = os.arch() === 'arm64' ? 'arm64' : 'x64'
  const image = path.join(CACHE, `ubuntu-24.04-${arch}.wsl`)
  await download(cfg[`UBUNTU_URL_${arch}`], cfg[`UBUNTU_SHA256_${arch}`], image)
  // fuera de la carpeta de Pinokio: borrar la aplicación no borra las fotos
  const target = path.join(process.env.LOCALAPPDATA || os.homedir(), DISTRO)
  log(`Creando la distribución WSL "${DISTRO}" en ${target}`)
  fs.mkdirSync(target, { recursive: true })
  if ((await run(WSL, ['--import', DISTRO, target, image, '--version', '2'])) !== 0) fail('WSL no pudo crear la distribución.')
  // solo en la distribución propia: las tuyas conservan su configuración
  const setup = capture(WSL, inDistro('sh', '-c', "printf '[boot]\\nsystemd=false\\n[automount]\\nenabled=true\\n[interop]\\nappendWindowsPath=false\\n' > /etc/wsl.conf"))
  if (!setup.ok) fail(`No se pudo configurar la distribución: ${setup.err}`)
  capture(WSL, ['--terminate', DISTRO])
  fs.rmSync(image, { force: true })
}

// ---------- red ----------
// WSL solo publica sus puertos en localhost; este reenvío los abre al resto de la red, como hacía Docker
function openProxy(port, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer({ allowHalfOpen: true, noDelay: true }, (client) => {
      const upstream = net.connect({ port: INTERNAL_PORT, host: '127.0.0.1', allowHalfOpen: true, noDelay: true })
      const close = () => { client.destroy(); upstream.destroy() }
      client.on('error', close).on('close', () => upstream.destroy())
      upstream.on('error', close).on('close', () => client.destroy())
      client.pipe(upstream).pipe(client)
    })
    server.on('error', reject)
    server.listen(port, host, () => resolve(server))
  })
}
function lanAddresses() {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !/vEthernet|WSL|Docker|VirtualBox|VMware|Loopback/i.test(name))
    .flatMap(([, list]) => list).filter((item) => item.family === 'IPv4' && !item.internal).map((item) => item.address)
}

// ---------- órdenes ----------
const PRELOAD_MODEL = 'MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL' // variable oficial; quien la ponga a mano manda
const preloads = (cfg) => Boolean(cfg[PRELOAD_MODEL]) || /^(yes|si|sí|true|1)$/i.test(cfg.PRELOAD_SEARCH || '')
function setPreload(choice) {
  setConfig('PRELOAD_SEARCH', choice)
  if (choice === 'no' && config()[PRELOAD_MODEL]) setConfig(PRELOAD_MODEL, '')
}
async function preload() {
  const choice = answer('IMMICH_CHOICE_PRELOAD')
  if (!/^(yes|no)$/.test(choice)) return log('No se ha cambiado nada.')
  setPreload(choice)
  log(choice === 'yes' ? 'La búsqueda se preparará la próxima vez que inicies Immich.' : 'La búsqueda se preparará al usarla por primera vez.')
}
async function install() {
  const fresh = !config().WSL_DISTRO
  if ('IMMICH_CHOICE_DISTRO' in process.env && !answer('IMMICH_CHOICE_DISTRO')) fail('No has elegido dónde instalar Immich. Vuelve a pulsar Instalar.')
  DISTRO = answer('IMMICH_CHOICE_DISTRO') || DISTRO
  await ensureDistro()
  if (fresh) { // tras borrar y reinstalar la aplicación se recupera la configuración que acompaña a los datos
    const saved = capture(WSL, inDistro('cat', '/var/lib/immich/config.env'))
    if (saved.ok && saved.out) {
      log('Recuperando la configuración anterior')
      fs.writeFileSync(CONFIG_FILE, `${saved.out}\n`)
    }
  }
  setConfig('WSL_DISTRO', DISTRO)
  // en una reinstalación, el "no" que viene marcado no anula lo que guardaba la configuración recuperada
  const choice = answer('IMMICH_CHOICE_PRELOAD')
  if (choice === 'yes' || (choice === 'no' && !fresh)) setPreload(choice)
  if (config().ML_DEVICE === 'auto') { // la misma aceleración que en Docker, para no descargar dos versiones
    try {
      const { device } = examine('')
      if (device) setConfig('ML_DEVICE', device)
    } catch { /* se verá con detalle al importar */ }
  }
  log(`Instalando en la distribución WSL "${DISTRO}"`)
  await runCtl('install')
  writeCache('installed', DISTRO)
  if (/^usuarios=[1-9]/m.test(captureCtl('user-count'))) writeCache('library', 'existente')
}
async function uninstall() {
  if (distroExists()) await runCtl('uninstall')
  fs.rmSync(path.join(CACHE, 'installed'), { force: true })
}
async function start() {
  requireInstalled()
  const cfg = config()
  const port = publicPort()
  const lan = !/^(no|false|0)$/i.test(cfg.LAN_ACCESS || 'yes')
  let proxy
  try {
    proxy = await openProxy(port, lan ? '0.0.0.0' : '127.0.0.1')
  } catch (error) {
    if (error.code === 'EADDRINUSE') fail(`El puerto ${port} está ocupado. Si Immich sigue abierto en Docker, detenlo; si no, cambia IMMICH_PORT en config.env.`)
    if (error.code === 'EACCES') fail(`Windows no permite usar el puerto ${port}. Cambia IMMICH_PORT en config.env.`)
    throw error
  }
  // stdin queda abierto mientras este proceso viva; al cerrarse, Immich se detiene de forma ordenada
  const child = spawn(WSL, ctl('start', '--watch-stdin'), { env: ENV, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
  child.stdin.on('error', () => {})
  let tail = ''
  let announced = false
  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk)
    if (announced) return
    tail = (tail + chunk.toString()).slice(-2000)
    if (!tail.includes('SERVIDOR LISTO')) return
    announced = true
    if (lan) for (const address of lanAddresses()) log(`Para el móvil: http://${address}:${port}`)
    log(`Immich está listo: http://localhost:${port}`)
  })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try { process.on(signal, () => child.stdin.end()) } catch { /* señal no disponible en este sistema */ }
  }
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) })
  proxy.close()
  proxy.closeAllConnections?.()
  process.exit(code ?? 1)
}
async function stop() {
  if (distroExists()) await runCtl('stop')
}
async function update() {
  requireInstalled()
  await runCtl('stop')
  await runCtl('backup')
  await runCtl('install')
}

// ---------- migración desde Docker ----------
const human = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`
function progress(total) {
  let done = 0
  let last = Date.now()
  return new Transform({
    transform(chunk, _encoding, callback) {
      done += chunk.length
      if (Date.now() - last > 3000) {
        last = Date.now()
        log(`${human(done)}${total ? ` de ${human(total)} (${Math.min(99, Math.floor((done / total) * 100))} %)` : ''}`)
      }
      callback(null, chunk)
    },
  })
}
// conecta la salida de un proceso con la entrada de otro y exige que los dos terminen bien
async function pipe(from, to, total) {
  const source = spawn(from[0], from[1], { env: ENV, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
  const sink = spawn(to[0], to[1], { env: ENV, stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true })
  const exit = (child) => new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) })
  const codes = Promise.all([exit(source), exit(sink)])
  const [flow, result] = await Promise.allSettled([pipeline(source.stdout, progress(total), sink.stdin), codes])
  if (result.status === 'rejected') throw result.reason
  if (result.value.some((code) => code !== 0) || flow.status === 'rejected') fail(`La copia se ha interrumpido (${flow.reason?.code || `códigos ${result.value.join(' y ')}`}). Tus datos de Docker siguen intactos; puedes volver a intentarlo.`)
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function docker(...args) {
  const result = capture('docker', args)
  if (!result.ok) fail(`Docker ha devuelto un error: ${result.err || result.out}`)
  return result.out
}
const envOf = (container) => Object.fromEntries(container.Config.Env.map((item) => [item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1)]))
const parseVersion = (text) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(text || '')?.slice(1).map(Number)
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

function findContainers() {
  const ids = docker('ps', '-aq').split(/\s+/).filter(Boolean)
  const all = ids.length ? JSON.parse(docker('inspect', ...ids)) : []
  const project = (item) => item.Config.Labels?.['com.docker.compose.project']
  const pick = (what, variable, test) => {
    const wanted = process.env[variable]
    const found = all.filter((item) => (wanted ? item.Name === `/${wanted}` : test(item)))
    if (found.length > 1) fail(`Hay varios contenedores de ${what}: ${found.map((item) => item.Name.slice(1)).join(', ')}. Indica cuál en la variable ${variable}.`)
    return found[0]
  }
  const server = pick('Immich', 'IMMICH_DOCKER_SERVER', (item) => /immich-server/.test(item.Config.Image) && !/microservices/.test(item.Name))
  if (!server) return null
  const sameProject = (item) => !project(server) || project(item) === project(server)
  const database = pick('la base de datos de Immich', 'IMMICH_DOCKER_DATABASE', (item) =>
    /immich-app\/postgres|pgvecto-rs|vectorchord|vchord/.test(item.Config.Image) && sameProject(item))
  const ml = all.find((item) => /immich-machine-learning/.test(item.Config.Image) && sameProject(item))
  return { server, database, ml }
}
function windowsPath(source) { // cómo ve Docker Desktop las carpetas de Windows
  const match = /^\/(?:run\/desktop\/mnt\/host|host_mnt|mnt)\/([a-z])(\/.*)?$/i.exec(source)
  if (match) return `${match[1].toUpperCase()}:${(match[2] || '/').replace(/\//g, '\\')}`
  return /^[A-Za-z]:[\\/]/.test(source) ? source.replace(/\//g, '\\') : null
}
// lee los volúmenes de un contenedor, en solo lectura, con las herramientas de la imagen de Immich
function reader(plan, owner, tool, ...args) {
  return ['run', '--rm', '--network', 'none', '--volumes-from', `${owner.Id}:ro`, '--entrypoint', tool, plan.server.Image, ...args]
}
function countDocker(plan, owner, folder) {
  const out = docker(...reader(plan, owner, 'find', folder, '-type', 'f', '-printf', '%s\\n'))
  const sizes = out ? out.split(/\s+/) : []
  return { files: sizes.length, bytes: sizes.reduce((sum, size) => sum + Number(size), 0) }
}
async function copyFolder(plan, owner, folder, dest) {
  const source = countDocker(plan, owner, folder)
  log(`Copiando ${folder}: ${source.files} archivos, ${human(source.bytes)}`)
  await pipe(['docker', reader(plan, owner, 'tar', '-C', folder, '-cf', '-', '.')], [WSL, ctl('receive-files', dest)], source.bytes)
  const [files, bytes] = captureCtl('count-files', dest).split(' ').map(Number)
  if (files < source.files || bytes < source.bytes) fail(`Faltan archivos tras la copia: ${files} de ${source.files}. Tus datos de Docker siguen intactos.`)
  log(`Copia comprobada: ${files} archivos, ${human(bytes)}`)
}
const psql = (plan, sql) => capture('docker', ['exec', plan.database.Id, 'psql', '-U', plan.dbUser, '-d', plan.dbName, '-Atc', sql])
const mountText = (mount) => {
  if (!mount) return 'desconocido'
  return mount.Type === 'volume' ? `volumen ${mount.Name || mount.Source}` : `carpeta ${windowsPath(mount.Source) || mount.Source}`
}

// Lee cómo está montado Immich en Docker. No arranca, para ni cambia nada.
function examine(newText) {
  if (capture('docker', ['--version']).missing) return { status: 'sin-docker' }
  if (!capture('docker', ['info']).ok) return { status: 'docker-cerrado' }
  const found = findContainers()
  if (!found) return { status: 'sin-immich' }
  const { server, database, ml } = found
  const plan = { status: 'ok', server, database, ml, problems: [], serverEnv: envOf(server) }
  const { serverEnv, problems } = plan
  if (serverEnv.DB_URL || serverEnv.DB_URL_FILE) problems.push('Usa DB_URL para la base de datos, un caso que esta importación no contempla.')

  plan.version = parseVersion(serverEnv.IMMICH_SOURCE_REF || server.Config.Labels?.['org.opencontainers.image.version'])
  const newVersion = parseVersion(newText)
  if (!plan.version) problems.push('No puedo saber qué versión de Immich usas en Docker.')
  else if (compare(plan.version, [1, 133, 0]) < 0) problems.push('Es una versión demasiado antigua. Actualízala antes en Docker (primero a v1.132.3 si es anterior, luego a v2.7.5) y ábrela una vez.')
  else if (newVersion && compare(plan.version, newVersion) > 0) problems.push(`Es más nueva que la instalada aquí (${newText}). Pulsa Actualizar antes de importar.`)

  const mounts = server.Mounts.filter((item) => !/^\/(etc|cache)(\/|$)/.test(item.Destination))
  const legacy = '/usr/src/app/upload'
  plan.media = serverEnv.IMMICH_MEDIA_LOCATION || (mounts.some((item) => item.Destination === legacy) ? legacy : '/data')
  plan.mediaMount = mounts.find((item) => item.Destination === plan.media)
  if (!plan.mediaMount) problems.push(`El contenedor no guarda las fotos en ningún volumen ni carpeta (${plan.media}).`)
  // carpeta de Windows: se sigue usando la misma, sin copiarla
  plan.folder = plan.mediaMount?.Type === 'bind' ? windowsPath(plan.mediaMount.Source) : null
  plan.external = mounts.filter((item) => item !== plan.mediaMount && item.Destination !== '/data' &&
    (plan.folder || !item.Destination.startsWith(`${plan.media}/`)))

  if (database) {
    const env = envOf(database)
    plan.dbUser = env.POSTGRES_USER || 'postgres'
    plan.dbName = env.POSTGRES_DB || serverEnv.DB_DATABASE_NAME || 'immich'
    plan.dbMount = database.Mounts.find((item) => item.Destination.startsWith('/var/lib/postgresql'))
    if (database.State.Running) {
      if (psql(plan, 'select extname from pg_extension').out.split(/\s+/).includes('vectors')) problems.push(OLD_VECTORS)
      const count = (table) => { const result = psql(plan, `select count(*) from ${table}`); return result.ok ? result.out : null }
      plan.assets = count('asset') ?? count('assets')
      plan.users = count('"user"') ?? count('users')
    }
  } else problems.push('No encuentro el contenedor de su base de datos. Si tiene otro nombre, indícalo en la variable IMMICH_DOCKER_DATABASE.')
  plan.models = ml?.Mounts.find((item) => item.Destination === '/cache')
  plan.device = /-(openvino|cuda)$/.exec(ml?.Config.Image || '')?.[1]
  plan.port = Number(Object.values(server.HostConfig?.PortBindings || {}).flat()[0]?.HostPort) || null
  plan.restart = server.HostConfig?.RestartPolicy?.Name || 'no'
  plan.custom = Object.keys(serverEnv).filter((key) => /^(IMMICH_CONFIG_|IMMICH_TRUSTED|IMMICH_TELEMETRY|MACHINE_LEARNING_)/.test(key))
  return plan
}
const OLD_VECTORS = 'Su base de datos aún usa pgvecto.rs. Actualiza Immich en Docker siguiendo https://docs.immich.app/install/upgrading#migrating-to-vectorchord y repite la importación.'

function describe(plan) {
  const running = (item) => (item.State.Running ? 'en marcha' : 'parado')
  const rows = [
    ['Immich', `${plan.server.Name.slice(1)}, v${plan.version?.join('.') || '?'}, ${running(plan.server)}`],
    ['Fotos', plan.folder ? `${plan.folder}. Se quedan donde están, sin copiarlas` : `${mountText(plan.mediaMount)}. Se copiarán`],
  ]
  if (plan.database) rows.push(['Base de datos', `${plan.database.Name.slice(1)}, ${mountText(plan.dbMount)}, ${running(plan.database)}. Se copiará`])
  if (plan.assets) rows.push(['Contenido', `${plan.assets} fotos y vídeos, ${plan.users} usuario(s)`])
  for (const item of plan.external) rows.push([item.Destination, `${mountText(item)}. ${item.Type === 'bind' && windowsPath(item.Source) ? 'Se queda donde está' : 'Se copiará'}`])
  if (plan.models) rows.push(['Modelos de IA', `${mountText(plan.models)}. Se copiarán`])
  if (plan.device) rows.push(['Aceleración', plan.device === 'openvino' ? 'Intel (OpenVINO)' : 'NVIDIA (CUDA)'])
  return rows
}
async function inspect() {
  requireInstalled()
  const plan = examine(captureCtl('version'))
  const items = []
  let text
  if (plan.status === 'ok') {
    const rows = describe(plan)
    log('Tu Immich en Docker:')
    for (const [name, value] of rows) log(`  ${name}: ${value}`)
    text = `<b>He encontrado este Immich en Docker.</b> Todavía no se ha cambiado nada.<br><br>${rows.map(([name, value]) => `<b>${html(name)}:</b> ${html(value)}`).join('<br>')}`
    if (plan.problems.length) {
      for (const problem of plan.problems) log(`  No se puede importar: ${problem}`)
      text += `<br><br><b>Ahora mismo no se puede importar:</b><br>${plan.problems.map(html).join('<br>')}`
      items.push({ value: 'retry', text: 'Lo arreglo y vuelvo a revisar' })
    } else {
      text += '<br><br>Al importar, el Immich de Docker queda parado y sin arranque automático. Sus datos no se borran.'
      items.push({ value: 'import', text: 'Importar mi Immich de Docker' })
    }
  } else if (plan.status === 'docker-cerrado') {
    text = '<b>Docker Desktop está cerrado</b>, así que no puedo ver si tienes un Immich que importar. Si lo tienes, ábrelo y vuelve a revisar.'
    items.push({ value: 'retry', text: 'Abro Docker Desktop y vuelvo a revisar' })
  } else {
    text = 'No he encontrado ningún Immich en Docker en este PC.'
  }
  if (plan.status !== 'ok') log(text.replace(/<[^>]+>/g, ''))
  items.push({ value: 'new', text: 'Empezar una biblioteca nueva y vacía' })
  writeCache('docker.json', { html: text, items, default: items[0].value })
}
async function library() {
  requireInstalled()
  const mode = answer('IMMICH_CHOICE_MODE')
  if (mode === 'import') return migrate()
  if (mode !== 'new') return log('No se ha cambiado nada. Pulsa "Importar o empezar de cero" cuando quieras volver a revisar.')
  const folder = answer('IMMICH_CHOICE_FOLDER').replace(/^"(.*)"$/, '$1')
  if (folder && !/^[A-Za-z]:[\\/]/.test(folder)) fail(`"${folder}" no es una carpeta completa de Windows, por ejemplo D:\\Immich`)
  await runCtl('stop')
  await runCtl('check-empty')
  await runCtl('check-new', slashes(folder))
  setConfig('UPLOAD_LOCATION', folder)
  writeCache('library', 'nueva')
  log(`Biblioteca nueva en ${folder || `la distribución ${DISTRO}`}. Pulsa Iniciar y crea tu usuario.`)
}
const slashes = (folder) => folder.replace(/\\/g, '/') || '-' // "-": dentro de la distribución

async function migrate() {
  // 1. comprobaciones, sin tocar nada
  const plan = examine(captureCtl('version'))
  if (plan.status === 'docker-cerrado' || plan.status === 'sin-docker') fail('Docker no responde. Abre Docker Desktop una última vez para poder copiar los datos.')
  if (plan.status !== 'ok') fail('No encuentro ningún Immich en Docker.')
  if (plan.problems.length) fail(plan.problems.join(' '))
  const { server, database, folder } = plan
  for (const [name, value] of describe(plan)) log(`${name}: ${value}`)
  await runCtl('stop')
  await runCtl('check-empty')
  const settings = { UPLOAD_LOCATION: folder || config().UPLOAD_LOCATION || '' }
  if (folder) {
    await runCtl('check-library', slashes(folder))
  } else {
    const size = countDocker(plan, server, plan.media)
    const windowsFree = process.env.LOCALAPPDATA && !settings.UPLOAD_LOCATION ? fs.statfsSync(process.env.LOCALAPPDATA) : null
    const free = Number(captureCtl('free-bytes'))
    const available = windowsFree ? Math.min(free, windowsFree.bavail * windowsFree.bsize) : free
    if (available < size.bytes * 1.1) fail(`Hacen falta ${human(size.bytes * 1.1)} libres y solo hay ${human(available)}.`)
  }

  // 2. base de datos: se detiene el servidor de Docker para que no cambie nada durante la copia
  if (!database.State.Running) docker('start', database.Id)
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) {
    ready = capture('docker', ['exec', database.Id, 'pg_isready', '-U', plan.dbUser, '-d', plan.dbName]).ok
    if (!ready) await wait(1000)
  }
  if (!ready) fail('La base de datos de Docker no responde.')
  if (psql(plan, 'select extname from pg_extension').out.split(/\s+/).includes('vectors')) fail(OLD_VECTORS)
  if (server.State.Running) {
    log('Deteniendo Immich en Docker')
    docker('stop', server.Id)
  }
  try {
    log('Copiando la base de datos')
    await pipe(['docker', ['exec', database.Id, 'pg_dump', '--clean', '--if-exists', '--no-owner', '--no-acl', '-U', plan.dbUser, '-d', plan.dbName]], [WSL, ctl('receive-db')])

    // 3. fotos, vídeos y bibliotecas externas
    if (!folder) await copyFolder(plan, server, plan.media, 'data')
    const libraries = []
    for (const item of plan.external) {
      const windows = item.Type === 'bind' ? windowsPath(item.Source) : null
      const mode = item.RW ? '' : ':ro'
      if (windows) {
        libraries.push(`${windows}=${item.Destination}${mode}`)
      } else {
        const name = item.Destination.replace(/^\/+/, '').replace(/[^A-Za-z0-9._-]/g, '_')
        await copyFolder(plan, server, item.Destination, name)
        libraries.push(`/var/lib/immich/external/${name}=${item.Destination}${mode}`)
      }
    }
    if (libraries.length) settings.EXTERNAL_LIBRARIES = libraries.join(';')

    // 4. restaurar
    await runCtl('import-db', plan.media, slashes(settings.UPLOAD_LOCATION))
  } catch (error) {
    if (server.State.Running && capture('docker', ['start', server.Id]).ok) log('La importación ha fallado. He vuelto a arrancar tu Immich de Docker, que sigue como estaba.')
    throw error
  }
  // dos Immich sobre las mismas fotos las estropearían: el de Docker no debe volver a arrancar solo
  const name = server.Name.slice(1)
  const unattended = plan.restart === 'no' || capture('docker', ['update', '--restart=no', server.Id]).ok
  if (plan.port && plan.port !== INTERNAL_PORT) settings.IMMICH_PORT = plan.port
  if (plan.serverEnv.TZ) settings.TZ = plan.serverEnv.TZ
  if (plan.device) settings.ML_DEVICE = plan.device
  for (const [key, value] of Object.entries(settings)) setConfig(key, value)
  writeCache('library', 'importada')

  // 5. opcional: si algo de esto falla, Immich funciona igual y lo descarga después
  if (plan.models) {
    try { await copyFolder(plan, plan.ml, '/cache', '@models') } catch (error) { log(`Los modelos de IA no se han podido copiar; Immich los descargará. ${error.message}`) }
  }
  if (plan.device) {
    try { await runCtl('install') } catch { log('No se ha podido descargar el reconocimiento acelerado. Pulsa Actualizar para reintentarlo; mientras tanto se usa el procesador.') }
  }
  if (plan.custom.length) log(`Tu Docker tenía ajustes propios; cópialos a config.env si los quieres: ${plan.custom.join(', ')}`)
  log('IMPORTACIÓN TERMINADA. Pulsa Iniciar y comprueba tus fotos.')
  log(unattended
    ? `El Immich de Docker queda parado, sin arranque automático y con sus datos. Para volver a él: docker update --restart=${plan.restart} ${name} y docker start ${name}`
    : `IMPORTANTE: no he podido quitar el arranque automático de Docker. Ejecuta docker update --restart=no ${name}`)
  if (folder) log(`Los dos Immich usan ahora la misma carpeta, ${folder}. No los tengas abiertos a la vez.`)
}

module.exports = {
  windowsPath, parseDistros, supported, parseEnv, answer,
  CACHE, log, fail, wait, config, setConfig, publicPort, writeCache, capture, captureCtl, runCtl, human, html, slashes, docker, psql, examine, envOf, setPreload, preloads,
  captureStatus: () => capture(WSL, ctl('status')).out,
}
const measure = () => { requireInstalled(); return require('./measure.js').measure() }
const photos = (action) => () => { requireInstalled(); return require('./photos.js')[action]() }
const photoCommands = { 'photos-scan': photos('scan'), 'photos-copy': photos('copy'), 'photos-restore': photos('restore'), 'photos-move': photos('move') }
const commands = { ...photoCommands, measure, preload, distros, install, uninstall, inspect, library, start, stop, update, backup: async () => { requireInstalled(); await runCtl('backup') } }
if (require.main === module) {
  const command = commands[process.argv[2]]
  if (!command) {
    console.error(`Uso: node windows/bridge.js ${Object.keys(commands).join('|')}`)
    process.exit(2)
  }
  DISTRO = process.env.IMMICH_DISTRO || config().WSL_DISTRO || OWN_DISTRO
  Promise.resolve().then(command).then(() => { if (process.argv[2] !== 'start') log('HECHO') }).catch((error) => {
    console.error(`[immich] ERROR: ${error instanceof UserError ? error.message : error.stack}`)
    process.exit(1)
  })
}
