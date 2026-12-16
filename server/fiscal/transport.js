/**
 * Обмін каси на сервері з фіскальним сервером ДПС:
 * сервер EBox — сам «пристрій» каси, ходить у ДПС напряму.
 *
 * createTransport({ sign, base }) → { signDocument, sendDocument, command, serverAlive, sendOfflinePackage }
 *   sign(bytes, { timestamp }) → Uint8Array — підпис КЕП касира цієї каси (server/fiscal/signer.js);
 *   base — адреса ДПС (за замовчуванням DPS_FS_BASE або https://fs.tax.gov.ua:8643/fs).
 */
import { randomUUID } from 'node:crypto'

import { extractXml, toBase64 } from '../../src/lib/fiscal/codec.js'
import { FiscalError, parseDpsError, UNREACHABLE_TEXT } from '../../src/lib/fiscal/errors.js'
import { xmlValue } from '../../src/lib/fiscal/xml.js'

export const DPS_BASE = process.env.DPS_FS_BASE || 'https://fs.tax.gov.ua:8643/fs'
const TIMEOUT_MS = 20_000
// «чи жива ДПС» — коротко: каса в офлайні не чекає на мовчазний сервер (документи в цей час не йдуть)
const ALIVE_TIMEOUT_MS = 6_000

// ДПС не приймає паралельних запитів одним ключом: «Наразі триває обробка іншого запиту» (напр., звіт читає Z-звіти
// тим самим ключем). Такий документ ДПС НЕ обробила — надіслати ще раз безпечно: до 6 повторів з паузою 0,5…3 с.
const BUSY = /обробка іншого запиту/i
async function retryBusy(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (!BUSY.test(error?.message ?? '') || attempt >= 6) throw error
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
    }
  }
}

export function createTransport({ sign, base = DPS_BASE }) {
  async function post(path, body, contentType, timeout = TIMEOUT_MS) {
    let response
    try {
      response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
        signal: AbortSignal.timeout(timeout),
      })
    } catch {
      throw new FiscalError(UNREACHABLE_TEXT, { code: 'UNREACHABLE', sent: true })
    }
    // 503 — сервер ДПС тимчасово недоступний; 502/504 — шлюз / тайм-аут на боці ДПС
    if ([502, 503, 504].includes(response.status)) {
      throw new FiscalError(UNREACHABLE_TEXT, { code: 'UNREACHABLE', status: response.status, sent: response.status !== 502 })
    }
    return response
  }

  async function signBytes(bytes, { timestamp }) {
    try {
      return await sign(bytes, { timestamp })
    } catch (error) {
      if (error instanceof FiscalError) throw error
      if (error?.code === 'TSP') throw new FiscalError(error.message, { code: 'TSP' })
      if (error?.code === 'NO_KEY') throw new FiscalError(error.message, { code: 'NO_KEY' })
      throw new FiscalError(error?.message || 'Не вдалося підписати документ ключем КЕП', { code: 'SIGN' })
    }
  }

  /** Підписати документ (онлайн — з позначкою часу, офлайн — без неї). */
  const signDocument = (bytes, { offline }) => signBytes(bytes, { timestamp: !offline })

  /** Підписаний документ (/doc) → { taxNum, offlineSessionId, offlineSeed, localNum }. */
  const sendDocument = (signed) => retryBusy(() => sendDocumentOnce(signed))
  async function sendDocumentOnce(signed) {
    const response = await post('/doc', signed, 'application/octet-stream')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const error = parseDpsError(new TextDecoder().decode(bytes))
      // збій самого сервера ДПС (5xx без «Код помилки») — документ він міг уже зареєструвати й упасти після (аудит 2026-12-13): це не
      // відмова, а «невідомо, чи дійшов», як обрив зв’язку — рушій перевірить за локальним номером, другого чека не буде
      if (response.status >= 500 && error.code == null) throw new FiscalError(UNREACHABLE_TEXT, { code: 'UNREACHABLE', status: response.status, sent: true })
      throw new FiscalError(error.text || `ДПС відповіла помилкою ${response.status}`, { code: 'REJECTED', dpsCode: error.code, status: response.status })
    }
    const xml = extractXml(bytes, 'TICKET')
    if (!xml) throw new FiscalError('Незрозуміла відповідь ДПС на документ', { code: 'BAD_RESPONSE' })
    const errorCode = Number(xmlValue(xml, 'ERRORCODE') ?? 0)
    if (errorCode) throw new FiscalError(xmlValue(xml, 'ERRORTEXT') || `ДПС не прийняла документ (код ${errorCode})`, { code: 'REJECTED', dpsCode: errorCode })
    const taxNum = xmlValue(xml, 'ORDERTAXNUM')
    if (!taxNum) throw new FiscalError('ДПС не видала фіскальний номер документа', { code: 'BAD_RESPONSE' })
    return {
      taxNum,
      offlineSessionId: xmlValue(xml, 'OFFLINESESSIONID'),
      offlineSeed: xmlValue(xml, 'OFFLINESEED'),
      localNum: Number(xmlValue(xml, 'ORDERNUM')),
    }
  }

  /** Команда (/cmd). signed — підписати КЕП без позначки часу. null — немає даних (204). */
  const command = (body, opts) => retryBusy(() => commandOnce(body, opts))
  async function commandOnce(body, { signed = true, timeout } = {}) {
    const bytes = new TextEncoder().encode(JSON.stringify({ UID: randomUUID(), ...body }))
    const payload = signed ? await signBytes(bytes, { timestamp: false }) : bytes
    const response = await post('/cmd?resultAsJson=true', payload, signed ? 'application/octet-stream' : 'application/json', timeout)
    if (response.status === 204) return null
    const text = await response.text()
    if (!response.ok) {
      const error = parseDpsError(text)
      throw new FiscalError(error.text || `ДПС відповіла помилкою ${response.status}`, { code: 'REJECTED', dpsCode: error.code, status: response.status })
    }
    let data
    try {
      data = JSON.parse(text)
    } catch {
      if (text.trim().replace(/"/g, '') === 'OK') return {}
      throw new FiscalError('Незрозуміла відповідь ДПС', { code: 'BAD_RESPONSE' })
    }
    if (data && data.ErrorCode) throw new FiscalError(data.ErrorMessage || `ДПС відповіла помилкою ${data.ErrorCode}`, { code: 'REJECTED', dpsCode: Number(data.ErrorCode) })
    return data
  }

  async function serverAlive() {
    try {
      await command({ Command: 'ServerState' }, { signed: false, timeout: ALIVE_TIMEOUT_MS })
      return true
    } catch (error) {
      if (error.code === 'UNREACHABLE') return false
      throw error
    }
  }

  const sendOfflinePackage = (documents) => command({ Command: 'SendOflPackage', Documents: documents.map(toBase64) })

  return { signDocument, sendDocument, command, serverAlive, sendOfflinePackage }
}
