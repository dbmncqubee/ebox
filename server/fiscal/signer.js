/**
 * Підпис КЕП на сервері EBox (каса на сервері, NETWORKS-PLAN.md, етап 0).
 * Уся криптографія — в окремому потоці (signer-worker.js) з офіційною бібліотекою ІІТ; тут — асинхронна
 * обгортка: операції йдуть по черзі (бібліотека тримає один ключ за раз), сервер при цьому не блокується.
 *
 *   signData(material, bytes, { timestamp, issuer }) → Uint8Array (CAdES, дані всередині; timestamp → CAdES-T)
 *   inspectKey(material) → { owner, taxId, issuer }
 *   verifySigned(bytes) → { signer, timeStamp, time, data }
 *   checkKeyForFiling(material), packReport(material, xml, dpsCert, opts), parseDpsContainer(bytes) — звітність ДПС
 *   materialFromStored({ data, password, certData, encCertData }) — запис kep_keys (data-URL) → { key, password, certificates }
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const here = path.dirname(fileURLToPath(import.meta.url))
const JOB_TIMEOUT_MS = 60_000

let worker = null
let nextId = 1
const pending = new Map()

function start() {
  if (worker) return worker
  const w = new Worker(path.join(here, 'signer-worker.js'))
  worker = w
  w.unref()
  w.on('message', ({ id, ok, result, error }) => {
    const job = pending.get(id)
    if (!job) return
    pending.delete(id)
    clearTimeout(job.timer)
    if (ok) job.resolve(result)
    else job.reject(Object.assign(new Error(error.message), { code: error.code }))
  })
  // зупинився саме ЦЕЙ потік: відмова лише його операціям (після перезапуску новий потік уже працює)
  const fail = (error) => {
    for (const [id, job] of pending) {
      if (job.w !== w) continue
      clearTimeout(job.timer)
      pending.delete(id)
      job.reject(Object.assign(new Error(`Потік підпису зупинився: ${error?.message ?? error}`), { code: 'SIGNER_DOWN' }))
    }
    if (worker === w) worker = null // наступна операція запустить потік заново
  }
  w.on('error', fail)
  w.on('exit', (code) => code !== 0 && fail(new Error(`код ${code}`)))
  return w
}

// збій самої бібліотеки (не пароль, не позначка часу): бібліотека живе в потоці днями, тисячі підписів — її пам’ять
// може «засмітитись». Тоді потік перезапускаємо (бібліотека з нуля, ~1 с) і повторюємо операцію один раз;
// перезапуск — не частіше ніж раз на хвилину. Підпис і перевірка ключа безпечно повторювати.
const RETRYABLE = new Set(['NO_KEY', 'LIBRARY'])
let restartedAt = 0

async function call(message) {
  try {
    return await callOnce(message)
  } catch (error) {
    // потік зупинився (зокрема — перезапуск через іншу операцію): просто ще раз, у новому потоці
    if (error.code === 'SIGNER_DOWN') return callOnce(message)
    if (!RETRYABLE.has(error.code) || Date.now() - restartedAt < 60_000) throw error
    restartedAt = Date.now()
    console.warn(`[signer] ${message.op}: ${error.message} — перезапускаємо потік підпису й повторюємо`)
    const old = worker
    worker = null
    await old?.terminate().catch(() => {})
    return callOnce(message)
  }
}

function callOnce(message) {
  const w = start()
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Object.assign(new Error('Підпис не завершився вчасно'), { code: 'SIGN_TIMEOUT' }))
    }, JOB_TIMEOUT_MS)
    pending.set(id, { resolve, reject, timer, w })
    w.postMessage({ id, ...message })
  })
}

const fromDataUrl = (text) => {
  const base64 = String(text ?? '').replace(/^data:[^,]*,/, '')
  return new Uint8Array(Buffer.from(base64, 'base64'))
}

export function materialFromStored(stored) {
  return {
    key: fromDataUrl(stored.data),
    password: stored.password,
    // сертифікат підпису і (окремим файлом) сертифікат шифрування — для звітності до ДПС
    certificates: [stored.certData, stored.encCertData].filter(Boolean).map(fromDataUrl),
  }
}

/** Завантажити бібліотеку заздалегідь (~1 с), щоб перший чек не чекав. */
export const warmupSigner = () => call({ op: 'warmup' })

export const signData = (material, data, { timestamp = false, issuer = null } = {}) =>
  call({ op: 'sign', material, data: new Uint8Array(data), timestamp, issuer })

export const inspectKey = (material) => call({ op: 'inspect', material })

export const verifySigned = (data) => call({ op: 'verify', data: new Uint8Array(data) })

/** Чи годиться ключ для звітності до ДПС → { ok, encCert, reason } (нічого не надсилає). */
export const checkKeyForFiling = (material) => call({ op: 'filingCheck', material })

/** Підписати документ і зашифрувати на сертифікат ДПС → { envelope, encCert, signer }. */
export const packReport = (material, data, recipient, { timestamp = true, issuer = null } = {}) =>
  call({ op: 'packReport', material, data: new Uint8Array(data), recipient: new Uint8Array(recipient), timestamp, issuer })

/** Розібрати контейнер ДПС бібліотекою ІІТ (без ключа) → { receipt, blocks }. */
export const parseDpsContainer = (data) => call({ op: 'parseContainer', data: new Uint8Array(data) })
