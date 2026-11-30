/**
 * «Розумний» пошук для всіх полів пошуку (Товари, Продаж, Облік, Чеки, Повернення):
 *   - запит ділиться на слова, слова — у будь-якому порядку, кожне шукається в УСІХ даних запису
 *     (номер чека, фіскальний номер, номер зміни, каса, касир, товари, сума, дата, вид події…);
 *     «8232863677» знайде «Закриття зміни №8232863677», «мило дит» — «Мило дитяче»;
 *   - без регістру; «№», лапки, крапки, коми, дужки не заважають; апострофи ’ ʼ ' — однакові;
 *   - числа — і з пробілами / крапками («8 232 863 677», «501.2.5088»), і без них;
 *   - набрали не в тій розкладці («vbkj» замість «мило», «ифк» замість «bar») — теж знайде.
 * Без залежностей від решти програми (перевіряється в Node).
 */

const APOSTROPHES = /[’ʼ`´‘]/g
const SEPARATORS = /[№#«»"“”„.,;:()[\]{}<>!?/\\|+=*_~-]+/g

/** Текст для порівняння: малі літери, без розділових знаків, один пробіл між словами. */
export function normalize(text) {
  return String(text ?? '')
    .toLocaleLowerCase('uk')
    .replace(/ё/g, 'е')
    .replace(APOSTROPHES, "'")
    .replace(SEPARATORS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Слова запиту. */
export const tokensOf = (query) => normalize(query).split(' ').filter(Boolean)

// латинська розкладка ↔ українська (ЙЦУКЕН) на тих самих клавішах
const LATIN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`"
const CYRILLIC = 'йцукенгшщзхїфівапролджєячсмитьбю\''
const toCyrillic = new Map([...LATIN].map((c, i) => [c, CYRILLIC[i]]))
const toLatin = new Map([...CYRILLIC].map((c, i) => [c, LATIN[i]]))
// російські літери, яких немає в українській розкладці, — на тих самих клавішах
for (const [ru, lat] of [['ы', 's'], ['э', "'"], ['ъ', ']']]) toLatin.set(ru, lat)

/** Той самий запит, набраний в іншій розкладці (латиниця ↔ кирилиця). */
export function swapLayout(query) {
  const text = String(query ?? '').toLocaleLowerCase('uk')
  const cyrillic = /[а-яіїєґ]/.test(text)
  const map = cyrillic ? toLatin : toCyrillic
  return [...text].map((c) => map.get(c) ?? c).join('')
}

/**
 * Підготувати запис для пошуку: усі поля → один рядок (і числа без пробілів / крапок окремо).
 * fields — рядки, числа, масиви (порожні пропускаються).
 */
export function searchText(fields) {
  const flat = fields.flat(Infinity).filter((v) => v !== null && v !== undefined && v !== '')
  const text = normalize(flat.join(' '))
  // «8 232 863 677», «501.2.5088», «+38 067 123 45 67» → ще й суцільними цифрами
  const digits = flat
    .map((v) => String(v).replace(/[\s.,-]/g, ''))
    .filter((v) => /\d/.test(v))
    .join(' ')
    .toLocaleLowerCase('uk')
  return `${text} ${digits}`
}

function matchTokens(tokens, haystack) {
  return tokens.every((token) => haystack.includes(token))
}

/**
 * Запит → перевірка (text) => так / ні: слова, «число разом» і інша розкладка рахуються ОДИН раз на запит, а не на кожен
 * запис (пошук по 20 000 товарів на кожну літеру). Те саме, що smartMatch(query, text). Порожній запит — так для всіх.
 */
export function compileQuery(query) {
  const tokens = tokensOf(query)
  if (tokens.length === 0) return () => true
  // число, набране з пробілами («8 232 863») — ще й разом
  const joined = tokens.every((t) => /^\d+$/.test(t)) && tokens.length > 1 ? [tokens.join('')] : null
  // інша розкладка — лише для слів від 3 літер (одна-дві літери в іншій розкладці збігаються будь із чим)
  let changed = false
  const swapped = tokens.map((token) => {
    if (token.length < 3 || /\d/.test(token)) return token
    changed = true
    return normalize(swapLayout(token))
  })
  const swappedTokens = changed ? swapped.filter(Boolean) : null
  return (haystack) =>
    matchTokens(tokens, haystack) || Boolean(joined && matchTokens(joined, haystack)) || Boolean(swappedTokens && matchTokens(swappedTokens, haystack))
}

/**
 * Чи підходить запис (поля або готовий searchText) під запит. Порожній запит — так.
 * Не знайшли — пробуємо той самий запит в іншій розкладці.
 * Багато записів під один запит — compileQuery(query) один раз і далі лише перевірка.
 */
export function smartMatch(query, fieldsOrText) {
  const tokens = tokensOf(query)
  if (tokens.length === 0) return true
  const haystack = typeof fieldsOrText === 'string' ? fieldsOrText : searchText(fieldsOrText)
  return compileQuery(query)(haystack)
}

/**
 * Пошук по списку записів: textOf(запис) → searchText (кеш за об’єктом запису: новий об’єкт — новий текст).
 * → (query) => (запис) => так / ні; для useMemo / filter на сторінках «Чеки», «Покупці», «Залишки».
 */
export function cachedMatcher(textOf) {
  const cache = new WeakMap()
  const textFor = (record) => {
    let text = cache.get(record)
    if (text === undefined) {
      text = searchText(textOf(record))
      cache.set(record, text)
    }
    return text
  }
  return (query) => {
    if (!tokensOf(query).length) return () => true
    const test = compileQuery(query)
    return (record) => test(textFor(record))
  }
}
