/**
 * Дія черги синхронізації (lib/sync.js) → зрозуміла назва: «Товар «Кава»», «Залишок «Чай» · Центр». Для списку змін, які
 * сервер не прийняв (сповіщення «Сервер не прийняв зміни», components/sync-rejected.jsx).
 */
import { DOC_TYPES } from '@/lib/stock-docs'

const KEYS = {
  networks: 'ebox.mock.networks',
  products: 'ebox.mock.products',
  stockDocs: 'ebox.mock.stockDocs',
  shifts: 'ebox.mock.shifts',
  shiftsHistory: 'ebox.mock.shiftsHistory',
  customers: 'ebox.mock.customers',
  suppliers: 'ebox.mock.suppliers',
  supplierMoney: 'ebox.mock.supplierMoney',
  customerMoney: 'ebox.mock.customerMoney',
  carts: 'ebox.mock.carts',
  savedCarts: 'ebox.mock.savedCarts',
}

const KIND = {
  networks: 'Мережа',
  products: 'Товар',
  stockDocs: 'Документ',
  shifts: 'Зміна',
  shiftsHistory: 'Закрита зміна',
  customers: 'Покупець',
  suppliers: 'Постачальник',
  supplierMoney: 'Оплата постачальнику',
  customerMoney: 'Оплата покупця',
  carts: 'Кошик',
  savedCarts: 'Відкладений кошик',
}

/** Дані пристрою для назв: колекції за id і назви точок. */
export function readOpsData() {
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return null
    }
  }
  const byId = {}
  for (const [name, key] of Object.entries(KEYS)) {
    const value = read(key)
    byId[name] = new Map(Array.isArray(value) ? value.map((r) => [String(r.id), r]) : Object.entries(value ?? {}))
  }
  const places = new Map()
  for (const n of byId.networks.values()) for (const l of [...(n.stores ?? []), ...(n.warehouses ?? [])]) places.set(l.id, l.name)
  return { byId, places }
}

/** Дія черги → назва. */
export function describeOp(op, { byId, places }) {
  if (op.type === 'stock') {
    const product = byId.products.get(op.productId)
    return [`Залишок «${product?.name ?? 'товар'}»`, places.get(op.locationId)].filter(Boolean).join(' · ')
  }
  const record = byId[op.collection]?.get(String(op.id))
  const kind = KIND[op.collection] ?? 'Запис'
  if (op.type === 'delete' || !record) return `${kind} — видалення`
  let name = ''
  if (op.collection === 'networks' || op.collection === 'products' || op.collection === 'suppliers') name = `«${record.name}»`
  else if (op.collection === 'stockDocs') name = `${DOC_TYPES[record.type]?.label ?? ''} ${record.number ?? ''}`.trim()
  else if (op.collection === 'shifts' || op.collection === 'shiftsHistory') name = record.number ? `№ ${record.number}` : ''
  else if (op.collection === 'supplierMoney') name = `«${record.supplierName ?? ''}»`
  else if (op.collection === 'customerMoney') name = `«${record.customerName ?? ''}»`
  else if (op.collection === 'customers') name = [record.firstName, record.lastName].filter(Boolean).join(' ')
  else if (op.collection === 'carts') name = places.get(String(op.id).split(':')[1]?.split('#')[0]) ?? ''
  return [kind, name].filter(Boolean).join(' ')
}
