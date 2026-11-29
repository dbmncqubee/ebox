/**
 * Дані платника з Електронного кабінету ДПС для декларації — щоб нічого не вводити руками.
 * Приватний API кабінету (https://cabinet.tax.gov.ua/help/api-registers-int.html): заголовок Authorization —
 * РНОКПП, підписаний внутрішнім підписом із сертифікатом (КЕП власника, той самий, що підписує ПРРО), у base64.
 * Читання: облікова картка платника (payer_card) і види діяльності (група 16).
 * Подання (submitReport) — лише з явним підтвердженням власника у вікні, кожне окремо.
 * Відповідь кабінету самоописна (headers: код → підпис поля, values: код → значення), тож поля шукаємо за
 * підписами; чого не знайшли — лишається для ручного введення.
 */
import { ApiError } from './auth.js'
import { loadNetwork } from './db.js'
import { findCertificates } from '../src/lib/x509.js'
import { DECLARATION_FILE, parseTransport, transportContainer } from './dps-transport.js'
import { checkKeyForFiling, materialFromStored, packReport, signData } from './fiscal/signer.js'
import { loadKepForSigning } from './kep.js'

const CABINET = process.env.DPS_CABINET_API ?? 'https://cabinet.tax.gov.ua/ws/public_api'
// перевірки з тестовим кабінетом (scripts/server-fops-selftest.mjs): без підпису — ЛИШЕ коли кабінет на localhost
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_CABINET_API ?? '')
// код КВЕД: «47.11», «47.1», «4711»; буває разом із назвою — «47.11 Роздрібна…» або «47.11 - Роздрібна…»
const KVED_CODE = /^(\d{2})\.?(\d{1,2})(?:\.(\d))?\.?$/
/** Латинські i/I посеред українського тексту (так у базі ДПС) → українські і/І. */
const cyrillicI = (text) => (/[а-яієїґ]/i.test(text) ? text.replace(/i/g, 'і').replace(/I/g, 'І') : text)
const KVED_WITH_NAME = /^(\d{2}\.\d{1,2}(?:\.\d)?)\.?\s*[-–—:]?\s+(\S.{3,})$/

// справжня відповідь кабінету (група 16): { KVED: "_46.19", KVED_NAME: "Дiяльнiсть посередникiв…", IS_MAIN: 1 } —
// перед кодом буває «_», а в назві латинська «i» замість української «і»
const normCode = (value) => {
  const m = String(value).trim().replace(/^[^\d]+/, '').match(KVED_CODE)
  return m ? `${m[1]}.${m[2].padStart(2, '0')}${m[3] ? `.${m[3]}` : ''}` : null
}

/**
 * Види діяльності з рядків таблиць кабінету (група 16 «Види діяльності»; запасний — рядки групи 6).
 * Формат рядка точно не описаний, тож шукаємо так: код — поле «КВЕД/код» або будь-яке значення-код (без крапки
 * лише якщо поле зветься кодом КВЕД — інакше «2027» сплутаємо з кодом); назва — поле «назва/найменування», інакше
 * найдовший текст рядка; основний — поле «основний/головний». Порядок: основний першим, далі як у кабінеті.
 */
export function kvedsOf(fields) {
  const rows = new Map()
  for (const f of fields) {
    if (f.row == null) continue
    const key = `${f.src}:${f.row}`
    const r = rows.get(key) ?? { cells: [], src: f.src, order: rows.size }
    r.cells.push(f)
    rows.set(key, r)
  }
  const out = []
  for (const r of rows.values()) {
    // рядки інших таблиць (рахунки, каси…) — лише якщо в рядку є поле «КВЕД / вид діяльності»
    if (r.src === 'any' && !r.cells.some((c) => /квед|kved|вид\w* діяльн/i.test(c.label + ' ' + c.code))) continue
    let code = null
    let name = ''
    let main = false
    for (const c of r.cells) {
      // поле коду: «КВЕД» у підписі/коді або код поля на кшталт KVED, C_KVED, KOD, CODE, NACE (так ДПС називає поля — OpenPRRO: NAME, TIN, C_STI_MAIN)
      const kvedField = /квед|kved|nace/i.test(c.label + ' ' + c.code) || /^(c_)?(kod|code)(_|$)/i.test(c.code)
      const both = c.value.match(KVED_WITH_NAME)
      if (!code && both) {
        code = normCode(both[1])
        name = name || both[2].trim()
      } else if (!code && (kvedField || /^\d{2}\.\d/.test(c.value)) && normCode(c.value)) {
        code = normCode(c.value)
      }
      if (/назв|найменув|name/i.test(c.label + ' ' + c.code) && /\p{L}{3}/u.test(c.value) && !KVED_WITH_NAME.test(c.value)) name = c.value
      if (/основн|головн|main/i.test(c.label + ' ' + c.code) && /^(так|1|true|y|yes|основний|головний|\+)$/i.test(c.value)) main = true
      if (/^основний$/i.test(c.value)) main = true
    }
    if (code && !name) {
      // назва — найдовший «словесний» текст рядка (не дата, не статус з одного слова)
      name = r.cells.map((c) => c.value).filter((v) => /\p{L}{3,}.*\s.*\p{L}{3,}/u.test(v) && !normCode(v)).sort((x, y) => y.length - x.length)[0] ?? ''
    }
    if (code && name) out.push({ code, name: cyrillicI(name), main, src: r.src, order: r.order })
  }
  // запасний: текстові поля будь-якої групи з підписом «КВЕД / вид діяльності» — усі «NN.NN назва» у тексті
  for (const f of fields) {
    if (f.src !== 'any' || !/квед|kved|вид\w* діяльн/i.test(f.label + ' ' + f.code)) continue
    const main = /основн|головн/i.test(f.label)
    for (const m of f.value.matchAll(/(\d{2}\.\d{1,2}(?:\.\d)?)\.?\s*[-–—:]?\s*([^;\n\r]+)/g)) {
      const code = normCode(m[1])
      const name = m[2].trim().replace(/[.,\s]+$/, '')
      if (code && /\p{L}{3}/u.test(name)) out.push({ code, name, main, src: 'any', order: out.length })
    }
  }
  // найточніше джерело — окремий запит групи 16; інші — лише якщо там порожньо
  const best = ['g16', 'card16', 'card6', 'any'].map((src) => out.filter((k) => k.src === src)).find((list) => list.length) ?? []
  best.sort((x, y) => Number(y.main) - Number(x.main) || x.order - y.order)
  return best.filter((k, i) => best.findIndex((x) => x.code === k.code) === i).map(({ code, name }) => ({ code, name }))
}


async function cabinetGet(path, auth) {
  let res
  try {
    res = await fetch(`${CABINET}/${path}`, {
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
  } catch {
    throw new ApiError(502, 'Електронний кабінет ДПС не відповідає. Спробуйте пізніше.', { code: 'CABINET_UNREACHABLE' })
  }
  const text = await res.text()
  if (res.status === 401 || res.status === 403) {
    throw new ApiError(502, 'Кабінет ДПС не прийняв ключ КЕП. Перевірте, що це ключ власника ФОП і він чинний.', { code: 'CABINET_AUTH' })
  }
  if (!res.ok) throw new ApiError(502, `Кабінет ДПС відповів помилкою ${res.status}`, { code: 'CABINET_ERROR' })
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError(502, 'Кабінет ДПС повернув незрозумілу відповідь', { code: 'CABINET_ERROR' })
  }
}

/**
 * Усі поля картки пласким списком: [{ group, title, code, label, value }] (рядки таблиць — row).
 * Розуміє і загальну відповідь (values — об'єкт, listValues — таблиця), і окрему групу зі сторінками
 * (values — масив рядків або Spring-сторінка { content: [...] }); вкладені об'єкти розгортає (код.підкод).
 */
export function flatten(blocks) {
  const out = []
  const list = Array.isArray(blocks) ? blocks : blocks && typeof blocks === 'object' ? [blocks] : []
  for (const b of list) {
    const headers = { ...(b?.headers ?? {}) }
    const push = (values, row, prefix = '') => {
      for (const [code, value] of Object.entries(values ?? {})) {
        if (value == null || value === '') continue
        const key = prefix ? `${prefix}.${code}` : code
        if (typeof value === 'object') {
          if (Array.isArray(value)) value.forEach((v, i) => (v && typeof v === 'object' ? push(v, row ?? i, key) : push({ [i]: v }, row, key)))
          else push(value, row, key)
          continue
        }
        out.push({ group: b.idGroup, title: b.title ?? '', code: key, label: String(headers[key] ?? headers[code] ?? key), value: String(value).trim(), row })
      }
    }
    const tableOf = (x) => (Array.isArray(x) ? x : Array.isArray(x?.content) ? x.content : null)
    if (b?.values && !tableOf(b.values) && typeof b.values === 'object') push(b.values, null)
    const rows = tableOf(b?.values) ?? tableOf(b?.listValues) ?? tableOf(b?.content) ?? []
    rows.forEach((row, i) => (row && typeof row === 'object' ? push(row, i) : null))
  }
  return out
}

/** Коротко, як улаштована відповідь (для журналу сервера, коли КВЕД не знайдено): підписи полів і рядки таблиць 6/16. */
function shapeOf(blocks, extra) {
  const list = Array.isArray(blocks) ? blocks : [blocks]
  return {
    groups: list.map((b) => ({
      id: b?.idGroup,
      title: b?.title,
      headers: Object.values(b?.headers ?? {}).slice(0, 30),
      values: Array.isArray(b?.values) ? `[${b.values.length}]` : b?.values ? 'obj' : null,
      list: Array.isArray(b?.listValues) ? b.listValues.length : null,
      sample: [6, 16].includes(b?.idGroup) ? JSON.stringify(b).slice(0, 1500) : undefined,
    })),
    extra,
  }
}

const find = (fields, test, group) => fields.find((f) => (group == null || f.group === group) && test(f))?.value ?? ''

/** Реквізити декларації з картки платника. */
export function extract(fields, kvedBlock) {
  const label = (re) => (f) => re.test(f.label) || re.test(f.code)
  const tin = find(fields, (f) => f.code === 'TIN' || /податковий номер|рнокпп/i.test(f.label), 1)
  const name = find(fields, (f) => f.code === 'FULL_NAME', 1) || find(fields, (f) => f.code === 'NAME', 1)
  const address = find(fields, label(/податков\w* адрес|місцезнаходж|адреса/i))
  // орган ДПС, де платник на обліку: назва й код (4 цифри)
  const stiName = find(fields, (f) => /(дпі|дпс|контролюючого органу|орган\w* дпс|податков\w* інспекц)/i.test(f.label) && !/код/i.test(f.label) && /\D/.test(f.value))
  const stiCode = find(fields, (f) => /код/i.test(f.label) && /(дпі|дпс|органу)/i.test(f.label) && /^\d{3,4}$/.test(f.value)) ||
    find(fields, (f) => /^(C_STI|CSTI|C_STI_MAIN|STI)$/i.test(f.code) && /^\d{3,4}$/.test(f.value))
  const group = find(fields, (f) => /груп/i.test(f.label) && /^[1-4]$/.test(f.value.replace(/\D/g, '')), 6).replace(/\D/g, '')
  const vatPayer = fields.some((f) => f.group === 5 && /ІПН|індивідуальн\w* податков\w* номер|IPN/i.test(f.label + f.code))
  const kveds = kvedsOf([
    ...flatten(kvedBlock ? (Array.isArray(kvedBlock) ? kvedBlock : [kvedBlock]) : []).map((f) => ({ ...f, src: 'g16' })),
    ...fields.filter((x) => x.group === 16).map((f) => ({ ...f, src: 'card16' })),
    ...fields.filter((x) => x.group === 6).map((f) => ({ ...f, src: 'card6' })),
    ...fields.filter((x) => x.group !== 16).map((f) => ({ ...f, src: 'any' })),
  ])
  // платник єдиного податку: у картці є група 6 («Єдиний податок»: дата, група, ставка); картку прочитали, а її немає —
  // загальна система; картка порожня — невідомо (null)
  const singleTax = fields.some((f) => f.group === 6) ? true : fields.length ? false : null
  // з якої дати платник єдиного податку (група 6, DATA_N «дд.мм.рррр») — місяці на групі в році реєстрації
  const sinceRaw = find(fields, (f) => f.code === 'DATA_N' || /дата/i.test(f.label), 6)
  const since = sinceRaw.match(/(\d{2})\.(\d{2})\.(\d{4})/)
  return { tin, name: cyrillicI(name), address: cyrillicI(address), stiName: cyrillicI(stiName), stiCode: stiCode ? stiCode.padStart(4, '0') : '', group, vatPayer, singleTax, singleTaxSince: since ? `${since[3]}-${since[2]}-${since[1]}` : null, kveds }
}

/**
 * POST /api/tax/payer-card { networkId } → { card: { tin, name, address, stiName, stiCode, group, vatPayer, kveds } }
 * Лише власник мережі й лише своїм ключем КЕП (ключ із «Налаштування → Ключ КЕП»).
 */
export async function payerCard({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Дані з кабінету ДПС бере лише власник', { code: 'FORBIDDEN' })
  const kep = await loadKepForSigning(user.id)
  if (!kep) throw new ApiError(409, 'Завантажте свій ключ КЕП у «Налаштування → Ключ КЕП»', { code: 'NO_KEP' })
  return { card: await payerCardOfKey(kep) }
}

/** Облікова картка платника, чий ключ kep (власника чи підключеного ФОП, server/fops.js). */
export async function payerCardOfKey(kep) {
  const tin = String(kep.info?.taxId ?? '').trim()
  if (!/^\d{8,10}$/.test(tin)) throw new ApiError(409, 'У ключі КЕП немає РНОКПП — потрібен ключ фізичної особи-підприємця', { code: 'NO_TIN' })
  const signed = UNSIGNED_FOR_TEST ? Buffer.from(tin, 'utf8') : await signData(materialFromStored(kep.material), Buffer.from(tin, 'utf8'), { issuer: kep.info?.issuer })
  const auth = Buffer.from(signed).toString('base64')
  const blocks = await cabinetGet('payer_card', auth)
  // види діяльності — окремим запитом (таблиця зі сторінками); формат параметрів описаний неточно — кілька спроб
  let kvedBlock = null
  const tries = []
  for (const path of ['payer_card/16?page=0&size=100', 'payer_card/16?page=0', 'payer_card/16?page=1&size=100']) {
    try {
      const reply = await cabinetGet(path, auth)
      tries.push(`${path}: ok`)
      if (flatten(reply).some((f) => f.row != null)) {
        kvedBlock = reply
        break
      }
      kvedBlock = kvedBlock ?? reply
    } catch (error) {
      tries.push(`${path}: ${error.message}`)
    }
  }
  const card = extract(flatten(blocks), kvedBlock)
  if (!card.kveds.length) console.warn('[tax] payer_card: КВЕД не знайдено', JSON.stringify(shapeOf([...(Array.isArray(blocks) ? blocks : [blocks]), ...(kvedBlock ? [kvedBlock] : [])], tries)))
  return card
}

/* ---------- подання звітності прямо в ДПС (DPS-FILING.md) ---------- */

const REPORT_URL = process.env.DPS_REPORT_URL ?? 'https://cabinet.tax.gov.ua/cabinet/public/api/exchange/report'
// сертифікат шифрування ДПС для звітності через API кабінету (EK_S_NEW_2025_2, сторінка «Єдина адреса» на tax.gov.ua)
const DPS_CERT_URL = process.env.DPS_REPORT_CERT_URL ?? 'https://tax.gov.ua/data/files/574408.cer'
const PRG_VERSION = process.env.npm_package_version || '0.1'

let dpsCertCache = null
/** Сертифікат шифрування ДПС (DER), з tax.gov.ua; кешується, поки чинний. */
async function dpsCertificate() {
  if (dpsCertCache && new Date(dpsCertCache.notAfter) > new Date()) return dpsCertCache.der
  let bytes
  try {
    const res = await fetch(DPS_CERT_URL, { signal: AbortSignal.timeout(20000), redirect: 'follow' })
    if (!res.ok) throw new Error(String(res.status))
    bytes = new Uint8Array(await res.arrayBuffer())
  } catch {
    throw new ApiError(502, 'Не вдалося отримати сертифікат ДПС з tax.gov.ua. Спробуйте пізніше.', { code: 'DPS_CERT' })
  }
  const cert = findCertificates(bytes)[0]
  const text = cert ? [cert.subject?.O, cert.subject?.CN, cert.subject?.OU].join(' ') : ''
  if (!cert || !/податков|ДПС/i.test(text)) throw new ApiError(502, 'Файл із tax.gov.ua не схожий на сертифікат ДПС', { code: 'DPS_CERT' })
  if (new Date(cert.notAfter) < new Date()) throw new ApiError(502, 'Сертифікат ДПС для звітності прострочений — ДПС мала опублікувати новий', { code: 'DPS_CERT' })
  dpsCertCache = { der: cert.der, notAfter: cert.notAfter }
  return cert.der
}

async function ownerKep(user) {
  const kep = await loadKepForSigning(user.id)
  if (!kep) throw new ApiError(409, 'Завантажте свій ключ КЕП у «Налаштування → Ключ КЕП»', { code: 'NO_KEP' })
  const tin = String(kep.info?.taxId ?? '').trim()
  if (!/^\d{8,10}$/.test(tin)) throw new ApiError(409, 'У ключі КЕП немає РНОКПП — потрібен ключ фізичної особи-підприємця', { code: 'NO_TIN' })
  return { kep, tin }
}

function keyError(error) {
  if (error instanceof ApiError) return error
  if (error.code === 'NO_ENC_CERT') return new ApiError(409, error.message, { code: 'NO_ENC_CERT' })
  if (error.code === 'PASSWORD') return new ApiError(409, 'Ключ КЕП на сервері не відкривається — завантажте його ще раз', { code: 'KEP_BROKEN' })
  return new ApiError(500, error.message || 'Не вдалося підписати документ', { code: error.code || 'SIGN' })
}

/** POST /api/tax/filing-check → { ok, encCert, reason } — чи годиться ключ для звітності (нічого не надсилає). */
export async function filingCheck({ user }) {
  const { kep } = await ownerKep(user)
  try {
    return await checkKeyForFiling(materialFromStored(kep.material))
  } catch (error) {
    throw keyError(error)
  }
}

const STATUS_TEXT = {
  OK: 'ДПС прийняла документ до обробки',
  ERROR: 'ДПС повернула помилку',
  ERROR_DECRYPT: 'ДПС не змогла розшифрувати документ',
  ERROR_STRUCT_REPORT: 'Помилка в структурі документа',
  ERROR_LINKED_DOCS: 'Помилка пов’язаних документів',
  ERROR_DB: 'Помилка бази даних ДПС — спробуйте пізніше',
  ERROR_SERTIF_ORG: 'Підписувач не збігається з платником (РНОКПП у ключі ≠ РНОКПП у декларації)',
  ERROR_SERTIF: 'ДПС не прийняла сертифікат ключа',
  ERROR_XSD: 'Декларація не пройшла перевірку схеми ДПС',
  NOT_KVT: 'Документ прийнято, але квитанцію не сформовано',
}

/**
 * POST /api/tax/submit { networkId, fileName, xmlBase64, confirm, dryRun }
 * Подати декларацію (XML у windows-1251) в Електронний кабінет ДПС від імені власника його ключем КЕП.
 * Юридично значуща дія: лише власник і лише з явним confirm === 'ПОДАТИ' (підтвердження у вікні, кожне подання окремо).
 * dryRun — зібрати, підписати й зашифрувати, нічого не надсилаючи (перевірка ключа й документа).
 * → { sent, status, message, id, kvt1: { fileName, base64 } | null, kvtList, container: { size, header, blocks } }
 */
export async function submitReport({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Подає звітність лише власник', { code: 'FORBIDDEN' })
  const dryRun = body?.dryRun === true
  if (!dryRun && body?.confirm !== 'ПОДАТИ') throw new ApiError(400, 'Подання треба підтвердити', { code: 'NOT_CONFIRMED' })
  const fileName = String(body?.fileName ?? '')
  const name = fileName.match(DECLARATION_FILE)
  if (!name) throw new ApiError(400, 'Ім’я файлу декларації не за стандартом ДПС', { code: 'BAD_FILE' })
  const xml = Buffer.from(String(body?.xmlBase64 ?? ''), 'base64')
  if (xml.length < 200 || xml.length > 512 * 1024) throw new ApiError(400, 'Немає файлу декларації', { code: 'BAD_FILE' })
  const text = xml.toString('latin1')
  if (!/^<\?xml[^>]*windows-1251/i.test(text) || !/<C_DOC>F01<\/C_DOC><C_DOC_SUB>03[34]<\/C_DOC_SUB>/.test(text)) {
    throw new ApiError(400, 'Це не декларація платника єдиного податку ФОП (F0103309 або F0103407)', { code: 'BAD_FILE' })
  }
  const xmlTin = text.match(/<TIN>(\d{8,10})<\/TIN>/)?.[1]

  const { kep, tin } = await ownerKep(user)
  if (xmlTin !== tin || name[2] !== tin.padStart(10, '0')) {
    throw new ApiError(409, `Декларація на РНОКПП ${xmlTin ?? '—'}, а ключ КЕП — на ${tin}. Подати можна лише своїм ключем.`, { code: 'TIN_MISMATCH' })
  }

  const recipient = await dpsCertificate()
  const material = materialFromStored(kep.material)
  let packed
  try {
    packed = await packReport(material, xml, recipient, { timestamp: true, issuer: kep.info?.issuer })
  } catch (error) {
    // немає сервера позначок часу для центру КЕП — підпис без позначки часу (CAdES-BES)
    if (error.code !== 'TSP') throw keyError(error)
    packed = await packReport(material, xml, recipient, { timestamp: false, issuer: kep.info?.issuer }).catch((e) => {
      throw keyError(e)
    })
  }
  const container = transportContainer({ tin, fileName, prgVersion: PRG_VERSION, encCert: packed.encCert, envelope: packed.envelope })
  const parsed = parseTransport(container)
  const summary = { size: container.length, header: parsed.header, blocks: parsed.blocks.map((b) => b.tag) }
  if (dryRun) return { sent: false, status: 'DRY_RUN', message: 'Документ зібрано, підписано й зашифровано — нічого не надіслано', container: summary }

  const signedTin = await signData(material, Buffer.from(tin, 'utf8'), { issuer: kep.info?.issuer })
  let res
  try {
    res = await fetch(REPORT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: Buffer.from(signedTin).toString('base64') },
      body: JSON.stringify([{ contentBase64: container.toString('base64'), fname: fileName.toUpperCase() }]),
      signal: AbortSignal.timeout(60000),
    })
  } catch {
    // невідомо, чи дійшло: не повторювати наосліп — спершу перевірити вхідні в кабінеті
    throw new ApiError(502, 'Кабінет ДПС не відповів. Документ міг дійти — перевірте вхідні в кабінеті, перш ніж подавати знову.', { code: 'CABINET_UNREACHABLE' })
  }
  const raw = await res.text()
  if (res.status === 401 || res.status === 403) throw new ApiError(502, 'Кабінет ДПС не прийняв ключ КЕП', { code: 'CABINET_AUTH' })
  if (!res.ok) throw new ApiError(502, `Кабінет ДПС відповів помилкою ${res.status}`, { code: 'CABINET_ERROR' })
  let reply
  try {
    reply = JSON.parse(raw)
  } catch {
    throw new ApiError(502, 'Кабінет ДПС повернув незрозумілу відповідь', { code: 'CABINET_ERROR' })
  }
  const r = Array.isArray(reply) ? reply[0] ?? {} : reply ?? {}
  const status = String(r.status ?? 'ERROR')
  return {
    sent: true,
    status,
    message: [STATUS_TEXT[status] ?? status, r.message].filter(Boolean).join(': '),
    id: r.id ?? null,
    kvt1: r.kvt1Base64 ? { fileName: r.kvt1Fname ?? null, base64: r.kvt1Base64 } : null,
    kvtList: Array.isArray(r.kvtList) ? r.kvtList.map((k) => ({ num: k.numKvt, final: k.finalKvt, status: k.status, fileName: k.kvtFname, base64: k.kvtBase64 })) : [],
    container: summary,
  }
}

/* ---------- подані декларації з кабінету ДПС (лише читання): reg_doc ---------- */

// декларації платника єдиного податку: ФОП 3 групи F01033…, ФОП 1–2 групи F01034…, юрособа J01033… (без додатків)
const DECLARATION_FORM = /^[FJ]0103[34]/
// Додаток 1 «Відомості про суми нарахованого доходу застрахованих осіб та суми нарахованого єдиного внеску»
const ANNEX1_FORM = /^F013[34]1/

/**
 * Додаток 1 (ЄСВ) з XML кабінету → { category (R081G1 — код категорії застрахованої особи), kved (HKVED),
 * months: [{ month, base, rate, sum }], total (R09G4) } — взірець для нового додатка (власні дані платника).
 */
export function parseAnnex1Xml(xml) {
  const months = []
  for (let m = 1; m <= 12; m++) {
    const base = tagOf(xml, `R09${m}G2`)
    const rate = tagOf(xml, `R09${m}G3`)
    const sum = tagOf(xml, `R09${m}G4`)
    if (base !== '' || sum !== '') months.push({ month: m, base: num(base), rate: num(rate), sum: num(sum) })
  }
  return { category: tagOf(xml, 'R081G1') || null, kved: tagOf(xml, 'HKVED') || null, months, total: num(tagOf(xml, 'R09G4')), year: Number(tagOf(xml, 'PERIOD_YEAR')) || null }
}

let loggedAnnex = false
/** Раз на запуск — як ДПС зв’язує декларацію з Додатком 1 (LINKED_DOCS обох; цифри імен файлів приховано). */
function logAnnexShape(annexXml, mainXml) {
  if (loggedAnnex) return
  loggedAnnex = true
  const linked = (x) => (x?.match(/<LINKED_DOCS[\s\S]*?<\/LINKED_DOCS>/)?.[0] ?? 'немає').replace(/\d{6,}/g, (s) => '#'.repeat(s.length))
  console.log('[tax] Додаток 1: зразок', JSON.stringify({ annexLinked: linked(annexXml), mainLinked: linked(mainXml), category: tagOf(annexXml, 'R081G1'), rate: tagOf(annexXml, 'R091G3') || tagOf(annexXml, 'R0912G3') }))
}

const decode1251 = (bytes) => new TextDecoder('windows-1251').decode(bytes)

async function cabinetRaw(path, auth) {
  let res
  try {
    res = await fetch(`${CABINET}/${path}`, { headers: { Authorization: auth, Accept: '*/*' }, signal: AbortSignal.timeout(30000) })
  } catch {
    throw new ApiError(502, 'Електронний кабінет ДПС не відповідає. Спробуйте пізніше.', { code: 'CABINET_UNREACHABLE' })
  }
  if (!res.ok) throw new ApiError(502, `Кабінет ДПС відповів помилкою ${res.status}`, { code: 'CABINET_ERROR' })
  return new Uint8Array(await res.arrayBuffer())
}

const pad = (v, n) => String(v ?? '').padStart(n, '0')
/** Код форми документа зі списку: «F0103309» (поле doc або cDoc/cdoc + cdocSub + cdocVer). */
export function docCodeOf(d) {
  const direct = String(d.doc ?? '').trim().toUpperCase()
  if (/^[FJ]\d{7}$/.test(direct)) return direct
  const c = String(d.cDoc ?? d.cdoc ?? '').trim().toUpperCase()
  return c ? `${c}${pad(d.cdocSub ?? d.cDocSub, 3)}${pad(d.cdocVer ?? d.cDocVer, 2)}` : direct
}

const tagOf = (xml, tag) => xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`))?.[1]?.trim() ?? ''
const num = (v) => {
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const PERIOD_Q = { 2: 1, 3: 2, 4: 3, 5: 4 } // PERIOD_TYPE → наростаючий квартал (I кв., півріччя, 9 міс., рік)

/** Декларація ФОП (F0103309 — 3 група, F0103407 — 1–2 група) з XML кабінету → { form, group, year, q, rate, lines, details, type }. */
export function parseDeclarationXml(xml) {
  const lines = {}
  const quarters = (g) => [1, 2, 3, 4].map((q) => `R${g}G${q}`)
  for (const key of [...quarters('02'), 'R001G3', ...quarters('03'), 'R003G3', 'R005G3', 'R006G3', 'R008G3', 'R010G3', 'R011G3', 'R012G3', 'R013G3', 'R0141G3', 'R014G3', 'R022G3', 'R023G3', 'R024G3', 'R025G3']) {
    const v = tagOf(xml, key)
    if (v !== '') lines[key] = num(v)
  }
  const codes = [...xml.matchAll(/<T1RXXXXG1S[^>]*ROWNUM="(\d+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2].trim()])
  const names = Object.fromEntries([...xml.matchAll(/<T1RXXXXG2S[^>]*ROWNUM="(\d+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2].trim()]))
  const sti = pad(tagOf(xml, 'C_STI_ORIG'), 4)
  const annual = tagOf(xml, 'C_DOC_SUB') === '034'
  return {
    // «Довідково» (HD) — подана, щоб отримати довідку про доходи / для пенсії; звітну не замінює
    reference: tagOf(xml, 'HD') === '1',
    form: annual ? 'F0103407' : 'F0103309',
    group: annual ? ('R001G3' in lines || 'R02G1' in lines ? '1' : '2') : '3',
    year: Number(tagOf(xml, 'PERIOD_YEAR')) || null,
    q: PERIOD_Q[Number(tagOf(xml, 'PERIOD_TYPE'))] ?? null,
    rate: 'R005G3' in lines || 'R010G3' in lines ? 3 : 5,
    lines,
    // стан документа: C_DOC_STAN 1 — звітний, 2 — новий звітний, 3 — уточнюючий (C_DOC_TYPE — лише номер документа в періоді)
    type: { 1: 0, 2: 1, 3: 2 }[Number(tagOf(xml, 'C_DOC_STAN'))] ?? 0, // 0 — звітна, 1 — звітна нова, 2 — уточнююча
    details: {
      tin: tagOf(xml, 'HTIN') || tagOf(xml, 'TIN'),
      name: cyrillicI(tagOf(xml, 'HNAME')),
      address: cyrillicI(tagOf(xml, 'HLOC')),
      stiName: cyrillicI(tagOf(xml, 'HSTI')),
      stiCode: sti === '0000' ? '' : sti,
      kveds: codes.map(([row, code]) => ({ code: normCode(code) ?? code, name: cyrillicI(names[row] ?? '') })),
      employees: tagOf(xml, 'HNACTL') || '0',
    },
  }
}

const dateOf = (v) => {
  const s = String(v ?? '')
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '12'}:${m[5] ?? '00'}:${m[6] ?? '00'}+02:00`).toISOString()
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

let loggedShape = false

/**
 * POST /api/tax/filed { networkId, years? } → { filed: [{ id, year, q, type, filedAt, nreg, status, flags, docName, declaration }] }
 * Усі декларації платника єдиного податку (ФОП 3 групи F01033…, 1–2 групи F01034…, юрособи J01033…), подані за роки (за замовчуванням — цей і минулий),
 * з будь-якої програми, — з Електронного кабінету ДПС ключем власника. Лише читання.
 * Список кабінету вимагає місяць, тож питаємо кожен місяць року (по 8 запитів одночасно); XML уже відомих (body.known) не качаємо.
 */
export async function filedDeclarations({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Подані декларації бачить лише власник', { code: 'FORBIDDEN' })
  const { kep, tin } = await ownerKep(user)
  const signed = await signData(materialFromStored(kep.material), Buffer.from(tin, 'utf8'), { issuer: kep.info?.issuer })
  const auth = Buffer.from(signed).toString('base64')
  const now = new Date().getFullYear()
  const years = (Array.isArray(body?.years) ? body.years : [now, now - 1]).map(Number).filter((y) => y >= 2015 && y <= now).slice(0, 3)

  const jobs = years.flatMap((y) => Array.from({ length: 12 }, (_, i) => [y, i + 1]))
  const docs = new Map()
  const annexes = new Map()
  const errors = []
  for (let i = 0; i < jobs.length; i += 8) {
    await Promise.all(
      jobs.slice(i, i + 8).map(async ([y, m]) => {
        try {
          const reply = await cabinetGet(`reg_doc/list?periodYear=${y}&periodMonth=${m}`, auth)
          const list = Array.isArray(reply) ? reply : Array.isArray(reply?.content) ? reply.content : []
          if (!loggedShape && list.length) {
            loggedShape = true
            const d = list[0]
            console.log('[tax] reg_doc/list: приклад', JSON.stringify({ keys: Object.keys(d), doc: d.doc, cDoc: d.cDoc ?? d.cdoc, cdocSub: d.cdocSub, cdocVer: d.cdocVer, periodType: d.periodType, flags: d.flags, flagName: d.flagName, dget: d.dget }))
          }
          for (const d of list) {
            // Додаток 1 (ЄСВ) до декларації ЄП — F01331… (3 група) / F01341… (1–2 група), прив’язаний до неї codRegdocRef
            if (ANNEX1_FORM.test(docCodeOf(d)) && d.codRegdocRef) annexes.set(String(d.codRegdoc), d)
            if (!DECLARATION_FORM.test(docCodeOf(d)) || d.codRegdocRef) continue // лише сама декларація ЄП, не додатки
            docs.set(String(d.codRegdoc), d)
          }
        } catch (error) {
          errors.push(`${y}-${m}: ${error.message}`)
        }
      })
    )
  }

  // XML поданої декларації не змінюється: ті, що пристрій уже має (known — їхні codRegdoc), не качаємо; решту — по 6 одночасно
  const known = new Set((Array.isArray(body?.known) ? body.known : []).slice(0, 1000).map(String))
  const list = [...docs.values()]
  const xmlOf = new Map()
  for (let i = 0; i < list.length; i += 6) {
    await Promise.all(
      list.slice(i, i + 6).map(async (d) => {
        if (known.has(String(d.codRegdoc))) return
        try {
          const xml = decode1251(await cabinetRaw(`reg_doc/doc/${Number(d.periodYear) || ''}/${d.codRegdoc}/xml`, auth))
          xmlOf.set(String(d.codRegdoc), { ...parseDeclarationXml(xml), xml })
        } catch {
          // XML не віддали — лишаємо те, що є в списку
        }
      })
    )
  }
  // Додатки 1 (ЄСВ) — так само (уже відомі не качаємо): код категорії, КВЕД, база й внесок по місяцях — взірець для нового
  const annexOf = new Map()
  const annexList = [...annexes.values()].filter((a) => docs.has(String(a.codRegdocRef)))
  for (let i = 0; i < annexList.length; i += 6) {
    await Promise.all(
      annexList.slice(i, i + 6).map(async (a) => {
        if (known.has(String(a.codRegdoc))) return
        try {
          const xml = decode1251(await cabinetRaw(`reg_doc/doc/${Number(a.periodYear) || ''}/${a.codRegdoc}/xml`, auth))
          annexOf.set(String(a.codRegdocRef), { id: String(a.codRegdoc), form: docCodeOf(a), ...parseAnnex1Xml(xml) })
          logAnnexShape(xml, xmlOf.get(String(a.codRegdocRef))?.xml)
        } catch {
          // не віддали — без додатка
        }
      })
    )
  }
  const filed = []
  for (const d of list) {
    const year = Number(d.periodYear) || null
    const declaration = xmlOf.get(String(d.codRegdoc)) ?? null
    const annex = annexOf.get(String(d.codRegdoc)) ?? null
    filed.push({
      annex,
      annexId: [...annexes.values()].find((a) => String(a.codRegdocRef) === String(d.codRegdoc))?.codRegdoc?.toString() ?? null,
      id: String(d.codRegdoc),
      year: declaration?.year ?? year,
      q: declaration?.q ?? PERIOD_Q[Number(d.periodType)] ?? null,
      type: declaration?.type ?? (/уточн/i.test(d.flagName ?? '') ? 2 : /нов\S* звітн/i.test(d.flagName ?? '') ? 1 : 0),
      filedAt: dateOf(d.dget),
      nreg: d.nreg ?? null,
      status: cyrillicI(String(d.flagName ?? '').trim()),
      form: docCodeOf(d),
      flags: d.flags ?? null,
      docName: d.docName ?? null,
      declaration,
    })
  }
  if (!filed.length && errors.length) throw new ApiError(502, `Не вдалося прочитати звітність з кабінету ДПС (${errors[0]})`, { code: 'CABINET_ERROR' })
  filed.sort((a, b) => String(b.filedAt).localeCompare(String(a.filedAt)))
  return { filed }
}
