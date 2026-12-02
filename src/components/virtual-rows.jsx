import { useEffect } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

/**
 * Віртуальна прокрутка довгої таблиці (рішення власника 2026-11-20: «щоб товар показувався миттєво»): у сторінці
 * живуть лише видимі рядки й запас (~40), решта — порожні проміжки потрібної висоти зверху й знизу. Прокрутка в будь-яке
 * місце миттєва навіть на десятках тисяч товарів; вибір рядка, галочка — швидкі. Висоту кожного рядка міряємо
 * (назва буває у 2 рядки), тож смуга прокрутки точна.
 *
 * scrollRef — рамка, що прокручується (TABLE_FRAME). keyOf(i) — стабільний ключ рядка. scrollTo — індекс, який має
 * бути на екрані (вибраний сканером товар), -1 — жоден.
 * → { virtualizer, rows: [{ index, key }], top, bottom } — висоти проміжків для VirtualSpacer.
 */
export function useVirtualRows({ count, scrollRef, keyOf, estimate = 60, overscan = 16, scrollTo = -1 }) {
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimate,
    overscan,
    getItemKey: keyOf,
    // прокрутка до рядка не ховає його під шапкою, що прилипає (36px), і під склом угорі сторінки (components/glass-top.js)
    scrollPaddingStart: 36 + (scrollRef.current ? parseFloat(getComputedStyle(scrollRef.current).getPropertyValue('--glass-top')) || 0 : 0),
  })
  useEffect(() => {
    if (scrollTo >= 0 && scrollTo < count) virtualizer.scrollToIndex(scrollTo, { align: 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo])
  const items = virtualizer.getVirtualItems()
  const top = items.length ? items[0].start : 0
  const bottom = items.length ? virtualizer.getTotalSize() - items[items.length - 1].end : 0
  return { virtualizer, rows: items, top, bottom }
}

/** Порожній рядок-проміжок висотою height (над і під видимими рядками). */
export function VirtualSpacer({ height, colSpan }) {
  if (height <= 0) return null
  return (
    <tr aria-hidden="true" style={{ height }} className="hover:bg-transparent">
      <td colSpan={colSpan} className="border-0 p-0" />
    </tr>
  )
}
