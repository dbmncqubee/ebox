/**
 * Зв’язок із банківським терміналом (головний процес програми; сторінка сама відкрити з’єднання не може).
 * Два способи — той самий JSON-протокол ПриватБанку (розбір повідомлень — у сторінці, src/lib/terminal):
 *   'tcp' — напряму з терміналом у мережі магазину (Wi-Fi або кабель), порт 2000;
 *   'ws'  — через драйвер банку genericDriverJson на комп’ютері (USB / COM), WebSocket, порт 3000.
 * Лише локальні адреси (цей комп’ютер і приватні мережі) — у зовнішній інтернет звідси не підключитись.
 *
 * openLink({ id, kind, host, port }, emit) → Promise (з’єднано або помилка за 5 с);
 * emit('message', { id, text }) — шматок тексту від термінала; emit('closed', { id, reason }) — з’єднання закрито.
 *
 * scanLan({ port }) → { subnets, hosts } — «Знайти автоматично»: адреси в мережах цього комп’ютера (кожна /24 навколо
 * його IPv4), де відкрито порт термінала. Чи це справді термінал, сторінка перевіряє запитом PingDevice.
 */
const tcp = require('node:net')
const os = require('node:os')

const CONNECT_MS = 5000
const WS_PORT = 3000 // драйвер банку genericDriverJson
const SCAN_PORT = 2000 // «Знайти автоматично» шукає лише порт термінала
const MIN_PORT = 1024
const links = new Map()

/** Цей комп’ютер або приватна мережа (10.x, 172.16–31.x, 192.168.x, 169.254.x). */
function isLocalHost(host) {
  if (host === 'localhost') return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return false
  const [a, b, c, d] = m.slice(1).map(Number)
  if ([a, b, c, d].some((x) => x > 255)) return false
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
}

function check({ id, kind, host, port } = {}) {
  if (typeof id !== 'string' || !id || id.length > 64) throw new Error('Неправильний запит')
  if (kind !== 'tcp' && kind !== 'ws') throw new Error('Невідомий спосіб зв’язку з терміналом')
  if (typeof host !== 'string' || !isLocalHost(host.trim())) throw new Error('Адреса термінала має бути в мережі магазину')
  const p = Number(port)
  // аудит 2026-12-06: сторінка не відкриє довільне з’єднання — драйвер банку лише на цьому комп’ютері й лише порт 3000,
  // термінал у мережі — не службові порти (до 1024: спільні папки, вхід у роутер тощо)
  if (kind === 'ws' && (!['localhost', '127.0.0.1'].includes(host.trim()) || p !== WS_PORT)) throw new Error('Драйвер банку — лише на цьому комп’ютері, порт 3000')
  if (!Number.isInteger(p) || p < MIN_PORT || p > 65535) throw new Error(`Неправильний порт: від ${MIN_PORT} до 65535`)
  // аудит 2026-12-08: термінал у мережі — окремий пристрій; до служб самого комп’ютера (бази, драйвери) сторінка напряму не ходить
  if (kind === 'tcp' && (host.trim() === 'localhost' || /^127\./.test(host.trim()))) throw new Error('Адреса термінала — в мережі магазину, не цей комп’ютер')
  return { id, kind, host: host.trim(), port: p }
}

const tcpReason = (err, host, port) =>
  err.code === 'ECONNREFUSED'
    ? `Термінал ${host}:${port} не приймає з’єднання`
    : err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH' || err.code === 'ETIMEDOUT'
      ? `Термінал ${host} недоступний у мережі`
      : err.code === 'ECONNRESET'
        ? 'Термінал розірвав з’єднання'
        : err.message

function openLink(request, emit) {
  const { id, kind, host, port } = check(request)
  closeLink(id)
  return new Promise((resolve, reject) => {
    let open = false
    let reason = ''
    let drop = () => {}
    const timer = setTimeout(() => {
      if (open) return
      reason = kind === 'ws' ? `Драйвер банку не відповідає (${host}:${port})` : `Немає з’єднання з терміналом ${host}:${port}`
      drop()
    }, CONNECT_MS)
    const connected = () => {
      open = true
      clearTimeout(timer)
      resolve()
    }
    const finish = () => {
      clearTimeout(timer)
      links.delete(id)
      if (open) emit('closed', { id, reason })
      else reject(new Error(reason || `Немає з’єднання з ${host}:${port}`))
    }

    if (kind === 'tcp') {
      const socket = tcp.createConnection({ host, port })
      socket.setEncoding('utf8') // багатобайтові літери не ріжуться між шматками
      socket.setNoDelay(true)
      drop = () => socket.destroy()
      links.set(id, { send: (text) => socket.write(text), close: drop })
      socket.on('connect', connected)
      socket.on('data', (text) => emit('message', { id, text }))
      socket.on('error', (err) => {
        reason = tcpReason(err, host, port)
      })
      socket.on('close', finish)
      return
    }

    if (typeof WebSocket !== 'function') {
      clearTimeout(timer)
      reject(new Error('Ця версія програми не вміє з’єднуватися з драйвером банку'))
      return
    }
    const ws = new WebSocket(`ws://${host}:${port}`)
    drop = () => {
      try {
        ws.close()
      } catch {
        // уже закрито
      }
    }
    links.set(id, { send: (text) => ws.send(text), close: drop })
    ws.addEventListener('open', connected)
    ws.addEventListener('message', async (event) => {
      const data = event.data
      const text =
        typeof data === 'string'
          ? data
          : data instanceof ArrayBuffer
            ? Buffer.from(data).toString('utf8')
            : typeof data?.text === 'function'
              ? await data.text()
              : String(data)
      emit('message', { id, text })
    })
    ws.addEventListener('error', () => {
      reason = open
        ? 'Зв’язок із драйвером банку обірвався'
        : `Драйвер банку не відповідає (${host}:${port}). Перевірте, чи він запущений на комп’ютері з терміналом`
    })
    ws.addEventListener('close', finish)
  })
}

/* ---------- автопошук термінала в мережі ---------- */

const PROBE_MS = 600
const PROBE_PARALLEL = 128
const MAX_SUBNETS = 6
// віртуальні адаптери (Hyper-V, WSL, VirtualBox, VMware, VPN) — у кінець черги: термінала там не буває
const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|VMnet|Loopback|TAP|Tunnel|VPN|ZeroTier|Tailscale|Hamachi/i

/** Мережі цього комп’ютера: префікс /24 кожної приватної IPv4-адреси (без 127.x і 169.254.x). */
function subnetsToScan() {
  const found = []
  const seen = new Set()
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue
      const parts = a.address.split('.').map(Number)
      if (!isLocalHost(a.address) || parts[0] === 127 || parts[0] === 169) continue
      const prefix = parts.slice(0, 3).join('.')
      if (seen.has(prefix)) continue
      seen.add(prefix)
      found.push({ prefix, self: a.address, virtual: VIRTUAL.test(name) })
    }
  }
  return found.sort((x, y) => Number(x.virtual) - Number(y.virtual)).slice(0, MAX_SUBNETS)
}

/** Чи відкрито TCP-порт (з’єднались — одразу закрили, нічого не надсилаючи). */
function probe(host, port) {
  return new Promise((resolve) => {
    const socket = tcp.createConnection({ host, port })
    const done = (ok) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), PROBE_MS)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

let scanning = null

function scanLan({ port } = {}) {
  const p = Number(port)
  if (p !== SCAN_PORT) return Promise.reject(new Error('Неправильний порт'))
  if (scanning) return scanning // друге натискання під час пошуку — той самий пошук
  scanning = (async () => {
    const subnets = subnetsToScan()
    const queue = subnets.flatMap(({ prefix }) => Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`))
    const hosts = []
    let next = 0
    const worker = async () => {
      while (next < queue.length) {
        const host = queue[next++]
        if (await probe(host, p)) hosts.push(host)
      }
    }
    await Promise.all(Array.from({ length: Math.min(PROBE_PARALLEL, queue.length) }, worker))
    const order = (h) => h.split('.').reduce((n, x) => n * 256 + Number(x), 0)
    return { subnets: subnets.map((s) => `${s.prefix}.0/24`), hosts: hosts.sort((a, b) => order(a) - order(b)) }
  })().finally(() => {
    scanning = null
  })
  return scanning
}

function sendLink(id, text) {
  const link = links.get(id)
  if (!link) throw new Error('З’єднання з терміналом закрито')
  link.send(String(text))
}

function closeLink(id) {
  links.get(id)?.close()
}

function closeAll() {
  for (const id of [...links.keys()]) closeLink(id)
}

module.exports = { openLink, sendLink, closeLink, closeAll, isLocalHost, scanLan }
