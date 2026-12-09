/**
 * Банківський термінал каси (поки лише ПриватБанк; банк не обирають — згодом визначатиметься сам).
 * Термінал під’єднують до комп’ютера (lib/device-terminals.js) і прив’язують до каси магазину (kasa.terminal, lib/kasy-core.js).
 *
 *   terminal = { connection: 'network' | 'usb', host?, port, checkedAt? }
 *     network — напряму з терміналом у мережі магазину (Wi-Fi або кабель): IP термінала, порт 2000;
 *     usb     — через драйвер банку genericDriverJsonUSB на комп’ютері, до якого під’єднано термінал
 *               (WebSocket localhost:3000; COM-порт драйвер знаходить сам). Інший комп’ютер — «не відповідає».
 *
 * З’єднання з терміналом — ЛИШЕ в програмі EBox для Windows (window.ebox.terminal, electron/terminal.cjs). Телефон і
 * браузер самі з’єднатися не можуть: оплату з них проводить комп’ютер із програмою в тій самій мережі (рішення власника
 * 2026-11-24; lib/terminal-remote.js, lib/terminal-host.js, server/terminals.js). Налаштування термінала — лише в програмі.
 *
 * Протокол — JSON ПриватБанку: { method, step: 0, params } → відповідь з тим самим method, { params, error,
 * errorDescription }. Повний опис банк видає інтеграторам (SFTP); назви полів узято з відкритих інтеграцій
 * і перевіряються на справжньому терміналі. Тут усе, що залежить від протоколу, — щоб виправляти в одному місці.
 */

export const TERMINAL_PORT = { network: 2000, usb: 3000 }
export const TERMINAL_BANK = 'ПриватБанк'
// мерчант: для PAX — завжди «0» (інструкція банку); один ФОП на мережу — один мерчант
const MERCHANT = '0'
const CONNECT_HINT = 'Перевірте, що термінал увімкнено й він у тій самій мережі, що й цей комп’ютер.'
const WAIT_MS = { ping: 8000, purchase: 180000, refund: 180000 }

/** Помилка операції: code 'unavailable' (немає зв’язку) | 'declined' (банк / термінал відмовив). */
export class TerminalError extends Error {
  constructor(message, { code = 'unavailable', midway = false, busy = false } = {}) {
    super(message)
    this.name = 'TerminalError'
    this.code = code
    // зв’язок обірвався ПІСЛЯ того, як суму передано на термінал: оплата могла пройти
    this.midway = midway
    this.busy = busy // термінал зайнятий іншою операцією
  }
}

const unavailable = (message, midway = false) => new TerminalError(message, { code: 'unavailable', midway })
const cleanIpc = (message = '') => String(message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Підпис у налаштуваннях: «192.168.1.50:2000» або «USB · драйвер банку». */
export function terminalLabel(terminal) {
  if (!terminal) return ''
  return terminal.connection === 'usb' ? 'USB · драйвер банку на комп’ютері каси' : `${terminal.host}:${terminal.port ?? TERMINAL_PORT.network}`
}

/** «ПриватБанк · Каса біля входу» — назва термінала (рішення власника 2026-12-02); без назви (старі прив’язки) — адреса. */
export function terminalTitle(terminal) {
  if (!terminal) return ''
  const name = String(terminal.name ?? '').trim()
  return `ПриватБанк · ${name || (terminal.connection === 'usb' ? 'USB' : terminal.host)}`
}

/** «192.168.0.189:2000» чи «USB» — адреса одним шматком (рішення власника 2026-12-02: IP разом із портом). */
export const terminalAddress = (terminal) =>
  !terminal ? '' : terminal.connection === 'usb' ? 'USB' : `${terminal.host}:${terminal.port ?? TERMINAL_PORT.network}`

/** Програма EBox для Windows — термінал є лише в ній (у браузері налаштувань і оплати через термінал немає). */
export const terminalsHere = () => typeof window !== 'undefined' && Boolean(window.ebox?.desktop)

const HOST_KEY = 'ebox.terminal.host'
/** Постійний id цього комп’ютера як посередника між телефонами й терміналом; не програма для Windows — ''. */
export function terminalHostId() {
  if (typeof window === 'undefined' || !window.ebox?.terminal) return ''
  try {
    let id = localStorage.getItem(HOST_KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(HOST_KEY, id)
    }
    return id
  } catch {
    return ''
  }
}

/** Чи вміє ця програма з’єднуватися з терміналом (міст є з 0.1.18; старіша — «Оновіть програму»). */
export function terminalReachableHere(terminal) {
  return Boolean(terminal) && typeof window !== 'undefined' && Boolean(window.ebox?.terminal)
}

/** IPv4 у мережі магазину (приватні адреси) — інакше текст помилки. */
export function checkTerminalHost(host) {
  const value = String(host ?? '').trim()
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value)
  if (!m || m.slice(1).some((x) => Number(x) > 255)) return 'Введіть IP-адресу термінала, наприклад 192.168.1.50'
  const [a, b] = m.slice(1).map(Number)
  const local = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 127
  return local ? '' : 'Це не адреса в мережі магазину. IP термінала зазвичай починається з 192.168. або 10.'
}

/* ---------- з’єднання ---------- */

/**
 * Розбирає потік тексту на JSON-об’єкти: рахує дужки поза рядками; роздільники між повідомленнями
 * (\0, пробіли, переноси) пропускаються — так однаково працює і TCP (з \0 у кінці), і WebSocket.
 */
function jsonSplitter(onObject) {
  let buffer = ''
  return (text) => {
    buffer += text
    let depth = 0
    let start = -1
    let inString = false
    let escaped = false
    let consumed = 0
    for (let i = 0; i < buffer.length; i++) {
      const ch = buffer[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"' && depth > 0) inString = true
      else if (ch === '{') {
        if (depth === 0) start = i
        depth++
      } else if (ch === '}' && depth > 0) {
        depth--
        if (depth === 0) {
          const raw = buffer.slice(start, i + 1)
          consumed = i + 1
          try {
            onObject(JSON.parse(raw))
          } catch {
            // зіпсоване повідомлення — пропускаємо
          }
        }
      } else if (depth === 0) consumed = i + 1
    }
    buffer = buffer.slice(consumed)
  }
}

/** Відкрити з’єднання: { send(object), close() }. onObject — кожне повідомлення, onClosed(reason) — обрив. */
async function openLink(terminal, { onObject, onClosed }) {
  const usb = terminal.connection === 'usb'
  const kind = usb ? 'ws' : 'tcp'
  const host = usb ? 'localhost' : String(terminal.host ?? '').trim()
  const port = Number(terminal.port) || TERMINAL_PORT[usb ? 'usb' : 'network']
  const feed = jsonSplitter(onObject)
  // напряму з терміналом — кожне повідомлення закінчується \0; через драйвер — окреме повідомлення WebSocket
  const encode = (object) => (usb ? JSON.stringify(object) : `${JSON.stringify(object)}\u0000`)

  const bridge = typeof window !== 'undefined' ? window.ebox?.terminal : null
  if (bridge) {
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `t${Date.now()}${Math.random()}`
    let offMessage = () => {}
    let offClosed = () => {}
    const cleanup = () => {
      offMessage()
      offClosed()
    }
    offMessage = bridge.onMessage((payload) => payload?.id === id && feed(payload.text ?? ''))
    offClosed = bridge.onClosed((payload) => {
      if (payload?.id !== id) return
      cleanup()
      onClosed(payload.reason || 'Зв’язок із терміналом обірвався')
    })
    try {
      await bridge.open({ id, kind, host, port })
    } catch (err) {
      cleanup()
      throw unavailable(`${cleanIpc(err?.message) || 'Немає з’єднання з терміналом'}. ${usb ? 'Драйвер банку має працювати на цьому комп’ютері.' : CONNECT_HINT}`)
    }
    return {
      send: (object) => bridge.send(id, encode(object)),
      close: () => {
        cleanup()
        bridge.close(id).catch(() => {})
      },
    }
  }

  // програма для Windows без мосту (до 0.1.18)
  if (typeof window !== 'undefined' && window.ebox?.desktop) throw unavailable('Оновіть програму EBox: ця версія ще не вміє з’єднуватися з терміналом.')
  throw unavailable('Термінал працює лише в програмі EBox для Windows.')
}

/* ---------- протокол ---------- */

const money = (value) => (Math.round(Number(value) * 100) / 100).toFixed(2)

function requestOf(kind, { amount, rrn } = {}) {
  if (kind === 'ping') return { method: 'PingDevice', step: 0 }
  if (kind === 'purchase') return { method: 'Purchase', step: 0, params: { amount: money(amount), discount: '', merchantId: MERCHANT, facepay: 'false' } }
  if (kind === 'refund') return { method: 'Refund', step: 0, params: { amount: money(amount), discount: '', merchantId: MERCHANT, rrn: String(rrn ?? '') } }
  throw new Error(`Невідома операція термінала: ${kind}`)
}

const INTERRUPT = { method: 'ServiceMessage', step: 0, params: { msgType: 'interrupt' } }

const text = (value) => (value == null ? '' : String(value).trim())

/** Дані оплати з відповіді термінала — у чек (lib/shifts → receipt.card). */
function cardInfoOf(params = {}, amount) {
  const info = {
    bank: TERMINAL_BANK,
    amount: Number(money(amount)),
    terminalId: text(params.terminalId),
    merchant: text(params.merchant),
    authCode: text(params.approvalCode),
    rrn: text(params.rrn),
    pan: text(params.pan),
    paymentSystem: text(params.paymentSystem) || text(params.issuerName),
    acquirer: text(params.bankAcquirer),
    invoiceNumber: text(params.invoiceNumber),
    date: text(params.date),
    time: text(params.time),
  }
  return Object.fromEntries(Object.entries(info).filter(([, value]) => value !== ''))
}

/** Відповідь банку схвалена: без помилки, код відповіді нулі (0000 / 00) або відсутній. */
function approved(message) {
  if (message.error === true || message.error === 'true') return false
  const code = text(message.params?.responseCode)
  return code === '' || /^0+$/.test(code)
}

function declineText(message) {
  const description = text(message.errorDescription) || text(message.params?.responseDescription)
  const code = text(message.params?.responseCode)
  if (description) return description
  return code ? `Банк відхилив операцію (код ${code})` : 'Термінал відхилив операцію'
}

/**
 * Операція на терміналі: ping | purchase (amount) | refund (amount, rrn).
 * onStage('connecting' | 'waiting' | 'cancelling') — для вікна оплати.
 * → { done: Promise (ping — true; оплата / повернення — дані для чека), interrupt() — скасувати на терміналі }.
 * Відмова — TerminalError: 'declined' (банк чи касир на терміналі) або 'unavailable' (немає зв’язку; midway — сума вже
 * була на терміналі, тож оплата МОГЛА пройти — повторювати лише перевіривши чек термінала).
 */
export function runTerminal(terminal, kind, { amount, rrn, onStage, waitMs } = {}) {
  const moneyOp = kind !== 'ping'
  if (moneyOp) {
    activeOps++
    activeKeys.add(statusKey(terminal))
  }
  let link = null
  let sent = false
  let finished = false
  let wantInterrupt = false
  let settle
  const done = new Promise((resolve, reject) => {
    settle = { resolve, reject }
  })
  const request = requestOf(kind, { amount, rrn })
  let timer = null
  const finish = (fn, value) => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    link?.close()
    if (moneyOp) {
      activeOps--
      activeKeys.delete(statusKey(terminal))
      // оплата / повернення теж кажуть, чи термінал на зв’язку: відповів (навіть відмовою) — так; немає зв’язку — ні
      if (fn === settle.resolve || value?.code === 'declined') setStatus(terminal, { state: 'ok' })
      else if (value?.code === 'unavailable') setStatus(terminal, { state: 'down', message: value.message })
    }
    fn(value)
  }

  const onObject = (message) => {
    if (!message || typeof message !== 'object') return
    if (message.method === 'ServiceMessage') {
      const type = text(message.params?.msgType)
      if (/busy/i.test(type)) finish(settle.reject, new TerminalError('Термінал зайнятий іншою операцією. Завершіть її на терміналі й повторіть.', { busy: true }))
      return // інші службові повідомлення (стан термінала) — не відповідь
    }
    if (message.method !== request.method) return
    if (kind === 'ping') {
      if (message.error === true || message.error === 'true') finish(settle.reject, unavailable(`${declineText(message)}. ${CONNECT_HINT}`))
      // відповідь цілком (params, без службових полів) — щоб знайти в ній номер термінала від банку (TID): ним, а не IP,
      // термінал і впізнаватимемо (власник 2026-12-09: «если другой тид даже не подключаться к этому терминалу»)
      else finish(settle.resolve, replyInfo(message))
      return
    }
    if (approved(message)) finish(settle.resolve, cardInfoOf(message.params, amount))
    else finish(settle.reject, new TerminalError(declineText(message), { code: 'declined' }))
  }

  ;(async () => {
    onStage?.('connecting')
    try {
      link = await openLink(terminal, {
        onObject,
        onClosed: (reason) => finish(settle.reject, unavailable(reason, sent && kind !== 'ping')),
      })
    } catch (err) {
      finish(settle.reject, err instanceof TerminalError ? err : unavailable(err?.message || 'Немає з’єднання з терміналом'))
      return
    }
    if (finished) {
      link.close()
      return
    }
    try {
      await link.send(request)
    } catch (err) {
      finish(settle.reject, unavailable(cleanIpc(err?.message) || 'Не вдалося передати запит на термінал'))
      return
    }
    sent = true
    onStage?.(wantInterrupt ? 'cancelling' : 'waiting')
    if (wantInterrupt) link.send(INTERRUPT)
    timer = setTimeout(
      () => finish(settle.reject, unavailable('Термінал не відповів вчасно', kind !== 'ping')),
      waitMs ?? WAIT_MS[kind]
    )
  })()

  return {
    done,
    // скасувати: термінал перериває очікування картки й відповідає відмовою (вікно чекає цієї відповіді)
    interrupt: () => {
      if (finished) return
      wantInterrupt = true
      onStage?.('cancelling')
      if (sent) Promise.resolve(link?.send(INTERRUPT)).catch(() => {})
      else finish(settle.reject, new TerminalError('Скасовано', { code: 'declined' }))
    },
  }
}

/* ---------- стан термінала каси: на зв’язку чи ні (значок біля кнопки зміни) ---------- */

const STATUS_PING_MS = 6000
const statuses = new Map() // «host:port» | «usb» → { state: 'checking' | 'ok' | 'down', at, message? }
const statusListeners = new Set()
const activeKeys = new Set() // термінали, на яких зараз іде оплата з цього комп’ютера
/** Чи йде зараз на цьому терміналі оплата з цього комп’ютера. */
export const terminalBusyHere = (terminal) => activeKeys.has(statusKey(terminal))
let activeOps = 0 // оплати / повернення, що йдуть зараз: тоді не перевіряємо (термінал зайнятий)
const statusKey = (terminal) => (terminal?.connection === 'usb' ? 'usb' : `${terminal?.host}:${terminal?.port ?? TERMINAL_PORT.network}`)

function setStatus(terminal, status) {
  statuses.set(statusKey(terminal), { ...status, at: Date.now() })
  statusListeners.forEach((fn) => fn())
}

/** Стан термінала: { state, at, message? } або null (ще не перевіряли). Той самий об’єкт, поки не змінився. */
export const terminalStatusOf = (terminal) => (terminal ? statuses.get(statusKey(terminal)) ?? null : null)

export function subscribeTerminalStatus(fn) {
  statusListeners.add(fn)
  return () => statusListeners.delete(fn)
}

/** Перевірити, чи термінал на зв’язку (PingDevice); під час оплати — ні (він зайнятий, стан і так відомий). */
export async function checkTerminalStatus(terminal) {
  if (!terminal || activeOps > 0 || terminalStatusOf(terminal)?.state === 'checking') return
  const previous = terminalStatusOf(terminal)
  setStatus(terminal, { state: 'checking', previous: previous?.state ?? null })
  try {
    await pingTerminal(terminal, { waitMs: STATUS_PING_MS })
    setStatus(terminal, { state: 'ok' })
  } catch (err) {
    setStatus(terminal, { state: 'down', message: err?.message || 'Термінал не відповідає' })
  }
}

/**
 * TID з відповіді PingDevice — якщо термінал його називає (поле з «terminal» / «tid» у назві, 8 знаків). Яке саме поле —
 * перевіряємо на справжньому терміналі (опис протоколу банк дає лише інтеграторам); raw — відповідь цілком для перевірки.
 */
function replyInfo(message) {
  const params = message?.params && typeof message.params === 'object' ? message.params : {}
  const key = Object.keys(params).find((k) => /^(terminal(id)?|tid)$/i.test(k) && /^[A-Za-z0-9]{6,10}$/.test(text(params[k])))
  const { method: _m, step: _s, ...rest } = message ?? {}
  return { terminalId: key ? text(params[key]) : '', raw: JSON.stringify(rest) }
}

/** Перевірити зв’язок (кнопка «Перевірити зв’язок»): { terminalId, raw } або TerminalError. */
export function pingTerminal(terminal, { waitMs } = {}) {
  return runTerminal(terminal, 'ping', { waitMs }).done
}

/* ---------- автопошук ---------- */

const FIND_PING_MS = 4000
const FIND_MAX_HOSTS = 16
const FIND_RETRY_PAUSE_MS = 800
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const byAddress = (a, b) => a.split('.').reduce((n, x) => n * 256 + Number(x), 0) - b.split('.').reduce((n, x) => n * 256 + Number(x), 0)

/**
 * Що вміє «Знайти автоматично» тут: 'full' — мережа й USB (програма з 0.1.19);
 * 'update' — лише USB, програма 0.1.18 (пошук у мережі — після оновлення); 'none' — старіша (нічого).
 */
export function terminalScanLevel() {
  const ebox = typeof window !== 'undefined' ? window.ebox : null
  if (ebox?.terminal?.scan) return 'full'
  return ebox?.terminal ? 'update' : 'none'
}

/**
 * «Знайти автоматично»: драйвер банку на цьому комп’ютері (USB) і термінали в мережі цього комп’ютера (порт 2000,
 * кожен перевіряємо PingDevice). taken — Map «host» → назва каси мережі, де він уже під’єднаний: такий не пінгуємо
 * (щоб не заважати оплаті на іншій касі), лише позначаємо.
 * Термінал, якого давно ніхто не чіпав (Wi-Fi спить, комп’ютер ще не знає його адреси), на перший запит відповідає пізніше, ніж чекає обхід
 * (0,6 с на адресу), і знаходився лише з другого натискання (власник 2026-12-03). Тому шукаємо двічі самі: перший
 * обхід будить термінал, другий — бачить; відкритий порт, який не відповів на PingDevice, питаємо ще раз.
 * → { found: [{ terminal, takenBy? }], subnets: ['192.168.1.0/24'], level }.
 */
export async function findTerminals({ taken = new Map() } = {}) {
  const level = terminalScanLevel()
  const usb = { connection: 'usb', port: TERMINAL_PORT.usb }
  const usbCheck =
    level !== 'none'
      ? pingTerminal(usb, { waitMs: FIND_PING_MS }).then(
          () => [{ terminal: usb }],
          () => []
        )
      : Promise.resolve([])
  const lanCheck =
    level === 'full'
      ? (async () => {
          const scan = () => window.ebox.terminal.scan({ port: TERMINAL_PORT.network })
          const first = (await scan()) ?? {}
          await pause(FIND_RETRY_PAUSE_MS)
          const second = (await scan().catch(() => null)) ?? {}
          const hosts = [...new Set([...(first.hosts ?? []), ...(second.hosts ?? [])])].sort(byAddress).slice(0, FIND_MAX_HOSTS)
          const ping = (host) => pingTerminal({ connection: 'network', host, port: TERMINAL_PORT.network }, { waitMs: FIND_PING_MS }).then(
            () => true,
            () => false
          )
          const answered = new Map(await Promise.all(hosts.map(async (host) => [host, taken.has(host) || (await ping(host))])))
          // жоден не відповів — ще раз тих, у кого порт відкритий (термінал щойно прокинувся)
          if (hosts.length && ![...answered.values()].some(Boolean)) {
            await pause(FIND_RETRY_PAUSE_MS)
            for (const [host, ok] of await Promise.all(hosts.map(async (host) => [host, await ping(host)]))) answered.set(host, ok)
          }
          const found = hosts
            .filter((host) => answered.get(host))
            .map((host) => {
              const terminal = { connection: 'network', host, port: TERMINAL_PORT.network }
              return taken.has(host) ? { terminal, takenBy: taken.get(host) } : { terminal }
            })
          return { subnets: first.subnets ?? second.subnets ?? [], found }
        })()
      : Promise.resolve({ subnets: [], found: [] })
  const [usbFound, lan] = await Promise.all([usbCheck, lanCheck.catch(() => ({ subnets: [], found: [] }))])
  return { found: [...lan.found, ...usbFound], subnets: lan.subnets, level }
}
