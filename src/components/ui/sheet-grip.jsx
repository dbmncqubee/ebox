import { useRef } from 'react'
import { useSheetDrag } from '@/hooks/use-sheet-drag'

/*
 * «Ручка» вікна-шторки на телефоні (власник 2026-12-18, варіант Б: «всё шторкой снизу» — вікна, панелі й підтвердження
 * виїжджають знизу однаково). Потягнути вниз — закрити, як × (той самий × натискаємо; поки × вимкнено — дія триває —
 * шторка повертається на місце). На комп’ютері ручки немає.
 */
export function SheetGrip() {
  const ref = useRef(null)
  const drag = useSheetDrag(() => {
    const sheet = ref.current?.closest('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')
    const close = sheet?.querySelector('[data-slot="dialog-close"], [data-slot="alert-dialog-cancel"]')
    if (close && !close.disabled) close.click()
    else if (sheet) sheet.style.transform = ''
  })
  return (
    <div ref={ref} {...drag} aria-hidden="true" className="absolute top-0 left-1/2 z-30 flex h-6 w-32 -translate-x-1/2 cursor-grab touch-none justify-center pt-1.5 active:cursor-grabbing sm:hidden">
      <span className="h-1 w-10 rounded-full bg-muted-foreground/30" />
    </div>
  )
}
