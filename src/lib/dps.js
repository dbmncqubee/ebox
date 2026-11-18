/**
 * Клієнт фіскального сервера ДПС (ПРРО) — справжній обмін, без вигаданих даних.
 *
 * Як це працює за документацією ДПС («Опис API фіскального сервера контролюючого органу»):
 *   - запити — JSON-команди { "Command": "…" }, що надсилаються POST на /fs/cmd;
 *   - кожну команду (крім ServerState) платник ПІДПИСУЄ своїм ключем КЕП: підпис ДСТУ 4145,
 *     формат CAdES (PKCS#7 signedData з вкладеними даними), тіло запиту — байти підпису
 *     (application/octet-stream); відповідь — JSON;
 *   - Objects   — господарські одиниці платника з їхніми ПРРО (фіскальний і локальний номер, назва);
 *   - Operators — касири (оператори) платника, ключі яких зареєстровані формою 5-ПРРО.
 *
 * Підпис ДСТУ 4145 робить бібліотека ІІТ «Користувач ЦСК» (lib/eusign.js) ключем КЕП
 * активного профілю. Жодних вигаданих даних: що відповіла ДПС, те й показуємо.
 */

import { signInternal } from '@/lib/eusign'
import { getKepMaterial, getKepSnapshot, obtainKepMaterial } from '@/lib/kep'

/**
 * Адреса команд. Сервер ДПС не дає робити запити прямо зі сторінки (немає CORS), тому під час
 * розробки — через dev-сервер Vite (vite.config.js, /dps-fs → https://fs.tax.gov.ua:8643/fs).
 */
// і на сайті (server.js), і в програмі для Windows (electron/main.cjs) запити йдуть через /dps-fs — немає CORS
export const DPS_FS_URL = '/dps-fs/cmd'

export class DpsError extends Error {
  constructor(message, { code = 'UNKNOWN' } = {}) {
    super(message)
    this.name = 'DpsError'
    this.code = code
  }
}

/**
 * Функція підпису: (байти JSON-команди: Uint8Array) → Promise<Uint8Array> (CAdES ДСТУ 4145).
 * За замовчуванням — бібліотека ІІТ з ключем КЕП активного профілю.
 */
let signer = async (bytes, { timestamp = false } = {}) => {
  // ключ на пристрої (відкрита зміна) або з сервера EBox на цю дію
  let material = getKepMaterial()
  if (!material) {
    try {
      material = await obtainKepMaterial()
    } catch (error) {
      throw new DpsError(error?.message || 'Спершу завантажте ключ КЕП у налаштуваннях акаунта', { code: 'NO_KEY' })
    }
  }
  return signInternal(material, bytes, { timestamp, issuer: getKepSnapshot()?.issuer })
}

/**
 * Підписати дані ключем КЕП активного профілю (CAdES, дані всередині).
 * timestamp — з позначкою часу (онлайн документи ПРРО; офлайн і команди — без неї).
 */
export function signForDps(bytes, options) {
  return signer(bytes, options)
}

// для перевірок у браузері без ключа КЕП: localStorage['ebox.dps.unsignedForTest'] = '1'
// (працює лише в режимі розробки — npm run dev; у зібраній програмі вимкнено)
try {
  if (import.meta.env.DEV && localStorage.getItem('ebox.dps.unsignedForTest') === '1') signer = async (bytes) => bytes
} catch {
  // без сховища — звичайний підпис
}

async function sendSigned(command) {
  const body = await signer(new TextEncoder().encode(JSON.stringify(command)))
  let response
  try {
    response = await fetch(DPS_FS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    })
  } catch {
    throw new DpsError('Не вдалося з’єднатися з фіскальним сервером ДПС', { code: 'NETWORK' })
  }
  const text = await response.text()
  if (!response.ok) {
    throw new DpsError(text || `ДПС відповіла помилкою ${response.status}`, { code: 'DPS_ERROR' })
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new DpsError('Незрозуміла відповідь ДПС', { code: 'BAD_RESPONSE' })
  }
}

const pick = (object, ...keys) => {
  for (const key of keys) if (object?.[key] != null) return object[key]
  return undefined
}

/**
 * Господарські одиниці платника з ПРРО (команда Objects).
 * Відповідь ДПС: { UID, TaxObjects: [{ Entity, TaxObjGuid, TaxObjId, Name, Address, Tin, Ipn,
 *   OrgName, SingleTax, TransactionsRegistrars: [{ NumFiscal, NumLocal, Name, Closed }] }] }
 * → [{ id, name, address, tin, ipn, orgName, registrars: [{ id, fiscalNumber, localNumber, name, closed }] }]
 *   tin — податковий номер платника (РНОКПП / ЄДРПОУ), ipn — ІПН платника ПДВ (якщо є),
 *   orgName — найменування суб’єкта господарювання (для чека).
 */
export async function fetchTaxObjects() {
  const data = await sendSigned({ Command: 'Objects' })
  const objects = pick(data, 'TaxObjects') ?? []
  return objects.map((object, index) => {
    // ідентифікатор ГО: Entity / TaxObjGuid / TaxObjId (Tin — однаковий для всіх ГО платника!)
    const id = String(pick(object, 'TaxObjGuid', 'Entity', 'TaxObjId') ?? index)
    return {
      id: `go-${id}`,
      name: pick(object, 'Name') ?? 'Господарська одиниця',
      address: pick(object, 'Address') ?? '',
      tin: pick(object, 'Tin') != null ? String(pick(object, 'Tin')) : null,
      ipn: pick(object, 'Ipn') ? String(pick(object, 'Ipn')) : null,
      orgName: pick(object, 'OrgName') ?? null,
      registrars: (pick(object, 'TransactionsRegistrars') ?? []).map((r) => ({
        id: `prro-${pick(r, 'NumFiscal')}`,
        fiscalNumber: String(pick(r, 'NumFiscal') ?? ''),
        localNumber: pick(r, 'NumLocal') ?? null,
        name: pick(r, 'Name') ?? `Каса ${pick(r, 'NumLocal') ?? ''}`.trim(),
        closed: Boolean(pick(r, 'Closed')),
      })),
    }
  })
}

/**
 * Касири платника (команда Operators).
 * Відповідь ДПС: { UID, Tin, Operators: [{ SubjectKeyId, RegNum, ChiefCashier }] } —
 * ІМЕН У ВІДПОВІДІ НЕМАЄ; один касир може мати кілька ключів (кілька записів з одним RegNum).
 * → один запис на людину: [{ id, taxId, name: null, senior, keyIds }]
 * Ім’я підставляємо з ключа КЕП людини в EBox (за РНОКПП), див. linkCashiers.
 */
export async function fetchOperators() {
  const data = await sendSigned({ Command: 'Operators' })
  const operators = pick(data, 'Operators') ?? []
  const people = new Map()
  for (const operator of operators) {
    const taxId = String(pick(operator, 'RegNum') ?? '').trim() || null
    const key = taxId ?? pick(operator, 'SubjectKeyId')
    if (!key) continue
    const person = people.get(key) ?? { id: `cashier-${key}`, taxId, name: null, senior: false, keyIds: [] }
    person.senior = person.senior || Boolean(pick(operator, 'ChiefCashier'))
    const keyId = pick(operator, 'SubjectKeyId')
    if (keyId && !person.keyIds.includes(keyId)) person.keyIds.push(keyId)
    people.set(key, person)
  }
  return [...people.values()]
}
