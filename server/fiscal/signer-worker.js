/**
 * Потік підпису КЕП (worker_threads) — та сама офіційна бібліотека ІІТ EUSignCP, що й у браузері
 * (public/eusign: euscpt.js, euscpm.js, euscp.js), запущена в ізольованому контексті vm.
 *
 * Чому окремий потік: бібліотека синхронна, а для позначки часу (CAdES-T) робить СИНХРОННИЙ HTTP-запит
 * до сервера TSP центру КЕП. Тут він виконується через ще один потік (fetch) і Atomics.wait — блокується
 * лише цей потік, а не весь сервер EBox.
 *
 * Повідомлення: { id, op: 'sign', material: { key, password, certificates }, data, timestamp, issuer }
 *               { id, op: 'inspect', material } → { owner, taxId, issuer }
 *               { id, op: 'filingCheck', material } → { ok, encCert, reason } (ключ годиться для звітності?)
 *               { id, op: 'packReport', material, data, recipient, timestamp, issuer } → { envelope, encCert, signer }
 *               { id, op: 'parseContainer', data } → { receipt, blocks } (без ключа)
 * Відповідь:    { id, ok: true, result } | { id, ok: false, error: { message, code } }
 * Ключ відкривається раз і живе в пам'яті потоку до 2 хв після останньої дії тим самим ключем (інший ключ — скидається).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { MessageChannel, parentPort, receiveMessageOnPort, Worker } from 'node:worker_threads'

import { findCertificates } from '../../src/lib/x509.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const LIB_DIRS = [path.join(here, '..', '..', 'dist', 'eusign'), path.join(here, '..', '..', 'public', 'eusign')]
const TSP_TIMEOUT_MS = 20_000
// службова «адреса посередника» для бібліотеки: запити TSP приходять у SyncXHR нижче, а не в мережу
const PROXY = 'ebox-tsp://proxy'

const libFile = (name) => {
  for (const dir of LIB_DIRS) {
    try {
      return readFileSync(path.join(dir, name))
    } catch {
      // немає в цій папці — наступна
    }
  }
  throw new Error(`Немає файлу бібліотеки підпису ${name}`)
}

/* ---------- синхронний HTTP для бібліотеки (лише сервери TSP центрів КЕП) ---------- */

const CAS = JSON.parse(libFile('CAs.json').toString('utf8'))
const hostOf = (address) => String(address ?? '').replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase()
const TSP_HOSTS = new Set(CAS.filter((ca) => ca.tspAddress).map((ca) => hostOf(ca.tspAddress)))

const fetchChannel = new MessageChannel()
const fetchWorker = new Worker(
  `const { workerData } = require('node:worker_threads')
   const port = workerData.port
   port.on('message', async ({ url, contentType, body, signal }) => {
     let result
     try {
       const response = await fetch(url, {
         method: body ? 'POST' : 'GET',
         headers: { 'Content-Type': contentType || 'application/octet-stream' },
         body: body ? Buffer.from(body, 'base64') : undefined,
         signal: AbortSignal.timeout(${TSP_TIMEOUT_MS}),
         redirect: 'error',
       })
       result = { status: response.status, body: Buffer.from(await response.arrayBuffer()).toString('base64') }
     } catch (error) {
       result = { status: 0, error: String(error && error.message || error) }
     }
     port.postMessage(result)
     Atomics.store(signal, 0, 1)
     Atomics.notify(signal, 0)
   })`,
  { eval: true, workerData: { port: fetchChannel.port2 }, transferList: [fetchChannel.port2] }
)
fetchWorker.unref()

/** XMLHttpRequest, який розуміє лише формат посередника бібліотеки ІІТ (як server/tsp.js), синхронно. */
class SyncXHR {
  constructor() {
    this.status = 0
    this.response = ''
    this.responseText = ''
    this.readyState = 0
  }
  open(method, url) {
    this.method = method
    this.url = url
    this.readyState = 1
  }
  setRequestHeader() {}
  send(body) {
    const query = new URL(String(this.url).replace(PROXY, 'http://proxy'))
    const address = query.searchParams.get('address') ?? ''
    if (!TSP_HOSTS.has(hostOf(address))) {
      this.status = 403
      return
    }
    const target = /^https?:\/\//i.test(address) ? address : `http://${address}`
    const signal = new Int32Array(new SharedArrayBuffer(4))
    fetchChannel.port1.postMessage({ url: target, contentType: query.searchParams.get('contentType'), body: body || null, signal })
    Atomics.wait(signal, 0, 0, TSP_TIMEOUT_MS + 2000)
    const reply = receiveMessageOnPort(fetchChannel.port1)?.message
    this.readyState = 4
    if (!reply || reply.status !== 200) {
      this.status = reply?.status || 502
      return
    }
    this.status = 200
    // формат посередника: відповідь — Base64 тіла
    this.response = reply.body
    this.responseText = reply.body
  }
}

/* ---------- бібліотека ІІТ у контексті vm ---------- */

let library = null

function loadLibrary() {
  if (library) return library
  library = new Promise((resolve, reject) => {
    const ctx = {
      console: { log() {}, warn() {}, error: console.error },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      TextDecoder,
      TextEncoder,
      performance,
      crypto: globalThis.crypto,
      navigator: { userAgent: 'EBox server' },
      XMLHttpRequest: SyncXHR,
      btoa: (s) => Buffer.from(s, 'latin1').toString('base64'),
      atob: (s) => Buffer.from(s, 'base64').toString('latin1'),
    }
    ctx.window = ctx
    ctx.self = ctx
    vm.createContext(ctx)
    ctx.EUSignCPModuleInitialized = (ok) => {
      if (!ok) return reject(new Error('Бібліотеку підпису не вдалося запустити'))
      try {
        const eu = ctx.EUSignCP()
        if (!eu.IsInitialized()) eu.Initialize()
        eu.SetJavaStringCompliant(true)
        let s = eu.CreateFileStoreSettings()
        s.SetPath('')
        s.SetSaveLoadedCerts(false)
        eu.SetFileStoreSettings(s)
        s = eu.CreateModeSettings()
        s.SetOfflineMode(true)
        eu.SetModeSettings(s)
        eu.SetProxySettings(eu.CreateProxySettings())
        s = eu.CreateTSPSettings()
        s.SetGetStamps(false)
        eu.SetTSPSettings(s)
        eu.SetOCSPSettings(eu.CreateOCSPSettings())
        s = eu.CreateCMPSettings()
        s.SetUseCMP(false)
        eu.SetCMPSettings(s)
        eu.SetLDAPSettings(eu.CreateLDAPSettings())
        eu.SaveCertificates(new Uint8Array(libFile('CACertificates.p7b')))
        eu.SetXMLHTTPProxyService(PROXY)
        resolve(eu)
      } catch (error) {
        reject(error)
      }
    }
    // asm.js бібліотеки V8 не «лінкує» в контексті vm — працює звичайним JS (повідомлення не потрібне)
    const quiet = process.emitWarning
    process.emitWarning = () => {}
    try {
      for (const file of ['euscpt.js', 'euscpm.js', 'euscp.js']) vm.runInContext(libFile(file).toString('utf8'), ctx, { filename: file })
    } finally {
      process.emitWarning = quiet
    }
  })
  library.catch(() => {
    library = null
  })
  return library
}

/* ---------- ключ і підпис (як src/lib/eusign.js) ---------- */

class SignError extends Error {
  constructor(message, code = 'LIBRARY') {
    super(message)
    this.code = code
  }
}

function wrapError(error, fallback) {
  const text = String(error?.message ?? error?.GetMessage?.() ?? error ?? '')
  if (error?.errorCode === 24 || /парол|password/i.test(text)) return new SignError('Невірний пароль або файл ключа пошкоджений', 'PASSWORD')
  if (/сертифікат|certificate/i.test(text)) return new SignError('Не знайдено сертифікат ключа', 'NO_CERT')
  return new SignError(text ? `${fallback}: ${text}` : fallback)
}

const saveCert = (eu, cert) => {
  try {
    eu.SaveCertificate(cert)
  } catch {
    // уже є або не підходить
  }
}
const isJks = (b) => b.length > 4 && b[0] === 0xfe && b[1] === 0xed && b[2] === 0xfe && b[3] === 0xed

// байти ключа, відкритого зараз (для JKS — сам ключ із запису), і пароль: потрібні Ctx-функціям шифрування
let openedKey = null

// Відкритий ключ ТРИМАЄМО до 2 хв після останньої дії: дані з ДПС — сотні команд поспіль, і кожна заново читала
// ключ (розбір JKS + пароль — найдовша частина підпису). Інший ключ або 2 хв тиші — ключ скидається.
const KEEP_MS = 120_000
let loaded = null // { id, timer }
const keyId = ({ key, password, certificates = [] }) => {
  const h = createHash('sha256').update(key).update('\0').update(String(password))
  for (const c of certificates) h.update('\0').update(c)
  return h.digest('hex')
}
function forgetKey(eu) {
  if (loaded) clearTimeout(loaded.timer)
  loaded = null
  openedKey = null
  try {
    eu.ResetPrivateKey()
  } catch {
    // уже скинуто
  }
}

function withKey(eu, material, action) {
  const id = keyId(material)
  if (loaded?.id === id) {
    clearTimeout(loaded.timer)
  } else {
    forgetKey(eu)
    openKey(eu, material)
    loaded = { id, timer: null }
  }
  try {
    return action()
  } finally {
    if (loaded) {
      loaded.timer = setTimeout(() => forgetKey(eu), KEEP_MS)
      loaded.timer.unref?.()
    }
  }
}

function openKey(eu, { key, password, certificates = [] }) {
  openedKey = null
  try {
    for (const cert of certificates) saveCert(eu, cert)
    for (const cert of findCertificates(key)) saveCert(eu, cert.der)
    if (isJks(key)) {
      let opened = false
      let lastError = null
      let enumError = null
      for (let index = 0; index < 16 && !opened; index++) {
        let alias
        try {
          alias = eu.EnumJKSPrivateKeys(key, index)
        } catch (error) {
          if (index === 0) enumError = error // жодного ключа не перелічено — причину (код бібліотеки) показуємо
          break
        }
        const entry = eu.GetJKSPrivateKey(key, alias)
        try {
          for (let i = 0; i < entry.GetCertificatesCount(); i++) saveCert(eu, entry.GetCertificate(i))
          eu.ReadPrivateKeyBinary(entry.GetPrivateKey(), password)
          openedKey = { key: entry.GetPrivateKey(), password }
          opened = true
        } catch (error) {
          lastError = error
        }
      }
      if (!opened && enumError) {
        // запасний шлях: бібліотека читає контейнер сама
        try {
          eu.ReadPrivateKeyBinary(key, password)
          openedKey = { key, password }
          opened = true
        } catch {
          // і так не відкрився — нижче помилка з кодом бібліотеки
        }
      }
      if (!opened) {
        if (lastError) throw lastError
        const detail = enumError ? String(enumError?.message ?? enumError?.GetMessage?.() ?? enumError ?? '').trim() : ''
        throw new SignError(`У файлі JKS не знайдено ключа${detail ? ` (${detail})` : ''}`, 'NO_KEY')
      }
    } else {
      eu.ReadPrivateKeyBinary(key, password)
      openedKey = { key, password }
    }
  } catch (error) {
    throw error instanceof SignError ? error : wrapError(error, 'Не вдалося прочитати ключ')
  }
}

const squash = (text) => String(text ?? '').toLocaleLowerCase('uk').replace(/[^\p{L}\p{N}]/gu, '')
function findCa(issuerCN) {
  const exact = String(issuerCN ?? '').trim()
  if (!exact) return null
  const key = squash(exact)
  return (
    CAS.find((ca) => (ca.issuerCNs ?? []).includes(exact)) ??
    CAS.find((ca) => (ca.issuerCNs ?? []).some((cn) => squash(cn) === key)) ??
    CAS.find((ca) => (ca.issuerCNs ?? []).some((cn) => squash(cn).length > 6 && (key.includes(squash(cn)) || squash(cn).includes(key)))) ??
    null
  )
}

const SIGN_BES = 1
const SIGN_T = 4

function setTimestamp(eu, ca) {
  let s = eu.CreateModeSettings()
  s.SetOfflineMode(!ca)
  eu.SetModeSettings(s)
  s = eu.CreateTSPSettings()
  s.SetGetStamps(Boolean(ca))
  if (ca) {
    s.SetAddress(ca.tspAddress)
    s.SetPort(String(ca.tspAddressPort ?? '80'))
  }
  eu.SetTSPSettings(s)
  eu.SetRuntimeParameter('SignType', ca ? SIGN_T : SIGN_BES)
  // ДПС: позначка часу лише на ПІДПИСІ, без позначки часу вмісту (інакше «не може містити позначку часу контента»)
  eu.SetRuntimeParameter('SignIncludeContentTimeStamp', false)
}

function sign(eu, material, data, { timestamp, issuer }) {
  return withKey(eu, material, () => signOpened(eu, data, { timestamp, issuer }))
}

/** Підписати відкритим ключем (CAdES, дані й сертифікат усередині; timestamp → CAdES-T). */
function signOpened(eu, data, { timestamp, issuer }) {
  {
    let ca = null
    if (timestamp) {
      let issuerCN = null
      try {
        issuerCN = eu.GetPrivateKeyOwnerInfo()?.GetIssuerCN?.() ?? null
      } catch {
        // немає даних у ключі
      }
      ca = findCa(issuerCN) ?? findCa(issuer)
      if (!ca?.tspAddress) throw new SignError(`Не знайдено сервер позначок часу для центру КЕП (${issuerCN || issuer || 'назва невідома'})`, 'TSP')
    }
    try {
      setTimestamp(eu, ca)
      return eu.SignDataInternal(true, data, false)
    } catch (error) {
      if (ca) throw new SignError(wrapError(error, 'Не вдалося отримати позначку часу на підпис').message, 'TSP')
      throw wrapError(error, 'Не вдалося підписати')
    } finally {
      if (ca) {
        try {
          setTimestamp(eu, null)
        } catch {
          // наступний підпис налаштує знову
        }
      }
    }
  }
}

/* ---------- звітність до ДПС (DPS-FILING.md): конверт на сертифікат ДПС і сертифікат шифрування ---------- */

const KEY_TYPE_DSTU4145 = 1
const KEY_USAGE_KEY_AGREEMENT = 0x10
const RECIPIENT_BY_ISSUER_SERIAL = 1
const HEADER_SIGNED = 1
const HEADER_CERTCRYPT = 4

const certSummary = (infoEx) => ({
  subject: infoEx?.GetSubjCN?.() || null,
  issuer: infoEx?.GetIssuerCN?.() || null,
  serial: infoEx?.GetSerial?.() || null,
  validTo: infoEx?.GetCertEndTime?.() ? new Date(infoEx.GetCertEndTime()).toISOString() : null,
})

/** Сертифікат шифрування (узгодження ключів ДСТУ 4145) відкритого ключа або null. */
function ownEncryptionCert(eu) {
  try {
    const cert = eu.GetOwnCertificate(KEY_TYPE_DSTU4145, KEY_USAGE_KEY_AGREEMENT)
    return cert?.data?.length ? cert : null
  } catch {
    return null
  }
}

const NO_ENC_CERT = 'У ключі КЕП немає сертифіката шифрування — без нього ДПС не прийме звіт і не надішле квитанцію. Додайте сертифікат шифрування в «Налаштування → Ключ КЕП».'

/**
 * Зашифрувати дані на одержувача (статичний ключ ФОП — як EUSignDFS). Спершу EnvelopDataEx (одержувач зі
 * сховища за issuer+serial); якщо бібліотека офлайн не може перевірити сертифікат одержувача (немає CRL/OCSP) —
 * Ctx-варіант без перевірки сертифіката одержувача (сертифікат ДПС ми взяли з tax.gov.ua і звірили самі).
 */
function envelopTo(eu, recipient, data) {
  saveCert(eu, recipient)
  let first
  try {
    const info = eu.ParseCertificate(recipient)
    return eu.EnvelopDataEx([info.GetIssuer()], [info.GetSerial()], false, data, false)
  } catch (error) {
    first = error
  }
  if (!openedKey) throw wrapError(first, 'Не вдалося зашифрувати')
  let ctx = null
  let pk = null
  try {
    ctx = eu.CtxCreate()
    pk = eu.CtxReadPrivateKeyBinary(ctx, openedKey.key, openedKey.password)
    return eu.CtxEnvelopDataWithSettings2(pk, false, 0, [recipient], RECIPIENT_BY_ISSUER_SERIAL, true, true, true, false, true, false, data, false)
  } catch (error) {
    throw wrapError(error ?? first, 'Не вдалося зашифрувати')
  } finally {
    if (pk) eu.CtxFreePrivateKey(pk)
    if (ctx) eu.CtxFree(ctx)
  }
}

/**
 * Чи годиться ключ для подання звітності: є сертифікат шифрування і конверт «туди й назад» працює
 * (шифруємо на власний сертифікат шифрування й розшифровуємо — так само ДПС шифрує нам квитанції).
 * Нічого нікуди не надсилає.
 */
function filingCheck(eu, material) {
  return withKey(eu, material, () => {
    const enc = ownEncryptionCert(eu)
    if (!enc) return { ok: false, encCert: null, reason: NO_ENC_CERT }
    const probe = new TextEncoder().encode('EBox: перевірка шифрування')
    try {
      const env = envelopTo(eu, enc.data, probe)
      const back = eu.DevelopData(env)?.GetData?.()
      if (!back || Buffer.compare(Buffer.from(back), Buffer.from(probe)) !== 0) throw new Error('дані після розшифрування не збіглися')
    } catch (error) {
      return { ok: false, encCert: certSummary(enc.infoEx), reason: `Шифрування ключем не вдалося: ${error?.message ?? error}` }
    }
    return { ok: true, encCert: certSummary(enc.infoEx), reason: null }
  })
}

/**
 * Документ для ДПС: підпис ФОП (CAdES з даними, як для ПРРО) → блок UA1_SIGN → конверт на сертифікат ДПС.
 * → { envelope, encCert (DER сертифіката шифрування ФОП — для блоку CERTCRYPT), signer }
 * Транспортний заголовок збирає server/dps-transport.js (без ключа — його легко перевірити).
 */
function packReport(eu, material, { data, recipient, timestamp, issuer }) {
  return withKey(eu, material, () => {
    const enc = ownEncryptionCert(eu)
    if (!enc) throw new SignError(NO_ENC_CERT, 'NO_ENC_CERT')
    const signed = signOpened(eu, data, { timestamp, issuer })
    const inner = eu.AppendCryptoHeader('UA1', HEADER_SIGNED, signed)
    const envelope = envelopTo(eu, recipient, inner)
    const owner = eu.GetPrivateKeyOwnerInfo()
    return {
      envelope,
      encCert: enc.data,
      signer: { name: owner?.GetSubjCN?.() || null, taxId: String(owner?.GetSubjDRFOCode?.() ?? '').match(/\d{8,10}/)?.[0] ?? null },
    }
  })
}

/** Розібрати контейнер ДПС без ключа (перевірка нашого й відповіді): номер квитанції і блоки. */
function parseContainer(eu, bytes) {
  const header = eu.ParseTransportHeader(bytes)
  const blocks = []
  let rest = header.GetCryptoData()
  for (let i = 0; i < 8 && rest?.length; i++) {
    const part = eu.ParseCryptoHeader(rest)
    const type = part.GetHeaderType?.() ?? part.headerType
    const data = part.GetCryptoData?.() ?? part.cryptoData
    const size = part.GetHeaderSize?.() ?? part.headerSize
    blocks.push({ caType: part.GetCAType?.() ?? part.CAType ?? null, type, size: data?.length ?? 0 })
    // CERTCRYPT іде перед UA1_CRYPT — після нього наступний блок; інакше далі лише вміст блоку
    if (type !== HEADER_CERTCRYPT) break
    rest = rest.slice(size + data.length)
  }
  return { receipt: header.GetReceiptNumber?.() ?? null, blocks }
}

function inspect(eu, material) {
  return withKey(eu, material, () => {
    const info = eu.GetPrivateKeyOwnerInfo()
    return {
      owner: info.GetSubjCN?.() || info.GetSubjFullName?.() || null,
      taxId: String(info.GetSubjDRFOCode?.() ?? '').match(/\d{8,10}/)?.[0] ?? null,
      issuer: info.GetIssuerCN?.() || null,
    }
  })
}

/** Перевірити підпис (CAdES, дані всередині): підписувач, позначка часу, дані. */
function verify(eu, signed) {
  try {
    setTimestamp(eu, null)
  } catch {
    // режим уже офлайн
  }
  let info
  try {
    info = eu.VerifyDataInternal(signed)
  } catch (error) {
    throw wrapError(error, 'Підпис не пройшов перевірку')
  }
  // час підпису: позначка часу (CAdES-T) — з GetSignTimeInfo підписувача №0; запасний — з результату перевірки
  let time = null
  try {
    time = eu.GetSignTimeInfo(0, signed)
  } catch {
    time = info.GetTimeInfo?.() ?? null
  }
  const owner = info.GetOwnerInfo?.()
  return {
    signer: owner?.GetSubjCN?.() ?? null,
    timeStamp: Boolean(time?.IsTimeStamp?.()),
    time: time?.GetTime?.() ? new Date(time.GetTime()).toISOString() : null,
    data: info.GetData?.() ?? null,
  }
}

/* ---------- черга повідомлень ---------- */

parentPort.on('message', async (job) => {
  try {
    const eu = await loadLibrary()
    let result
    if (job.op === 'warmup') result = true
    else if (job.op === 'inspect') result = inspect(eu, job.material)
    else if (job.op === 'sign') result = sign(eu, job.material, job.data, job)
    else if (job.op === 'verify') result = verify(eu, job.data)
    else if (job.op === 'filingCheck') result = filingCheck(eu, job.material)
    else if (job.op === 'packReport') result = packReport(eu, job.material, job)
    else if (job.op === 'parseContainer') result = parseContainer(eu, job.data)
    else throw new SignError(`Невідома дія ${job.op}`)
    parentPort.postMessage({ id: job.id, ok: true, result })
  } catch (error) {
    parentPort.postMessage({ id: job.id, ok: false, error: { message: String(error?.message ?? error), code: error?.code ?? 'LIBRARY' } })
  }
})
