import { useCallback, useEffect, useRef, useState } from 'react'

const STEP = 150

/**
 * Довгий список у таблиці (тисячі товарів, рішення власника 2026-11-20: «таблиця лагає»): спершу показуємо перші
 * 150 рядків, а наступні 150 — щойно до кінця показаних лишається ~1000px прокрутки. Браузер не тримає тисячі рядків
 * разом, тож прокрутка, вибір рядка й зміни лишаються швидкими.
 * resetKey — пошук / фільтр / сортування: змінився — знову з початку. need — індекс, який має бути показаний
 * (вибраний товар, знайдений сканером), -1 — жоден.
 * → { count — скільки показати, sentinel — ref для рядка-«ще …» під останнім показаним; key={count} у цього рядка —
 *   новий рядок після кожної порції, тож якщо він і далі на екрані, підтягнеться ще порція }
 */
export function useShownRows(total, resetKey, need = -1) {
  const [state, setState] = useState({ key: resetKey, count: STEP })
  let count = state.key === resetKey ? state.count : STEP
  if (need >= count) count = Math.ceil((need + 1) / STEP) * STEP
  if (state.key !== resetKey || state.count !== count) setState({ key: resetKey, count })

  const observer = useRef(null)
  const sentinel = useCallback((node) => {
    observer.current?.disconnect()
    observer.current = null
    if (!node || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setState((cur) => ({ ...cur, count: cur.count + STEP }))
      },
      { rootMargin: '1000px 0px' }
    )
    observer.current.observe(node)
  }, [])
  useEffect(() => () => observer.current?.disconnect(), [])

  return { count: Math.min(count, total), sentinel }
}
