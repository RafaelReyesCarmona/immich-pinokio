// node --test test/launcher.test.js
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const launcher = require('../pinokio.js')
const { windowsPath, parseDistros, supported, parseEnv, answer } = require('../windows/bridge.js')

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
    for (const item of await menu(state)) assert.ok(fs.existsSync(path.join(root, item.href)), item.href)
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
