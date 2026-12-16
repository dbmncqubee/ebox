import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { ALL_PLACES } from '@/components/networks/place-select'

/**
 * Вибір точки на сторінці мережі («Чеки», «Облік»): з адреси (?at=…) → вибране раніше на цьому пристрої → fallback (робоче місце,
 * немає його — уся мережа; у «Чеках» власнику — завжди уся мережа). places — [{ key, kind, item }]; одна точка — вона, без вибору.
 * → { all, place (null — уся мережа), places (вибрані), value, choose }
 */
export function usePlaceChoice(storageKey, places, fallback = ALL_PLACES) {
  const [search, setSearch] = useSearchParams()
  const [saved, setSaved] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? ''
    } catch {
      return ''
    }
  })
  const known = (key) => Boolean(key) && (key === ALL_PLACES || places.some((p) => p.key === key))
  const value = places.length === 1 ? places[0].key : ([search.get('at'), saved, fallback].find(known) ?? ALL_PLACES)
  const place = places.find((p) => p.key === value) ?? null
  const choose = (key) => {
    setSaved(key)
    try {
      localStorage.setItem(storageKey, key)
    } catch {
      // без сховища — вибір лише до перезавантаження
    }
    if (search.get('at')) {
      const next = new URLSearchParams(search)
      next.delete('at')
      setSearch(next, { replace: true })
    }
  }
  return { all: !place, place, places: place ? [place] : places, value, choose }
}
