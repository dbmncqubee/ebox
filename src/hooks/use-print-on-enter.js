import { useEffect, useRef } from 'react'

const FAST_MS = 45 // між символами сканера (людина — зазвичай 80–200 мс), як у use-barcode-scanner
const SCAN_LENGTH = 4 // стільки швидких символів поспіль — уже скан
const SCAN_ENTER_MS = 240 // Enter так скоро після скану — теж від сканера

/**
 * Enter у вікні друку = «Друкувати» (власник 2026-12-16: «если в окне печати нажать ентер то будет печать в любом окне печати»).
 * Повертає ref для кнопки «Друкувати»: Enter натискає саме її, тож вимкнена кнопка (друкуємо, немає копій) не спрацює.
 * Де б не був фокус у вікні: поле «Копій», список принтерів (відкрити — пробіл або стрілка), шаблон, ширина стрічки. Не друкує:
 *   - відкритий список принтерів чи вікно поверх цього — там Enter свій;
 *   - кнопка, до якої дійшли клавішею Tab (×, «Тест друку»), — Enter натискає її;
 *   - утримана клавіша (тим самим Enter, що відкрив вікно, друк не почнеться);
 *   - сканер штрихкодів: він сам надсилає Enter після коду.
 */
export function usePrintOnEnter() {
  const ref = useRef(null)
  useEffect(() => {
    let fast = 0
    let last = -Infinity
    let tabbed = false

    const onPointerDown = () => {
      tabbed = false
    }
    const onKeyDown = (event) => {
      const now = performance.now()
      if (event.key !== 'Enter') {
        if (event.key === 'Tab') tabbed = true
        if (event.key.length === 1) {
          fast = now - last <= FAST_MS ? fast + 1 : 1
          last = now
        }
        return
      }
      const scanned = fast >= SCAN_LENGTH && now - last <= SCAN_ENTER_MS
      fast = 0

      const dialog = ref.current?.closest('[role="dialog"]')
      if (!dialog || dialog.dataset.state !== 'open' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      const { target } = event
      if (!dialog.contains(target)) {
        // фокус ніде (кнопка, що його тримала, вимкнулась) — Enter наш, якщо поверх немає іншого вікна чи списку
        const layers = [...document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"][data-state="open"]')]
        if (target !== document.body || layers.at(-1) !== dialog) return
      }
      const button = target.closest?.('button, a[href]')
      const ownEnter = button && button !== ref.current && !['radio', 'combobox'].includes(button.getAttribute('role'))
      if (tabbed && ownEnter && !scanned) return

      event.preventDefault()
      event.stopPropagation()
      if (!scanned && !event.repeat) ref.current.click()
    }

    // capture — раніше за список принтерів, який Enter інакше відкрив би
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])
  return ref
}
