/**
 * Що можна вписати в поле (власник 2026-12-09: «в поля для цифр только цифры писать можно было также ограничение по
 * символам»). Фільтр працює під час вводу й вставки: зайве просто не з’являється, помилку показувати не треба.
 */

/** Межі довжини за видом поля, коли maxLength не задано (components/ui/input). */
const LIMITS = { numeric: 20, decimal: 12, email: 254, password: 128, text: 200 }

export function inputLimit(type, mode) {
  if (mode === 'numeric' || mode === 'decimal') return LIMITS[mode]
  if (type === 'email' || type === 'password') return LIMITS[type]
  if (type === 'file' || type === 'checkbox' || type === 'radio' || type === 'color' || type === 'range' || type === 'date' || type === 'time') return undefined
  return LIMITS.text
}

/**
 * numeric — лише цифри (пробіли лишаються: УКТЗЕД «2203 00 01 00», їх ставить саме поле);
 * decimal — цифри й один роздільник «,» чи «.» (решту роздільників прибираємо), пробіли між тисячами («1 250,00») прибираємо.
 */
export function filterInput(value, mode) {
  const text = String(value ?? '')
  if (mode === 'numeric') return text.replace(/[^\d ]/g, '')
  if (mode === 'decimal') {
    const kept = text.replace(/[^\d.,]/g, '')
    const at = kept.search(/[.,]/)
    return at < 0 ? kept : kept.slice(0, at + 1) + kept.slice(at + 1).replace(/[.,]/g, '')
  }
  return text
}

// українська / російська розкладка → латинська на тих самих клавішах (сканер, що «друкує» в чужій розкладці)
const LAYOUT = {
  й: 'q', ц: 'w', у: 'e', к: 'r', е: 't', н: 'y', г: 'u', ш: 'i', щ: 'o', з: 'p', х: '[', ї: ']', ъ: ']',
  ф: 'a', і: 's', ы: 's', в: 'd', а: 'f', п: 'g', р: 'h', о: 'j', л: 'k', д: 'l', ж: ';', є: "'", э: "'",
  я: 'z', ч: 'x', с: 'c', м: 'v', и: 'b', т: 'n', ь: 'm', б: ',', ю: '.', ґ: '`', ё: '`',
}

/**
 * Штрихкод: цифри, латинські літери й «- . / +» (Code 128 / Code 39, напр. «BP-77»), без кирилиці — її з клавіатури чи
 * сканера в українській розкладці переводимо в латинські літери тих самих клавіш, решту знаків прибираємо.
 */
export function barcodeText(value) {
  return Array.from(String(value ?? ''))
    .map((ch) => {
      const lower = ch.toLocaleLowerCase('uk')
      const latin = LAYOUT[lower]
      if (!latin) return ch
      return ch === lower ? latin : latin.toUpperCase()
    })
    .join('')
    .replace(/[^0-9A-Za-z\-./+ ]/g, '')
}
