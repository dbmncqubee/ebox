import { useRef } from 'react'

/** Кнопки, поля й посилання у верхній частині шторки працюють як завжди — тягнути за них не починаємо. */
const INTERACTIVE = 'button, a, input, textarea, select, label, [role="button"], [role="radio"], [role="tab"], [role="switch"]'
/** Далі за стільки пікселів палець рухається вниз — це вже перетягування, а не дотик. */
const START_PX = 4
/** Відпустили нижче за цю частку висоти шторки — закриваємо. */
const CLOSE_SHARE = 0.25
/** Або швидкий змах униз — від стількох пікселів за мілісекунду (і хоча б на 16px). */
const FLING_PX_MS = 0.45
const EASE = 'transform 220ms cubic-bezier(0.32, 0.72, 0, 1)'

/**
 * Шторка знизу на телефоні закривається, якщо потягнути її вниз за верх — «ручку» й шапку (власник 2026-12-08: «панели
 * можно было двигать вниз за верхний угол чтобы закрыть»). Шторка йде за пальцем 1:1 (вгору — не далі за своє місце);
 * відпустили нижче чверті висоти чи змахнули вниз — доїжджає донизу й закривається, інакше — повертається на місце.
 * Повертає обробники для елемента, за який тягнуть (він має бути всередині [data-slot="sheet-content"], з touch-none).
 */
export function useSheetDrag(onClose) {
  const drag = useRef(null)
  const close = useRef(onClose)
  close.current = onClose

  const settle = (sheet, transform, done) => {
    sheet.style.transition = EASE
    sheet.style.transform = transform
    let finished = false
    const end = () => {
      if (finished) return
      finished = true
      sheet.removeEventListener('transitionend', end)
      done()
    }
    sheet.addEventListener('transitionend', end)
    setTimeout(end, 300) // transitionend не прийде, якщо шторка вже на місці
  }

  const finish = (event, cancelled) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    drag.current = null
    if (!d.moved) return
    const first = d.samples[0]
    const last = d.samples[d.samples.length - 1]
    // палець зупинився перед тим, як відпустити (довше за 100 мс) — це не змах, швидкість 0
    const paused = event.timeStamp - last.t > 100
    const speed = !paused && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0
    const shouldClose = !cancelled && (d.dy > d.sheet.offsetHeight * CLOSE_SHARE || (speed > FLING_PX_MS && d.dy > 16))
    if (shouldClose) {
      settle(d.sheet, 'translateY(100%)', () => {
        // уже внизу — без другої анімації закриття (інакше шторка стрибне вгору й поїде вниз ще раз)
        d.sheet.style.animation = 'none'
        close.current()
      })
    } else {
      settle(d.sheet, 'translateY(0px)', () => {
        d.sheet.style.transition = ''
        d.sheet.style.transform = ''
      })
    }
  }

  return {
    onPointerDown(event) {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest(INTERACTIVE)) return
      // шторка — панель (Sheet) або вікно, що на телефоні виїжджає знизу (components/ui/sheet-grip)
      const sheet = event.currentTarget.closest('[data-slot="sheet-content"], [data-slot="dialog-content"], [data-slot="alert-dialog-content"]')
      if (!sheet) return
      drag.current = { id: event.pointerId, y: event.clientY, sheet, dy: 0, moved: false, samples: [{ y: event.clientY, t: event.timeStamp }] }
      try {
        event.currentTarget.setPointerCapture(event.pointerId) // палець вийшов за «ручку» — рух усе одно наш
      } catch {
        // вказівник уже відпущено — нічого страшного
      }
    },
    onPointerMove(event) {
      const d = drag.current
      if (!d || d.id !== event.pointerId) return
      const dy = Math.max(0, event.clientY - d.y)
      if (!d.moved && dy < START_PX) return
      d.moved = true
      d.dy = dy
      d.samples.push({ y: event.clientY, t: event.timeStamp })
      if (d.samples.length > 5) d.samples.shift()
      d.sheet.style.transition = 'none'
      d.sheet.style.transform = `translateY(${dy}px)`
    },
    onPointerUp: (event) => finish(event, false),
    onPointerCancel: (event) => finish(event, true),
  }
}
