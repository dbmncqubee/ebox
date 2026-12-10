/**
 * Підпис КЕП бібліотекою ІІТ «Користувач ЦСК» (EUSignCP JS, офіційна, з iit.com.ua).
 *
 * Файли бібліотеки — у public/eusign: euscpt.js, euscpm.js, euscp.js (сама криптографія),
 * CAs.json (центри КЕП) і CACertificates.p7b (їхні сертифікати). Бібліотека важка (~8 МБ),
 * тому завантажується лише тоді, коли вперше потрібна (перевірка ключа, запит до ДПС).
 *
 * Режим — офлайн: сертифікати центрів беруться з CACertificates.p7b, сертифікат власника —
 * з файлу ключа (.jks, .pfx) або з окремого файлу (.cer) для Key-6.dat. Звернень до центрів
 * КЕП (OCSP, CMP, позначки часу) немає — для них браузеру потрібен посередник.
 */

import { API_BASE } from '@/lib/api'
import { findCertificates } from '@/lib/x509'

const BASE = `${import.meta.env.BASE_URL}eusign/`

export class SignError extends Error {
  constructor(message, { code = 'UNKNOWN' } = {}) {
    super(message)
    this.name = 'SignError'
    this.code = code
  }
}

let loading = null

function loadScript(file) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `${BASE}${file}`
    script.async = false
    script.onload = resolve
    script.onerror = () =>
      reject(new SignError('Не вдалося завантажити бібліотеку підпису', { code: 'LOAD' }))
    document.head.appendChild(script)
  })
}

/** Бібліотека підпису (один екземпляр на сторінку). */
function loadLibrary() {
  if (loading) return loading
  loading = new Promise((resolve, reject) => {
    // бібліотека сама викликає цю функцію, коли готова
    window.EUSignCPModuleInitialized = (isInitialized) => {
      if (!isInitialized) {
        reject(new SignError('Бібліотеку підпису не вдалося запустити', { code: 'INIT' }))
        return
      }
      try {
        resolve(window.EUSignCP())
      } catch {
        reject(new SignError('Бібліотеку підпису не вдалося запустити', { code: 'INIT' }))
      }
    }
    loadScript('euscpt.js')
      .then(() => loadScript('euscpm.js'))
      .then(() => loadScript('euscp.js'))
      .catch(reject)
  })
  loading.catch(() => {
    loading = null // наступна спроба — з нуля
  })
  return loading
}

let prepared = null

/** Налаштування (як у прикладі ІІТ, офлайн) і сертифікати центрів КЕП — один раз. */
async function getLibrary() {
  const eu = await loadLibrary()
  if (!prepared) {
    prepared = (async () => {
      if (!eu.IsInitialized()) eu.Initialize()
      if (eu.DoesNeedSetSettings()) {
        eu.SetJavaStringCompliant(true)

        let settings = eu.CreateFileStoreSettings()
        settings.SetPath('')
        settings.SetSaveLoadedCerts(false)
        eu.SetFileStoreSettings(settings)

        settings = eu.CreateModeSettings()
        settings.SetOfflineMode(true)
        eu.SetModeSettings(settings)

        eu.SetProxySettings(eu.CreateProxySettings())

        settings = eu.CreateTSPSettings()
        settings.SetGetStamps(false)
        eu.SetTSPSettings(settings)

        eu.SetOCSPSettings(eu.CreateOCSPSettings())

        settings = eu.CreateCMPSettings()
        settings.SetUseCMP(false)
        eu.SetCMPSettings(settings)

        eu.SetLDAPSettings(eu.CreateLDAPSettings())

        const response = await fetch(`${BASE}CACertificates.p7b`)
        if (!response.ok) throw new SignError('Не вдалося завантажити сертифікати центрів КЕП', { code: 'CA' })
        eu.SaveCertificates(new Uint8Array(await response.arrayBuffer()))
      }
    })()
    prepared.catch(() => {
      prepared = null
    })
  }
  await prepared
  return eu
}

/** Повідомлення бібліотеки → зрозуміла помилка. */
function wrapError(error, fallback) {
  const text = String(error?.message ?? error?.GetMessage?.() ?? error ?? '')
  // код 24 бібліотеки: «невірний пароль чи ключ пошкоджений» — розрізнити їх неможливо
  if (error?.errorCode === 24 || /парол|password/i.test(text)) {
    return new SignError('Невірний пароль або файл ключа пошкоджений', { code: 'PASSWORD' })
  }
  if (/сертифікат|certificate/i.test(text)) {
    return new SignError('Не знайдено сертифікат ключа — додайте файл сертифіката (.cer)', {
      code: 'NO_CERT',
    })
  }
  return new SignError(text ? `${fallback}: ${text}` : fallback, { code: 'LIBRARY' })
}

/**
 * Зчитати ключ (перевіряє пароль) і виконати дію з ним; ключ одразу «забувається».
 * certificates — сертифікати власника (для Key-6.dat, у якому їх немає).
 */
/** Додати сертифікат у сховище бібліотеки; повтор або чужий сертифікат — не помилка. */
function saveCert(eu, certificate) {
  try {
    eu.SaveCertificate(certificate)
  } catch {
    // уже є або не підходить — далі бібліотека сама знайде потрібний
  }
}

const isJks = (bytes) =>
  bytes.length > 4 && bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfe && bytes[3] === 0xed

/** Ключі контейнера JKS (ПриватБанк та ін.): [{ privateKey, certificates }] — як у віджеті ІІТ. */
function jksKeys(eu, container) {
  const keys = []
  for (let index = 0; index < 16; index++) {
    let alias
    try {
      alias = eu.EnumJKSPrivateKeys(container, index)
    } catch {
      break // ключів більше немає
    }
    const entry = eu.GetJKSPrivateKey(container, alias)
    const certificates = []
    for (let i = 0; i < entry.GetCertificatesCount(); i++) certificates.push(entry.GetCertificate(i))
    keys.push({ privateKey: entry.GetPrivateKey(), certificates })
  }
  return keys
}

async function withKey({ key, password, certificates = [] }, action) {
  const eu = await getLibrary()
  try {
    // сертифікати власника: окремий файл (.cer) і ті, що лежать прямо у файлі ключа (.pfx тощо)
    for (const cert of certificates) saveCert(eu, cert)
    for (const cert of findCertificates(key)) saveCert(eu, cert.der)

    if (isJks(key)) {
      // JKS: ключ і його сертифікати дістаємо з контейнера; підписний ключ — перший, що відкрився
      const entries = jksKeys(eu, key)
      if (entries.length === 0) throw new SignError('У файлі JKS не знайдено ключа', { code: 'NO_KEY' })
      let lastError = null
      let opened = false
      for (const entry of entries) {
        try {
          for (const cert of entry.certificates) saveCert(eu, cert)
          eu.ReadPrivateKeyBinary(entry.privateKey, password)
          opened = true
          break
        } catch (error) {
          lastError = error
        }
      }
      if (!opened) throw lastError
    } else {
      eu.ReadPrivateKeyBinary(key, password)
    }
  } catch (error) {
    if (error instanceof SignError) throw error
    throw wrapError(error, 'Не вдалося прочитати ключ')
  }
  try {
    return action(eu)
  } finally {
    try {
      eu.ResetPrivateKey()
    } catch {
      // ключ уже скинуто
    }
  }
}

/**
 * Перевірити ключ і пароль та отримати власника: { owner, taxId, issuer }.
 * Без правильного пароля бібліотека ключ не відкриє.
 */
export async function inspectKeyWithPassword(material) {
  return withKey(material, (eu) => {
    const info = eu.GetPrivateKeyOwnerInfo()
    const taxId = String(info.GetSubjDRFOCode?.() ?? '').match(/\d{8,10}/)?.[0] ?? null
    return {
      owner: info.GetSubjCN?.() || info.GetSubjFullName?.() || null,
      taxId,
      issuer: info.GetIssuerCN?.() || null,
    }
  })
}

let casList = null

/** Список центрів КЕП (CAs.json із бібліотекою ІІТ) — один раз. */
export function loadCas() {
  if (!casList) {
    casList = fetch(`${BASE}CAs.json`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
  }
  return casList
}

/** «КНЕДП АЦСК АТ КБ "ПРИВАТБАНК"» і «АЦСК «ПриватБанк»» → «кнедпацскаткбприватбанк» / «ацскприватбанк». */
const squash = (text) => String(text ?? '').toLocaleLowerCase('uk').replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Центр КЕП ключа за ПОВНОЮ назвою видавця сертифіката (CN із самого ключа): спершу точний збіг із
 * issuerCNs, далі — без лапок, пробілів і регістру, далі — одна назва містить іншу.
 */
function findCa(list, issuerCN) {
  const exact = String(issuerCN ?? '').trim()
  if (!exact) return null
  const byExact = list.find((ca) => (ca.issuerCNs ?? []).includes(exact))
  if (byExact) return byExact
  const key = squash(exact)
  return (
    list.find((ca) => (ca.issuerCNs ?? []).some((cn) => squash(cn) === key)) ??
    list.find((ca) => (ca.issuerCNs ?? []).some((cn) => squash(cn).length > 6 && (key.includes(squash(cn)) || squash(cn).includes(key)))) ??
    null
  )
}

// типи підпису бібліотеки ІІТ (euscpt.js: EU_SIGN_TYPE_CADES_BES / EU_SIGN_TYPE_CADES_T)
const SIGN_BES = 1
const SIGN_T = 4

/**
 * Позначка часу на підписі (CAdES-T): бібліотека звертається до сервера TSP центру КЕП через
 * посередника EBox (/api/tsp, server/tsp.js). Без неї — звичайний підпис (офлайн режим бібліотеки).
 */
function setTimestamp(eu, ca) {
  let settings = eu.CreateModeSettings()
  settings.SetOfflineMode(!ca)
  eu.SetModeSettings(settings)
  settings = eu.CreateTSPSettings()
  settings.SetGetStamps(Boolean(ca))
  if (ca) {
    settings.SetAddress(ca.tspAddress)
    settings.SetPort(String(ca.tspAddressPort ?? '80'))
    eu.SetXMLHTTPProxyService(`${API_BASE}/api/tsp`)
  }
  eu.SetTSPSettings(settings)
  eu.SetRuntimeParameter('SignType', ca ? SIGN_T : SIGN_BES)
  // ДПС: позначка часу — лише на ПІДПИСІ (signature-time-stamp); позначку часу вмісту (content-time-stamp)
  // ДПС відхиляє: «Повідомлення не може містити позначку часу контента» — бібліотека ІІТ ставить її за замовчуванням
  eu.SetRuntimeParameter('SignIncludeContentTimeStamp', false)
}

/**
 * Підписати дані ключем (CAdES, дані всередині підпису) → Uint8Array.
 * timestamp — з позначкою часу (онлайн документи ПРРО); issuer — видавець сертифіката ключа
 * (за ним — сервер позначок часу з CAs.json).
 */
export async function signInternal(material, data, { timestamp = false, issuer = null } = {}) {
  const list = timestamp ? await loadCas() : null
  return withKey(material, (eu) => {
    // сервер позначок часу — за видавцем сертифіката САМОГО ключа (у картці ключа назва скорочена: «ПриватБанк»)
    let ca = null
    if (timestamp) {
      let issuerCN = null
      try {
        issuerCN = eu.GetPrivateKeyOwnerInfo()?.GetIssuerCN?.() ?? null
      } catch {
        // немає даних у ключі — спробуємо назву з картки
      }
      ca = findCa(list, issuerCN) ?? findCa(list, issuer)
      if (!ca?.tspAddress) {
        throw new SignError(`Не знайдено сервер позначок часу для центру КЕП вашого ключа (${issuerCN || issuer || 'назва невідома'})`, {
          code: 'TSP',
        })
      }
    }
    try {
      setTimestamp(eu, ca)
      return eu.SignDataInternal(true, data, false)
    } catch (error) {
      if (ca) throw new SignError(wrapError(error, 'Не вдалося отримати позначку часу на підпис').message, { code: 'TSP' })
      throw wrapError(error, 'Не вдалося підписати запит')
    } finally {
      if (ca) {
        try {
          setTimestamp(eu, null) // назад: без звернень до мережі
        } catch {
          // наступний підпис налаштує знову
        }
      }
    }
  })
}
