import { useCallback, useEffect, useRef, useState } from 'react'

// випадковий прохід мишею панель не відкриває; відвели — не зникає одразу (можна повернутись)
const OPEN_MS = 150
const CLOSE_MS = 250
// вибрали мережу з клавіатури — список, закриваючись, повертає фокус на плитку: це не людина прийшла на панель
const REFOCUS_MS = 500

/** Панель зараз потрібна людині: під мишею, у ній відкрито список, у ній курсор пошуку чи (відкрили клавіатурою — byKeys) фокус. */
function busy(panel, byKeys) {
  const focused = document.activeElement
  return panel.matches(':hover') || Boolean(panel.querySelector('[aria-expanded="true"]')) || (panel.contains(focused) && (byKeys || focused.matches('input')))
}

/**
 * Згорнута ліва панель: навели мишу на розділи чи мережу — повна панель виїжджає поверх сторінки, відвели — ховається.
 * Кнопка «Розгорнути меню» ([data-menu-still], з полями довкола) працює на місці: від наведення на неї панель не виїжджає, інакше кнопка
 * втекла б з-під миші. Низ панелі виїжджає теж (власник 2026-12-17) — він стовпчиком в обох станах, тож нічого не тікає. Клавіатура: фокус на розділі — теж виїжджає; Escape — ховає. Палець — лише кнопкою.
 * Слухачі — прямо на панелі, а не через React: події зі спливних списків (портали) сюди не доходять.
 * → { ref, open, show, hide }; hide — перейшли на сторінку чи змінили режим: поки миша не вийде з панелі, вона не виїжджає знову.
 */
export function usePeekMenu(enabled) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const timer = useRef(null)
  const quiet = useRef(false)
  const byKeys = useRef(false)
  const hidAt = useRef(-REFOCUS_MS)

  const show = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = null
    setOpen(true)
  }, [])
  const hide = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = null
    // миша не в панелі (Escape після Ctrl+K) — чекати, поки вона вийде, нічого
    quiet.current = Boolean(ref.current?.matches(':hover'))
    hidAt.current = performance.now()
    setOpen(false)
  }, [])

  useEffect(() => {
    const panel = ref.current
    if (!enabled || !panel) return
    if (open) {
      // поки відкрита — раз на чверть секунди дивимось, чи ще потрібна (список, що спливає, не дає миші «вийти» з панелі)
      let idle = false
      const watch = setInterval(() => {
        const free = !busy(panel, byKeys.current)
        if (free && idle) setOpen(false)
        idle = free
      }, CLOSE_MS / 2)
      const onKey = (event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) hide()
      }
      panel.addEventListener('keydown', onKey)
      return () => {
        clearInterval(watch)
        panel.removeEventListener('keydown', onKey)
      }
    }
    const still = (event) => event.target instanceof Element && Boolean(event.target.closest('[data-menu-still]'))
    const cancel = () => {
      clearTimeout(timer.current)
      timer.current = null
    }
    const onOver = (event) => {
      if (event.pointerType === 'touch' || quiet.current) return
      // на кнопці — кнопка; відкрито список згорнутої панелі (профіль) — не закривати його під рукою
      if (still(event) || panel.querySelector('[aria-expanded="true"]')) return cancel()
      byKeys.current = false
      timer.current ??= setTimeout(show, OPEN_MS)
    }
    const onLeave = () => {
      quiet.current = false
      cancel()
    }
    const onFocus = (event) => {
      if (performance.now() - hidAt.current < REFOCUS_MS) return
      if (!still(event) && event.target.matches(':focus-visible')) {
        byKeys.current = true
        show()
      }
    }
    panel.addEventListener('pointerover', onOver)
    panel.addEventListener('pointerleave', onLeave)
    panel.addEventListener('focusin', onFocus)
    return () => {
      cancel()
      panel.removeEventListener('pointerover', onOver)
      panel.removeEventListener('pointerleave', onLeave)
      panel.removeEventListener('focusin', onFocus)
    }
  }, [enabled, open, show, hide])

  return { ref, open: enabled && open, show, hide }
}
