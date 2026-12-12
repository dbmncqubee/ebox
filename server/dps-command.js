/**
 * Команди фіскального сервера ДПС (fs.tax.gov.ua/fs/cmd), підписані ключем організації на сервері, лише читання — каси й
 * касири організації (server/fops.js: Objects, Operators).
 */
import { randomUUID } from 'node:crypto'

import { ApiError } from './auth.js'
import { dpsMessage } from './fiscal/errors.js'
import { DPS_BASE } from './fiscal/transport.js'
import { signData } from './fiscal/signer.js'

// ДПС НЕ приймає кілька запитів одним ключом одночасно («Наразі триває обробка іншого запиту», лог 2026-11-18) —
// тому по одному; усі команди одного РНОКПП ідуть однією чергою (lane), навіть із різних запитів до EBox
const BUSY = /обробка іншого запиту/i
const lanes = new Map()
/** fn — після всіх попередніх у черзі key. */
function inLane(key, fn) {
  const run = (lanes.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  const tail = run.catch(() => {})
  lanes.set(key, tail)
  tail.then(() => lanes.get(key) === tail && lanes.delete(key))
  return run
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const TIMEOUT_MS = 20_000
// перевірки з тестовою ДПС (scripts/server-fops-selftest.mjs): команди без підпису — ЛИШЕ коли ДПС на localhost (як server/cash.js)
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_FS_BASE ?? '')


/**
 * Команда фіскального сервера в черзі ключа (lane — РНОКПП); ДПС відповіла «обробка іншого запиту» (ключ зайнятий,
 * напр. касою на сервері) — ще до 6 спроб з паузою 0,5…3 с.
 */
export async function command(material, issuer, body, { raw = false, lane = 'default' } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await inLane(lane, () => commandOnce(material, issuer, body, { raw, lane }))
    } catch (error) {
      if (!BUSY.test(error?.dpsText ?? error?.message ?? '') || attempt >= 6) throw error
      await sleep(500 * (attempt + 1))
    }
  }
}

/** Відмова ДПС → ApiError «що сталося. що робити» (server/fiscal/errors.js); dpsText — сирий текст ДПС (для «зайнята» й журналу). */
function dpsFailure(text, { status = 0, dpsCode = null, code }) {
  const error = new ApiError(502, dpsMessage({ code: 'REJECTED', message: text, status, dpsCode }), { code })
  error.dpsText = text
  return error
}

/** Команда фіскального сервера, підписана ключем власника. raw — повернути байти (Z-звіт), інакше JSON. */
async function commandOnce(material, issuer, body, { raw = false, lane = 'default' } = {}) {
  // тестова ДПС без підпису не знає, чий ключ: підказуємо код (лише перевірки, scripts/fake-dps.mjs)
  const test = UNSIGNED_FOR_TEST && /^\d{8,10}$/.test(lane) ? { TestSignerTin: lane } : {}
  const bytes = new TextEncoder().encode(JSON.stringify({ UID: randomUUID(), ...body, ...test }))
  const signed = UNSIGNED_FOR_TEST ? bytes : await signData(material, bytes, { issuer })
  let res
  try {
    res = await fetch(`${DPS_BASE}/cmd${raw ? '' : '?resultAsJson=true'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: signed,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new ApiError(502, 'Фіскальний сервер ДПС не відповідає. Спробуйте пізніше.', { code: 'DPS_UNREACHABLE' })
  }
  if (res.status === 204) return null
  const buf = new Uint8Array(await res.arrayBuffer())
  if (!res.ok) {
    const text = new TextDecoder().decode(buf).slice(0, 300)
    // 401 — у ключа немає доступу до цього ПРРО (касира не зареєстровано на ньому формою 5-ПРРО)
    const noAccess = res.status === 401 || res.status === 403 || /доступ/i.test(text)
    throw dpsFailure(text, { status: res.status, code: noAccess ? 'DPS_NO_ACCESS' : 'DPS_ERROR' })
  }
  if (raw) return buf
  const text = new TextDecoder().decode(buf)
  try {
    const data = JSON.parse(text)
    if (data?.ErrorCode) {
      const message = String(data.ErrorMessage || data.ErrorCode)
      throw dpsFailure(message, { dpsCode: data.ErrorCode, code: /доступ/i.test(message) ? 'DPS_NO_ACCESS' : 'DPS_ERROR' })
    }
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(502, 'Незрозуміла відповідь фіскального сервера ДПС', { code: 'DPS_ERROR' })
  }
}
