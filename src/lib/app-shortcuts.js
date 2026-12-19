/**
 * Ярлики значка EBox (public/site.webmanifest → shortcuts; власник 2026-12-18: «Ступень 1, потом 2»): довге натискання на значок
 * на Android (і правий клік у Windows, якщо EBox встановлено з Chrome) — «Продаж», «Прихід», «Борги».
 * Адреса ярлика — /#/?go=sale | receipt | suppliers; «Головна» (pages/networks-page.jsx) веде звідти на потрібну сторінку.
 */
import { can, soloOf } from '@/lib/networks'
import { canSuppliers } from '@/lib/suppliers'
import { canSeePartners } from '@/lib/customer-debts'
import { createDraft, getStockDocsSnapshot } from '@/lib/stock-docs'
import { getCurrentUser } from '@/lib/auth'
import { formatShortName } from '@/lib/user-name'
import { workplaceOf } from '@/lib/workplace'
import { homeOf } from '@/lib/settings-menu'
import { locationStockPath, networkSalePath, networkStockPath, salePath, suppliersPath } from '@/lib/routes'

/** Мережа ярлика: одна — вона; кілька — та, де людина зараз працює (вибраний магазин); не зрозуміло — null («Головна»). */
function networkFor(networks) {
  if (networks.length === 1) return networks[0]
  return networks.find((n) => workplaceOf(n).storeId) ?? null
}

/** Точка, де людина зараз: вибраний магазин, а немає — єдина точка мережі (зокрема єдиний склад). */
function placeOf(network) {
  const storeId = workplaceOf(network).storeId
  if (storeId) return { kind: 'stores', id: storeId }
  const solo = soloOf(network)
  return solo ? { kind: solo.kind, id: solo.item.id } : null
}

/**
 * Куди веде ярлик go ('sale' | 'receipt' | 'suppliers'); null — на «Головну».
 * «Прихід» одразу створює чернетку приходу в точці людини (як «Створити документ» → «Прихід»); правила немає — «Облік» точки;
 * точку ще не вибрано — «Облік» мережі.
 */
export function shortcutPath(networks, go) {
  const network = networkFor(networks)
  if (!network) return null
  const place = placeOf(network)
  const home = homeOf(network, place?.kind === 'stores' ? place.id : null)
  if (go === 'sale') return place?.kind === 'stores' ? salePath(network.id, place.id) : networkSalePath(network.id)
  if (go === 'suppliers') return canSuppliers(network) || canSeePartners(network) ? suppliersPath(network.id) : home
  if (go === 'receipt') {
    // магазин ще не вибрано (кілька точок) — «Облік» мережі: там «Створити документ» → «Прихід» спитає, де
    if (!place) return networkStockPath(network.id)
    if (can(network, place.id, 'receipt')) {
      try {
        // порожній прихід, який людина вже почала тут, — його ж, щоб від кожного натискання не лишалися порожні чернетки
        const author = formatShortName(getCurrentUser())
        const doc =
          getStockDocsSnapshot().find((d) => d.networkId === network.id && d.storeId === place.id && d.type === 'receipt' && d.status === 'draft' && !d.lines?.length && !d.supplier && !d.invoice && d.authorName === author) ??
          createDraft(network.id, place.id, 'receipt')
        return locationStockPath(network.id, place.kind, place.id, doc.id)
      } catch {
        // не вдалося — просто «Облік» точки
      }
    }
    return locationStockPath(network.id, place.kind, place.id)
  }
  return null
}
