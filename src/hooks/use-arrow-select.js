import { useEffect, useRef } from 'react'

/**
 * Стрілки ↑ / ↓ — попередній / наступний рядок таблиці, коли рядок уже вибрано (рішення власника 2026-11-21:
 * «стрілочки перемикаються між товарами в таблиці, а не листають її»; права панель одразу показує вибраний).
 * Не заважає введенню: у полях, списках, меню й відкритих вікнах стрілки працюють як завжди.
 * ids — ідентифікатори рядків у порядку показу (або функція, що їх повертає); frameRef — рамка таблиці: якщо фокус був на рядку, він переходить
 * на новий рядок (рядок має data-row-id).
 */
export function useArrowSelect({ ids, selectedId, onSelect, frameRef }) {
  const state = useRef({ ids, selectedId, onSelect })
  state.current = { ids, selectedId, onSelect }
  // null — вибір не стрілкою; інакше { focus } — чи переводити фокус на новий рядок
  const moved = useRef(null)

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const { ids: all, selectedId: current, onSelect: select } = state.current
      const list = typeof all === 'function' ? all() : all
      if (!current) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]')) return
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]')) return
      const index = list.indexOf(current)
      if (index < 0) return
      event.preventDefault()
      const next = list[index + (event.key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      moved.current = { focus: frameRef?.current?.contains(document.activeElement) ?? false }
      select(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [frameRef])

  // новий рядок — на екрані (не під шапкою), фокус — за ним (віртуальна таблиця встигає його намалювати)
  useEffect(() => {
    const step = moved.current
    if (!step || !selectedId) return
    moved.current = null
    const frame = frameRef?.current
    const show = () => {
      const row = frame?.querySelector(`[data-row-id="${CSS.escape(String(selectedId))}"]`)
      if (!row) return
      row.scrollIntoView({ block: 'nearest' })
      if (step.focus) row.focus({ preventScroll: true })
    }
    requestAnimationFrame(() => requestAnimationFrame(show))
  }, [selectedId, frameRef])
}
