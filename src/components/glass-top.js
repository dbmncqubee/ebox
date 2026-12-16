import { useLayoutEffect, useState } from 'react'

/**
 * СКЛО ВГОРІ СТОРІНКИ (рішення власника 2026-12-02: «вся верхня панель — як шапка таблиці», для всього дизайну).
 * Пошук, кнопки, «пігулки» над таблицею чи списком і шапка таблиці — ОДНЕ скло з розмиттям (без швів): рядки й картки
 * під час прокрутки заходять під усю панель і розмиваються, а не зникають різко на верхньому краї таблиці.
 * На телефоні й планшеті до скла входить і смуга «де я» вгорі екрана.
 *
 * Те саме — у вікнах з таблицею (ui/dialog.jsx, напр. «Завантаження з Excel»): там скло кольору самого вікна.
 *
 * Колонка сторінки (StoreLayout) чи вміст вікна — це панелі зверху, а за ними «тіло»: рамка таблиці (.table-scroll) або список карток
 * (ul чи [data-glass-body]). Тут міряємо панелі й ставимо колонці data-glass і змінні; вигляд — у index.css («Скло вгорі»):
 *   data-glass="frame" — таблиця прокручується сама: рамка підтягується під панелі, скло — шар у самій рамці
 *     (::before на висоту панелей і шапки), шапка прилипає під панелями;
 *   data-glass="list" — прокручується колонка: панелі прилипають, скло — шар у колонці (::before).
 * --glass-top — висота панелей (від верху колонки до тіла), --glass-head — шапка таблиці, --glass-pad / --glass-gap —
 * відступ колонки зверху й між блоками, --glass-pad-l / --glass-pad-r — відступи колонки збоку (скло заходить і на них —
 * рішення власника 2026-12-02: «розмиття має заповнювати весь простір, навіть де відступи»), --glass-lift — смуга «де я»
 * (телефон), під яку колонка заходить.
 */
export const GLASS_BODY = '.table-scroll, ul, [data-glass-body]'

/** → ref-функція для колонки. body — що вважати «тілом» (у вікнах лише таблиця: списки там — частина форми). */
export function useGlassTop({ off = false, lift = false, body: bodySelector = GLASS_BODY } = {}) {
  const [col, setCol] = useState(null)
  useLayoutEffect(() => {
    // off — без скла й прилипання (телефон і планшет, StoreLayout): колонка — звичайний потік
    if (!col || off) return undefined
    let raf = 0
    let bars = []
    const unstick = (keep = []) => {
      for (const el of bars) {
        if (keep.includes(el)) continue
        el.style.removeProperty('position')
        el.style.removeProperty('top')
        el.style.removeProperty('z-index')
      }
      bars = keep
    }
    const reset = () => {
      unstick()
      col.removeAttribute('data-glass')
      col.removeAttribute('data-lift')
      for (const name of ['--glass-top', '--glass-head', '--glass-pad', '--glass-pad-l', '--glass-pad-r', '--glass-gap', '--glass-lift', '--glass-out-l', '--glass-out-r'])
        col.style.removeProperty(name)
    }

    const measure = () => {
      raf = 0
      // колонку вже прибрали (ПК ↔ телефон: інша розмітка) — замір, запланований до того, нічого не робить
      if (!col.isConnected || !col.parentElement) return
      const header = lift ? document.querySelector('header.glass-bar') : null
      const liftPx = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0
      col.style.setProperty('--glass-lift', `${liftPx}px`)
      col.toggleAttribute('data-lift', liftPx > 0)
      // під смугою «де я» колонка розширюється на відступи сторінки збоку — скло на всю ширину екрана, як сама смуга
      if (liftPx) {
        const parent = col.parentElement
        const box = parent.getBoundingClientRect()
        const ps = getComputedStyle(parent)
        const bar = header.getBoundingClientRect()
        const left = box.left + (parseFloat(ps.borderLeftWidth) || 0) + (parseFloat(ps.paddingLeft) || 0) - bar.left
        const right = bar.right - (box.right - (parseFloat(ps.borderRightWidth) || 0) - (parseFloat(ps.paddingRight) || 0))
        col.style.setProperty('--glass-out-l', `${Math.max(0, Math.round(left))}px`)
        col.style.setProperty('--glass-out-r', `${Math.max(0, Math.round(right))}px`)
      } else {
        col.style.removeProperty('--glass-out-l')
        col.style.removeProperty('--glass-out-r')
      }

      const children = [...col.children]
      const bodyAt = children.findIndex((el) => el.matches(bodySelector))
      const inFlow = (el) => {
        const style = getComputedStyle(el)
        return style.display !== 'none' && !['absolute', 'fixed'].includes(style.position) && el.offsetHeight > 1
      }
      const next = bodyAt > 0 ? children.slice(0, bodyAt).filter(inFlow) : []
      if (!next.length) {
        reset()
        if (liftPx) col.setAttribute('data-lift', '')
        return
      }
      const body = children[bodyAt]
      const style = getComputedStyle(col)
      const pad = parseFloat(style.paddingTop) || 0
      const gap = parseFloat(style.rowGap) || 0
      const mode = body.matches('.table-scroll') ? 'frame' : 'list'
      let top = pad
      for (const el of next) {
        // ряд «пігулок» виступає на 4px за своє місце (від’ємні поля — щоб не обрізало рамку фокуса): рахуємо разом з полями
        const own = getComputedStyle(el)
        const before = parseFloat(own.marginTop) || 0
        const after = parseFloat(own.marginBottom) || 0
        // над тілом (рамка — окремий шар зі склом); у списку панелі ще й прилипають на своїх місцях
        el.style.zIndex = '21'
        if (mode === 'list') {
          el.style.position = 'sticky'
          // прилипання рахується від внутрішнього відступу колонки (Chrome), тому без нього
          el.style.top = `${top - pad + before}px`
        } else {
          el.style.removeProperty('position')
          el.style.removeProperty('top')
        }
        top += before + el.offsetHeight + after + gap
      }
      unstick(next)
      col.dataset.glass = mode
      col.style.setProperty('--glass-top', `${top}px`)
      col.style.setProperty('--glass-head', `${mode === 'frame' ? (body.querySelector('thead')?.offsetHeight ?? 0) : 0}px`)
      col.style.setProperty('--glass-pad', `${pad}px`)
      col.style.setProperty('--glass-pad-l', `${parseFloat(style.paddingLeft) || 0}px`)
      col.style.setProperty('--glass-pad-r', `${parseFloat(style.paddingRight) || 0}px`)
      col.style.setProperty('--glass-gap', `${gap}px`)
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }

    // висоти панелей і шапки змінюються (перенос рядка, «пігулки», ширина вікна) — міряємо знову
    const sizes = new ResizeObserver(schedule)
    let head = null
    const watch = () => {
      sizes.disconnect()
      sizes.observe(col)
      for (const el of col.children) sizes.observe(el)
      head = col.querySelector(':scope > .table-scroll thead')
      if (head) sizes.observe(head)
      const header = lift ? document.querySelector('header.glass-bar') : null
      if (header) sizes.observe(header)
    }
    // блоки колонки змінились — заново; шапка таблиці з’являється, коли рамка вже на місці (дані довантажились) —
    // у рамці стежимо лише за її появою (рядки під час прокрутки перемір не запускають)
    const frames = new MutationObserver(() => {
      if (col.querySelector(':scope > .table-scroll thead') === head) return
      watch()
      schedule()
    })
    const watchFrames = () => {
      frames.disconnect()
      for (const el of col.querySelectorAll(':scope > .table-scroll')) frames.observe(el, { childList: true })
      for (const el of col.querySelectorAll(':scope > .table-scroll > *')) frames.observe(el, { childList: true })
    }
    const changes = new MutationObserver(() => {
      watch()
      watchFrames()
      schedule()
    })
    changes.observe(col, { childList: true })
    watch()
    watchFrames()
    measure()
    return () => {
      cancelAnimationFrame(raf)
      sizes.disconnect()
      changes.disconnect()
      frames.disconnect()
      reset()
    }
  }, [col, off, lift, bodySelector])
  return setCol
}
