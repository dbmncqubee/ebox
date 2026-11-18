import { useEffect, useRef } from 'react'

/**
 * Ручний сканер штрихкодів (USB / Bluetooth, «як клавіатура»).
 * Сканер «друкує» код дуже швидко (кілька мс на символ) і зазвичай закінчує Enter — людина так не
 * друкує. Таку швидку серію вважаємо СКАНОМ:
 *   - код беремо з самої серії (не з поля): що б не було в полі до скану, шукаємо рівно відскановане;
 *   - Enter у кінці не доходить до сторінки (щоб не спрацював ще й звичайний пошук);
 *   - сканер без Enter — скан закінчується сам після короткої паузи;
 *   - розкладка не важлива: сканер імітує англійську клавіатуру, тож символ беремо з фізичної
 *     клавіші (event.code), інакше на українській розкладці «A-001» стало б «Ф-001».
 * Набір у ІНШОМУ полі (напр. «Отримано від покупця») не чіпаємо.
 * onScan(code) — відскановано; inputRef — поле пошуку (скан приймаємо, коли фокус у ньому або ніде).
 */
const FAST_MS = 45 // між символами скану (людина — зазвичай 80–200 мс)
const END_MS = 120 // пауза, після якої серія без Enter вважається закінченою
const MIN_LENGTH = 4 // коротші серії — не скан

const SHIFTED_DIGITS = { 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')' }
const PUNCT = {
  Minus: ['-', '_'],
  Equal: ['=', '+'],
  Period: ['.', '>'],
  Comma: [',', '<'],
  Slash: ['/', '?'],
  Backslash: ['\\', '|'],
  Semicolon: [';', ':'],
  Quote: ["'", '"'],
  BracketLeft: ['[', '{'],
  BracketRight: [']', '}'],
  Backquote: ['`', '~'],
  Space: [' ', ' '],
}

/** Символ за фізичною клавішею (як на англійській розкладці); невідома — event.key. */
function charOf(event) {
  const { code, shiftKey, key } = event
  if (/^Key[A-Z]$/.test(code)) {
    const letter = code.slice(3)
    // Caps Lock + Shift — як у звичайній клавіатурі
    const upper = shiftKey !== Boolean(event.getModifierState?.('CapsLock'))
    return upper ? letter : letter.toLowerCase()
  }
  if (/^Digit\d$/.test(code)) return shiftKey ? SHIFTED_DIGITS[code.slice(5)] : code.slice(5)
  if (/^Numpad\d$/.test(code)) return code.slice(6)
  if (PUNCT[code]) return PUNCT[code][shiftKey ? 1 : 0]
  return key.length === 1 ? key : ''
}

function isOtherField(element, input) {
  if (!element || element === document.body || element === input) return false
  const tag = element.tagName
  return element.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export function useBarcodeScanner(inputRef, onScan, enabled = true) {
  const onScanRef = useRef(onScan)
  useEffect(() => {
    onScanRef.current = onScan
  })

  useEffect(() => {
    if (!enabled) return
    let buffer = ''
    let last = 0
    let slow = false // у серії був «людський» проміжок — це не скан
    let timer = null
    let scannedAt = -Infinity // коли був останній скан (Enter одразу після нього — теж сканера)

    const reset = () => {
      buffer = ''
      slow = false
      clearTimeout(timer)
    }
    const finish = () => {
      const code = buffer.trim()
      const isScan = !slow && code.length >= MIN_LENGTH
      reset()
      if (isScan) {
        scannedAt = performance.now()
        onScanRef.current(code)
      }
      return isScan
    }

    const onKeyDown = (event) => {
      const input = inputRef.current
      if (!input || !input.offsetParent || event.isComposing) return
      if (isOtherField(document.activeElement, input)) return
      // відкрите вікно / список без цього поля — сканер не для нього
      const layers = document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')
      for (const layer of layers) if (!layer.contains(input)) return

      const now = performance.now()
      if (event.key === 'Enter' || event.key === 'Tab') {
        const lateEnter = !buffer && now - scannedAt < 400 // сканер надіслав Enter після паузи
        if (lateEnter || (buffer && now - last < END_MS * 2 && finish())) {
          // Enter сканера — не до сторінки (інакше спрацює ще й звичайний пошук)
          event.preventDefault()
          event.stopPropagation()
        } else {
          reset()
        }
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return reset()
      const char = charOf(event)
      if (!char) return // Shift тощо — не символ і не перериває серію
      if (!buffer || now - last > END_MS) {
        // нова серія
        reset()
      } else if (now - last > FAST_MS) {
        slow = true
      }
      buffer += char
      last = now
      clearTimeout(timer)
      // сканер без Enter: пауза — кінець скану
      timer = setTimeout(finish, END_MS)
    }

    // capture — раніше за обробники сторінки (щоб перехопити Enter сканера)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [inputRef, enabled])
}
