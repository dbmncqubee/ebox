import { useRef } from 'react'

// скільки треба провести пальцем, щоб перегорнути (менше — це дотик, а не свайп)
const MIN_DX = 40

/**
 * Свайп пальцем вліво / вправо — гортати фото (власник 2026-12-07: «почему свайпами не могу листать фото? на телефоне
 * исправь»). onSwipe(1) — наступне (провели вліво), onSwipe(-1) — попереднє. Лише дотик і перо (миша гортає кнопками й
 * стрілками). touch-action: pan-y — вертикальна прокрутка сторінки й панелі лишається за браузером, горизонтальний рух —
 * наш. Після свайпу натискання не спрацьовує (фото на весь екран не відкривається). enabled = false — без свайпу.
 */
export function useSwipe(onSwipe, enabled = true) {
  const start = useRef(null)
  const swiped = useRef(false)
  if (!enabled) return {}
  return {
    style: { touchAction: 'pan-y' },
    onPointerDown: (event) => {
      if (event.pointerType === 'mouse') return
      start.current = { x: event.clientX, y: event.clientY }
      swiped.current = false
    },
    onPointerUp: (event) => {
      const from = start.current
      start.current = null
      if (!from) return
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      if (Math.abs(dx) < MIN_DX || Math.abs(dx) < Math.abs(dy) * 1.5) return
      swiped.current = true
      onSwipe(dx < 0 ? 1 : -1)
    },
    onPointerCancel: () => {
      start.current = null
    },
    onClickCapture: (event) => {
      if (!swiped.current) return
      swiped.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
