/**
 * Фіскалізація документів ПРРО у ДПС — онлайн і ОФЛАЙН (PRRO-DPS.md, специфікація ДПС).
 *
 * Онлайн: документ (XML 1251) підписується КЕП з позначкою часу → /doc → фіскальний номер.
 * Офлайн (немає зв’язку з ДПС — лише після згоди касира): документ 102 «Початок офлайн сесії»,
 * далі чеки / Z-звіти / зміни з фіскальними номерами «<сесія>.<№ у сесії>.<контрольне число>»,
 * ланцюжком гешів (PREVDOCHASH) і підписом без позначки часу; документи одразу пишуться на диск
 * (doc-store.js). Зв’язок відновився (перевірка щохвилини й подія «online») → «Завершення офлайн
 * сесії» (103) → пакети (≤ 100 документів, по черзі) → нова сесія від ДПС → знову онлайн.
 * Ліміти закону: 36 год на сесію, 168 год на місяць — стан показує, скільки минуло.
 *
 * Локальний номер документа (ORDERNUM) — наскрізний для каси, однаковий онлайн і офлайн.
 * Стан кас — localStorage «ebox.fiscal.registrars»: { [registrarId]: стан } (див. emptyState).
 * Усі дії однієї каси — по черзі (queue), щоб нумерація не роз’їхалася.
 */

import { showNotice } from '@/lib/notices'

import { controlNumber, sha256Hex } from './codec.js'
import { deleteDocs, docKey, getDoc, putDoc } from './doc-store.js'
import { canGoOffline, command, FiscalError, sendDocument, sendOfflinePackage, serverAlive, signDocument } from './transport.js'
import { DOC, kyivStamp, serviceDocXml, SUBTYPE, xmlBytes } from './xml.js'

const STATE_KEY = 'ebox.fiscal.registrars'
export const SESSION_LIMIT_H = 36
export const MONTH_LIMIT_H = 168
const WARN_SESSION_H = 30
const WARN_MONTH_H = 150
const PACKAGE_MAX_DOCS = 100
const PACKAGE_MAX_BASE64 = 140_000 // ≤ 200 КБ на запит разом із підписом
const MONITOR_MS = 60_000

/* ---------- стан ---------- */

const emptyState = (fiscal) => ({
  fiscal, // фіскальний номер ПРРО
  nextLocal: null, // наступний локальний номер документа (null — спершу запитати в ДПС)
  sessionId: null, // наступна офлайн сесія, видана ДПС, і її «секретне число»
  seed: null,
  monthlyMinutes: 0, // тривалість офлайн сесій за місяць (з ДПС) і за який місяць
  monthlyKey: null,
  offlineSupported: null,
  uncertain: null, // документ без відповіді ДПС, від якого касир відмовився: { localNum, kind, draft, at, fiscalNumber? }
  offline: null, // поточна офлайн сесія: { sessionId, seed, startedAt, n, lastHash, uncertainLocal, closed, sent, lastFinancialAt, error }
  lastSync: null, // { at, docs } — останні надіслані пакети
})

const listeners = new Set()
let cachedRaw = null
let cached = {}

function readAll() {
  let raw = null
  try {
    raw = localStorage.getItem(STATE_KEY)
  } catch {
    // без сховища
  }
  if (raw !== cachedRaw) {
    try {
      cached = JSON.parse(raw ?? 'null') ?? {}
    } catch {
      cached = {}
    }
    cachedRaw = raw
  }
  return cached
}

function writeState(registrarId, state) {
  const all = { ...readAll(), [registrarId]: state }
  const raw = JSON.stringify(all)
  try {
    localStorage.setItem(STATE_KEY, raw)
  } catch {
    throw new FiscalError('Не вдалося зберегти стан каси. Перевірте налаштування браузера.', { code: 'STORAGE' })
  }
  cached = all
  cachedRaw = raw
  listeners.forEach((listener) => listener())
}

const stateOf = (ctx) => ({ ...emptyState(ctx.fiscal), ...(readAll()[ctx.registrarId] ?? {}) })

/** Стани кас (той самий об’єкт, поки нічого не змінилось) — для useSyncExternalStore. */
export const getFiscalSnapshot = () => readAll()

export function subscribeFiscal(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === STATE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/* ---------- черга дій каси ---------- */

const queues = new Map()
let inFlight = 0
function queue(registrarId, action) {
  const previous = queues.get(registrarId) ?? Promise.resolve()
  inFlight += 1
  const next = previous.catch(() => {}).then(action)
  const done = () => {
    inFlight -= 1
  }
  next.then(done, done)
  queues.set(registrarId, next)
  return next
}
/** Документ каси зараз реєструється в ДПС (чек, зміна, Z-звіт) — інтерфейс не оновлюємо (lib/desktop-update.js). */
export const isFiscalBusy = () => inFlight > 0

/* ---------- згода касира на офлайн ---------- */

let confirmOffline = null
/** Інтерфейс реєструє діалог «Перейти в офлайн?»: (info) → Promise<boolean>. */
export function setOfflineConfirm(fn) {
  confirmOffline = fn
}

/* ---------- запити стану ---------- */

const monthKey = (date = new Date()) => kyivStamp(date).date.slice(2) // ММРРРР

/** «Запит стану ПРРО» → оновити нумерацію, офлайн сесію й ліміти. Повертає відповідь ДПС. */
async function refreshState(ctx, { withSession = false } = {}) {
  const st = stateOf(ctx)
  const request = { Command: 'TransactionsRegistrarState', NumFiscal: Number(ctx.fiscal) }
  if (withSession && st.offline) {
    request.OfflineSessionId = Number(st.offline.sessionId)
    request.OfflineSeed = Number(st.offline.seed)
  }
  const rs = (await command(request)) ?? {}
  const next = stateOf(ctx)
  if (!next.offline && rs.NextLocalNum) next.nextLocal = Number(rs.NextLocalNum)
  if (!next.offline && rs.OfflineSessionId && rs.OfflineSeed) {
    next.sessionId = String(rs.OfflineSessionId)
    next.seed = String(rs.OfflineSeed)
  }
  if (rs.OfflineSessionsMonthlyDuration != null) {
    next.monthlyMinutes = Number(rs.OfflineSessionsMonthlyDuration) || 0
    next.monthlyKey = monthKey()
  }
  if (rs.OfflineSupported != null) next.offlineSupported = Boolean(rs.OfflineSupported)
  writeState(ctx.registrarId, next)
  return rs
}

/* ---------- підпис і хеш ---------- */

const newUid = () => crypto.randomUUID().toUpperCase()

/* ---------- онлайн ---------- */

/**
 * Документ онлайн. prepare({ localNum, uid, date, time }) → { sum, build(offline) → xml }.
 * Помилка «невірний локальний номер» (7) — нумерацію беремо з ДПС і пробуємо ще раз.
 */
async function sendOnline(ctx, prepare, { retried = false } = {}) {
  const st = stateOf(ctx)
  const localNum = st.nextLocal
  const at = new Date()
  const doc = prepare({ localNum, uid: newUid(), ...kyivStamp(at) })
  const signed = await signDocument(xmlBytes(doc.build(null)), { offline: false })
  let ticket
  try {
    ticket = await sendDocument(signed)
  } catch (error) {
    if (error.code === 'REJECTED' && error.dpsCode === 7 && !retried) {
      await refreshState(ctx)
      return sendOnline(ctx, prepare, { retried: true })
    }
    if (error.code === 'UNREACHABLE' && error.sent) error.uncertainLocal = localNum
    throw error
  }
  const next = stateOf(ctx)
  next.nextLocal = localNum + 1
  if (ticket.offlineSessionId && ticket.offlineSeed) {
    next.sessionId = String(ticket.offlineSessionId)
    next.seed = String(ticket.offlineSeed)
  }
  writeState(ctx.registrarId, next)
  return { fiscalNumber: ticket.taxNum, offline: false, localNum, at: at.toISOString() }
}

/* ---------- офлайн ---------- */

/** Записати офлайн документ: № у сесії, контрольне число, геш попереднього, підпис, на диск. */
async function createOffline(ctx, prepare, { financial = true, kind = 'doc' } = {}) {
  const st = stateOf(ctx)
  const o = st.offline
  const n = o.n + 1
  const localNum = st.nextLocal
  const at = new Date()
  const stamp = kyivStamp(at)
  const doc = prepare({ localNum, uid: newUid(), ...stamp })
  // геш попереднього — з третього документа сесії (102 може змінитися: REVOKELASTONLINEDOC)
  const prevHash = n >= 3 ? o.lastHash : null
  const control = controlNumber({
    seed: o.seed,
    date: stamp.date,
    time: stamp.time,
    localNum,
    registrarFiscal: ctx.head.registrarFiscal,
    registrarLocal: ctx.head.registrarLocal,
    sum: doc.sum,
    prevHash,
  })
  const taxNum = `${o.sessionId}.${n}.${control}`
  const xml = doc.build({ taxNum, prevHash })
  const bytes = await signDocument(xmlBytes(xml), { offline: true })
  await putDoc({ key: docKey(ctx.registrarId, o.sessionId, n), registrarId: ctx.registrarId, sessionId: o.sessionId, n, localNum, kind, bytes })
  // геш документа — PREVDOCHASH наступного і «mac» у QR чека (Положення № 13, рядок 29: лише чеки, створені офлайн)
  const hash = await sha256Hex(bytes)
  const next = stateOf(ctx)
  next.nextLocal = localNum + 1
  next.offline = {
    ...next.offline,
    n,
    lastHash: hash,
    ...(financial ? { lastFinancialAt: at.toISOString() } : {}),
  }
  writeState(ctx.registrarId, next)
  return { fiscalNumber: taxNum, offline: true, controlNumber: control, mac: hash, localNum, at: at.toISOString() }
}

/**
 * Перейти в офлайн: документ 102. uncertainLocal — локальний номер онлайн документа, на який не
 * прийшла відповідь (після зв’язку перевіримо, чи ДПС його зареєструвала → REVOKELASTONLINEDOC).
 */
async function beginOffline(ctx, { uncertainLocal = null } = {}) {
  const st = stateOf(ctx)
  if (st.offline) return
  if (!st.sessionId || !st.seed || !st.nextLocal || st.offlineSupported === false) {
    throw new FiscalError(
      'Офлайн режим для цієї каси ще недоступний: ДПС видає номер офлайн сесії під час першого відкриття зміни з інтернетом.',
      { code: 'OFFLINE_UNAVAILABLE' }
    )
  }
  const localNum = st.nextLocal
  const at = new Date()
  const stamp = kyivStamp(at)
  const control = controlNumber({
    seed: st.seed,
    date: stamp.date,
    time: stamp.time,
    localNum,
    registrarFiscal: ctx.head.registrarFiscal,
    registrarLocal: ctx.head.registrarLocal,
  })
  const taxNum = `${st.sessionId}.1.${control}`
  const xml = serviceDocXml(ctx.head, { docType: DOC.OFFLINE_BEGIN, uid: newUid(), ...stamp, localNum, revokeLastOnline: false, offline: { taxNum } })
  const bytes = await signDocument(xmlBytes(xml), { offline: true })
  await putDoc({ key: docKey(ctx.registrarId, st.sessionId, 1), registrarId: ctx.registrarId, sessionId: st.sessionId, n: 1, localNum, kind: 'begin', bytes, xml })
  const next = stateOf(ctx)
  next.nextLocal = localNum + 1
  next.uncertain = null // документ без відповіді перевірить відкликання (REVOKELASTONLINEDOC у 102)
  next.offline = {
    sessionId: st.sessionId,
    seed: st.seed,
    startedAt: at.toISOString(),
    n: 1,
    lastHash: await sha256Hex(bytes),
    uncertainLocal,
    revokeChecked: uncertainLocal == null,
    closed: false,
    sent: 0,
    lastFinancialAt: null,
    error: null,
  }
  writeState(ctx.registrarId, next)
}

/* ---------- головне: зареєструвати документ ---------- */

/**
 * Зареєструвати документ каси: онлайн, а якщо ДПС недоступна — після згоди касира офлайн.
 * prepare({ localNum, uid, date, time }) → { sum: '0.00' | null, build({ taxNum, prevHash } | null) → xml }.
 * → { fiscalNumber, offline, controlNumber?, mac? (геш офлайн документа — для QR), localNum, at }
 */
export function register(ctx, prepare, { financial = true, kind = 'doc', draft = null } = {}) {
  return queue(ctx.registrarId, async () => {
    if (!stateOf(ctx).offline) {
      try {
        if (stateOf(ctx).nextLocal == null) await refreshState(ctx)
        return remember(ctx, kind, await sendOnline(ctx, prepare))
      } catch (error) {
        if (!canGoOffline(error)) throw error
        const agreed = confirmOffline ? await confirmOffline({ reason: error.message, registrarId: ctx.registrarId }) : false
        if (!agreed) {
          // документ міг дійти до ДПС (відповіді немає): запам’ятовуємо, при наступному зв’язку перевіримо
          if (error.uncertainLocal != null) {
            const next = stateOf(ctx)
            next.uncertain = { localNum: error.uncertainLocal, kind, draft, at: new Date().toISOString() }
            writeState(ctx.registrarId, next)
          }
          throw new FiscalError(`${error.message}. Документ не зареєстровано.`, { code: 'CANCELLED' })
        }
        const pending = stateOf(ctx).uncertain
        await beginOffline(ctx, { uncertainLocal: error.uncertainLocal ?? pending?.localNum ?? null })
        startMonitor()
      }
    }
    return remember(ctx, kind, await createOffline(ctx, prepare, { financial, kind }))
  })
}

/** Відкриття зміни: запам’ятати її фіскальний номер — ознака «зміну в ДПС відкрив саме цей пристрій». */
function remember(ctx, kind, result) {
  if (kind === 'open') {
    const next = stateOf(ctx)
    next.openShiftFiscal = result.fiscalNumber
    writeState(ctx.registrarId, next)
  }
  return result
}

const sentListeners = new Set()
/** Офлайн документи каси передано в ДПС: (registrarId) → void. */
export function onOfflineSent(listener) {
  sentListeners.add(listener)
  return () => sentListeners.delete(listener)
}

/* ---------- документ без відповіді, від якого касир відмовився ---------- */

/**
 * Касир відмовився від офлайну, а документ міг дійти до ДПС. При наступному зв’язку питаємо ДПС
 * («Запит відомостей про документ за локальним номером»):
 *   немає — забуваємо (номер вільний); є, але не чек (зміна, Z) — лише зсуваємо нумерацію;
 *   є чек → { localNum, fiscalNumber, draft, at } — касир вирішує: провести його в EBox чи сторнувати.
 * Немає зв’язку — null (перевіримо наступного разу; перейде в офлайн — допоможе відкликання в 102).
 */
export function checkUncertain(ctx) {
  return queue(ctx.registrarId, async () => {
    const st = stateOf(ctx)
    if (!st.uncertain || st.offline) return null
    if (st.uncertain.fiscalNumber) return { ...st.uncertain }
    let info
    try {
      info = await command({ Command: 'DocumentInfoByLocalNum', NumFiscal: Number(ctx.fiscal), NumLocal: st.uncertain.localNum })
    } catch (error) {
      if (canGoOffline(error)) return null
      throw error
    }
    const next = stateOf(ctx)
    if (!info?.NumFiscal) {
      next.uncertain = null
      writeState(ctx.registrarId, next)
      return null
    }
    next.nextLocal = Math.max(next.nextLocal ?? 0, st.uncertain.localNum + 1)
    if (st.uncertain.kind !== 'check' || info.Revoked || info.Storned) {
      next.uncertain = null
      writeState(ctx.registrarId, next)
      return null
    }
    next.uncertain = { ...st.uncertain, fiscalNumber: String(info.NumFiscal) }
    writeState(ctx.registrarId, next)
    return { ...next.uncertain }
  })
}

/** Чек «без відповіді» проведено в EBox — забути. */
export function clearUncertain(ctx) {
  return queue(ctx.registrarId, async () => {
    const next = stateOf(ctx)
    next.uncertain = null
    writeState(ctx.registrarId, next)
  })
}

/**
 * Сторнувати чек «без відповіді» (документ 0/5, ORDERSTORNUM): ДПС реєструє сторно з нульовою
 * сумою — у підсумках зміни того чека немає. Лише онлайн і лише одразу (це останній документ каси).
 */
export function stornoUncertain(ctx) {
  return queue(ctx.registrarId, async () => {
    const st = stateOf(ctx)
    const stornoNum = st.uncertain?.fiscalNumber
    if (!stornoNum) return null
    const result = await sendOnline(ctx, (doc) => ({
      sum: null,
      build: (offline) => serviceDocXml(ctx.head, { docType: DOC.SALE, docSubtype: SUBTYPE.STORNO, ...doc, stornoNum, offline }),
    }))
    const next = stateOf(ctx)
    next.uncertain = null
    writeState(ctx.registrarId, next)
    return { ...result, stornoOf: stornoNum }
  })
}

let askUncertain = null
/** Інтерфейс реєструє вікно «ДПС зареєструвала чек без відповіді»: (info) → Promise<'adopt'|'storno'|null>. */
export function setUncertainAsk(fn) {
  askUncertain = fn
}
export const askAboutUncertain = (info) => (askUncertain ? askUncertain(info) : Promise.resolve(null))

/* ---------- повернення в онлайн: пакети ---------- */

const knownCtx = new Map() // registrarId → ctx (для перевірки зв’язку у фоні)

/**
 * Надіслати документи офлайн сесії: 103 → пакети по черзі → нова сесія → онлайн.
 * → 'online' (усе надіслано), 'offline' (зв’язку ще немає), 'idle' (не було офлайну).
 */
export function syncOffline(ctxOrId) {
  const ctx = typeof ctxOrId === 'string' ? knownCtx.get(ctxOrId) : ctxOrId
  if (!ctx) return Promise.resolve('idle')
  knownCtx.set(ctx.registrarId, ctx)
  return queue(ctx.registrarId, async () => {
    if (!stateOf(ctx).offline) return 'idle'
    try {
      if (!(await serverAlive())) return 'offline'
      await refreshState(ctx, { withSession: true })
      let o = stateOf(ctx).offline

      // чек, на який не прийшла відповідь: якщо ДПС його зареєструвала — відкликаємо (у 102)
      if (!o.revokeChecked && o.sent === 0) {
        const info = await command({ Command: 'DocumentInfoByLocalNum', NumFiscal: Number(ctx.fiscal), NumLocal: o.uncertainLocal })
        if (info?.NumFiscal) {
          const key = docKey(ctx.registrarId, o.sessionId, 1)
          const begin = await getDoc(key)
          const xml = begin.xml.replace('<REVOKELASTONLINEDOC>false</REVOKELASTONLINEDOC>', '<REVOKELASTONLINEDOC>true</REVOKELASTONLINEDOC>')
          const bytes = await signDocument(xmlBytes(xml), { offline: true })
          await putDoc({ ...begin, xml, bytes })
        }
        const next = stateOf(ctx)
        next.offline = { ...next.offline, revokeChecked: true, revoked: Boolean(info?.NumFiscal) }
        writeState(ctx.registrarId, next)
      }

      // «Завершення офлайн сесії»
      if (!stateOf(ctx).offline.closed) {
        await createOffline(
          ctx,
          (doc) => ({ sum: null, build: (offline) => serviceDocXml(ctx.head, { docType: DOC.OFFLINE_END, ...doc, offline }) }),
          { financial: false, kind: 'end' }
        )
        const next = stateOf(ctx)
        next.offline = { ...next.offline, closed: true }
        writeState(ctx.registrarId, next)
      }

      // пакети по черзі: ≤ 100 документів і ≤ ~200 КБ
      o = stateOf(ctx).offline
      while (o.sent < o.n) {
        const docs = []
        let size = 0
        for (let n = o.sent + 1; n <= o.n && docs.length < PACKAGE_MAX_DOCS; n += 1) {
          const record = await getDoc(docKey(ctx.registrarId, o.sessionId, n))
          if (!record) throw new FiscalError(`Офлайн документ №${n} сесії ${o.sessionId} не знайдено на цьому пристрої`, { code: 'LOST' })
          const length = Math.ceil(record.bytes.length / 3) * 4
          if (docs.length && size + length > PACKAGE_MAX_BASE64) break
          docs.push(record.bytes)
          size += length
        }
        const answer = await sendOfflinePackage(docs)
        const next = stateOf(ctx)
        next.offline = { ...next.offline, sent: o.sent + docs.length, error: null }
        if (answer?.OfflineSessionId && answer?.OfflineSeed) {
          next.sessionId = String(answer.OfflineSessionId)
          next.seed = String(answer.OfflineSeed)
        }
        writeState(ctx.registrarId, next)
        o = next.offline
      }

      // усе прийнято: онлайн
      const done = stateOf(ctx)
      const keys = Array.from({ length: o.n }, (_, i) => docKey(ctx.registrarId, o.sessionId, i + 1))
      done.lastSync = { at: new Date().toISOString(), docs: o.n, sessionId: o.sessionId, startedAt: o.startedAt, revoked: Boolean(o.revoked) }
      done.offline = null
      writeState(ctx.registrarId, done)
      await deleteDocs(keys).catch(() => {})
      await refreshState(ctx).catch(() => {})
      sentListeners.forEach((listener) => listener(ctx.registrarId))
      showNotice({ title: 'Каса знову онлайн', text: `Офлайн документи (${o.n}) передано в ДПС` })
      return 'online'
    } catch (error) {
      if (canGoOffline(error)) return 'offline'
      const next = stateOf(ctx)
      if (next.offline) {
        next.offline = { ...next.offline, error: error.message, errorAt: new Date().toISOString() }
        writeState(ctx.registrarId, next)
      }
      throw error
    }
  })
}

/* ---------- фонова перевірка зв’язку ---------- */

let monitor = null
function tick() {
  for (const [registrarId, st] of Object.entries(readAll())) {
    // зупинились на відмові ДПС (не зв’язок) — повтор лише вручну, щоб не смикати сервер щохвилини
    if (st?.offline && !st.offline.error && knownCtx.has(registrarId)) syncOffline(registrarId).catch(() => {})
  }
}

/** Перевіряти зв’язок щохвилини (і щойно браузер каже «online»), поки є офлайн сесії. */
export function startMonitor() {
  if (monitor || typeof window === 'undefined') return
  monitor = setInterval(tick, MONITOR_MS)
  window.addEventListener('online', tick)
}

/** Каса відома движку (для фонового надсилання після перезапуску програми). */
export function rememberContext(ctx) {
  knownCtx.set(ctx.registrarId, ctx)
  if (stateOf(ctx).offline) startMonitor()
}

/* ---------- для інтерфейсу ---------- */

/**
 * Стан офлайн режиму каси (або null — онлайн):
 * { since, sessionHours, monthHours, level: 'ok'|'warn'|'over', docs, error, sessionId }.
 * monthHours — з ДПС за місяць до переходу в офлайн + поточна сесія.
 */
export function offlineInfo(registrarState, now = Date.now()) {
  const o = registrarState?.offline
  if (!o) return null
  const sessionHours = (now - new Date(o.startedAt).getTime()) / 3_600_000
  const before = registrarState.monthlyKey === monthKey(new Date(now)) ? registrarState.monthlyMinutes / 60 : 0
  const monthHours = before + sessionHours
  const level =
    sessionHours >= SESSION_LIMIT_H || monthHours >= MONTH_LIMIT_H
      ? 'over'
      : sessionHours >= WARN_SESSION_H || monthHours >= WARN_MONTH_H
        ? 'warn'
        : 'ok'
  return { since: o.startedAt, sessionHours, monthHours, level, docs: o.n, sent: o.sent, error: o.error ?? null, sessionId: o.sessionId }
}
