// node --test test/launcher.test.js
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const launcher = require('../pinokio.js')
const { windowsPath } = require('../windows/bridge.js')

const info = ({ installed = true, running = [], url } = {}) => ({
  exists: () => installed, running: (file) => running.includes(file), local: () => ({ url }),
})
const menu = (state) => launcher.menu({ platform: 'win32' }, info(state))
const main = async (state) => (await menu(state)).find((item) => item.default)

test('el menú ofrece la acción correcta en cada estado', async () => {
  assert.equal((await main({ installed: false })).href, 'install.js')
  assert.equal((await main()).href, 'start.js')
  assert.equal((await main({ running: ['migrate.js'] })).href, 'migrate.js')
  assert.equal((await main({ running: ['start.js'] })).text, 'Terminal')
  assert.equal((await main({ running: ['start.js'], url: 'http://localhost:2283' })).href, 'http://localhost:2283')
})
test('todos los scripts del menú existen', async () => {
  for (const state of [{ installed: false }, {}, { running: ['start.js'] }]) {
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
