import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

import { prefetchThumbs } from '@/lib/photos'

/** Скільки рядків понад запас — вище й нижче — готувати фото наперед (рядки, що от-от з’являться). */
const PHOTO_AHEAD = 40

// перший кадр, поки рамка ще не виміряна: рядків — на висоту екрана (а не кілька), без «дорисування» знизу
const initialRect = () => ({ width: 0, height: typeof window === 'undefined' ? 800 : window.innerHeight })

/**
 * Ключі рядків: та сама функція, поки самі ключі ті самі. Сторінки дають нову keyOf на кожен показ, а на нову функцію
 * бібліотека заново перераховує місця всіх рядків — на 20 000 товарів це 20 мс щоразу (натискання, чужий продаж).
 * items — масив рядків: той самий масив — ключі й не перебираємо.
 */
function useSteadyKeys(count, keyOf, items) {
  const seen = useRef(null)
  if (items && seen.current?.items === items && seen.current.keys.length === count) return seen.current.getItemKey
  const was = seen.current?.keys
  let same = was?.length === count
  const keys = new Array(count)
  for (let i = 0; i < count; i++) {
    keys[i] = keyOf(i)
    if (same && keys[i] !== was[i]) same = false
  }
  if (!same) seen.current = { keys, getItemKey: (i) => keys[i] }
  seen.current.items = items
  return seen.current.getItemKey
}

/** Фото рядків first…last (± PHOTO_AHEAD) — наперед, щоб рядок з’являвся одразу з фото (lib/photos.js, мініатюри). */
function usePhotosAhead(items, count, photoOf) {
  const first = items.length ? items[0].index : 0
  const last = items.length ? items[items.length - 1].index : -1
  useEffect(() => {
    if (!photoOf || last < 0) return
    const values = []
    // від екрана назовні: найближчі рядки — першими
    for (let d = 0; d <= PHOTO_AHEAD; d++) {
      const below = last + d
      const above = first - d
      if (below < count) values.push(photoOf(below))
      if (d > 0 && above >= 0) values.push(photoOf(above))
    }
    prefetchThumbs(values.filter(Boolean))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, last, count])
}

/**
 * Колонки не «стрибають» на прокрутці (рішення власника 2026-12-02): у сторінці лише видимі рядки, а ширину колонок
 * браузер рахує саме за ними — під’їхали рядки з довшими назвами, і «Ціна» з «Залишком» зсуваються. Тому в таблиці з
 * колонкою «Товар» (data-align="start") ширини решти колонок — такі, як при першому показі, а різницю забирає «Товар».
 * Ширша колонка стає лише тоді, коли її вміст уже не вміщається (довша ціна). Інша ширина рамки (вікно, бічна
 * панель), інші колонки чи таблиця щойно отримала рядки — ширини рахуються заново.
 */
function useSteadyColumns(scrollRef, hasRows) {
  const seen = useRef({ key: '', widths: null })
  useLayoutEffect(() => {
    const frame = scrollRef.current
    const heads = frame ? [...frame.querySelectorAll('thead th')] : []
    const steady = (th) => th.dataset.align !== 'start'
    if (!heads.length || heads.every(steady)) return
    const key = `${heads.length}|${frame.clientWidth}|${hasRows}`
    let widths = seen.current.key === key ? seen.current.widths : null
    if (!widths) {
      heads.forEach((th) => th.style.removeProperty('width'))
      widths = heads.map((th) => (steady(th) ? th.getBoundingClientRect().width : 0))
    } else {
      heads.forEach((th, i) => {
        if (!steady(th)) return
        const now = th.getBoundingClientRect().width
        if (now > widths[i] + 1) widths[i] = now
      })
    }
    seen.current = { key, widths }
    heads.forEach((th, i) => {
      if (!steady(th)) return
      const px = `${Math.ceil(widths[i])}px`
      if (th.style.width !== px) th.style.width = px
    })
  })
}

/**
 * Віртуальна прокрутка довгої таблиці (рішення власника 2026-11-20: «щоб товар показувався миттєво»): у сторінці
 * живуть лише видимі рядки й запас, решта — порожні проміжки потрібної висоти зверху й знизу. Прокрутка в будь-яке
 * місце миттєва навіть на десятках тисяч товарів; вибір рядка, галочка — швидкі. Висоту кожного рядка міряємо
 * (назва буває у 2 рядки), тож смуга прокрутки точна.
 * Рішення власника 2026-12-02 («таблиця має працювати плавно, щоб не було видно, що товар довантажується»): запас —
 * 20 рядків з кожного боку, а фото ще 40 рядків вище й нижче готуються заздалегідь (photoOf), тож рядок, що виїжджає
 * на екран, уже має своє фото.
 *
 * scrollRef — рамка, що прокручується (TABLE_FRAME). keyOf(i) — стабільний ключ рядка. scrollTo — індекс, який має
 * бути на екрані (вибраний сканером товар), -1 — жоден. items — масив рядків (необов’язково: швидше). photoOf(i) — головне фото рядка («ph:…») або нічого.
 * → { virtualizer, rows: [{ index, key }], top, bottom } — висоти проміжків для VirtualSpacer.
 */
export function useVirtualRows({ items: source, count, scrollRef, keyOf, estimate = 60, overscan = 20, scrollTo = -1, photoOf }) {
  const getItemKey = useSteadyKeys(count, keyOf, source)
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimate,
    overscan,
    initialRect: initialRect(),
    getItemKey,
    // прокрутка до рядка не ховає його під шапкою, що прилипає (44px), і під склом угорі сторінки (components/glass-top.js)
    scrollPaddingStart: 44 + (scrollRef.current ? parseFloat(getComputedStyle(scrollRef.current).getPropertyValue('--glass-top')) || 0 : 0),
  })
  useEffect(() => {
    if (scrollTo >= 0 && scrollTo < count) virtualizer.scrollToIndex(scrollTo, { align: 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo])
  const items = virtualizer.getVirtualItems()
  usePhotosAhead(items, count, photoOf)
  useSteadyColumns(scrollRef, count > 0)
  const top = items.length ? items[0].start : 0
  const bottom = items.length ? virtualizer.getTotalSize() - items[items.length - 1].end : 0
  return { virtualizer, rows: items, top, bottom }
}

/** Найближчий предок, що прокручується вгору-вниз (колонка StoreLayout на телефоні). */
function scrollParentOf(node) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el
  }
  return null
}

/**
 * Віртуальний список на телефоні (рішення власника 2026-12-02): товари й документи рядками в картці — як таблиця на ПК,
 * у сторінці лише видимі рядки й запас, без порцій «Ще N…» унизу. Прокручується не сам список, а колонка сторінки
 * (StoreLayout), тож відступ списку від її верху (пошук, кнопки над ним) — scrollMargin, і він стежить за змінами висоти.
 * listRef — сам список (<ul>), gap — відступ між рядками, якщо список — flex / grid із gap. → { virtualizer, rows, top, bottom } — як useVirtualRows (проміжки — VirtualGap).
 */
export function useVirtualList({ items: source, count, listRef, keyOf, estimate = 64, overscan = 12, gap = 0, photoOf }) {
  const [scrollEl, setScrollEl] = useState(null)
  const [margin, setMargin] = useState(0)
  useLayoutEffect(() => {
    const list = listRef.current
    const el = scrollParentOf(list)
    setScrollEl(el)
    if (!list || !el) return
    const update = () => {
      const next = list.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
      setMargin((prev) => (Math.abs(prev - next) < 0.5 ? prev : next))
    }
    update()
    // висота того, що над списком, змінилась (пошук, підказка, смуга зміни) — новий відступ
    const observer = new ResizeObserver(update)
    for (const child of el.children) observer.observe(child)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count > 0])
  const getItemKey = useSteadyKeys(count, keyOf, source)
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollEl,
    estimateSize: () => estimate,
    overscan,
    gap,
    initialRect: initialRect(),
    scrollMargin: margin,
    getItemKey,
  })
  const items = virtualizer.getVirtualItems()
  usePhotosAhead(items, count, photoOf)
  // проміжок — теж елемент списку: один gap біля нього додає сам список
  const top = items.length ? items[0].start - margin - gap : 0
  const bottom = items.length ? virtualizer.getTotalSize() - (items[items.length - 1].end - margin) - gap : 0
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

/** Проміжок у віртуальному списку (<ul>, useVirtualList): без лінії між рядками. */
export function VirtualGap({ height }) {
  if (height <= 0) return null
  return <li aria-hidden="true" style={{ height }} className="border-0!" />
}
