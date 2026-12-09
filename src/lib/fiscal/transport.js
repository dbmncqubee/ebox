/**
 * Обмін із фіскальним сервером ДПС для документів ПРРО (PRRO-DPS.md):
 *   /doc — документ (XML у Windows-1251, підписаний КЕП) → квитанція TICKET (підписана сервером);
 *   /cmd — команди JSON (підписані КЕП або без підпису), ?resultAsJson=true — помилки як JSON.
 * Через проксі EBox /dps-fs (server.js, electron/main.cjs, vite.config.js) — у ДПС немає CORS.
 *
 * Помилки (FiscalError.code):
 *   UNREACHABLE — немає зв’язку з ДПС (мережа, 502/503/504, тайм-аут): можна перейти в офлайн;
 *     sent: true — документ міг дійти до сервера (відповіді немає);
 *   TSP — не вдалося поставити позначку часу на підпис (теж можна працювати офлайн);
 *   REJECTED — ДПС відмовила (dpsCode — код помилки сервера, текст — від сервера);
 *   NO_KEY — немає ключа КЕП.
 */

import { getAccountToken, getAuthSnapshot } from '@/lib/auth'
import { signForDps } from '@/lib/dps'

import { extractXml, toBase64 } from './codec.js'
import { canGoOffline, FiscalError, parseDpsError, UNREACHABLE_TEXT as UNREACHABLE } from './errors.js'
import { xmlValue } from './xml.js'

export { canGoOffline, FiscalError }

const BASE = '/dps-fs'
const TIMEOUT_MS = 20_000

/** Вхід активного профілю: проксі ДПС на сайті пускає лише тих, хто увійшов (аудит безпеки 2026-12-09, server.js proxyDps). */
function authHeader() {
  const user = getAuthSnapshot().currentUser
  const token = user ? getAccountToken(user.id) : null
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function post(path, body, contentType) {
  let response
  try {
    response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType, ...authHeader() },
      body,
      signal: AbortSignal.timeout?.(TIMEOUT_MS),
    })
  } catch {
    throw new FiscalError(UNREACHABLE, { code: 'UNREACHABLE', sent: true })
  }
  // 502 — проксі EBox не дістався ДПС; 503 — сервер ДПС тимчасово недоступний; 504 — тайм-аут
  if ([502, 503, 504].includes(response.status)) {
    throw new FiscalError(UNREACHABLE, { code: 'UNREACHABLE', status: response.status, sent: response.status !== 502 })
  }
  return response
}

async function sign(bytes, { timestamp }) {
  try {
    return await signForDps(bytes, { timestamp })
  } catch (error) {
    if (error?.code === 'TSP') throw new FiscalError(error.message, { code: 'TSP' })
    if (error?.code === 'NO_KEY') throw new FiscalError(error.message, { code: 'NO_KEY' })
    throw new FiscalError(error?.message || 'Не вдалося підписати документ ключем КЕП', { code: 'SIGN' })
  }
}

/** Підписати документ (онлайн — з позначкою часу, офлайн — без неї) → Uint8Array. */
export function signDocument(bytes, { offline }) {
  return sign(bytes, { timestamp: !offline })
}

/**
 * Надіслати підписаний документ (/doc) → квитанція:
 * { taxNum, offlineSessionId, offlineSeed, date, time, localNum }.
 */
export async function sendDocument(signed) {
  const response = await post('/doc', signed, 'application/octet-stream')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) {
    const error = parseDpsError(new TextDecoder().decode(bytes))
    throw new FiscalError(error.text || `ДПС відповіла помилкою ${response.status}`, {
      code: 'REJECTED',
      dpsCode: error.code,
      status: response.status,
    })
  }
  const xml = extractXml(bytes, 'TICKET')
  if (!xml) throw new FiscalError('Незрозуміла відповідь ДПС на документ', { code: 'BAD_RESPONSE' })
  const errorCode = Number(xmlValue(xml, 'ERRORCODE') ?? 0)
  if (errorCode) {
    throw new FiscalError(xmlValue(xml, 'ERRORTEXT') || `ДПС не прийняла документ (код ${errorCode})`, {
      code: 'REJECTED',
      dpsCode: errorCode,
    })
  }
  const taxNum = xmlValue(xml, 'ORDERTAXNUM')
  if (!taxNum) throw new FiscalError('ДПС не видала фіскальний номер документа', { code: 'BAD_RESPONSE' })
  return {
    taxNum,
    offlineSessionId: xmlValue(xml, 'OFFLINESESSIONID'),
    offlineSeed: xmlValue(xml, 'OFFLINESEED'),
    localNum: Number(xmlValue(xml, 'ORDERNUM')),
  }
}

/**
 * Команда (/cmd). signed — підписати КЕП (без позначки часу). null — немає даних (HTTP 204).
 */
export async function command(body, { signed = true } = {}) {
  const json = JSON.stringify({ UID: crypto.randomUUID(), ...body })
  const bytes = new TextEncoder().encode(json)
  const payload = signed ? await sign(bytes, { timestamp: false }) : bytes
  const response = await post('/cmd?resultAsJson=true', payload, signed ? 'application/octet-stream' : 'application/json')
  if (response.status === 204) return null
  const text = await response.text()
  if (!response.ok) {
    const error = parseDpsError(text)
    throw new FiscalError(error.text || `ДПС відповіла помилкою ${response.status}`, {
      code: 'REJECTED',
      dpsCode: error.code,
      status: response.status,
    })
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    // «OK» на пакет без «Завершення офлайн сесії»
    if (text.trim().replace(/"/g, '') === 'OK') return {}
    throw new FiscalError('Незрозуміла відповідь ДПС', { code: 'BAD_RESPONSE' })
  }
  if (data && data.ErrorCode) {
    throw new FiscalError(data.ErrorMessage || `ДПС відповіла помилкою ${data.ErrorCode}`, {
      code: 'REJECTED',
      dpsCode: Number(data.ErrorCode),
    })
  }
  return data
}

/** Сервер на зв’язку? (команда «Запит стану сервера» без підпису). */
export async function serverAlive() {
  try {
    await command({ Command: 'ServerState' }, { signed: false })
    return true
  } catch (error) {
    if (error.code === 'UNREACHABLE') return false
    throw error
  }
}

/** Пакет офлайн документів (команда SendOflPackage) → { OfflineSessionId?, OfflineSeed? }. */
export function sendOfflinePackage(documents) {
  return command({ Command: 'SendOflPackage', Documents: documents.map(toBase64) })
}
