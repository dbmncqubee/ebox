/**
 * Облікова картка платника з Електронного кабінету ДПС — лише те, що потрібно для ліміту ФОП (server/fops.js tax): група
 * єдиного податку, чи платник ЄП узагалі (немає блоку 6 — загальна система) і чи платник ПДВ.
 * Приватний API кабінету (https://cabinet.tax.gov.ua/help/api-registers-int.html): заголовок Authorization — РНОКПП,
 * підписаний внутрішнім підписом із сертифікатом (ключ КЕП самого ФОП), у base64. Лише читання.
 * Відповідь кабінету самоописна (headers: код → підпис поля, values: код → значення), тож поля шукаємо за підписами.
 */
import { ApiError } from './auth.js'
import { materialFromStored, signData } from './fiscal/signer.js'

const CABINET = process.env.DPS_CABINET_API ?? 'https://cabinet.tax.gov.ua/ws/public_api'
// перевірки з тестовим кабінетом (scripts/server-fops-selftest.mjs): без підпису — ЛИШЕ коли кабінет на localhost
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_CABINET_API ?? '')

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
 * Усі поля картки пласким списком: [{ group, code, label, value }]. Розуміє і загальну відповідь (values — об'єкт,
 * listValues — таблиця), і сторінки (values — масив рядків або { content: [...] }); вкладені об'єкти розгортає.
 */
function flatten(blocks) {
  const out = []
  const list = Array.isArray(blocks) ? blocks : blocks && typeof blocks === 'object' ? [blocks] : []
  for (const b of list) {
    const headers = { ...(b?.headers ?? {}) }
    const push = (values, prefix = '') => {
      for (const [code, value] of Object.entries(values ?? {})) {
        if (value == null || value === '') continue
        const key = prefix ? `${prefix}.${code}` : code
        if (typeof value === 'object') {
          if (Array.isArray(value)) value.forEach((v, i) => (v && typeof v === 'object' ? push(v, key) : push({ [i]: v }, key)))
          else push(value, key)
          continue
        }
        out.push({ group: b.idGroup, code: key, label: String(headers[key] ?? headers[code] ?? key), value: String(value).trim() })
      }
    }
    const tableOf = (x) => (Array.isArray(x) ? x : Array.isArray(x?.content) ? x.content : null)
    if (b?.values && !tableOf(b.values) && typeof b.values === 'object') push(b.values)
    for (const row of tableOf(b?.values) ?? tableOf(b?.listValues) ?? tableOf(b?.content) ?? []) if (row && typeof row === 'object') push(row)
  }
  return out
}

/**
 * Облікова картка платника, чий ключ kep → { group: '1' | '2' | '3' | '', singleTax: true | false | null, vatPayer }.
 * Група — блок 6 «Єдиний податок» (поле з «груп» у підписі); блоку 6 немає, а картку прочитали — загальна система
 * (singleTax: false); картка порожня — невідомо (null). Платник ПДВ — у блоці 5 є ІПН.
 */
export async function payerCardOfKey(kep) {
  const tin = String(kep.info?.taxId ?? '').trim()
  if (!/^\d{8,10}$/.test(tin)) throw new ApiError(409, 'У ключі КЕП немає РНОКПП — потрібен ключ фізичної особи-підприємця', { code: 'NO_TIN' })
  const signed = UNSIGNED_FOR_TEST ? Buffer.from(tin, 'utf8') : await signData(materialFromStored(kep.material), Buffer.from(tin, 'utf8'), { issuer: kep.info?.issuer })
  const fields = flatten(await cabinetGet('payer_card', Buffer.from(signed).toString('base64')))
  const group = (fields.find((f) => f.group === 6 && /груп/i.test(f.label) && /^[1-4]$/.test(f.value.replace(/\D/g, '')))?.value ?? '').replace(/\D/g, '')
  // реєстраційні дані (картка «Організація»): шукаємо за підписами полів, як і групу
  const find = (re, not = null) => fields.find((f) => re.test(`${f.label} ${f.code}`) && !(not && not.test(`${f.label} ${f.code}`)))?.value ?? null
  return {
    group,
    singleTax: fields.some((f) => f.group === 6) ? true : fields.length ? false : null,
    vatPayer: fields.some((f) => f.group === 5 && /ІПН|індивідуальн\w* податков\w* номер|IPN/i.test(f.label + f.code)),
    name: find(/повн\w* найменуванн|FULL_NAME|^найменуванн/i, /скороч|коротк|SHORT/i),
    shortName: find(/скороч\w* найменуванн|коротк\w* назв|SHORT_NAME/i),
    payerType: find(/тип\w* платник|категорі\w* платник|PAYER_TYPE|FACE_MODE/i),
    director: find(/керівник|директор|DIRECTOR|HEAD_NAME|ПІБ керівн/i),
  }
}
