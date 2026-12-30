// Compara la velocidad y la memoria del Immich de Docker y de este, por turnos. Nunca los tiene abiertos a la vez.
// Lo abre medir.js en una ventana propia: el terminal de Pinokio puede mostrar en su pestaña lo que se escribe en él.
'use strict'
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const readline = require('readline')
const { Writable } = require('stream')
const bridge = require('./bridge.js')

const { log, fail, wait } = bridge
const setting = (name, value) => Number(process.env[name]) || value
const ROUNDS = setting('IMMICH_MEDIR_RONDAS', 3)
const SETTLE = setting('IMMICH_MEDIR_REPOSO', 20) // segundos de espera antes de mirar la memoria en reposo
const THUMBNAILS = 200
const THUMBNAIL_PASSES = 5
const PARALLEL = 6 // conexiones que abre un navegador a la vez
const SEARCHES = 20
const QUERY = 'playa'
const LOG_FILE = path.join(bridge.CACHE, 'medicion-arranque.log')

// ---------- cálculos ----------
function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const number = (value, digits) => value.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const seconds = (value) => (value < 1 ? `${number(value * 1000, 0)} ms` : `${number(value, value < 10 ? 2 : 1)} s`)
const memory = (kib) => (kib < 1048576 ? `${number(kib / 1024, 0)} MB` : `${number(kib / 1048576, 2)} GB`)
function difference(before, after) {
  // con pocas rondas, solo se afirma una diferencia si los resultados de uno y otro no se solapan
  if (Math.max(...after) >= Math.min(...before) && Math.max(...before) >= Math.min(...after)) return 'sin diferencia clara'
  const change = (median(after) / median(before) - 1) * 100
  return `${number(Math.abs(change), 0)} % ${change < 0 ? 'menos' : 'más'}`
}
function cell(values, format) {
  return `${format(median(values))} (${format(Math.min(...values))} – ${format(Math.max(...values))})`
}
const ROWS = [
  ['start', 'Arranque hasta que responde la web', seconds],
  ['thumbnails', `Cargar ${THUMBNAILS} miniaturas`, seconds],
  ['firstSearch', 'Primera búsqueda tras arrancar', seconds],
  ['search', 'La misma búsqueda, repetida', seconds],
  ['idle', 'Memoria en reposo', memory],
  ['used', 'Memoria después de usarlo', memory],
]
function table(result) {
  const { docker, wsl, thumbnails = THUMBNAILS } = result
  const lines = [
    `| | Docker (Immich ${docker.version}, PostgreSQL ${docker.postgres}) | Sin Docker (Immich ${wsl.version}, PostgreSQL ${wsl.postgres}) | Sin Docker frente a Docker |`,
    '| --- | --- | --- | --- |',
  ]
  for (const [key, title, format] of ROWS) {
    const before = docker.samples[key]
    const after = wsl.samples[key]
    if (!before?.length || !after?.length) continue
    lines.push(`| ${title.replace(String(THUMBNAILS), String(thumbnails))} | ${cell(before, format)} | ${cell(after, format)} | ${difference(before, after)} |`)
  }
  return lines.join('\n')
}
function report(result) {
  const { docker, wsl } = result
  return `${table(result)}

Medido el ${result.date} en ${result.machine}. Mediana de ${result.rounds} rondas, alternando el orden; entre paréntesis, la ronda más baja y la más alta. «Sin diferencia clara» significa que los resultados de los dos se solapan.

- **Las versiones de Immich y PostgreSQL son distintas**, así que la diferencia no se debe solo a quitar Docker.
- Biblioteca: ${docker.assets} fotos y vídeos en Docker y ${wsl.assets} sin Docker. Reconocimiento: ${docker.device} en Docker y ${wsl.device} sin Docker.
- Búsqueda preparada al arrancar: ${docker.preload ? 'sí' : 'no'} en Docker y ${wsl.preload ? 'sí' : 'no'} sin Docker.
- El arranque se mide con Docker Desktop y WSL ya abiertos. No incluye lo que tarda en abrirse Docker Desktop.
- Miniaturas y búsqueda repetida se miden tras una pasada previa, con los datos ya en memoria.
- La memoria suma los procesos de Immich. No incluye Docker Desktop ni la ventana de Pinokio.
`
}
// Immich hace a medianoche sus tareas de limpieza y a las 2:00 su copia de la base de datos: el antiguo no debe estar abierto entonces
function riskyTime(date, timeZone) {
  let parts
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  } catch { return riskyTime(date, 'UTC') }
  const value = (type) => Number(parts.find((item) => item.type === type).value)
  const minute = value('hour') * 60 + value('minute')
  return [0, 120].some((task) => (minute - task + 40 + 1440) % 1440 <= 50) // de 40 minutos antes a 10 después
}

// ---------- API de Immich ----------
async function ping(base) {
  try {
    const response = await fetch(`${base}/api/server/ping`, { signal: AbortSignal.timeout(3000) })
    return response.ok && (await response.json()).res === 'pong'
  } catch { return false }
}
// lanza una consulta cada 200 ms sin esperar a la anterior: una que se quede colgada no retrasa la medida
async function untilReady(base, alive) {
  let ready = 0
  const end = performance.now() + 600000
  while (!ready) {
    if (performance.now() > end) fail('Immich no ha respondido en 10 minutos.')
    alive?.()
    ping(base).then((ok) => { if (ok && !ready) ready = performance.now() })
    for (let i = 0; i < 20 && !ready; i++) await wait(10)
  }
  return ready
}
async function api(session, method, route, body) {
  const response = await fetch(`${session.base}/api${route}`, {
    method,
    headers: { ...(session.token && { authorization: `Bearer ${session.token}` }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  })
  const data = Buffer.from(await response.arrayBuffer())
  if (!response.ok) throw Object.assign(new Error(`${method} ${route}: HTTP ${response.status}`), { status: response.status })
  return data
}
const json = async (...args) => JSON.parse((await api(...args)).toString() || 'null')
async function login(system, account) {
  const session = { base: system.base }
  try {
    session.token = (await json(session, 'POST', '/auth/login', account)).accessToken
  } catch (error) {
    if (error.status === 401) fail(`${system.name} no acepta ese correo y contraseña. Tienen que valer en los dos Immich.`)
    throw error
  }
  return session
}
async function timed(action) {
  const begin = performance.now()
  await action()
  return (performance.now() - begin) / 1000
}
async function loadThumbnails(session, ids) {
  const sizes = {}
  const queue = [...ids]
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        sizes[id] = (await api(session, 'GET', `/assets/${id}/thumbnail?size=thumbnail`)).length
      } catch (error) {
        if (!error.status) throw error
        sizes[id] = null
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  return sizes
}
const search = (session) => json(session, 'POST', '/search/smart', { query: QUERY, size: 100 })
async function firstSearch(session) { // el reconocimiento puede tardar en estar disponible; solo cuenta la búsqueda que funciona
  const end = performance.now() + 180000
  for (;;) {
    try { return await timed(() => search(session)) } catch (error) {
      if (performance.now() > end) return null
      await wait(2000)
    }
  }
}

// ---------- los dos Immich ----------
// PSS: la memoria que comparten varios procesos se cuenta una sola vez. Se mide igual en los dos
const PSS = 'for d in /proc/[0-9]*; do [ "$d" = "/proc/$$" ] || while read -r k v u; do case $k in Pss:|SwapPss:) echo "$v";; esac; done <"$d/smaps_rollup"; done 2>/dev/null; true'
function dockerSystem(plan) {
  const { server, database } = plan
  const labels = (item) => item.Config.Labels?.['com.docker.compose.project']
  const all = JSON.parse(bridge.docker('inspect', ...bridge.docker('ps', '-aq').split(/\s+/)))
  const redis = all.find((item) => /redis|valkey/.test(item.Config.Image) && labels(item) === labels(server))
  if (!redis) fail('No encuentro el contenedor de Redis o Valkey de tu Immich de Docker.')
  const support = [redis, database, plan.ml].filter(Boolean)
  const wasRunning = support.filter((item) => item.State.Running).map((item) => item.Id)
  const stop = () => bridge.capture('docker', ['stop', server.Id, ...support.map((item) => item.Id)])
  return {
    name: 'Immich de Docker',
    base: `http://127.0.0.1:${plan.port}`,
    device: { openvino: 'OpenVINO', cuda: 'CUDA' }[plan.device] || (plan.ml ? 'procesador' : 'desactivado'),
    preload: Boolean(plan.ml && bridge.envOf(plan.ml).MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL),
    samples: {},
    prepare() {},
    async start() {
      const begin = performance.now()
      bridge.docker('start', ...support.map((item) => item.Id))
      // igual que hace este lanzador: el servidor arranca cuando la base de datos ya responde
      while (!bridge.capture('docker', ['exec', database.Id, 'pg_isready', '-q', '-U', plan.dbUser, '-d', plan.dbName]).ok) {
        if (performance.now() - begin > 120000) fail('La base de datos de Docker no responde.')
        await wait(100)
      }
      this.postgres ||= bridge.psql(plan, 'show server_version').out.split(' ')[0]
      bridge.docker('start', server.Id)
      return (await untilReady(this.base) - begin) / 1000
    },
    memory() {
      const each = [server, ...support].map((item) => bridge.docker('exec', '--privileged', '-u', '0', item.Id, 'sh', '-c', PSS))
      return each.join('\n').split(/\s+/).reduce((sum, value) => sum + Number(value), 0)
    },
    async stop() {
      const result = stop()
      if (!result.ok) fail(`No he podido detener el Immich de Docker: ${result.err}. Ejecuta docker stop ${server.Name.slice(1)} antes de abrir el otro.`)
    },
    emergency: stop,
    restore() { // el servidor se queda parado; lo demás, como estaba
      if (wasRunning.length) bridge.capture('docker', ['start', ...wasRunning])
    },
  }
}
function wslSystem() {
  const cfg = bridge.config()
  const script = path.join(__dirname, 'bridge.js')
  let child
  let exited
  return {
    name: 'Immich sin Docker',
    base: `http://127.0.0.1:${bridge.publicPort()}`,
    device: { openvino: 'OpenVINO', cuda: 'CUDA', off: 'desactivado', auto: 'automático' }[cfg.ML_DEVICE] || 'procesador',
    postgres: cfg.POSTGRES_TAG.split('-')[0],
    samples: {},
    prepare() { bridge.captureCtl('version') }, // despierta la distribución, igual que Docker ya está abierto
    async start() {
      const file = fs.openSync(LOG_FILE, 'w')
      const begin = performance.now()
      let running = true
      child = spawn(process.execPath, [script, 'start'], { stdio: ['ignore', file, file], windowsHide: true })
      exited = new Promise((resolve) => { child.on('error', resolve); child.on('close', resolve) }).then(() => { running = false })
      fs.closeSync(file)
      const ready = await untilReady(this.base, () => {
        if (!running) fail(`El Immich sin Docker no ha arrancado. El motivo está en ${LOG_FILE}`)
      })
      this.preload = fs.readFileSync(LOG_FILE, 'utf8').includes('Preparando la búsqueda al arrancar')
      return (ready - begin) / 1000
    },
    memory: () => Number(bridge.captureCtl('memory')),
    async stop() {
      const result = bridge.capture(process.execPath, [script, 'stop'])
      if (!result.ok) fail(`No he podido detener el Immich sin Docker: ${result.err}`)
      await exited
    },
    emergency() { bridge.capture(process.execPath, [script, 'stop']) },
    restore() {},
  }
}

// ---------- preguntas ----------
async function ask() {
  let hidden = false
  const output = new Writable({ write(chunk, _encoding, callback) { if (!hidden) process.stdout.write(chunk); callback() } })
  const reader = readline.createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) })
  const cancelled = new Promise((resolve) => reader.on('SIGINT', () => { reader.close(); resolve({ done: true }) }))
  const lines = reader[Symbol.asyncIterator]()
  const question = async (text, secret) => {
    process.stdout.write(text)
    hidden = secret
    const { value, done } = await Promise.race([lines.next(), cancelled])
    hidden = false
    if (secret) process.stdout.write('\n')
    if (done) fail('Cancelado. No se ha cambiado nada.')
    return value
  }
  try {
    const answer = await question('Escribe SI para empezar: ', false)
    if (!/^s[ií]$/i.test(answer.trim())) fail('Cancelado. No se ha cambiado nada.')
    console.log('\nTu usuario de Immich, el mismo en los dos. No se guarda; solo se usa para medir.')
    return { email: (await question('Correo: ', false)).trim(), password: await question('Contraseña (no se ve al escribirla): ', true) }
  } finally { reader.close() }
}

// ---------- medición ----------
async function measure() {
  const plan = bridge.examine('')
  if (plan.status === 'docker-cerrado' || plan.status === 'sin-docker') fail('Docker no responde. Abre Docker Desktop y vuelve a intentarlo.')
  if (plan.status !== 'ok') fail('No encuentro tu Immich de Docker, así que no hay con qué comparar.')
  if (!plan.database || !plan.port) fail('Al Immich de Docker le falta la base de datos o un puerto publicado.')
  if (plan.server.State.Running) fail(`El Immich de Docker está abierto. Detenlo antes: docker stop ${plan.server.Name.slice(1)}`)
  if (bridge.captureStatus() === 'running') fail('Immich está abierto. Pulsa Detener en Pinokio y vuelve a intentarlo.')
  const zone = plan.serverEnv.TZ || 'UTC'
  if (riskyTime(new Date(), zone)) fail('A esta hora el Immich de Docker haría sus tareas nocturnas sobre tus fotos. Vuelve a intentarlo dentro de una hora.')

  console.log(`
Voy a abrir y cerrar por turnos tu Immich de Docker y el nuevo, ${ROUNDS + 1} veces cada uno. Tarda unos minutos.

  - No uses Immich ni abras Pinokio > Iniciar hasta que termine.
  - IMPORTANTE: cierra la aplicación de Immich del móvil o quítale el wifi. Si sube fotos mientras
    está abierto el de Docker, irán a la base de datos antigua y no las verás en el nuevo.
  - Cierra los programas pesados: afectan a las medidas.
`)
  const account = await ask()
  const docker = dockerSystem(plan)
  const wsl = wslSystem()
  let open = null
  const interrupted = () => {
    console.log('\n[immich] Interrumpido. Cerrando Immich...')
    open?.emergency()
    docker.restore()
    process.exit(130)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try { process.on(signal, interrupted) } catch { /* señal no disponible en este sistema */ }
  }
  // abre uno, hace algo con él y lo cierra siempre antes de seguir
  const turn = async (system, action) => {
    system.prepare()
    open = system
    try {
      const started = await system.start()
      const idle = async () => { await wait(SETTLE * 1000); return system.memory() }
      await action(started, idle)
    } finally {
      await system.stop()
      open = null
    }
  }
  const visit = async (system, action) => {
    const session = await login(system, account)
    try {
      const total = (await json(session, 'GET', '/assets/statistics')).total
      system.assets ??= total
      if (system === docker && total !== system.assets) fail(`Ha cambiado el número de fotos del Immich de Docker (de ${system.assets} a ${total}). ¿Las está subiendo el móvil? Compruébalo antes de repetir la medida.`)
      await action(session)
      if (system === docker) {
        const after = (await json(session, 'GET', '/assets/statistics')).total
        if (after !== total) fail(`Se han añadido o quitado fotos en el Immich de Docker durante la medida (de ${total} a ${after}). ¿Las está subiendo el móvil?`)
      }
    } finally { await api(session, 'POST', '/auth/logout').catch(() => {}) }
  }

  let ids = []
  let sizes
  let searchable = true
  const prepare = async (system) => {
    log(`Preparación: ${system.name}`)
    await turn(system, () => visit(system, async (session) => {
      const { major, minor, patch } = await json(session, 'GET', '/server/version')
      system.version = `${major}.${minor}.${patch}`
      if (system === docker) ids = (await json(session, 'POST', '/search/metadata', { size: THUMBNAILS * 2 })).assets.items.map((item) => item.id)
      const found = await loadThumbnails(session, ids)
      // solo miniaturas que existen y pesan lo mismo en los dos: así hacen el mismo trabajo
      ids = ids.filter((id) => found[id] && (!sizes || found[id] === sizes[id]))
      sizes = found
      if (searchable && (await firstSearch(session)) === null) {
        searchable = false
        log(`La búsqueda inteligente no funciona en ${system.name}: no se medirá.`)
      }
    }))
  }
  const round = async (system) => {
    const keep = (key, value) => (system.samples[key] ||= []).push(value)
    await turn(system, async (started, idle) => {
      keep('start', started)
      keep('idle', await idle())
      await visit(system, async (session) => {
        if (searchable) {
          const first = await firstSearch(session)
          if (first === null) fail(`La búsqueda ha dejado de funcionar en ${system.name}.`)
          keep('firstSearch', first)
          await search(session)
          const times = []
          for (let i = 0; i < SEARCHES; i++) times.push(await timed(() => search(session)))
          keep('search', median(times))
        }
        await loadThumbnails(session, ids)
        const times = []
        for (let i = 0; i < THUMBNAIL_PASSES; i++) {
          let loaded
          times.push(await timed(async () => { loaded = await loadThumbnails(session, ids) }))
          if (ids.some((id) => !loaded[id])) fail(`${system.name} no ha devuelto todas las miniaturas.`)
        }
        keep('thumbnails', median(times))
      })
      keep('used', system.memory())
      log(`  arranque ${seconds(started)}, miniaturas ${seconds(system.samples.thumbnails.at(-1))}${searchable ? `, búsqueda ${seconds(system.samples.search.at(-1))}` : ''}, memoria en reposo ${memory(system.samples.idle.at(-1))}`)
    })
  }

  try {
    // todos los contenedores parados: no deben gastar memoria mientras se mide el otro
    await docker.stop()
    await prepare(docker)
    await prepare(wsl)
    ids = ids.slice(0, THUMBNAILS)
    if (ids.length < 20) fail(`Solo hay ${ids.length} miniaturas iguales en los dos Immich; no bastan para comparar.`)
    for (let i = 0; i < ROUNDS; i++) {
      // se alterna el orden para que ninguno se beneficie siempre de ir segundo
      for (const system of i % 2 ? [wsl, docker] : [docker, wsl]) {
        if (system === docker && riskyTime(new Date(), zone)) fail('Se ha hecho la hora de las tareas nocturnas de Immich. Repite la medida más tarde.')
        log(`Ronda ${i + 1} de ${ROUNDS}: ${system.name}`)
        await round(system)
      }
    }
  } finally { docker.restore() }

  const pick = ({ version, postgres, device, preload, assets, samples }) => ({ version, postgres, device, preload, assets, samples })
  const result = {
    date: new Date().toLocaleDateString('es-ES'),
    machine: `${os.cpus()[0]?.model.trim() || 'procesador desconocido'}, ${Math.round(os.totalmem() / 2 ** 30)} GB de RAM`,
    rounds: ROUNDS, thumbnails: ids.length, docker: pick(docker), wsl: pick(wsl),
  }
  bridge.writeCache('medicion.json', result)
  bridge.writeCache('medicion.md', report(result))
  console.log(`\n${report(result)}`)
  log(`Guardado en ${path.join(bridge.CACHE, 'medicion.md')}`)
  log('Los dos Immich han quedado cerrados. Pulsa Iniciar en Pinokio para volver a usar el tuyo.')
}

module.exports = { measure, median, difference, table, riskyTime }
