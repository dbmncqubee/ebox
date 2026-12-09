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

/**
 * Відповідь банку схвалена — лише з явним доказом (аудит безпеки 2026-12-09): без помилки і код відповіді нулі (0000 / 00)
 * разом із номером операції (RRN) чи кодом авторизації; без коду — і RRN, і код авторизації. Порожня відповідь
 * ({"method":"Purchase"}) — НЕ оплата: раніше її міг надіслати будь-який пристрій у Wi-Fi магазину.
 */
export function approved(message) {
  if (!message || message.error === true || message.error === 'true') return false
  const params = message.params ?? {}
  const code = text(params.responseCode)
  const rrn = text(params.rrn)
  const auth = text(params.approvalCode)
  if (code) return /^0+$/.test(code) && Boolean(rrn || auth)
  return Boolean(rrn && auth)
}

/** Сума у відповіді термінала (якщо він її називає) інша, ніж ми надіслали. */
export function otherAmount(params, amount) {
  const said = text(params?.amount)
  if (!said || !Number.isFinite(Number(amount))) return false
  const value = Number(said.replace(',', '.'))
  return !Number.isFinite(value) || Math.abs(value - Number(money(amount))) >= 0.005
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
/**
 * Хто шукає термінал, якого немає за звичною адресою, і запам’ятовує його номер від банку (lib/device-terminals.js):
 *   relocate(terminal, { force }) → той самий термінал за новою адресою або null;
 *   learn(terminal, { tid, pingTid }) — термінал відповів: запам’ятати TID і адресу.
 * Власник 2026-12-09: у магазині дві мережі Wi-Fi, термінал і комп’ютер переходять з однієї на іншу — IP змінюється,
 * а за старим може опинитися інший термінал. Тому термінал впізнаємо за TID, а адресу програма знаходить сама.
 */
const hooks = { relocate: null, learn: null }
export function setTerminalHooks({ relocate = null, learn = null } = {}) {
  hooks.relocate = relocate
  hooks.learn = learn
}
const canRelocate = (terminal) => Boolean(hooks.relocate) && terminal?.connection === 'network' && Boolean(terminal.id)
const learnTerminal = (terminal, info) => {
  try {
    if (terminal?.id) hooks.learn?.(terminal, info)
  } catch {
    // не записалось (немає місця) — запам’ятаємо наступного разу
  }
}
/** Інший термінал: обидва TID відомі й різні. */
export const otherTid = (terminal, tid) => Boolean(terminal?.tid) && Boolean(tid) && tid !== terminal.tid

/**
 * Який зі знайдених у мережі (findTerminals → found) — наш термінал, що змінив адресу: той самий TID; якщо TID невідомий
 * чи термінал його не називає — лише коли вільний термінал один-єдиний (кілька — не вгадуємо). → елемент found або null.
 */
export function movedTerminalIn(terminal, found = []) {
  const free = found.filter((f) => f.terminal?.connection === 'network' && !f.takenBy && !otherTid(terminal, f.terminalId))
  const sure = terminal?.tid ? free.filter((f) => f.terminalId === terminal.tid) : []
  if (sure.length === 1) return sure[0]
  return free.length === 1 ? free[0] : null
}

export function runTerminal(terminal, kind, { amount, rrn, onStage, waitMs } = {}) {
  const moneyOp = kind !== 'ping'
  let current = terminal // термінал знайшовся за новою адресою — далі вже з нею
  if (moneyOp) {
    activeOps++
    activeKeys.add(statusKey(current))
  }
  let link = null
  let sent = false
  let finished = false
  let wantInterrupt = false
  let relocated = false
  let verifying = false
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
      activeKeys.delete(statusKey(current))
      // оплата / повернення теж кажуть, чи термінал на зв’язку: відповів (навіть відмовою) — так; немає зв’язку — ні
      if (fn === settle.resolve || value?.code === 'declined') setStatus(current, { state: 'ok' })
      else if (value?.code === 'unavailable') setStatus(current, { state: 'down', message: value.message })
      if (fn === settle.resolve) learnTerminal(current, { tid: value?.terminalId })
    }
    fn(value)
  }

  /**
   * Суми на терміналі ще немає, а зв’язку за цією адресою нема (чи там інший термінал) — один раз шукаємо наш термінал
   * у мережі цього комп’ютера й пробуємо вже з ним. Не знайшли — звичайне «Термінал не відповідає».
   */
  const failEarly = async (error) => {
    if (finished) return
    clearTimeout(timer)
    if (!moneyOp || relocated || wantInterrupt || error?.busy || !canRelocate(current)) return finish(settle.reject, error)
    relocated = true
    link?.close()
    link = null
    verifying = false
    onStage?.('relocating')
    let next = null
    try {
      next = await hooks.relocate(current, { force: true })
    } catch {
      next = null
    }
    if (finished) return
    if (!next) return finish(settle.reject, error)
    activeKeys.delete(statusKey(current))
    current = next
    activeKeys.add(statusKey(current))
    attempt()
  }

  const sendRequest = async () => {
    clearTimeout(timer)
    try {
      await link.send(request)
    } catch (err) {
      failEarly(unavailable(cleanIpc(err?.message) || 'Не вдалося передати запит на термінал'))
      return
    }
    if (finished) return
    sent = true
    onStage?.(wantInterrupt ? 'cancelling' : 'waiting')
    if (wantInterrupt) link.send(INTERRUPT)
    timer = setTimeout(
      () => finish(settle.reject, unavailable('Термінал не відповів вчасно', kind !== 'ping')),
      waitMs ?? WAIT_MS[kind]
    )
  }

  const onObject = (message) => {
    if (!message || typeof message !== 'object') return
    if (message.method === 'ServiceMessage') {
      const type = text(message.params?.msgType)
      if (/busy/i.test(type)) finish(settle.reject, new TerminalError('Термінал зайнятий іншою операцією. Завершіть її на терміналі й повторіть.', { busy: true }))
      return // інші службові повідомлення (стан термінала) — не відповідь
    }
    // перед сумою — чи це наш термінал (якщо він називає TID на PingDevice): інший TID — суму туди НЕ надсилаємо
    if (verifying && message.method === 'PingDevice') {
      verifying = false
      const { terminalId } = replyInfo(message)
      if (message.error === true || message.error === 'true') failEarly(unavailable(`${declineText(message)}. ${CONNECT_HINT}`))
      else if (otherTid(current, terminalId)) failEarly(unavailable(`За адресою ${current.host} інший термінал (TID ${terminalId}), а не ваш (TID ${current.tid}).`))
      else sendRequest()
      return
    }
    if (message.method !== request.method) return
    if (kind === 'ping') {
      if (message.error === true || message.error === 'true') finish(settle.reject, unavailable(`${declineText(message)}. ${CONNECT_HINT}`))
      // відповідь цілком (params, без службових полів) — щоб знайти в ній номер термінала від банку (TID): ним, а не IP,
      // термінал і впізнаємо (власник 2026-12-09: «если другой тид даже не подключаться к этому терминалу»)
      else finish(settle.resolve, replyInfo(message))
      return
    }
    if (!approved(message)) finish(settle.reject, new TerminalError(declineText(message), { code: 'declined' }))
    // сума на терміналі не та, що в чеку, — оплату не приймаємо: касир звіряє з чеком термінала (midway — гроші могли списатись)
    else if (otherAmount(message.params, amount)) {
      finish(settle.reject, unavailable(`Термінал відповів сумою ${text(message.params.amount)} грн, а в чеку ${money(amount)} грн. Перевірте чек термінала.`, true))
    } else finish(settle.resolve, cardInfoOf(message.params, amount))
  }

  const attempt = async () => {
    onStage?.('connecting')
    let opened
    try {
      opened = await openLink(current, {
        onObject,
        onClosed: (reason) => (sent ? finish(settle.reject, unavailable(reason, kind !== 'ping')) : failEarly(unavailable(reason))),
      })
    } catch (err) {
      failEarly(err instanceof TerminalError ? err : unavailable(err?.message || 'Немає з’єднання з терміналом'))
      return
    }
    if (finished) {
      opened.close()
      return
    }
    link = opened
    // TID відомий і термінал називає його на PingDevice — спершу перевіряємо, що за адресою саме він
    if (moneyOp && current.tid && current.pingTid === true) {
      verifying = true
      try {
        await link.send(requestOf('ping'))
      } catch (err) {
        failEarly(unavailable(cleanIpc(err?.message) || 'Не вдалося з’єднатися з терміналом'))
        return
      }
      timer = setTimeout(() => failEarly(unavailable('Термінал не відповів вчасно')), WAIT_MS.ping)
      return
    }
    sendRequest()
  }
  attempt()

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
    const reply = await pingTerminal(terminal, { waitMs: STATUS_PING_MS })
    // за адресою відповів інший термінал (Wi-Fi роздав цей IP іншому) — наш шукаємо далі
    if (otherTid(terminal, reply?.terminalId)) throw unavailable(`За адресою ${terminal.host} інший термінал (TID ${reply.terminalId}).`)
    setStatus(terminal, { state: 'ok' })
    learnTerminal(terminal, { tid: reply?.terminalId, pingTid: Boolean(reply?.terminalId) })
  } catch (err) {
    // немає за звичною адресою — пошукати в мережі (комп’ютер і термінал могли перейти на інший Wi-Fi магазину)
    const moved = !err?.busy && canRelocate(terminal) ? await hooks.relocate(terminal, { force: false }).catch(() => null) : null
    if (moved) setStatus(moved, { state: 'ok' })
    if (!moved || statusKey(moved) !== statusKey(terminal)) setStatus(terminal, { state: 'down', message: err?.message || 'Термінал не відповідає' })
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
 * lanOnly — лише мережа, без драйвера USB (пошук термінала, що змінив адресу).
 * → { found: [{ terminal, takenBy?, terminalId? }], subnets: ['192.168.1.0/24'], level }.
 */
export async function findTerminals({ taken = new Map(), lanOnly = false } = {}) {
  const level = terminalScanLevel()
  const usb = { connection: 'usb', port: TERMINAL_PORT.usb }
  const usbCheck =
    level !== 'none' && !lanOnly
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
          // відповідь — { terminalId } (TID, якщо термінал його називає) або null
          const ping = (host) => pingTerminal({ connection: 'network', host, port: TERMINAL_PORT.network }, { waitMs: FIND_PING_MS }).then(
            (reply) => reply ?? {},
            () => null
          )
          const answered = new Map(await Promise.all(hosts.map(async (host) => [host, taken.has(host) ? {} : await ping(host)])))
          // жоден не відповів — ще раз тих, у кого порт відкритий (термінал щойно прокинувся)
          if (hosts.length && ![...answered.values()].some(Boolean)) {
            await pause(FIND_RETRY_PAUSE_MS)
            for (const [host, ok] of await Promise.all(hosts.map(async (host) => [host, await ping(host)]))) answered.set(host, ok)
          }
          const found = hosts
            .filter((host) => answered.get(host))
            .map((host) => {
              const terminal = { connection: 'network', host, port: TERMINAL_PORT.network }
              const tid = answered.get(host)?.terminalId
              return taken.has(host) ? { terminal, takenBy: taken.get(host) } : { terminal, ...(tid ? { terminalId: tid } : {}) }
            })
          return { subnets: first.subnets ?? second.subnets ?? [], found }
        })()
      : Promise.resolve({ subnets: [], found: [] })
  const [usbFound, lan] = await Promise.all([usbCheck, lanCheck.catch(() => ({ subnets: [], found: [] }))])
  return { found: [...lan.found, ...usbFound], subnets: lan.subnets, level }
}
