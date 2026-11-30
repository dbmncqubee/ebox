import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * Дія з адреси (пошук Ctrl+K, рішення власника 2026-11-30): «?new=expense» — відкрити вікно нової витрати тощо; «?q=…» — пошук
 * на сторінці. Виконуємо раз і прибираємо параметр з адреси, щоб «Назад» чи оновлення сторінки не відкривали вікно знову.
 */
export function useUrlAction(name, run) {
  const [search, setSearch] = useSearchParams()
  const want = search.get('new') === name
  useEffect(() => {
    if (!want) return
    run()
    const next = new URLSearchParams(search)
    next.delete('new')
    setSearch(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
}

/** «?q=…» — підставити в пошук сторінки (і коли сторінка вже відкрита). */
export function useUrlQuery(setQuery) {
  const [search, setSearch] = useSearchParams()
  const q = search.get('q')
  useEffect(() => {
    if (q == null) return
    setQuery(q)
    const next = new URLSearchParams(search)
    next.delete('q')
    setSearch(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])
}
