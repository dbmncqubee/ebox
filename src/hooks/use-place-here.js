import { useSearchParams } from 'react-router-dom'

import { ALL_PLACES } from '@/components/networks/place-select'
import { usePlaceChoice } from '@/hooks/use-place-choice'

/**
 * Точка «Чеків» і «Обліку»: поточний магазин людини, без вибору (lib/menu placesHere). Інша точка — лише за посиланням
 * (?at=… зі сповіщення, «Звітів», сторінки складу): тоді away — що відкрито, а back повертає до свого магазину.
 * known — усі точки, де людині можна; options — з чого вибирати (одна — вибору немає).
 * → { places, options, value, choose, whole (у списку є «Уся мережа»), away: { name, kind } | null, hereName, back }
 */
export function usePlaceHere(storageKey, known, { here, places: options, owner }) {
  const [search, setSearch] = useSearchParams()
  const choice = usePlaceChoice(storageKey, options, here?.key ?? ALL_PLACES)
  if (!here) return { ...choice, options, whole: true, away: null }
  const at = search.get('at')
  const back = () => {
    const next = new URLSearchParams(search)
    for (const key of ['at', 'doc', 'labels', 'q']) next.delete(key)
    setSearch(next, { replace: true })
  }
  const shared = { options, whole: false, choose: choice.choose, hereName: here.item.name, back }
  if (at === ALL_PLACES && known.length > 1) return { ...shared, places: known, value: ALL_PLACES, away: { name: owner ? 'Уся мережа' : 'Усі мої точки', kind: 'network' } }
  const place = known.find((p) => p.key === at) ?? choice.place ?? here
  const away = options.some((p) => p.key === place.key) ? null : { name: place.item.name, kind: place.kind }
  return { ...shared, places: [place], value: place.key, away }
}
