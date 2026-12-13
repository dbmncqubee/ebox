/**
 * Оплата з телефона на термінал каси (server/terminals.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті, свій server.js, через HTTP.
 * Railway, справжня база й термінали не зачіпаються. Запуск: node scripts/terminal-selftest-local.mjs
 * Перевіряє: телефони каси (QR-код лише з програми на комп’ютері каси, один раз, 2 хв, права, «Відключити»), пошук лише
 * терміналів підключених кас (адреса в інтернеті не важить), права, одна операція — одне списання (повтор, двічі взяти,
 * запізно взяти, скасувати, зайнятий термінал), результат, чужі люди.
 * Спершу — «Знайти автоматично» (src/lib/terminal.js findTerminals) на несправжньому мосту програми: термінал, що спить,
 * знаходиться з першого натискання (два обходи, повторний PingDevice); термінал змінив адресу — знаходимо за TID, інший TID суму не отримує.
 */
import { seedMembers } from './selftest-members.mjs'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55451
const PORT = 8217
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
const url = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}
/* ---------- «Знайти автоматично»: термінал, що спить, — з першого натискання ---------- */
{
  const NUL = String.fromCharCode(0)
  /** Несправжній міст програми: scans — що бачить кожен обхід; answer(host, спроба) → 'ok' | 'drop' (закрив без відповіді) | 'refuse'. */
  const fakeBridge = (scans, answer) => {
    const messages = new Set()
    const closes = new Set()
    const links = new Map()
    const calls = { scan: 0, open: [] }
    return {
      calls,
      bridge: {
        scan: async () => ({ subnets: ['192.168.7.0/24'], hosts: scans[Math.min(calls.scan++, scans.length - 1)] }),
        open: async ({ id, host }) => {
          calls.open.push(host)
          const mode = answer(host, calls.open.filter((h) => h === host).length)
          if (mode === 'refuse') throw new Error('Немає з’єднання')
          links.set(id, mode)
        },
        send: async (id) => {
          const mode = links.get(id)
          setTimeout(() => {
            if (mode === 'ok') messages.forEach((fn) => fn({ id, text: JSON.stringify({ method: 'PingDevice', step: 0, params: {} }) + NUL }))
            else closes.forEach((fn) => fn({ id, reason: 'Термінал розірвав з’єднання' }))
          }, 5)
        },
        close: async () => {},
        onMessage: (fn) => (messages.add(fn), () => messages.delete(fn)),
        onClosed: (fn) => (closes.add(fn), () => closes.delete(fn)),
      },
    }
  }
  const T = '192.168.7.20'
  const run = async (scans, answer, taken) => {
    const fake = fakeBridge(scans, (host, n) => (host === 'localhost' ? 'refuse' : answer(host, n)))
    globalThis.window = { ebox: { desktop: {}, terminal: fake.bridge } }
    const { findTerminals } = await import('../src/lib/terminal.js')
    const result = await findTerminals(taken ? { taken } : {})
    return { result, calls: fake.calls, pings: fake.calls.open.filter((h) => h === T).length }
  }
  let r = await run([[], [T]], () => 'ok')
  check('пошук: термінал спав (перший обхід його не бачить) — знайдено з першого натискання', r.result.found.length === 1 && r.result.found[0].terminal.host === T && r.calls.scan === 2, r)
  r = await run([[T], [T]], (_h, n) => (n === 1 ? 'drop' : 'ok'))
  check('пошук: порт відкритий, на перший PingDevice не відповів — питаємо ще раз', r.result.found.length === 1 && r.pings === 2, r)
  r = await run([[T], [T]], () => 'ok')
  check('пошук: термінал не спить — один PingDevice, один рядок', r.result.found.length === 1 && r.pings === 1, r)
  r = await run([[], []], () => 'ok')
  check('пошук: термінала немає — «не знайдено», мережу названо', r.result.found.length === 0 && r.calls.scan === 2 && r.result.subnets[0] === '192.168.7.0/24', r)
  r = await run([[T], [T]], () => 'ok', new Map([[T, 'Каса 1']]))
  check('пошук: уже доданий термінал не пінгуємо, лише позначаємо', r.result.found.length === 1 && r.result.found[0].takenBy === 'Каса 1' && r.pings === 0, r)
  r = await run([[T, '192.168.7.30'], [T, '192.168.7.30']], (host) => (host === T ? 'ok' : 'drop'))
  check('пошук: чужий пристрій з відкритим портом у список не потрапляє', r.result.found.length === 1 && r.result.found[0].terminal.host === T, r)
  // «Перевірити зв’язок» повертає відповідь термінала: TID, якщо він його називає, і відповідь цілком
  {
    const reply = (params) => {
      const fake = fakeBridge([[T]], () => 'ok')
      fake.bridge.send = async (id) => setTimeout(() => fake.bridge._msg?.({ id, text: JSON.stringify({ method: 'PingDevice', step: 0, params, error: false }) + NUL }), 5)
      fake.bridge.onMessage = (fn) => ((fake.bridge._msg = fn), () => {})
      globalThis.window = { ebox: { desktop: {}, terminal: fake.bridge } }
      return import('../src/lib/terminal.js').then(({ pingTerminal }) => pingTerminal({ connection: 'network', host: T, port: 2000 }))
    }
    let p = await reply({ terminalId: 'S1A23456', code: '00' })
    check('зв’язок: термінал назвав TID — бачимо його', p.terminalId === 'S1A23456' && p.raw.includes('"code":"00"'), p)
    p = await reply({})
    check('зв’язок: TID не назвав — відповідь цілком для перевірки', p.terminalId === '' && p.raw.includes('"params":{}'), p)
  }
  // термінал змінив адресу (власник 2026-12-09: дві мережі Wi-Fi, IP термінала змінюється) — впізнаємо за TID
  {
    /** Мережа: host → { tid, pingTid } (термінал) або нічого (адреса не відповідає). sent — що отримала кожна адреса. */
    const lan = (terminals) => {
      const messages = new Set()
      const links = new Map()
      const sent = []
      return {
        sent,
        bridge: {
          open: async ({ id, host }) => {
            if (!terminals[host]) throw new Error('Немає з’єднання')
            links.set(id, host)
          },
          send: async (id, text) => {
            const host = links.get(id)
            const t = terminals[host]
            const req = JSON.parse(text.replace(NUL, ''))
            sent.push(`${host} ${req.method}`)
            const params =
              req.method === 'PingDevice' ? (t.pingTid ? { terminalId: t.tid } : {}) : t.reply ?? { terminalId: t.tid, responseCode: '0000', rrn: '77' }
            setTimeout(() => messages.forEach((fn) => fn({ id, text: JSON.stringify({ method: req.method, step: 0, params, error: false }) + NUL })), 5)
          },
          close: async () => {},
          onMessage: (fn) => (messages.add(fn), () => messages.delete(fn)),
          onClosed: () => () => {},
        },
      }
    }
    const OLD = '192.168.0.50'
    const NEW = '192.168.1.23'
    const pay = async (terminals, saved, relocateTo) => {
      const net = lan(terminals)
      globalThis.window = { ebox: { desktop: {}, terminal: net.bridge } }
      const mod = await import('../src/lib/terminal.js')
      const learned = []
      const stages = []
      mod.setTerminalHooks({
        relocate: async (t) => (relocateTo ? { ...t, host: relocateTo } : null),
        learn: (t, info) => learned.push({ host: t.host, ...info }),
      })
      const result = await mod
        .runTerminal({ id: 't1', connection: 'network', port: 2000, host: OLD, ...saved }, 'purchase', { amount: 10, onStage: (s) => stages.push(s) })
        .done.then((card) => ({ card }), (error) => ({ error }))
      mod.setTerminalHooks({})
      return { ...result, sent: net.sent, learned, stages }
    }
    let r = await pay({ [NEW]: { tid: 'S1A23456' } }, {}, NEW)
    check('нова адреса: за старою нічого — знайшли й оплатили там', r.card?.rrn === '77' && r.sent.join() === `${NEW} Purchase` && r.stages.includes('relocating'), r)
    check('нова адреса: TID з оплати запам’ятовано', r.learned[0]?.host === NEW && r.learned[0]?.tid === 'S1A23456', r.learned)
    r = await pay({ [OLD]: { tid: 'S9OTHER1', pingTid: true }, [NEW]: { tid: 'S1A23456', pingTid: true } }, { tid: 'S1A23456', pingTid: true }, NEW)
    check('інший TID за старою адресою — суму туди НЕ надіслано, оплата на нашому', r.card?.rrn === '77' && !r.sent.includes(`${OLD} Purchase`) && r.sent.includes(`${NEW} Purchase`), r.sent)
    r = await pay({ [OLD]: { tid: 'S1A23456', pingTid: true } }, { tid: 'S1A23456', pingTid: true }, null)
    check('свій TID — перевірили й оплатили без пошуку', r.card?.rrn === '77' && r.sent.join() === `${OLD} PingDevice,${OLD} Purchase` && !r.stages.includes('relocating'), r)
    r = await pay({}, { tid: 'S1A23456' }, null)
    check('не знайшли — «не відповідає», суми на терміналі не було', r.error?.code === 'unavailable' && !r.error.midway && r.sent.length === 0, r)
    const { movedTerminalIn } = await import('../src/lib/terminal.js')
    const at = (host, terminalId, takenBy) => ({ terminal: { connection: 'network', host, port: 2000 }, ...(terminalId ? { terminalId } : {}), ...(takenBy ? { takenBy } : {}) })
    let m = movedTerminalIn({ tid: 'A1111111' }, [at('1.2.3.4', 'B2222222'), at('1.2.3.5', 'A1111111')])
    check('вибір: кілька терміналів — наш за TID', m?.terminal.host === '1.2.3.5', m)
    m = movedTerminalIn({}, [at('1.2.3.4'), at('1.2.3.5', '', 'Каса 2')])
    check('вибір: TID невідомий, вільний один — він', m?.terminal.host === '1.2.3.4', m)
    m = movedTerminalIn({}, [at('1.2.3.4'), at('1.2.3.5')])
    check('вибір: TID невідомий, вільних два — не вгадуємо', m === null, m)
    m = movedTerminalIn({ tid: 'A1111111' }, [at('1.2.3.4', 'B2222222')])
    check('вибір: єдиний знайдений з іншим TID — не наш', m === null, m)
    // аудит безпеки 2026-12-09: «оплачено» лише з явним доказом, сума — та сама
    const { approved, otherAmount } = await import('../src/lib/terminal.js')
    const ok = (params, error = false) => approved({ method: 'Purchase', params, error })
    check('порожня відповідь — не оплата', !ok(undefined) && !ok({}) && !ok({ terminalId: 'S1A23456' }))
    check('код 0000 без RRN і коду авторизації — не оплата', !ok({ responseCode: '0000' }))
    check('код 0000 з RRN — оплата; 00 з кодом авторизації — оплата', ok({ responseCode: '0000', rrn: '1' }) && ok({ responseCode: '00', approvalCode: 'A1' }))
    check('без коду — лише RRN і код авторизації разом', !ok({ rrn: '1' }) && ok({ rrn: '1', approvalCode: 'A1' }))
    check('помилка чи інший код — не оплата', !ok({ responseCode: '0000', rrn: '1' }, true) && !ok({ responseCode: '0051', rrn: '1' }))
    check('сума: та сама (і «10,00») — так; інша — ні; без суми — не перевіряємо', !otherAmount({ amount: '10.00' }, 10) && !otherAmount({ amount: '10,00' }, 10) && otherAmount({ amount: '1.00' }, 10) && !otherAmount({}, 10))
    r = await pay({ [OLD]: { tid: 'S1A23456', reply: { terminalId: 'S1A23456' } } }, {}, null)
    check('підробка «оплачено» без коду й RRN — відмова', r.error?.code === 'declined' && !r.card, r)
    r = await pay({ [OLD]: { tid: 'S1A23456', reply: { terminalId: 'S1A23456', responseCode: '0000', rrn: '77', amount: '1.00' } } }, {}, null)
    check('термінал назвав іншу суму — не оплата, «перевірте чек термінала»', r.error?.code === 'unavailable' && r.error.midway && !r.card, r)
  }
  delete globalThis.window
}

const base = `http://localhost:${PORT}`
const apiRaw = async (path, { token, body, ip = '10.0.0.1' } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.json?.needCode || !r.json.devCode) return r
  return apiRaw('/api/auth/verify', { ...opts, token: undefined, body: { ticket: r.json.ticket, code: r.json.devCode, device: opts.body?.device } })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Комп’ютер каси: «живий» канал із host; events — отримані події terminal. */
async function host(token, ip) {
  const hostId = randomUUID()
  const { json } = await api('/api/sync/events-ticket', { token, body: {}, ip })
  const controller = new AbortController()
  const events = []
  const res = await fetch(`${base}/api/sync/events?ticket=${json.ticket}&host=${hostId}`, { signal: controller.signal, headers: { 'X-Forwarded-For': ip } })
  ;(async () => {
    let buffer = ''
    for await (const chunk of res.body) {
      buffer += Buffer.from(chunk).toString()
      const parts = buffer.split('\n\n')
      buffer = parts.pop()
      for (const part of parts) {
        if (!part.includes('event: terminal')) continue
        events.push(JSON.parse(part.split('\n').find((l) => l.startsWith('data: ')).slice(6)))
      }
    }
  })().catch(() => {})
  await sleep(300)
  const call = (path, body, by = token) => api(path, { token: by, ip, body: { hostId, ...body } })
  return { hostId, events, call, last: (type) => events.filter((e) => e.type === type).at(-1), close: () => controller.abort() }
}

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await sleep(250)
  }
  const reg = async (name) => (await api('/api/auth/register', { body: { lastName: name, firstName: 'Тест', email: `${randomUUID()}@t.test`, password: 'Passw0rd!' } })).json
  const owner = await reg('Власник')
  const seller = await reg('Продавець')
  const viewer = await reg('Глядач')
  const stranger = await reg('Сторонній')
  const net = randomUUID()
  const term = (n) => ({ connection: 'network', host: `192.168.1.${n}`, port: 2000 })
  // термінал прив’язують до каси магазину на комп’ютері, до якого його під’єднано (src/lib/kasy-core.js, рішення власника 2026-12-02)
  const bound = (terminal, n) => ({ deviceId: 'pc-1', deviceName: 'ПК', terminalId: `t${n}`, ...terminal })
  const kasa = (id, storeId, name, terminal = null) => ({ id, storeId, name, cashierId: null, prroId: null, ...(terminal ? { terminal } : {}) })
  const network = {
    id: net,
    ownerId: owner.user.id,
    memberIds: [seller.user.id, viewer.user.id],
    memberPermissions: {
      [seller.user.id]: { v: 2, network: {}, locations: { s1: { sell: true } } },
      [viewer.user.id]: { v: 2, network: {}, locations: { s1: { productsView: true } } },
    },
    name: 'Мережа',
    stores: [{ id: 's1', name: 'Центр' }, { id: 's2', name: 'Захід' }],
    warehouses: [],
    cashRegisters: [
      kasa('r1', 's1', 'Каса 1', bound(term(10), 10)),
      kasa('r2', 's1', 'Каса 2', bound(term(11), 11)),
      kasa('r0', 's1', 'Без термінала'),
      kasa('r3', 's2', 'Каса 3', bound(term(12), 12)),
      kasa('r4', 's2', 'Каса USB', bound({ connection: 'usb', port: 3000 }, 4)),
    ],
  }
  await api('/api/sync/push', { token: owner.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: net, data: network }] } })
  await seedMembers(db, net, network)
  const find = { networkId: net, storeId: 's1' }
  const LAN = '91.10.10.10'

  // --- пошук ---
  let r = await api('/api/terminal/find', { token: seller.token, body: find, ip: LAN })
  check('комп’ютерів немає — hosts 0', r.status === 200 && r.json.configured && r.json.hosts === 0, r)
  const pc = await host(owner.token, LAN)

  // --- телефони каси: QR-код на комп’ютері каси (server/terminal-phones.js) ---
  r = await api('/api/terminal/find', { token: seller.token, body: find, ip: LAN })
  check('телефон ще не підключено — paired порожньо, комп’ютери не питаємо', r.status === 200 && r.json.configured && r.json.paired.length === 0 && r.json.hosts === 0, r)
  r = await api('/api/terminal/pair/code', { token: owner.token, body: { networkId: net, kasaId: 'r1', hostId: randomUUID() } })
  check('код — лише з програми на комп’ютері каси (не з сайту / телефона)', r.status === 403 && r.json.code === 'NOT_HOST', r)
  r = await pc.call('/api/terminal/pair/code', { networkId: net, kasaId: 'r1' }, viewer.token)
  check('без правила «Продавати» код не взяти', r.status === 403, r)
  r = await pc.call('/api/terminal/pair/code', { networkId: net, kasaId: 'r0' })
  check('каса без термінала — коду немає', r.status === 409, r)
  const codeOf = async (kasaId) => (await pc.call('/api/terminal/pair/code', { networkId: net, kasaId })).json.code
  const c1 = await codeOf('r1')
  check('код 6 цифр', /^[0-9]{6}$/.test(c1 ?? ''), c1)
  r = await api('/api/terminal/pair', { token: seller.token, body: { code: c1 === '000000' ? '000001' : '000000' } })
  check('вигаданий код — відмова', r.status === 404 && r.json.code === 'BAD_CODE', r)
  r = await api('/api/terminal/pair', { token: viewer.token, body: { code: c1 } })
  check('без правила «Продавати» не підключитись', r.status === 403, r)
  r = await api('/api/terminal/pair', { token: seller.token, body: { code: `https://ebox.org.ua/#/pair/${c1}` } })
  check('чужа спроба код не «з’їла»; посилання з QR — підключено до каси 1', r.status === 200 && r.json.kasaId === 'r1' && r.json.kasaName === 'Каса 1', r)
  r = await api('/api/terminal/pair', { token: owner.token, body: { code: c1 } })
  check('код удруге не спрацює', r.status === 404, r)
  const c2 = await codeOf('r2')
  r = await api('/api/terminal/pair', { token: seller.token, body: { code: c2.replace(/^(.{3})/, '$1-') } })
  check('код вручну («123-456») — підключено до каси 2', r.status === 200 && r.json.kasaId === 'r2', r)
  const cOld = await codeOf('r1')
  await db.query("UPDATE terminal_pair_codes SET expires_at = now() - interval '1 second'")
  check('застарілий код — відмова', (await api('/api/terminal/pair', { token: seller.token, body: { code: cOld } })).status === 404)
  const c4 = await codeOf('r4')
  r = await api('/api/terminal/pair', { token: seller.token, body: { code: c4 } })
  check('каса чужого магазину (немає права там продавати) — відмова', r.status === 403, r)
  r = await api(`/api/terminal/phones?networkId=${net}&kasaId=r1`, { token: owner.token })
  check('комп’ютер каси бачить підключений телефон', r.status === 200 && r.json.phones.length === 1 && /Продавець/.test(r.json.phones[0].userName) && r.json.phones[0].active, r)
  const phone1 = r.json.phones[0].id
  check('сеанс телефона назовні не видно', !JSON.stringify(r.json).includes(seller.token))
  check('телефони каси — лише з правом продавати', (await api(`/api/terminal/phones?networkId=${net}&kasaId=r1`, { token: viewer.token })).status === 403)
  r = await api('/api/terminal/find', { token: owner.token, body: find, ip: LAN })
  check('інший сеанс (не підключений телефон) — paired порожньо', r.json.paired.length === 0 && r.json.hosts === 0, r)
  r = await api('/api/terminal/find', { token: viewer.token, body: find, ip: LAN })
  check('без правила «Продавати» — відмова', r.status === 403, r)
  r = await api('/api/terminal/find', { token: stranger.token, body: find, ip: LAN })
  check('стороння людина — відмова', r.status === 403, r)
  const search = async (terminals, { phoneIp = LAN, computer = pc } = {}) => {
    const f = await api('/api/terminal/find', { token: seller.token, body: find, ip: phoneIp })
    await sleep(200)
    const ask = computer.last('find')
    await computer.call('/api/terminal/found', { id: ask.id, name: 'ПК', terminals })
    return { id: f.json.id, asked: ask.id === f.json.id, ...(await api(`/api/terminal/find?id=${f.json.id}`, { token: seller.token, ip: phoneIp })).json }
  }
  let s = await search([{ registrarId: 'r1', state: 'ok' }, { registrarId: 'r2', state: 'busy' }, { registrarId: 'r3', state: 'ok' }, { registrarId: 'nope', state: 'ok' }])
  check('комп’ютер отримав запит', s.asked)
  check('лише термінали підключених кас (каса 1 і 2), чужий магазин і невідома каса — ні', s.done && s.terminals.length === 2 && s.terminals.every((t) => t.here), s)
  check('свій магазин першим; зайнятий позначено', s.terminals[0].here && s.terminals.find((t) => t.name === 'Каса 2').state === 'busy', s.terminals)
  check('id комп’ютера телефон не отримує', !JSON.stringify(s).includes(pc.hostId))
  s = await search([{ registrarId: 'r1', state: 'ok' }], { phoneIp: '2a02:2378:1:2::5' })
  check('інша адреса в інтернеті (IPv6, VPN) — підключений телефон однаково знаходить', s.asked && s.terminals.length === 1, s)
  check('чужий пошук не прочитати', (await api(`/api/terminal/find?id=${s.id}`, { token: owner.token })).status === 404)

  s = await search([{ registrarId: 'r4', state: 'ok' }])
  check('термінал каси, до якої телефон не підключено, — не видно', s.terminals.length === 0, s.terminals)

  // --- оплата ---
  const pay = (f, key, extra = {}) => api('/api/terminal/pay', { token: seller.token, ip: LAN, body: { id: randomUUID(), findId: f.id, key, kind: 'purchase', amount: 250.5, ...extra } })
  const job = async (id, token = seller.token) => (await api(`/api/terminal/job?id=${id}`, { token })).json
  s = await search([{ registrarId: 'r1', state: 'ok' }, { registrarId: 'r2', state: 'ok' }])
  const k1 = s.terminals.find((t) => t.name === 'Каса 1').key
  const k2 = s.terminals.find((t) => t.name === 'Каса 2').key
  const id1 = randomUUID()
  r = await pay(s, k1, { id: id1 })
  check('завдання створено', r.status === 200 && r.json.state === 'queued', r)
  await sleep(200)
  check('комп’ютер отримав завдання', pc.last('job')?.id === id1)
  r = await pay(s, k1, { id: id1 })
  check('повтор того самого запиту — та сама оплата', r.status === 200 && r.json.id === id1, r)
  r = await pay(s, k1)
  check('термінал зайнятий — друга оплата не йде', r.status === 409 && r.json.code === 'BUSY', r)
  const bad = await api('/api/terminal/take', { token: owner.token, body: { id: id1, hostId: randomUUID() } })
  check('чужий комп’ютер завдання не візьме', bad.status === 404, bad)
  r = await pc.call('/api/terminal/take', { id: id1 }, seller.token)
  check('учасник мережі з hostId чужого комп’ютера завдання не візьме', r.status === 404, r)
  r = await pc.call('/api/terminal/take', { id: id1 }, stranger.token)
  check('стороння людина завдання не візьме', r.status === 403 || r.status === 404, r)
  r = await pc.call('/api/terminal/take', { id: id1 })
  check('взяв: каса, сума, хто', r.status === 200 && r.json.registrarId === 'r1' && r.json.amount === 250.5 && r.json.kind === 'purchase' && /Продавець/.test(r.json.userName), r)
  check('вдруге не взяти', (await pc.call('/api/terminal/take', { id: id1 })).status === 409)
  await pc.call('/api/terminal/stage', { id: id1, stage: 'waiting' })
  check('крок видно телефону', (await job(id1)).stage === 'waiting')
  check('чужу оплату не побачити', (await api(`/api/terminal/job?id=${id1}`, { token: owner.token })).status === 404)
  await pc.call('/api/terminal/result', { id: id1, card: { rrn: '123', amount: 250.5 } })
  let j = await job(id1)
  check('схвалено — дані картки', j.state === 'approved' && j.result.card.rrn === '123', j)
  await pc.call('/api/terminal/result', { id: id1, error: { code: 'declined', message: 'ні' } })
  check('підсумок удруге не змінюється', (await job(id1)).state === 'approved')

  const id2 = randomUUID()
  await pay(s, k2, { id: id2 })
  r = await api('/api/terminal/cancel', { token: seller.token, body: { id: id2 } })
  check('скасували до взяття', r.json.state === 'cancelled', r)
  check('скасоване не взяти — списання не буде', (await pc.call('/api/terminal/take', { id: id2 })).status === 409)

  const id3 = randomUUID()
  await pay(s, k2, { id: id3 })
  await pc.call('/api/terminal/take', { id: id3 })
  await api('/api/terminal/cancel', { token: seller.token, body: { id: id3 } })
  await sleep(200)
  check('скасування на терміналі дійшло до комп’ютера', pc.last('cancel')?.id === id3)
  await pc.call('/api/terminal/result', { id: id3, error: { code: 'declined', message: 'Скасовано' } })
  check('відмова', (await job(id3)).state === 'declined')

  const id4 = randomUUID()
  await pay(s, k2, { id: id4 })
  await pc.call('/api/terminal/take', { id: id4 })
  await pc.call('/api/terminal/result', { id: id4, error: { code: 'unavailable', message: 'обрив', midway: true } })
  j = await job(id4)
  check('обрив посеред оплати — позначено', j.state === 'failed' && j.result.error.midway === true, j)

  const id5 = randomUUID()
  await pay(s, k2, { id: id5 })
  await db.query("UPDATE terminal_jobs SET created_at = now() - interval '11 seconds' WHERE id = $1", [id5])
  check('запізно — комп’ютер не візьме', (await pc.call('/api/terminal/take', { id: id5 })).status === 409)
  check('телефон бачить: не відповів', (await job(id5)).state === 'expired')

  const id6 = randomUUID()
  await pay(s, k2, { id: id6 })
  await pc.call('/api/terminal/take', { id: id6 })
  await db.query("UPDATE terminal_jobs SET updated_at = now() - interval '300 seconds' WHERE id = $1", [id6])
  check('комп’ютер зник — lost', (await job(id6)).lost === true)
  await pc.call('/api/terminal/result', { id: id6, card: { rrn: '777' } })
  check('пізній результат усе одно записано', (await job(id6)).state === 'approved')

  // повернення на картку — лише за оплатою чи чеком (власник 2026-12-12): RRN і межа суми — з сервера, не з телефона
  const refund = (key, extra) => pay(s, key, { kind: 'refund', ...extra })
  r = await refund(k1, { amount: 50, rrn: '123' })
  check('повернення без чека чи оплати — відмова', r.status === 400 && r.json.code === 'NO_BASIS', r)
  r = await refund(k1, { amount: 50, receiptId: 'немає-такого' })
  // за чеком — лише з правилом «Оформлювати повернення» (як і сам чек повернення; аудит 2026-12-13), у продавця його немає
  check('повернення за чеком без правила «Оформлювати повернення» — відмова', r.status === 403 && r.json.code === 'FORBIDDEN', r)
  r = await refund(k1, { amount: 300, purchaseRrn: '123' })
  check('повернути більше, ніж сплачено карткою, — відмова', r.status === 409 && r.json.code === 'TOO_MANY', r)
  const back1 = randomUUID()
  r = await refund(k1, { id: back1, amount: 100, purchaseRrn: '123', rrn: '999' })
  const backRow = (await db.query('SELECT rrn, refund_of FROM terminal_jobs WHERE id = $1', [back1])).rows[0]
  check('повернення за оплатою: RRN — з оплати, не з телефона', r.status === 200 && backRow?.rrn === '123' && backRow?.refund_of === 'rrn:123', { r, backRow })
  r = await refund(k2, { amount: 200, purchaseRrn: '123' })
  check('повернуте враховано: залишок 150,50 — 200 не можна', r.status === 409 && r.json.code === 'TOO_MANY' && /150,50/.test(r.json.message ?? r.json.error ?? ''), r)
  const logged = (await db.query("SELECT text FROM journal WHERE text LIKE 'Повернення на картку через термінал%'")).rows
  check('повернення на картку — у журналі дій', logged.length === 1 && /100,00 ₴/.test(logged[0].text), logged)
  await api('/api/terminal/cancel', { token: seller.token, body: { id: back1 } })

  // термінал прямо в програмі для Windows: дозвіл, RRN і межа — теж із сервера (власник 2026-12-12)
  const local = (body, token = seller.token) => api('/api/terminal/local-refund', { token, body: { networkId: net, storeId: 's1', ...body } })
  const done = (body) => api('/api/terminal/local-refund/done', { token: seller.token, body })
  const L1 = randomUUID()
  r = await local({ id: L1, amount: 50, purchaseRrn: '123' })
  check('комп’ютер: повернення за оплатою — дозвіл і RRN із сервера', r.status === 200 && r.json.rrn === '123', r)
  r = await local({ id: randomUUID(), amount: 250, purchaseRrn: '123' })
  check('комп’ютер: зайняте враховано — 250 не можна', r.status === 409 && r.json.code === 'TOO_MANY', r)
  await done({ id: L1, approved: false })
  const L3 = randomUUID()
  r = await local({ id: L3, amount: 250, purchaseRrn: '123' })
  check('комп’ютер: не пройшло — суму звільнено', r.status === 200, r)
  await done({ id: L3, approved: true, card: { rrn: '123' } })
  check('комп’ютер: підсумок записано', (await db.query('SELECT state FROM terminal_jobs WHERE id = $1', [L3])).rows[0]?.state === 'approved')
  r = await local({ id: randomUUID(), amount: 50 })
  check('комп’ютер: без чека чи оплати — відмова', r.status === 400 && r.json.code === 'NO_BASIS', r)
  r = await local({ id: randomUUID(), amount: 5, purchaseRrn: '123' }, stranger.token)
  check('комп’ютер: чужий — відмова', r.status === 403 || r.status === 404, r)
  r = await api('/api/terminal/local-paid', { token: seller.token, body: { id: 'lp-test-0001', networkId: net, storeId: 's1', amount: 80, card: { rrn: 'L55' } } })
  check('комп’ютер: оплату записано', r.status === 200, r)
  r = await local({ id: randomUUID(), amount: 100, purchaseRrn: 'L55' })
  const r2 = await local({ id: randomUUID(), amount: 80, purchaseRrn: 'L55' })
  check('комп’ютер: повернення оплати з цього комп’ютера — не більше 80', r.status === 409 && r2.status === 200, { r, r2 })

  check('нульова сума — відмова', (await pay(s, k1, { amount: 0 })).status === 400)
  check('вигаданий термінал — відмова', (await pay(s, 'x')).status === 404)
  r = await api('/api/terminal/pay', { token: stranger.token, body: { id: randomUUID(), findId: s.id, key: k1, kind: 'purchase', amount: 5 } })
  check('чужим пошуком не заплатити', r.status === 404, r)

  // два комп’ютери бачать той самий термінал — у списку один раз
  const pc2 = await host(owner.token, LAN)
  const f = (await api('/api/terminal/find', { token: seller.token, body: find, ip: LAN })).json
  await sleep(200)
  await pc.call('/api/terminal/found', { id: f.id, terminals: [{ registrarId: 'r1', state: 'ok' }] })
  let page = (await api(`/api/terminal/find?id=${f.id}`, { token: seller.token, ip: LAN })).json
  check('ще не всі відповіли', page.done === false && page.terminals.length === 1, page)
  await pc2.call('/api/terminal/found', { id: f.id, terminals: [{ registrarId: 'r1', state: 'busy' }] })
  page = (await api(`/api/terminal/find?id=${f.id}`, { token: seller.token, ip: LAN })).json
  check('той самий термінал — один раз, зайнятий', page.done && page.terminals.length === 1 && page.terminals[0].state === 'busy', page)

  // «Відключити» на комп’ютері каси — телефон більше не бачить її термінала
  r = await api('/api/terminal/phones/remove', { token: owner.token, body: { networkId: net, kasaId: 'r1', id: phone1, hostId: randomUUID() } })
  check('відключити — лише з програми на комп’ютері каси', r.status === 403, r)
  r = await pc.call('/api/terminal/phones/remove', { networkId: net, kasaId: 'r1', id: phone1 })
  check('відключено', r.status === 200 && (await api(`/api/terminal/phones?networkId=${net}&kasaId=r1`, { token: owner.token })).json.phones.length === 0, r)
  r = await api('/api/terminal/find', { token: seller.token, body: find, ip: LAN })
  check('після «Відключити» — лише каса 2', JSON.stringify(r.json.paired) === '["r2"]', r)

  // термінал каси 2: «Без термінала» — телефон лишається; видалили термінал — телефон відключено; додали знову — підключати заново
  const withR2 = (patch) => ({ ...network, cashRegisters: network.cashRegisters.map((k) => (k.id === 'r2' ? { ...k, ...patch } : k)) })
  const pushNet = (data) => api('/api/sync/push', { token: owner.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: net, data }] } })
  const phonesR2 = async () => (await api(`/api/terminal/phones?networkId=${net}&kasaId=r2`, { token: owner.token })).json.phones?.length
  await pushNet(withR2({ terminal: null, lastTerminal: bound(term(11), 11) }))
  check('«Без термінала» — телефон каси лишається', (await phonesR2()) === 1)
  await pushNet(withR2({ terminal: null, lastTerminal: null }))
  check('термінал видалили — телефони каси відключено', (await phonesR2()) === 0)
  await pushNet(withR2({ terminal: bound(term(11), 11), lastTerminal: null }))
  r = await api('/api/terminal/find', { token: seller.token, body: find, ip: LAN })
  check('термінал додали знову — телефон треба підключити заново', (await phonesR2()) === 0 && r.json.paired.length === 0, r)
  pc.close()
  pc2.close()
} finally {
  server.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки термінала з телефона пройдено')
process.exit(failed ? 1 : 0)
