/** Відповіді ДПС (Objects, Operators) → дані EBox. Спільне для сторінки (lib/dps) і сервера (server/fops). */

export const dpsPick = (object, ...keys) => {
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
export function mapTaxObjects(data) {
  const objects = dpsPick(data, 'TaxObjects') ?? []
  return objects.map((object, index) => {
    // ідентифікатор ГО: Entity / TaxObjGuid / TaxObjId (Tin — однаковий для всіх ГО платника!)
    const id = String(dpsPick(object, 'TaxObjGuid', 'Entity', 'TaxObjId') ?? index)
    return {
      id: `go-${id}`,
      name: dpsPick(object, 'Name') ?? 'Господарська одиниця',
      address: dpsPick(object, 'Address') ?? '',
      tin: dpsPick(object, 'Tin') != null ? String(dpsPick(object, 'Tin')) : null,
      ipn: dpsPick(object, 'Ipn') ? String(dpsPick(object, 'Ipn')) : null,
      orgName: dpsPick(object, 'OrgName') ?? null,
      registrars: (dpsPick(object, 'TransactionsRegistrars') ?? []).map((r) => ({
        id: `prro-${dpsPick(r, 'NumFiscal')}`,
        fiscalNumber: String(dpsPick(r, 'NumFiscal') ?? ''),
        localNumber: dpsPick(r, 'NumLocal') ?? null,
        name: dpsPick(r, 'Name') ?? `Каса ${dpsPick(r, 'NumLocal') ?? ''}`.trim(),
        closed: Boolean(dpsPick(r, 'Closed')),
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
export function mapOperators(data) {
  const operators = dpsPick(data, 'Operators') ?? []
  const people = new Map()
  for (const operator of operators) {
    const taxId = String(dpsPick(operator, 'RegNum') ?? '').trim() || null
    const key = taxId ?? dpsPick(operator, 'SubjectKeyId')
    if (!key) continue
    const person = people.get(key) ?? { id: `cashier-${key}`, taxId, name: null, senior: false, keyIds: [] }
    person.senior = person.senior || Boolean(dpsPick(operator, 'ChiefCashier'))
    const keyId = dpsPick(operator, 'SubjectKeyId')
    if (keyId && !person.keyIds.includes(keyId)) person.keyIds.push(keyId)
    people.set(key, person)
  }
  return [...people.values()]
}
