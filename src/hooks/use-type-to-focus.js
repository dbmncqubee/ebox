import { useEffect } from 'react'

/** Поле, у яке зараз щось вводять (тоді нічого не перехоплюємо). */
function isEditable(element) {
  if (!element || element === document.body) return false
  if (element.isContentEditable) return true
  const tag = element.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/**
 * Клавіатура одразу в поле пошуку, коли фокус не в іншому полі:
 *   літера / цифра / символ (і через AltGr — ґ, €…) — фокус у пошук, символ друкується там;
 *   Ctrl+V / ⌘+V — фокус у пошук, вставка туди;
 *   Backspace — фокус у пошук, стирається останній символ.
 * Не перехоплюємо: Tab / Shift+Tab (перехід по кнопках), Alt, Esc, Enter, пробіл (натискає кнопки),
 * стрілки, F1–F12, інші сполучення з Ctrl / ⌘ (копіювати, виділити все, скасувати…),
 * а також коли відкрите вікно чи список, у якому поля немає (тоді набирають там).
 * Курсор у полі — у кінці тексту (набране дописується, а не вставляється на початок).
 * ref — на <input>; enabled — вимкнути, якщо поле не потрібне.
 */
export function useTypeToFocus(ref, enabled = true) {
  useEffect(() => {
    if (!enabled) return

    /** Поле, у яке можна перевести фокус зараз, або null. */
    const target = () => {
      const input = ref.current
      if (!input || input.disabled || input.readOnly || !input.offsetParent) return null
      if (isEditable(document.activeElement)) return null
      // відкрите вікно / список без цього поля — набирають там, а не тут
      const layers = document.querySelectorAll(
        '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"], [role="menu"]'
      )
      for (const layer of layers) if (!layer.contains(input)) return null
      return input
    }
    const focusEnd = (input) => {
      input.focus()
      const end = input.value.length
      try {
        input.setSelectionRange(end, end)
      } catch {
        // поле без виділення — нічого
      }
    }

    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return
      const altGraph = event.getModifierState?.('AltGraph')
      const command = (event.ctrlKey || event.metaKey) && !altGraph
      const key = event.key

      if (command && !event.altKey && !event.shiftKey) {
        // фізична клавіша (і сама літера, якщо code порожній) — щоб працювало й на українській
        // розкладці: Ctrl+М = Ctrl+V
        const letter = key.toLowerCase()
        if (event.code === 'KeyV' || letter === 'v' || letter === 'м') {
          const input = target()
          if (input) focusEnd(input) // вставка піде вже в поле
        }
        return
      }
      if (command || (event.altKey && !altGraph)) return

      // друкований символ — рівно один знак (Shift, ArrowUp, F1… мають назви); пробіл — для кнопок
      const printable = key.length === 1 && key !== ' '
      if (!printable && key !== 'Backspace') return
      const input = target()
      if (input) focusEnd(input) // фокус до того, як браузер вставить / зітре символ
    }

    // запасний шлях: вставка все ж прийшла на сторінку (не в поле) — текст у пошук
    const onPaste = (event) => {
      if (event.defaultPrevented) return
      const input = target()
      const text = event.clipboardData?.getData('text')
      if (!input || !text) return
      event.preventDefault()
      focusEnd(input)
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setValue.call(input, input.value + text.trim())
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('paste', onPaste)
    }
  }, [ref, enabled])
}
