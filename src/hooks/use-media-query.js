import { useCallback, useSyncExternalStore } from 'react'

/** true, якщо екран відповідає медіазапиту (напр. '(min-width: 1024px)'); оновлюється при зміні. */
export function useMediaQuery(query) {
  // підписка стала, поки не змінився запит (нова функція щоразу — зайва відписка й підписка на кожен рендер)
  const subscribe = useCallback(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query]
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

/** Широкий екран (з lg, 1024px): права панель — колонкою поруч, а не виїжджає. */
export function useWideScreen() {
  return useMediaQuery('(min-width: 1024px)')
}
