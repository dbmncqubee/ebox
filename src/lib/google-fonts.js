/**
 * Шрифти етикеток і чеків — ЛИШЕ відкриті (безкоштовні) шрифти Google Fonts, жодних системних.
 * Каталог (усі шрифти Google, src/lib/google-fonts.json, збирає scripts/build-google-fonts.mjs)
 * підвантажується лише у вікні вибору шрифту.
 *
 * Шрифт у шаблоні — назва + накреслення (font, fontWeights): «47» — є 400 і 700, «i4» — лише
 * курсив 400. За накресленнями будуємо посилання Google Fonts: звичайний (400 або найближчий)
 * і жирний (700 або найтовщий), щоб API не відмовив через відсутню товщину.
 */

/** Типи шрифтів у каталозі. */
export const FONT_CATEGORIES = [
  { value: 'all', label: 'Усі' },
  { value: 's', label: 'Без засічок' },
  { value: 'r', label: 'Із засічками' },
  { value: 'm', label: 'Моноширинні' },
  { value: 'h', label: 'Рукописні' },
  { value: 'd', label: 'Декоративні' },
]

/** Накреслення, якщо в шаблоні їх не збережено (старі шаблони — шрифти з 400 і 700). */
export const DEFAULT_WEIGHTS = '47'

const FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 .\-']{0,79}$/
const WEIGHTS_RE = /^i?[1-9]{1,9}$/

export const isFontFamily = (value) => typeof value === 'string' && FAMILY_RE.test(value.trim())
export const isFontWeights = (value) => typeof value === 'string' && WEIGHTS_RE.test(value)

let catalogPromise = null

/** Каталог: [{ family, category, weights, cyrillic, mono }] за популярністю (один раз на сторінку). */
export function loadFontCatalog() {
  catalogPromise ??= import('@/lib/google-fonts.json').then((module) =>
    (module.default ?? module).map(([family, category, weights, cyrillic]) => ({
      family,
      category,
      weights,
      cyrillic: Boolean(cyrillic),
      mono: category === 'm',
    }))
  )
  return catalogPromise
}

/** Частина посилання для одного шрифту: «Roboto:wght@400;700», «Molle:ital,wght@1,400». */
export function fontQuery(family, weights = DEFAULT_WEIGHTS) {
  const name = family.trim().replace(/ /g, '+')
  const w = isFontWeights(weights) ? weights : DEFAULT_WEIGHTS
  const italic = w.startsWith('i')
  const list = [...w.replace('i', '')].map((d) => Number(d) * 100)
  const regular = list.includes(400) ? 400 : list.reduce((best, x) => (Math.abs(x - 400) < Math.abs(best - 400) ? x : best), list[0])
  const heavier = list.filter((x) => x > regular)
  const bold = list.includes(700) && regular < 700 ? 700 : heavier.length ? heavier[heavier.length - 1] : null
  const chosen = bold ? [regular, bold] : [regular]
  return italic ? `${name}:ital,wght@${chosen.map((x) => `1,${x}`).join(';')}` : `${name}:wght@${chosen.join(';')}`
}

/**
 * Посилання на стилі Google Fonts. fonts — рядки (назва, накреслення типові) або
 * { family, weights }. text — лише ці літери (для прев’ю у списку — легко).
 */
export function googleFontsUrl(fonts, { text } = {}) {
  const seen = new Set()
  const parts = []
  for (const font of fonts) {
    const family = typeof font === 'string' ? font : font?.family
    if (!isFontFamily(family) || seen.has(family)) continue
    seen.add(family)
    parts.push(`family=${fontQuery(family, typeof font === 'string' ? DEFAULT_WEIGHTS : font.weights)}`)
  }
  const extra = text ? `&text=${encodeURIComponent(text)}` : ''
  return `https://fonts.googleapis.com/css2?${parts.join('&')}${extra}&display=swap`
}

/** Підключити шрифти Google до сторінки (один раз на шрифт). */
export function loadGoogleFonts(fonts) {
  if (typeof document === 'undefined') return
  for (const font of fonts) {
    const family = typeof font === 'string' ? font : font?.family
    if (!isFontFamily(family)) continue
    const id = `gf-${family.replace(/[^A-Za-z0-9]/g, '-').toLowerCase()}`
    if (document.getElementById(id)) continue
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = googleFontsUrl([font])
    document.head.appendChild(link)
  }
}

/** Прев’ю назви шрифту його ж шрифтом: лише літери назви (кілька КБ), один раз на шрифт. */
export function loadFontPreview(font) {
  if (typeof document === 'undefined' || !isFontFamily(font.family)) return
  const id = `gfp-${font.family.replace(/[^A-Za-z0-9]/g, '-').toLowerCase()}`
  if (document.getElementById(id) || document.getElementById(`gf-${id.slice(4)}`)) return
  const link = document.createElement('link')
  link.id = id
  link.rel = 'stylesheet'
  link.href = googleFontsUrl([font], { text: `${font.family}Абв` })
  document.head.appendChild(link)
}
