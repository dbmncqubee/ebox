import { useMemo, useSyncExternalStore } from 'react'

import { useStockDocs } from '@/hooks/use-stock-docs'
import { can, networkLocationsBrief, soloOf, stockSight } from '@/lib/networks'
import { stockAt } from '@/lib/products'
import { openRequests } from '@/lib/stock-docs'
import { getHaveSnapshot, haveAt, subscribeHave } from '@/lib/stock-have'

/**
 * Залишки інших точок мережі очима людини в точці storeId (null — уся мережа):
 * { points: [{ id, name, kind, linked, sight: 'qty' | 'have' }], has(product, point), asked(product, point, toId), canAsk(point, toId) }.
 * sight 'have' — видно лише «є / немає». canAsk — «Попросити»: правило «Просити товар в інших точок», і сама людина звідти не відправляє;
 * власнику — ні (він переміщує сам). toId — для якої точки просять: тут — сама storeId, на «Уся мережа» — своя точка людини.
 */
export function useElsewhere(network, storeId) {
  const have = useSyncExternalStore(subscribeHave, getHaveSnapshot)
  const docs = useStockDocs()
  return useMemo(() => {
    const points =
      network && !soloOf(network)
        ? networkLocationsBrief(network.id, storeId)
            .map((p) => ({ ...p, sight: stockSight(network, storeId, p.id) }))
            .filter((p) => p.sight)
        : []
    const open = new Map() // точка → її надіслані запити
    const openAt = (toId) => {
      if (!open.has(toId)) open.set(toId, toId ? openRequests(docs, toId) : new Set())
      return open.get(toId)
    }
    return {
      points,
      has: (product, point) => stockAt(product, point.id) > 0 || (point.sight === 'have' && haveAt(have, network.id, product.id, point.id)),
      asked: (product, point, toId = storeId) => openAt(toId).has(`${point.id}|${product.id}`),
      canAsk: (point, toId = storeId) =>
        Boolean(toId && network && !network.access?.isOwner && can(network, toId, 'transferRequest')) && point.id !== toId && !can(network, point.id, 'transferSend'),
    }
  }, [network, storeId, have, docs])
}
