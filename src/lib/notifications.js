/**
 * Сповіщення користувача — те, що чекає САМЕ ЙОГО дії, в усіх мережах, магазинах і складах,
 * де він є і має на це правило:
 *   approve — запит товару в його точку-відправника (правило «Переміщення: відправляти й схвалювати
 *             запити» там) — схвалити й відправити або відхилити;
 *   receive — товар їде в його точку (правило «Переміщення: приймати» там) — прийняти;
 *   invite  — запрошення в мережу (на сторінці «Торгові мережі»).
 * Зроблено дію — сповіщення зникає само (рахуємо зі стану документів, окремо не зберігаємо).
 * Лічильники показуються «по кроках»: кнопка «Сповіщення» → мережа → «Магазини» / «Склади» →
 * магазин / склад → «Облік» → рядок документа.
 */
import { can } from '@/lib/networks'
import { docDate, needsAction } from '@/lib/stock-docs'
import { locationStockPath } from '@/lib/routes'
import { measuredUnit } from '@/lib/units'

/** «3 позиції · 12» — що в документі (щоб вирішити, не відкриваючи його). Вагові й на метраж — одна позиція (0,75 кг — 1). */
const summaryOf = (doc) => {
  const n = doc.lines?.length ?? 0
  const qty = Math.round((doc.lines ?? []).reduce((acc, l) => acc + (measuredUnit(l.unit) ? 1 : Number(l.quantity) || 0), 0) * 1000) / 1000
  const word = n % 10 === 1 && n % 100 !== 11 ? 'позиція' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'позиції' : 'позицій'
  return `${n} ${word} · ${String(qty).replace('.', ',')} од.`
}

const KIND_OF = (network, id) =>
  network.stores.some((s) => s.id === id) ? 'stores' : network.warehouses.some((w) => w.id === id) ? 'warehouses' : null

/**
 * networks — мережі, видимі користувачу (useNetworks: уже з його доступом і правилами);
 * docs — усі документи «Облік»;
 * → [{ id, kind: 'approve'|'receive', docId?, summary?, networkId, locationKind,
 *     locationId, title, place, date, to }]
 */
export function buildNotifications(networks, docs) {
  const list = []
  for (const network of networks) {
    for (const doc of docs) {
      if (doc.networkId !== network.id || doc.type !== 'transfer') continue
      // запит на мою точку-відправника
      if (needsAction(doc, doc.fromId) && can(network, doc.fromId, 'transferSend')) {
        const locationKind = KIND_OF(network, doc.fromId)
        if (locationKind) {
          list.push({
            id: `${doc.id}:approve`,
            kind: 'approve',
            docId: doc.id,
            summary: summaryOf(doc),
            networkId: network.id,
            locationKind,
            locationId: doc.fromId,
            title: `Запит товару від «${doc.toName}»`,
            place: `${network.name} · ${doc.fromName}`,
            date: docDate(doc),
            to: locationStockPath(network.id, locationKind, doc.fromId, doc.id),
          })
        }
      }
      // товар їде в мою точку-отримувача
      if (needsAction(doc, doc.toId) && can(network, doc.toId, 'transferReceive')) {
        const locationKind = KIND_OF(network, doc.toId)
        if (locationKind) {
          list.push({
            id: `${doc.id}:receive`,
            kind: 'receive',
            docId: doc.id,
            summary: summaryOf(doc),
            networkId: network.id,
            locationKind,
            locationId: doc.toId,
            title: `Прийняти переміщення № ${doc.number} від «${doc.fromName}»`,
            place: `${network.name} · ${doc.toName}`,
            date: docDate(doc),
            to: locationStockPath(network.id, locationKind, doc.toId, doc.id),
          })
        }
      }
    }
  }
  // нові зверху
  return list.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
}

/** Скільки сповіщень у мережі. */
export const countInNetwork = (list, networkId) => list.filter((n) => n.networkId === networkId).length
