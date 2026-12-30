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
const DISTRO = process.env.IMMICH_DISTRO || 'immich-pinokio'
const INTERNAL_PORT = 12283
const ENV = { ...process.env, WSL_UTF8: '1' }

const log = (text) => console.log(`[immich] ${text}`)
class UserError extends Error {}
const fail = (text) => { throw new UserError(text) }

// ---------- configuración ----------
function readEnvFile(file) {
  const values = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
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
async function ensureDistro() {
  if (process.platform === 'win32' && !capture(WSL, ['--status']).ok) {
    log('Falta WSL2. Windows te pedirá permiso para instalarlo.')
    capture('powershell.exe', ['-NoProfile', '-Command', "Start-Process wsl.exe -Verb RunAs -Wait -ArgumentList '--install','--no-distribution'"])
    fail('Cuando termine la instalación de WSL, reinicia Windows y vuelve a pulsar Instalar.')
  }
  if (distroExists()) return
  const cfg = config()
  const arch = os.arch() === 'arm64' ? 'arm64' : 'x64'
  const image = path.join(ROOT, 'cache', `ubuntu-24.04-${arch}.wsl`)
  await download(cfg[`UBUNTU_URL_${arch}`], cfg[`UBUNTU_SHA256_${arch}`], image)
  // fuera de la carpeta de Pinokio: borrar la aplicación no borra las fotos
  const target = path.join(process.env.LOCALAPPDATA || os.homedir(), DISTRO)
  log(`Creando la distribución WSL "${DISTRO}" en ${target}`)
  fs.mkdirSync(target, { recursive: true })
  if ((await run(WSL, ['--import', DISTRO, target, image, '--version', '2'])) !== 0) fail('WSL no pudo crear la distribución.')
  const setup = capture(WSL, inDistro('sh', '-c', "printf '[boot]\\nsystemd=false\\n[automount]\\nenabled=true\\n[interop]\\nappendWindowsPath=false\\n' > /etc/wsl.conf"))
  if (!setup.ok) fail(`No se pudo configurar la distribución: ${setup.err}`)
  capture(WSL, ['--terminate', DISTRO])
  fs.rmSync(image, { force: true })
}

// ---------- red ----------
// WSL solo publica sus puertos en localhost; este reenvío los abre al resto de la red, como hacía Docker
function openProxy(port, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer({ allowHalfOpen: true }, (client) => {
      const upstream = net.connect({ port: INTERNAL_PORT, host: '127.0.0.1', allowHalfOpen: true })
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
async function install() {
  config()
  await ensureDistro()
  await runCtl('install')
  fs.mkdirSync(path.join(ROOT, 'cache'), { recursive: true })
  fs.writeFileSync(path.join(ROOT, 'cache', 'installed'), DISTRO)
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
function docker(...args) {
  const result = capture('docker', args)
  if (!result.ok) fail(`Docker ha devuelto un error: ${result.err || result.out}`)
  return result.out
}
const envOf = (container) => Object.fromEntries(container.Config.Env.map((item) => [item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1)]))
const parseVersion = (text) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(text || '')?.slice(1).map(Number)
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

function findContainers() {
  if (!capture('docker', ['info']).ok) fail('Docker no responde. Abre Docker Desktop una última vez para poder copiar los datos.')
  const ids = docker('ps', '-aq').split(/\s+/).filter(Boolean)
  if (!ids.length) fail('No hay contenedores de Docker en este equipo.')
  const all = JSON.parse(docker('inspect', ...ids))
  const pick = (what, variable, test) => {
    const wanted = process.env[variable]
    const found = all.filter((item) => (wanted ? item.Name === `/${wanted}` : test(item)))
    if (found.length !== 1) fail(`${found.length ? 'Hay varios contenedores' : 'No encuentro el contenedor'} de ${what}${found.length ? `: ${found.map((item) => item.Name.slice(1)).join(', ')}` : ''}. Indica su nombre en la variable ${variable}.`)
    return found[0]
  }
  const server = pick('Immich', 'IMMICH_DOCKER_SERVER', (item) => /immich-server/.test(item.Config.Image) && !/microservices/.test(item.Name))
  const project = server.Config.Labels?.['com.docker.compose.project']
  const database = pick('la base de datos de Immich', 'IMMICH_DOCKER_DATABASE', (item) =>
    /immich-app\/postgres|pgvecto-rs|vectorchord|vchord/.test(item.Config.Image) &&
    (!project || item.Config.Labels?.['com.docker.compose.project'] === project))
  return { server, database }
}
function windowsPath(source) { // cómo ve Docker Desktop las carpetas de Windows
  const match = /^\/(?:run\/desktop\/mnt\/host|host_mnt|mnt)\/([a-z])(\/.*)?$/i.exec(source)
  if (match) return `${match[1].toUpperCase()}:${(match[2] || '/').replace(/\//g, '\\')}`
  return /^[A-Za-z]:[\\/]/.test(source) ? source : null
}
function fromServer(server, tool, ...args) {
  return ['run', '--rm', '--network', 'none', '--volumes-from', `${server.Id}:ro`, '--entrypoint', tool, server.Image, ...args]
}
function countDocker(server, folder) {
  const out = docker(...fromServer(server, 'find', folder, '-type', 'f', '-printf', '%s\\n'))
  const sizes = out ? out.split(/\s+/) : []
  return { files: sizes.length, bytes: sizes.reduce((sum, size) => sum + Number(size), 0) }
}
async function copyFolder(server, folder, dest) {
  const source = countDocker(server, folder)
  log(`Copiando ${folder}: ${source.files} archivos, ${human(source.bytes)}`)
  await pipe(['docker', fromServer(server, 'tar', '-C', folder, '-cf', '-', '.')], [WSL, ctl('receive-files', dest)], source.bytes)
  const [files, bytes] = captureCtl('count-files', dest).split(' ').map(Number)
  if (files < source.files || bytes < source.bytes) fail(`Faltan archivos tras la copia: ${files} de ${source.files}. Tus datos de Docker siguen intactos.`)
  log(`Copia comprobada: ${files} archivos, ${human(bytes)}`)
}

async function migrate() {
  requireInstalled()
  const { server, database } = findContainers()
  const serverEnv = envOf(server)
  const dbEnv = envOf(database)
  log(`Immich en Docker: ${server.Name.slice(1)} y ${database.Name.slice(1)}`)

  // 1. comprobaciones, sin tocar nada
  if (serverEnv.DB_URL || serverEnv.DB_URL_FILE) fail('Tu Immich usa DB_URL para la base de datos. Ese caso no está contemplado en esta migración.')
  const oldVersion = parseVersion(serverEnv.IMMICH_SOURCE_REF || server.Config.Labels?.['org.opencontainers.image.version'])
  const newText = captureCtl('version')
  const newVersion = parseVersion(newText)
  if (!oldVersion) fail('No puedo saber qué versión de Immich usas en Docker.')
  if (compare(oldVersion, [1, 133, 0]) < 0) fail(`Tu Immich de Docker es v${oldVersion.join('.')}. Actualízalo antes en Docker (primero a v1.132.3 si es anterior a esa versión, luego a v2.7.5), ábrelo una vez y repite la migración.`)
  if (newVersion && compare(oldVersion, newVersion) > 0) fail(`Tu Immich de Docker (v${oldVersion.join('.')}) es más nuevo que el instalado aquí (${newText}). Pulsa Actualizar antes de migrar.`)
  await runCtl('stop')
  await runCtl('check-empty')

  const mounts = server.Mounts.filter((item) => !/^\/(etc|cache)(\/|$)/.test(item.Destination))
  const legacy = '/usr/src/app/upload'
  const media = serverEnv.IMMICH_MEDIA_LOCATION || (mounts.some((item) => item.Destination === legacy) ? legacy : '/data')
  if (!mounts.some((item) => item.Destination === media)) fail(`El contenedor de Immich no tiene ningún volumen en ${media}.`)
  const external = mounts.filter((item) => item.Destination !== media && item.Destination !== '/data' && !item.Destination.startsWith(`${media}/`))
  const size = countDocker(server, media)
  const free = Number(captureCtl('free-bytes'))
  const windowsFree = process.env.LOCALAPPDATA ? fs.statfsSync(process.env.LOCALAPPDATA) : null
  const available = config().UPLOAD_LOCATION || !windowsFree ? free : Math.min(free, windowsFree.bavail * windowsFree.bsize)
  if (available < size.bytes * 1.1) fail(`Hacen falta ${human(size.bytes * 1.1)} libres y solo hay ${human(available)}.`)

  // 2. base de datos: se detiene el servidor de Docker para que no cambie nada durante la copia
  if (!database.State.Running) docker('start', database.Id)
  const user = dbEnv.POSTGRES_USER || 'postgres'
  const name = dbEnv.POSTGRES_DB || serverEnv.DB_DATABASE_NAME || 'immich'
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) {
    ready = capture('docker', ['exec', database.Id, 'pg_isready', '-U', user, '-d', name]).ok
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!ready) fail('La base de datos de Docker no responde.')
  const extensions = docker('exec', database.Id, 'psql', '-U', user, '-d', name, '-Atc', 'select extname from pg_extension').split(/\s+/)
  if (extensions.includes('vectors')) fail('Tu base de datos aún usa pgvecto.rs. Actualiza Immich en Docker siguiendo https://docs.immich.app/install/upgrading#migrating-to-vectorchord y repite la migración.')
  if (server.State.Running) {
    log('Deteniendo Immich en Docker. Sus datos no se modifican.')
    docker('stop', server.Id)
  }
  log('Copiando la base de datos')
  await pipe(['docker', ['exec', database.Id, 'pg_dump', '--clean', '--if-exists', '--no-owner', '--no-acl', '-U', user, '-d', name]], [WSL, ctl('receive-db')])

  // 3. fotos, vídeos y bibliotecas externas
  await copyFolder(server, media, 'data')
  const libraries = []
  for (const item of external) {
    const windows = item.Type === 'bind' ? windowsPath(item.Source) : null
    const mode = item.RW ? '' : ':ro'
    if (windows) {
      log(`Biblioteca externa ${item.Destination}: se seguirá leyendo de ${windows}`)
      libraries.push(`${windows}=${item.Destination}${mode}`)
    } else {
      const folder = item.Destination.replace(/^\/+/, '').replace(/[^A-Za-z0-9._-]/g, '_')
      await copyFolder(server, item.Destination, folder)
      libraries.push(`/var/lib/immich/external/${folder}=${item.Destination}${mode}`)
    }
  }
  if (libraries.length) setConfig('EXTERNAL_LIBRARIES', libraries.join(';'))

  // 4. restaurar
  await runCtl('import-db')
  const custom = Object.keys(serverEnv).filter((key) => /^(IMMICH_CONFIG_|IMMICH_TRUSTED|IMMICH_TELEMETRY|MACHINE_LEARNING_)/.test(key))
  if (custom.length) log(`Tu Docker tenía ajustes propios; cópialos a config.env si los quieres: ${custom.join(', ')}`)
  log('MIGRACIÓN TERMINADA. Pulsa Iniciar y comprueba tus fotos.')
  log('El Immich de Docker queda parado y con sus datos. No borres sus volúmenes hasta haberlo comprobado todo.')
}

const commands = { install, start, stop, update, migrate, backup: async () => { requireInstalled(); await runCtl('backup') } }
if (require.main === module) {
  const command = commands[process.argv[2]]
  if (!command) {
    console.error(`Uso: node windows/bridge.js ${Object.keys(commands).join('|')}`)
    process.exit(2)
  }
  command().then(() => { if (process.argv[2] !== 'start') log('HECHO') }).catch((error) => {
    console.error(`[immich] ERROR: ${error instanceof UserError ? error.message : error.stack}`)
    process.exit(1)
  })
}
module.exports = { windowsPath, readEnvFile }
