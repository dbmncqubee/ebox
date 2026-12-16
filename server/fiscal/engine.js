/**
 * Рушій каси НА СЕРВЕРІ: онлайн → офлайн сесія 102 → документи з контрольними числами й
 * ланцюжком гешів → 103 → пакети. Сервер EBox — єдиний «пристрій» каси:
 *   - ДПС не відповідає → офлайн АВТОМАТИЧНО (як у Checkbox): термінали продають далі, чек позначено «офлайн»;
 *   - стан і офлайн документи — у сховищі (store.js: Postgres), не в браузері;
 *   - підпис — ключем КЕП касира цієї зміни (ctx.transport, server/fiscal/signer.js);
 *   - усі дії однієї каси — по черзі (нумерація ДПС наскрізна для каси).
 *
 * ctx = { registrarId, fiscal, head, transport }; head — реквізити каси (src/lib/fiscal/docs.js, xml.js).
 * createFiscalEngine({ store, onEvent, resolveContext }) → { register, registrarState, registerDevice, syncOffline, getState, tick,
 *   pendingRegistrars, known }; offlineInfo(state) — окремий експорт.
 * resolveContext(registrarId, state) → ctx | null — ctx каси без дії людини (server/cash.js): після перезапуску сервера
 *   (кожна викладка) у пам’яті кас немає, а офлайн документи треба передати в ДПС протягом 1 год після появи зв’язку (Порядок 317).
 * onEvent({ type: 'offline' | 'online' | 'sync-error', registrarId, ... }) — для журналу й повідомлень терміналам.
 */
import { randomUUID } from 'node:crypto'

import { controlNumber, sha256Hex } from '../../src/lib/fiscal/codec.js'
import { canGoOffline, FiscalError } from '../../src/lib/fiscal/errors.js'
import { DOC, kyivStamp, serviceDocXml, xmlBytes } from '../../src/lib/fiscal/xml.js'

export const SESSION_LIMIT_H = 36
export const MONTH_LIMIT_H = 168
const PACKAGE_MAX_DOCS = 100
const PACKAGE_MAX_BASE64 = 140_000

const emptyState = (fiscal) => ({
  fiscal,
  nextLocal: null, // наступний локальний номер (null — спершу запитати в ДПС)
  sessionId: null, // наступна офлайн сесія від ДПС і її «секретне число»
  seed: null,
  monthlyMinutes: 0,
  monthlyKey: null,
  offlineSupported: null,
  offline: null, // { sessionId, seed, startedAt, n, lastHash, uncertainLocal, revokeChecked, closed, sent, lastFinancialAt, error }
  lastSync: null,
  openShiftFiscal: null,
})

const monthKey = (date = new Date()) => kyivStamp(date).date.slice(2)
const newUid = () => randomUUID().toUpperCase()
const docKey = (registrarId, sessionId, n) => `${registrarId}:${sessionId}:${n}`

// фонова передача після помилки (не «немає зв’язку» — тоді пробуємо щохвилини): 1, 2, 5, 10, 15 хв, далі кожні 15 хв
export const RETRY_MINUTES = [1, 2, 5, 10, 15]
const retryDelayMs = (attempt) => RETRY_MINUTES[Math.min(Math.max(attempt, 1), RETRY_MINUTES.length) - 1] * 60_000

/**
 * Помилка, яку повтор не виправить: ДПС відмовила в пакеті (документ невірний, сертифікат касира тощо) або офлайн документа
 * немає в сховищі. Такі самі не повторюємо — чекаємо людину (наступний чек, закриття зміни, інший ключ касира).
 */
// ДПС «зайнята» / перевантажена (429, 5xx) — це тимчасово: повторюємо самі, людину не кличемо
const passing = (error) => error?.status === 429 || error?.status >= 500
const needsPerson = (error, stage) => error?.code === 'LOST' || (error?.code === 'REJECTED' && stage === 'package' && !passing(error))
// пакет точно не прийнято: ДПС відповіла відмовою (не 429 / 5xx), шлюз 502 до ДПС, або не вдалося підписати (нічого не надіслано)
const surelyNotSent = (error) =>
  (error?.code === 'REJECTED' && !passing(error)) || (error?.code === 'UNREACHABLE' && error.sent === false) || ['SIGN', 'NO_KEY', 'TSP'].includes(error?.code)

export function createFiscalEngine({ store, onEvent = () => {}, resolveContext = null }) {
  const queues = new Map()
  const known = new Map() // registrarId → ctx (для фонової передачі офлайн документів)

  function queue(registrarId, action) {
    const previous = queues.get(registrarId) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(action)
    queues.set(registrarId, next)
    return next
  }

  const load = async (ctx) => ({ ...emptyState(ctx.fiscal), ...((await store.loadState(ctx.registrarId)) ?? {}) })
  const save = (ctx, state) => store.saveState(ctx.registrarId, ctx.fiscal, state)

  /** «Запит стану ПРРО» → нумерація, офлайн сесія, ліміти. */
  async function refreshState(ctx, { withSession = false } = {}) {
    const st = await load(ctx)
    const request = { Command: 'TransactionsRegistrarState', NumFiscal: Number(ctx.fiscal) }
    if (withSession && st.offline) {
      request.OfflineSessionId = Number(st.offline.sessionId)
      request.OfflineSeed = Number(st.offline.seed)
    }
    const rs = (await ctx.transport.command(request)) ?? {}
    const next = await load(ctx)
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
    await save(ctx, next)
    return rs
  }

  /* ---------- онлайн ---------- */

  async function sendOnline(ctx, prepare, { retried = false, onLocal = null } = {}) {
    const st = await load(ctx)
    const localNum = st.nextLocal
    const at = new Date()
    const doc = prepare({ localNum, uid: newUid(), ...kyivStamp(at) })
    const signed = await ctx.transport.signDocument(xmlBytes(doc.build(null)), { offline: false })
    // документ «відправляється» з цим номером — записати ДО ДПС (server/cash-pending.js): упаде запис після ДПС — знайдемо за номером
    await onLocal?.({ localNum, offline: false })
    let ticket
    try {
      ticket = await ctx.transport.sendDocument(signed)
    } catch (error) {
      // «невірний локальний номер» — нумерацію з ДПС і ще раз
      if (error.code === 'REJECTED' && error.dpsCode === 7 && !retried) {
        await refreshState(ctx)
        return sendOnline(ctx, prepare, { retried: true, onLocal })
      }
      if (error.code === 'UNREACHABLE' && error.sent) error.uncertainLocal = localNum
      throw error
    }
    const next = await load(ctx)
    next.nextLocal = localNum + 1
    if (ticket.offlineSessionId && ticket.offlineSeed) {
      next.sessionId = String(ticket.offlineSessionId)
      next.seed = String(ticket.offlineSeed)
    }
    await save(ctx, next)
    return { fiscalNumber: ticket.taxNum, offline: false, localNum, at: at.toISOString() }
  }

  /* ---------- офлайн ---------- */

  // extra — поля офлайн сесії, що записуються разом із документом (103: closed і end — одним записом, без «напів-закритої» сесії)
  async function createOffline(ctx, prepare, { financial = true, kind = 'doc', onLocal = null, extra = null } = {}) {
    const st = await load(ctx)
    const o = st.offline
    const n = o.n + 1
    const localNum = st.nextLocal
    const at = new Date()
    const stamp = kyivStamp(at)
    const doc = prepare({ localNum, uid: newUid(), ...stamp })
    const prevHash = n >= 3 ? o.lastHash : null // з третього документа сесії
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
    const bytes = await ctx.transport.signDocument(xmlBytes(xml), { offline: true })
    // геш документа — PREVDOCHASH наступного і «mac» у QR чека (Положення № 13, рядок 29: лише чеки, створені офлайн)
    const hash = await sha256Hex(bytes)
    // офлайн документ піде в ДПС пакетом, щойно ляже в сховище: його номер і фіскальний номер — записати раніше
    await onLocal?.({ localNum, offline: true, planned: { fiscalNumber: taxNum, offline: true, controlNumber: control, mac: hash, localNum, at: at.toISOString() } })
    await store.putDoc({ key: docKey(ctx.registrarId, o.sessionId, n), registrarId: ctx.registrarId, sessionId: o.sessionId, n, localNum, kind, bytes })
    const next = await load(ctx)
    next.nextLocal = localNum + 1
    next.offline = { ...next.offline, n, lastHash: hash, ...(financial ? { lastFinancialAt: at.toISOString() } : {}), ...(extra ?? {}) }
    await save(ctx, next)
    return { fiscalNumber: taxNum, offline: true, controlNumber: control, mac: hash, localNum, at: at.toISOString() }
  }

  /**
   * 103 «Завершення офлайн сесії» створено, а пакет із ним ДПС ще не прийняла — і треба провести ще документ (аудит 2026-12-13):
   * документ ПІСЛЯ 103 ДПС у пакеті не прийме (чек у покупця є, а в ДПС його не буде). Тому:
   *   - 103 точно не дійшов до ДПС — прибираємо його (номер, геш, локальний номер — як до нього), сесія знову відкрита;
   *   - міг дійти (обрив без відповіді) — нічого не дописуємо: хай спершу ДПС відповість (фонова передача щохвилини);
   *   - ДПС уже прийняла всі пакети, а сесію не завершили (перезапуск посередині) — завершуємо її й починаємо нову.
   */
  async function reopenOffline(ctx) {
    const st = await load(ctx)
    const o = st.offline
    if (!o?.closed) return
    if (o.sent >= o.n) {
      await finishOffline(ctx)
      return beginOffline(ctx, { reason: 'ДПС не відповідає' })
    }
    if (o.endMaybeSent || !o.end) {
      throw new FiscalError('ДПС ще не підтвердила завершення офлайн сесії. Спробуйте провести документ за хвилину.', { code: 'OFFLINE_CLOSING' })
    }
    await store.deleteDocs([docKey(ctx.registrarId, o.sessionId, o.n)])
    const next = await load(ctx)
    next.nextLocal = o.end.localNum
    next.offline = { ...next.offline, n: o.n - 1, lastHash: o.end.prevHash, closed: false, end: null, endMaybeSent: false }
    await save(ctx, next)
  }

  /** Усі документи сесії (і 103) ДПС прийняла: каса знову онлайн. → скільки документів. */
  async function finishOffline(ctx) {
    const done = await load(ctx)
    const o = done.offline
    const keys = Array.from({ length: o.n }, (_, i) => docKey(ctx.registrarId, o.sessionId, i + 1))
    done.lastSync = { at: new Date().toISOString(), docs: o.n, sessionId: o.sessionId, startedAt: o.startedAt, revoked: Boolean(o.revoked) }
    done.offline = null
    await save(ctx, done)
    await store.deleteDocs(keys).catch(() => {})
    return o.n
  }

  /**
   * Офлайн документ лягає в сховище (putDoc) ДО стану каси з n + 1 (saveState) — сервер міг перезапуститись між ними (викладка;
   * аудит 2026-12-13). Тоді чек у покупця й в EBox є, а стан про нього «не знає»: наступний документ узяв би той самий номер і
   * затер би його — у ДПС цього чека не було б. Тому перед новим документом і перед пакетом — дочитати записані документи в стан.
   */
  async function catchUpDocs(ctx) {
    const st = await load(ctx)
    let o = st.offline
    if (!o) return
    let found = false
    for (;;) {
      const doc = await store.getDoc(docKey(ctx.registrarId, o.sessionId, o.n + 1))
      if (!doc) break
      const end = doc.kind === 'end' ? { closed: true, end: { localNum: doc.localNum, prevHash: o.lastHash }, endMaybeSent: false } : {}
      o = { ...o, n: o.n + 1, lastHash: await sha256Hex(doc.bytes), ...end }
      st.nextLocal = Math.max(Number(st.nextLocal) || 0, Number(doc.localNum) + 1)
      found = true
    }
    if (!found) return
    st.offline = o
    await save(ctx, st)
  }

  async function beginOffline(ctx, { uncertainLocal = null, reason = '' } = {}) {
    const st = await load(ctx)
    if (st.offline) return
    if (!st.sessionId || !st.seed || !st.nextLocal || st.offlineSupported === false) {
      throw new FiscalError(
        'ДПС не відповідає, а офлайн режим для цієї каси ще недоступний: номер офлайн сесії ДПС видає під час першого документа з інтернетом.',
        { code: 'OFFLINE_UNAVAILABLE' }
      )
    }
    const localNum = st.nextLocal
    const at = new Date()
    const stamp = kyivStamp(at)
    const control = controlNumber({ seed: st.seed, date: stamp.date, time: stamp.time, localNum, registrarFiscal: ctx.head.registrarFiscal, registrarLocal: ctx.head.registrarLocal })
    const taxNum = `${st.sessionId}.1.${control}`
    const xml = serviceDocXml(ctx.head, { docType: DOC.OFFLINE_BEGIN, uid: newUid(), ...stamp, localNum, revokeLastOnline: false, offline: { taxNum } })
    const bytes = await ctx.transport.signDocument(xmlBytes(xml), { offline: true })
    await store.putDoc({ key: docKey(ctx.registrarId, st.sessionId, 1), registrarId: ctx.registrarId, sessionId: st.sessionId, n: 1, localNum, kind: 'begin', bytes, xml })
    const next = await load(ctx)
    next.nextLocal = localNum + 1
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
    await save(ctx, next)
    onEvent({ type: 'offline', registrarId: ctx.registrarId, reason, at: at.toISOString() })
  }

  /* ---------- головне ---------- */

  /**
   * Зареєструвати документ каси: онлайн; ДПС недоступна — автоматично офлайн.
   * prepare({ localNum, uid, date, time }) → { sum: '0.00' | null, build({ taxNum, prevHash } | null) → xml }.
   * → { fiscalNumber, offline, controlNumber?, localNum, at }
   */
  function register(ctx, prepare, { financial = true, kind = 'doc', onLocal = null } = {}) {
    known.set(ctx.registrarId, ctx)
    return queue(ctx.registrarId, async () => {
      if (!(await load(ctx)).offline) {
        try {
          if ((await load(ctx)).nextLocal == null) await refreshState(ctx)
          return await remember(ctx, kind, await sendOnline(ctx, prepare, { onLocal }))
        } catch (error) {
          if (!canGoOffline(error)) throw error
          await beginOffline(ctx, { uncertainLocal: error.uncertainLocal ?? null, reason: error.message })
        }
      }
      // документ, записаний перед перезапуском, — у стан (інакше новий його затре); 103 уже створено, але не передано — у
      // закриту сесію не дописуємо
      await catchUpDocs(ctx)
      await reopenOffline(ctx)
      return remember(ctx, kind, await createOffline(ctx, prepare, { financial, kind, onLocal }))
    })
  }

  async function remember(ctx, kind, result) {
    if (kind === 'open') {
      const next = await load(ctx)
      next.openShiftFiscal = result.fiscalNumber
      await save(ctx, next)
    }
    return result
  }

  /** Стан ПРРО в ДПС (онлайн): відкрита зміна, касир. null — немає зв’язку або каса в офлайні. */
  function registrarState(ctx) {
    known.set(ctx.registrarId, ctx)
    return queue(ctx.registrarId, async () => {
      if ((await load(ctx)).offline) return null
      try {
        return await refreshState(ctx)
      } catch (error) {
        if (canGoOffline(error)) return null
        throw error
      }
    })
  }

  /** Реєстрація пристрою в ДПС: сервер EBox — єдиний пристрій каси. → DeviceId у ДПС | null (немає зв’язку). */
  function registerDevice(ctx, deviceId, { forced = false } = {}) {
    return queue(ctx.registrarId, async () => {
      if ((await load(ctx)).offline) return null
      try {
        const answer = await ctx.transport.command({ Command: 'DeviceRegister', NumFiscal: Number(ctx.fiscal), DeviceId: deviceId, Forced: Boolean(forced) })
        return answer?.DeviceId ?? null
      } catch (error) {
        if (canGoOffline(error)) return null
        throw error
      }
    })
  }

  /* ---------- повернення в онлайн ---------- */

  const silentAt = new Map() // registrarId → коли ДПС востаннє не відповіла на перевірку зв’язку

  /**
   * 103 → пакети → нова сесія → онлайн. → 'online' | 'offline' (ще немає зв’язку) | 'idle'.
   * quietMs — ДПС не відповіла менш ніж стільки тому: не питаємо знову (чек на касі не чекає), одразу 'offline'.
   */
  function syncOffline(ctx, { quietMs = 0 } = {}) {
    known.set(ctx.registrarId, ctx)
    if (quietMs > 0 && Date.now() - (silentAt.get(ctx.registrarId) ?? 0) < quietMs) return Promise.resolve('offline')
    return queue(ctx.registrarId, async () => {
      if (!(await load(ctx)).offline) return 'idle'
      // документ, записаний перед перезапуском, — теж у пакет (catchUpDocs)
      await catchUpDocs(ctx)
      let stage = 'state' // 'package' — ДПС відповіла помилкою на сам пакет
      let withEnd = false // пакет, що йде зараз, — з 103
      try {
        if (!(await ctx.transport.serverAlive())) {
          silentAt.set(ctx.registrarId, Date.now())
          return 'offline'
        }
        silentAt.delete(ctx.registrarId)
        await refreshState(ctx, { withSession: true })
        let o = (await load(ctx)).offline

        // документ без відповіді перед офлайном: якщо ДПС його зареєструвала — відкликаємо (у 102)
        if (!o.revokeChecked && o.sent === 0) {
          const info = await ctx.transport.command({ Command: 'DocumentInfoByLocalNum', NumFiscal: Number(ctx.fiscal), NumLocal: o.uncertainLocal })
          if (info?.NumFiscal) {
            const begin = await store.getDoc(docKey(ctx.registrarId, o.sessionId, 1))
            const xml = begin.xml.replace('<REVOKELASTONLINEDOC>false</REVOKELASTONLINEDOC>', '<REVOKELASTONLINEDOC>true</REVOKELASTONLINEDOC>')
            await store.putDoc({ ...begin, xml, bytes: await ctx.transport.signDocument(xmlBytes(xml), { offline: true }) })
          }
          const next = await load(ctx)
          next.offline = { ...next.offline, revokeChecked: true, revoked: Boolean(info?.NumFiscal) }
          await save(ctx, next)
        }

        // 103 створено, а пакет із ним міг дійти до ДПС без відповіді — спершу питаємо ДПС за його локальним номером
        o = (await load(ctx)).offline
        if (o.closed && o.endMaybeSent && o.sent < o.n && o.end) {
          const info = await ctx.transport.command({ Command: 'DocumentInfoByLocalNum', NumFiscal: Number(ctx.fiscal), NumLocal: o.end.localNum })
          const next = await load(ctx)
          next.offline = { ...next.offline, endMaybeSent: false, ...(info?.NumFiscal ? { sent: next.offline.n } : {}) }
          await save(ctx, next)
        }

        o = (await load(ctx)).offline
        while (!o.closed || o.sent < o.n) {
          // 103 — лише коли решта документів сесії разом із ним іде цим же заходом (аудит 2026-12-13): раніше 103 створювався
          // наперед, пакет не проходив — і наступні чеки дописувались у вже завершену сесію, якої ДПС не прийме
          if (!o.closed && o.n - o.sent < PACKAGE_MAX_DOCS) {
            const before = await load(ctx)
            await createOffline(ctx, (doc) => ({ sum: null, build: (offline) => serviceDocXml(ctx.head, { docType: DOC.OFFLINE_END, ...doc, offline }) }), {
              financial: false,
              kind: 'end',
              // як «відкрити» сесію назад, якщо пакет із 103 точно не дійшов (reopenOffline)
              extra: { closed: true, end: { localNum: before.nextLocal, prevHash: before.offline.lastHash }, endMaybeSent: false },
            })
            o = (await load(ctx)).offline
          }
          const docs = []
          let size = 0
          let last = o.sent
          for (let n = o.sent + 1; n <= o.n && docs.length < PACKAGE_MAX_DOCS; n += 1) {
            const record = await store.getDoc(docKey(ctx.registrarId, o.sessionId, n))
            if (!record) throw new FiscalError(`Офлайн документ №${n} сесії ${o.sessionId} не знайдено`, { code: 'LOST' })
            const length = Math.ceil(record.bytes.length / 3) * 4
            if (docs.length && size + length > PACKAGE_MAX_BASE64) break
            docs.push(record.bytes)
            size += length
            last = n
          }
          stage = 'package'
          withEnd = o.closed && last === o.n
          const answer = await ctx.transport.sendOfflinePackage(docs)
          stage = 'state'
          withEnd = false
          const next = await load(ctx)
          next.offline = { ...next.offline, sent: o.sent + docs.length, error: null, errorAt: null, attempts: 0, retryAt: null, fatal: false }
          if (answer?.OfflineSessionId && answer?.OfflineSeed) {
            next.sessionId = String(answer.OfflineSessionId)
            next.seed = String(answer.OfflineSeed)
          }
          await save(ctx, next)
          o = next.offline
        }

        const docs = await finishOffline(ctx)
        await refreshState(ctx).catch(() => {})
        onEvent({ type: 'online', registrarId: ctx.registrarId, docs })
        return 'online'
      } catch (error) {
        // пакет із 103 лишився без відповіді (обрив, 5xx) — ДПС могла його прийняти: у сесію більше не дописуємо (reopenOffline)
        if (withEnd && !surelyNotSent(error)) {
          const next = await load(ctx)
          if (next.offline?.closed) {
            next.offline = { ...next.offline, endMaybeSent: true }
            await save(ctx, next)
          }
        }
        if (canGoOffline(error)) return 'offline'
        const next = await load(ctx)
        const fatal = needsPerson(error, stage)
        if (next.offline) {
          // помилка — не назавжди: наступна спроба через 1, 2, 5, 10, 15 хв…; лише «повтор не допоможе» — чекаємо людину
          const attempts = (next.offline.attempts ?? 0) + 1
          const now = Date.now()
          next.offline = {
            ...next.offline,
            error: error.message,
            errorAt: new Date(now).toISOString(),
            attempts,
            fatal,
            retryAt: fatal ? null : new Date(now + retryDelayMs(attempts)).toISOString(),
          }
          await save(ctx, next)
        }
        onEvent({ type: 'sync-error', registrarId: ctx.registrarId, error: error.message, fatal })
        throw error
      }
    })
  }

  /** Каси з непереданими офлайн документами — зі сховища (не з пам’яті процесу): [{ registrarId, state }]. */
  async function pendingRegistrars() {
    return (await store.listStates()).filter(({ state }) => state?.offline)
  }

  /**
   * Фонова перевірка (щохвилини й одразу після старту сервера): усі каси з офлайн документами в сховищі — передати в ДПС.
   * ctx — з пам’яті (була дія на касі) або resolveContext (після перезапуску). Після помилки — наступна спроба в retryAt;
   * fatal (ДПС відмовила в пакеті) — самі не повторюємо. → скільки кас спробували.
   */
  let ticking = null
  function tick(now = Date.now()) {
    // попереднє коло ще йде (ДПС довго не відповідає) — не дублюємо
    if (!ticking) ticking = runTick(now).finally(() => (ticking = null))
    return ticking
  }
  async function runTick(now) {
    const due = (await pendingRegistrars()).filter(({ state }) => !state.offline.fatal && !(state.offline.retryAt && Date.parse(state.offline.retryAt) > now))
    const tried = await Promise.all(
      due.map(async ({ registrarId, state }) => {
        let ctx = known.get(registrarId)
        if (!ctx && resolveContext) {
          ctx = await Promise.resolve()
            .then(() => resolveContext(registrarId, state))
            .catch(() => null)
          if (ctx) known.set(registrarId, ctx)
        }
        if (!ctx) return false
        const result = await syncOffline(ctx).catch(() => 'error')
        // помилка — наступного разу свіжий ctx (касира чи його ключ могли змінити)
        if (result === 'error' && resolveContext) known.delete(registrarId)
        return true
      })
    )
    return tried.filter(Boolean).length
  }

  const getState = (ctx) => load(ctx)

  /**
   * Чи є документ з цим локальним номером у ДПС (власник 2026-12-12: «Налоговая чек приняла, а наша база не записала исправь»):
   * → { status: 'yes' (зареєстровано; fiscalNumber — номер ДПС) | 'no' (немає, відкликано, сторновано — можна надсилати знову) |
   * 'unknown' (ДПС не відповідає) }.
   * offline — документ створено офлайн: він у ДПС, якщо лежить у сховищі (піде пакетом) або вже переданий.
   */
  function documentByLocal(ctx, localNum, { offline = false } = {}) {
    known.set(ctx.registrarId, ctx)
    return queue(ctx.registrarId, async () => {
      if (offline && (await store.hasLocal(ctx.registrarId, localNum))) return { status: 'yes' }
      const st = await load(ctx)
      if (st.offline) {
        // онлайн документ без відповіді перед офлайном — 102 його відкликає (REVOKELASTONLINEDOC): у ДПС його не буде
        if (!offline && Number(st.offline.uncertainLocal) === Number(localNum)) return { status: 'no' }
        return { status: offline ? 'no' : 'unknown' }
      }
      try {
        const info = await ctx.transport.command({ Command: 'DocumentInfoByLocalNum', NumFiscal: Number(ctx.fiscal), NumLocal: Number(localNum) })
        return info?.NumFiscal && !info.Revoked && !info.Storned ? { status: 'yes', fiscalNumber: String(info.NumFiscal) } : { status: 'no' }
      } catch (error) {
        if (canGoOffline(error)) return { status: 'unknown' }
        throw error
      }
    })
  }

  return { register, registrarState, registerDevice, syncOffline, getState, documentByLocal, tick, pendingRegistrars, known }
}

const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Що сказати людині про помилку передачі офлайн документів (або null). */
function sendProblem(o) {
  if (!o?.error) return null
  if (o.fatal) {
    return `ДПС не прийняла офлайн документи: ${o.error}. Самі більше не надсилаємо — потрібна ваша дія (наприклад, інший ключ касира); наступний чек або закриття зміни надішле їх ще раз.`
  }
  const at = o.retryAt ? ` о ${KYIV_TIME.format(new Date(o.retryAt))}` : ''
  return `Не вдалося надіслати офлайн документи в ДПС: ${o.error}. Спробуємо ще раз${at}.`
}

/**
 * Стан офлайну каси (або null): { since, sessionHours, monthHours, level, docs, sent, error, fatal, retryAt, attempts, problem,
 * sessionId }; problem — готовий текст для людини про помилку передачі.
 */
export function offlineInfo(state, now = Date.now()) {
  const o = state?.offline
  if (!o) return null
  const sessionHours = (now - new Date(o.startedAt).getTime()) / 3_600_000
  const before = state.monthlyKey === monthKey(new Date(now)) ? state.monthlyMinutes / 60 : 0
  const monthHours = before + sessionHours
  const level = sessionHours >= SESSION_LIMIT_H || monthHours >= MONTH_LIMIT_H ? 'over' : sessionHours >= 30 || monthHours >= 150 ? 'warn' : 'ok'
  return {
    since: o.startedAt,
    sessionHours,
    monthHours,
    level,
    docs: o.n,
    sent: o.sent,
    error: o.error ?? null,
    fatal: Boolean(o.fatal),
    retryAt: o.retryAt ?? null,
    attempts: o.attempts ?? 0,
    problem: sendProblem(o),
    sessionId: o.sessionId,
  }
}
