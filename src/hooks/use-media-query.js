import { useCallback, useSyncExternalStore } from 'react'

// один MediaQueryList на запит (раніше — новий на кожну перевірку стану під час рендеру)
const lists = new Map()
const listOf = (query) => {
  if (!lists.has(query)) lists.set(query, window.matchMedia(query))
  return lists.get(query)
}

/** true, якщо екран відповідає медіазапиту (напр. '(min-width: 1024px)'); оновлюється при зміні. */
export function useMediaQuery(query) {
  // підписка стала, поки не змінився запит (нова функція щоразу — зайва відписка й підписка на кожен рендер)
  const subscribe = useCallback(
    (onChange) => {
      const list = listOf(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query]
  )
  return useSyncExternalStore(subscribe, () => listOf(query).matches)
}

/** Широкий екран (з lg, 1024px): права панель — колонкою поруч, а не виїжджає. */
export function useWideScreen() {
  return useMediaQuery('(min-width: 1024px)')
}
