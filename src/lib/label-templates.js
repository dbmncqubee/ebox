/**
 * Шаблони етикеток мережі (налаштування мережі → «Друк» → конструктор етикетки).
 * Шаблони спільні для всієї мережі; щонайменше один, один — основний (ним друкуємо).
 * Зберігаються в мережі: network.labelTemplates, network.mainLabelTemplate (id).
 *
 * Шаблон — розмір етикетки, напрямок друку, шрифт і ЕЛЕМЕНТИ з координатами в мм
 * (назва, ціна, штрихкод, артикул…), як у конструкторі етикеток на вагах.
 * Етикетка малюється одним і тим самим HTML (labelInnerHtml) і в конструкторі, і в попередньому
 * перегляді, і на друці — тож вигляд збігається.
 */
import { newId } from '@/lib/utils'
import { ean13Svg, productEan } from '@/lib/barcode'
import { DEFAULT_WEIGHTS, googleFontsUrl, isFontFamily, isFontWeights } from '@/lib/google-fonts'
import { NetworkError, updateNetworkWithRule } from '@/lib/networks'
import { escapeHtml } from '@/lib/printers'
import { UNITS } from '@/lib/products'

export const LIMITS = {
  width: { min: 15, max: 150 },
  height: { min: 10, max: 150 },
  font: { min: 4, max: 72 },
  padding: { min: 0, max: 10 },
  gap: { min: 0, max: 10 },
  // друк на принтері
  offset: { min: -10, max: 10 },
  feedGap: { min: 0, max: 20 },
  columns: { min: 1, max: 4 },
  columnGap: { min: 0, max: 20 },
}

/*
 * ДРУК НА ПРИНТЕРІ (як у програмах для етикеток — BarTender, ZebraDesigner, NiceLabel):
 *   (dpi у шаблоні НЕМАЄ: програма для Windows бере роздільність із драйвера принтера; старе поле ігноруємо);
 *   media — «З проміжком» (принтер сам бачить проміжок між етикетками) або «Безперервна стрічка»
 *     (тоді після кожної етикетки — feedGap мм порожнього);
 *   columns / columnGap — етикеток у ряд на стрічці і проміжок між ними, мм.
 *   Ці поля в конструкторі більше не налаштовуються (див. normalizeTemplate) — завжди одна етикетка
 *   з проміжком; offsetX / offsetY (зсув) завжди 0.
 * Розмір сторінки, яку отримує принтер, рахує printPageSize() — саме його передаємо принтеру
 * (а не папір, вибраний у системі).
 */

/** Ширина смуги штрихкоду (модуля), мм: 0 — авто (найширша, що влазить, ціле число точок принтера). */
export const BAR_WIDTHS = [
  { value: 0, label: 'Авто' },
  { value: 0.25, label: '0,25 мм' },
  { value: 0.38, label: '0,38 мм' },
  { value: 0.5, label: '0,5 мм' },
]

/** Щільність смуг: на скільки точок принтера кожна смуга ширша (термодрук буває блідим — смуги «тоншають»). */
export const BAR_GAINS = [
  { value: 0, label: 'Звичайна' },
  { value: 1, label: '+1 точка' },
  { value: 2, label: '+2 точки' },
]

/** Поворот окремого елемента (лише без автовирівнювання). */
export const ELEMENT_ROTATIONS = [0, 90, 180, 270]

export const ROTATIONS = [0, 90, 180, 270]

/*
 * Шрифти етикетки — ЛИШЕ відкриті шрифти Google Fonts (увесь каталог, вибір у вікні «Шрифт»),
 * жодних системних. Шаблон зберігає назву й накреслення: font, fontWeights (lib/google-fonts.js).
 */
export { loadGoogleFonts } from '@/lib/google-fonts'

export const DEFAULT_FONT = 'Roboto'
export const DEFAULT_FONT_WEIGHTS = '123456789'
/** Шрифт цифр під штрихкодом (моноширинний, щоб цифри стояли рівно). */
export const DIGITS_FONT = 'Roboto Mono'
export const DIGITS_FONT_WEIGHTS = '1234567'

export const ALIGNS = [
  { value: 'left', label: 'Ліворуч' },
  { value: 'center', label: 'По центру' },
  { value: 'right', label: 'Праворуч' },
]

/**
 * Типи елементів (палітра «Додати елемент»). text — текстовий елемент (шрифт, вирівнювання…);
 * short — коротка назва на кнопці палітри (повна там обрізалась); prefix — підпис перед значенням; w/h — розмір нового елемента, мм (w: null — на всю ширину).
 */
export const ELEMENT_TYPES = {
  name: { label: 'Назва товару', short: 'Назва', text: true, w: null, h: 7, fontSize: 9, bold: true, wrap: true },
  price: { label: 'Ціна', text: true, w: null, h: 7, fontSize: 14, bold: true },
  sku: { label: 'Артикул', text: true, w: 30, h: 4, fontSize: 7, prefix: 'Арт. ' },
  // штрихкод цифрами (текстом, без смуг); у шаблонах, збережених раніше, лишається їхній підпис («Код »)
  code: { label: 'Штрихкод цифрами', short: 'Цифри', text: true, w: 34, h: 4, fontSize: 7, prefix: '' },
  barcode: { label: 'Штрихкод', w: null, h: 14 },
  unit: { label: 'Одиниця', text: true, w: 16, h: 4, fontSize: 7, prefix: 'за ' },
  store: { label: 'Магазин', text: true, w: 30, h: 4, fontSize: 7 },
  date: { label: 'Дата друку', text: true, w: 18, h: 3.5, fontSize: 6 },
  text: { label: 'Свій текст', text: true, w: 30, h: 5, fontSize: 8 },
  line: { label: 'Лінія', w: null, h: 0.4 },
  box: { label: 'Рамка', w: null, h: null },
}

const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const oneOf = (value, options, fallback) => (options.some((o) => (o.value ?? o) === value) ? value : fallback)
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback)
const fix = (value) => Math.round(value * 10) / 10

// новий id елемента — той самий, що й для записів (lib/utils)
export { newId }

/** Новий елемент типу type по центру етикетки. */
export function createElement(type, template) {
  const spec = ELEMENT_TYPES[type]
  const margin = 2
  const w = fix(Math.min(spec.w ?? template.width - margin * 2, template.width))
  const h = fix(Math.min(spec.h ?? template.height - margin * 2, template.height))
  const box = type === 'box'
  return normalizeElement(
    {
      id: newId(),
      type,
      x: box ? margin : fix((template.width - w) / 2),
      y: box ? margin : fix((template.height - h) / 2),
      w,
      h,
      fontSize: spec.fontSize,
      bold: spec.bold ?? false,
      align: 'center',
      wrap: spec.wrap ?? false,
      prefix: spec.prefix ?? '',
      text: type === 'text' ? 'Текст' : '',
    },
    template
  )
}

/** Привести елемент до правильного вигляду (у межах етикетки). */
export function normalizeElement(raw, template) {
  const type = ELEMENT_TYPES[raw.type] ? raw.type : 'text'
  const spec = ELEMENT_TYPES[type]
  const minSize = type === 'line' ? 0.2 : 1
  const w = fix(clamp(num(raw.w, 10), minSize, template.width))
  const h = fix(clamp(num(raw.h, 5), minSize, template.height))
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    type,
    x: fix(clamp(num(raw.x, 0), 0, template.width - w)),
    y: fix(clamp(num(raw.y, 0), 0, template.height - h)),
    w,
    h,
    fontSize: fix(clamp(num(raw.fontSize, spec.fontSize ?? 8), LIMITS.font.min, LIMITS.font.max)),
    bold: bool(raw.bold, spec.bold ?? false),
    align: oneOf(raw.align, ALIGNS, 'center'),
    wrap: bool(raw.wrap, spec.wrap ?? false),
    prefix: String(raw.prefix ?? spec.prefix ?? '').slice(0, 20),
    text: String(raw.text ?? '').slice(0, 120),
    digits: bool(raw.digits, true),
    digitsSize: fix(clamp(num(raw.digitsSize, 8), LIMITS.font.min, LIMITS.font.max)),
    digitsBold: bool(raw.digitsBold, false),
    barWidth: BAR_WIDTHS.some((o) => o.value === Number(raw.barWidth)) ? Number(raw.barWidth) : 0,
    barGain: BAR_GAINS.some((o) => o.value === Number(raw.barGain)) ? Number(raw.barGain) : 0,
    thickness: fix(clamp(num(raw.thickness, 0.3), 0.1, 3)),
    // вигляд
    rotate: ELEMENT_ROTATIONS.includes(Number(raw.rotate)) ? Number(raw.rotate) : 0,
    invert: bool(raw.invert, false), // білим по чорному
    upper: bool(raw.upper, false), // ВЕЛИКИМИ ЛІТЕРАМИ
    // ціна: копійки дрібніше (угорі), знак валюти
    smallCents: bool(raw.smallCents, false),
    currencySign: bool(raw.currencySign, true),
  }
}

/**
 * Стандартна розкладка для розміру: назва → ціна → штрихкод на решту висоти
 * (шрифти — під розмір, 58×40 — базові).
 */
export function defaultElements(width, height) {
  const k = clamp(Math.min(width / 58, height / 40), 0.5, 2.5)
  const margin = fix(clamp(Math.min(width, height) * 0.05, 1, 3))
  const inner = fix(width - margin * 2)
  const nameH = fix(height * 0.2)
  const priceH = fix(height * 0.17)
  const t = { width, height }
  const name = { ...createElement('name', t), x: margin, y: margin, w: inner, h: nameH, fontSize: fix(8 * k), bold: false }
  const price = {
    ...createElement('price', t),
    x: margin,
    y: fix(margin + nameH + 0.5),
    w: inner,
    h: priceH,
    fontSize: fix(13 * k),
  }
  const barcodeY = fix(price.y + priceH + 0.5)
  const barcode = {
    ...createElement('barcode', t),
    x: margin,
    y: barcodeY,
    w: inner,
    h: fix(height - barcodeY - margin),
    digitsSize: fix(7 * k),
  }
  return [name, price, barcode].map((el) => normalizeElement(el, t))
}

/** Стандартна етикетка 58×40: назва → ціна → штрихкод. */
export const DEFAULT_LABEL_TEMPLATE = Object.freeze({
  id: 'default',
  name: 'Стандартна етикетка',
  width: 58,
  height: 40,
  rotation: 0,
  font: DEFAULT_FONT,
  fontWeights: DEFAULT_FONT_WEIGHTS,
  auto: true,
  padding: 2,
  gap: 1,
  elements: defaultElements(58, 40).map((el, index) => ({ ...el, id: `default-${index}` })),
})

/** Привести шаблон до правильного вигляду (межі, типові значення). */
export function normalizeTemplate(raw = {}) {
  const d = DEFAULT_LABEL_TEMPLATE
  const width = fix(clamp(num(raw.width, d.width), LIMITS.width.min, LIMITS.width.max))
  const height = fix(clamp(num(raw.height, d.height), LIMITS.height.min, LIMITS.height.max))
  const size = { width, height }
  // старі шаблони (без елементів) — стандартна розкладка під їхній розмір
  const elements = Array.isArray(raw.elements)
    ? raw.elements.map((el) => normalizeElement(el, size))
    : defaultElements(width, height)
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : d.id,
    name: String(raw.name ?? '').trim().slice(0, 60) || d.name,
    width,
    height,
    rotation: ROTATIONS.includes(Number(raw.rotation)) ? Number(raw.rotation) : 0,
    // лише шрифт Google (будь-який із каталогу); інше — типовий шрифт Google
    font: isFontFamily(raw.font) ? raw.font.trim() : DEFAULT_FONT,
    fontWeights: isFontFamily(raw.font)
      ? isFontWeights(raw.fontWeights)
        ? raw.fontWeights
        : DEFAULT_WEIGHTS
      : DEFAULT_FONT_WEIGHTS,
    // автовирівнювання: елементи один під одним на всю ширину, висота — за вмістом, разом по центру
    auto: bool(raw.auto, true),
    padding: fix(clamp(num(raw.padding, d.padding), LIMITS.padding.min, LIMITS.padding.max)),
    gap: fix(clamp(num(raw.gap, d.gap), LIMITS.gap.min, LIMITS.gap.max)),
    // друк на принтері (див. «ДРУК НА ПРИНТЕРІ» вгорі)
    // стрічка, етикеток у ряд і зсув — прибрано з конструктора (користувач, 2026-11-14): завжди
    // стрічка з проміжком, одна етикетка в ряд, без зсуву (збережені раніше значення не діють)
    offsetX: 0,
    offsetY: 0,
    media: 'gap',
    feedGap: 3,
    columns: 1,
    columnGap: 2,
    elements,
  }
}

/** Порядок елементів для автовирівнювання: зверху вниз (рамки — поза потоком). */
export function flowOrder(template) {
  return template.elements
    .map((el, index) => ({ el, index }))
    .filter(({ el }) => el.type !== 'box')
    .sort((a, b) => a.el.y - b.el.y || a.index - b.index)
    .map(({ el }) => el)
}

/** Переставити елемент у потоці на позицію toIndex (порядок тримається в y). */
export function moveInFlow(template, id, toIndex) {
  const order = flowOrder(template).filter((el) => el.id !== id)
  const moving = template.elements.find((el) => el.id === id)
  if (!moving) return template
  order.splice(Math.max(0, Math.min(toIndex, order.length)), 0, moving)
  const rank = new Map(order.map((el, index) => [el.id, index]))
  return {
    ...template,
    elements: template.elements.map((el) => (rank.has(el.id) ? { ...el, y: rank.get(el.id) } : el)),
  }
}

/** Новий розмір етикетки: елементи лишаються, але не виходять за межі. */
export function resizeTemplate(template, width, height) {
  const size = { width, height }
  return { ...template, width, height, elements: template.elements.map((el) => normalizeElement(el, size)) }
}

/** Шаблони мережі (щонайменше один). */
export function labelTemplatesOf(network) {
  const list = Array.isArray(network?.labelTemplates) ? network.labelTemplates : []
  return list.length > 0 ? list.map(normalizeTemplate) : [normalizeTemplate(DEFAULT_LABEL_TEMPLATE)]
}

/** Основний шаблон мережі — ним друкуємо етикетки. */
export function mainLabelTemplate(network) {
  const list = labelTemplatesOf(network)
  return list.find((t) => t.id === network?.mainLabelTemplate) ?? list[0]
}

const mm = (value) => String(value).replace('.', ',')
/** «58 × 40 мм» */
export const templateSize = (template) => `${mm(template.width)} × ${mm(template.height)} мм`

/* ---------- зміни (лише власник мережі) ---------- */

function current(network) {
  const templates = labelTemplatesOf(network)
  const main = templates.some((t) => t.id === network.mainLabelTemplate) ? network.mainLabelTemplate : templates[0].id
  return { templates, main }
}

export async function addLabelTemplate(networkId, data) {
  let created
  await updateNetworkWithRule(networkId, 'print', (network) => {
    const { templates, main } = current(network)
    created = normalizeTemplate({ ...data, id: newId() })
    return { ...network, labelTemplates: [...templates, created], mainLabelTemplate: main }
  })
  return created
}

export async function updateLabelTemplate(networkId, templateId, data) {
  let saved
  await updateNetworkWithRule(networkId, 'print', (network) => {
    const { templates, main } = current(network)
    if (!templates.some((t) => t.id === templateId)) {
      throw new NetworkError('Шаблон не знайдено', { code: 'NOT_FOUND' })
    }
    saved = normalizeTemplate({ ...data, id: templateId })
    return {
      ...network,
      labelTemplates: templates.map((t) => (t.id === templateId ? saved : t)),
      mainLabelTemplate: main,
    }
  })
  return saved
}

/** Копія шаблону одразу після нього: «Назва (копія)». */
export async function duplicateLabelTemplate(networkId, templateId) {
  let copy
  await updateNetworkWithRule(networkId, 'print', (network) => {
    const { templates, main } = current(network)
    const index = templates.findIndex((t) => t.id === templateId)
    if (index < 0) throw new NetworkError('Шаблон не знайдено', { code: 'NOT_FOUND' })
    const source = templates[index]
    copy = normalizeTemplate({
      ...source,
      id: newId(),
      name: `${source.name} (копія)`,
      elements: source.elements.map((el) => ({ ...el, id: newId() })),
    })
    const next = [...templates]
    next.splice(index + 1, 0, copy)
    return { ...network, labelTemplates: next, mainLabelTemplate: main }
  })
  return copy
}

/** Видалити шаблон. Останній видалити не можна; якщо це основний — основним стає перший. */
export async function deleteLabelTemplate(networkId, templateId) {
  await updateNetworkWithRule(networkId, 'print', (network) => {
    const { templates, main } = current(network)
    if (templates.length <= 1) {
      throw new NetworkError('Має бути хоча б один шаблон етикетки', { code: 'LAST_TEMPLATE' })
    }
    const next = templates.filter((t) => t.id !== templateId)
    return { ...network, labelTemplates: next, mainLabelTemplate: main === templateId ? next[0].id : main }
  })
}

export async function setMainLabelTemplate(networkId, templateId) {
  await updateNetworkWithRule(networkId, 'print', (network) => {
    const { templates } = current(network)
    if (!templates.some((t) => t.id === templateId)) {
      throw new NetworkError('Шаблон не знайдено', { code: 'NOT_FOUND' })
    }
    return { ...network, labelTemplates: templates, mainLabelTemplate: templateId }
  })
}

/* ---------- етикетка як HTML ---------- */

/** Що закодувати в штрихкоді (або null, якщо нічого/не кодується). */
export function barcodeValue(product) {
  return productEan(product)
}

const dateFormat = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Текст текстового елемента для товару ('' — нічого показувати). */
export function elementText(el, product, priceText, context = {}) {
  const value = {
    name: product.name,
    price: priceText,
    sku: product.sku,
    code: product.code,
    unit: UNITS[product.unit]?.short,
    store: context.storeName,
    date: dateFormat.format(context.date ?? new Date()),
    text: el.text,
  }[el.type]
  const text = String(value ?? '').trim()
  if (!text) return ''
  return el.type === 'text' || el.type === 'name' ? text : `${el.prefix}${text}`
}

/** Спільні стилі етикетки (для друку й конструктора). Клас кореня — .ebox-label. */
export const LABEL_CSS = `
.ebox-label { position: relative; overflow: hidden; background: #fff; color: #000; box-sizing: border-box; }
.ebox-label.auto { display: flex; flex-direction: column; justify-content: center; }
.ebox-label .el.flow { position: relative; flex: 0 0 auto; width: 100%; }
.ebox-label .el.flow.wrap > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.ebox-label .el.flow.bc { flex: 0 1 auto; min-height: 4mm; }
.ebox-label * { box-sizing: border-box; margin: 0; }
.ebox-label .el { position: absolute; display: flex; align-items: center; overflow: hidden; line-height: 1.15; }
.ebox-label .el > span { min-width: 0; max-width: 100%; max-height: 100%; overflow: hidden; }
.ebox-label .nowrap > span { white-space: nowrap; text-overflow: ellipsis; }
.ebox-label .wrap > span { overflow-wrap: anywhere; }
.ebox-label .bc { flex-direction: column; align-items: stretch; }
.ebox-label .bc svg { flex: 1 1 0; min-height: 0; width: 100%; display: block; }
.ebox-label .bc .digits { text-align: center; font-family: '${DIGITS_FONT}'; letter-spacing: 0.5pt; line-height: 1; padding-top: 0.3mm; }
.ebox-label .line { background: #000; }
.ebox-label .el.inv { background: #000; color: #fff; }
.ebox-label .el.rotbox { display: block; }
.ebox-label .rot { position: absolute; left: 50%; top: 50%; display: flex; align-items: center; overflow: hidden; }
.ebox-label .rot.bc { flex-direction: column; align-items: stretch; }
.ebox-label .cents { font-size: 0.55em; vertical-align: 0.65em; margin-left: 0.04em; }
`

/** Ціна для етикетки: «45,65 ₴» → ціла частина, копійки (дрібніше — угорі) і знак валюти (або без нього). */
function priceHtml(priceText, el) {
  const text = String(priceText ?? '').trim()
  // «45,65 ₴», «1 234,50 $», «₴45,65» — число з копійками й знак до або після
  const match = text.match(/^(\D*?)([\d\s  ]+)(?:,(\d+))?(\D*)$/)
  if (!match) return escapeHtml(`${el.prefix}${text}`)
  const [, before, whole, cents = '', after] = match
  const sign = el.currencySign ? { before: before.trim(), after: after.trim() } : { before: '', after: '' }
  const number = el.smallCents && cents
    ? `${escapeHtml(whole.trim())}<span class="cents">${escapeHtml(cents)}</span>`
    : escapeHtml(cents ? `${whole.trim()},${cents}` : whole.trim())
  return `${escapeHtml(el.prefix)}${sign.before ? `${escapeHtml(sign.before)} ` : ''}${number}${sign.after ? ` ${escapeHtml(sign.after)}` : ''}`
}

const box = (el) => `left:${el.x}mm;top:${el.y}mm;width:${el.w}mm;height:${el.h}mm;`
const JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end' }

/** Вміст етикетки: корінь .ebox-label розміру шаблону з елементами (без повороту). */
export function labelInnerHtml(rawTemplate, product, priceText, context = {}) {
  const t = normalizeTemplate(rawTemplate)
  // автовирівнювання: потік (без координат), рамки — як є
  const flow = t.auto ? flowOrder(t) : []
  const inFlow = new Set(flow.map((el) => el.id))
  const render = (el) => {
    const auto = inFlow.has(el.id)
    const id = `data-id="${escapeHtml(el.id)}"`
    // у потоці — лише висота там, де її задано (штрихкод, лінія); текст — за вмістом
    const place = auto ? (el.type === 'barcode' || el.type === 'line' ? `height:${el.h}mm;` : '') : box(el)
    const cls = auto ? 'el flow' : 'el'
    if (el.type === 'line') return `<div ${id} class="${cls} line" style="${place}"></div>`
    if (el.type === 'box') {
      return `<div ${id} class="el" style="${box(el)}border:${el.thickness}mm solid #000;border-radius:0.5mm;"></div>`
    }
    // поворот елемента (лише без автовирівнювання): місце на етикетці — те саме, вміст повернуто
    // всередині (для 90° / 270° — сторона до сторони); інверсія — білим по чорному
    const turned = !auto && el.rotate ? el.rotate : 0
    const wrapRotated = (classes, style, inner) => {
      if (!turned) return `<div ${id} class="${cls} ${classes}" style="${place}${style}">${inner}</div>`
      const side = turned % 180 ? `width:${el.h}mm;height:${el.w}mm;` : `width:${el.w}mm;height:${el.h}mm;`
      const outer = classes.includes('inv') ? 'inv' : ''
      return `<div ${id} class="${cls} rotbox ${outer}" style="${place}"><div class="rot ${classes}" style="${side}${style}transform:translate(-50%,-50%) rotate(${turned}deg);">${inner}</div></div>`
    }
    if (el.type === 'barcode') {
      const value = barcodeValue(product, el)
      if (!value) return ''
      const digits = el.digits
        ? `<div class="digits" style="font-size:${el.digitsSize}pt;font-weight:${el.digitsBold ? 700 : 400}">${escapeHtml(value)}</div>`
        : ''
      let svg = ean13Svg(value, { height: 50 })
      if (svg) {
        // задана ширина смуги — код рівно modules × ширина (по центру; що не влазить — тиха зона, обрізається);
        // data-module-mm / data-gain — програма для Windows доводить до цілих точок принтера
        const modules = Number(svg.match(/data-modules="(\d+)"/)?.[1]) || 0
        // не ширше поля (інакше обрізало б смуги); висоту й далі задає flex колонки
        const width = el.barWidth && modules ? ` style="align-self:center;width:min(${fix(modules * el.barWidth)}mm,100%)"` : ''
        svg = svg.replace('<svg ', `<svg data-module-mm="${el.barWidth}" data-gain="${el.barGain}"${width} `)
      }
      return wrapRotated('bc', '', `${svg}${digits}`)
    }
    const text = elementText(el, product, priceText, context)
    if (!text) return ''
    const style = `font-size:${el.fontSize}pt;font-weight:${el.bold ? 700 : 400};justify-content:${JUSTIFY[el.align]};text-align:${el.align};${el.upper ? 'text-transform:uppercase;' : ''}`
    const inner = el.type === 'price' ? priceHtml(priceText, el) : escapeHtml(text)
    return wrapRotated(`${el.wrap ? 'wrap' : 'nowrap'}${el.invert ? ' inv' : ''}`, style, `<span>${inner}</span>`)
  }
  const parts = t.auto
    ? [...flow.map(render), ...t.elements.filter((el) => !inFlow.has(el.id)).map(render)]
    : t.elements.map(render)
  const layout = t.auto ? `padding:${t.padding}mm;gap:${t.gap}mm;` : ''
  return `<div class="ebox-label${t.auto ? ' auto' : ''}" style="width:${t.width}mm;height:${t.height}mm;${layout}font-family:'${t.font}'">${parts.join('')}</div>`
}

/** Одна етикетка на стрічці з урахуванням напрямку друку (90° / 270° — боком), мм. */
function labelOnTape(t) {
  return t.rotation % 180 === 0 ? { width: t.width, height: t.height } : { width: t.height, height: t.width }
}

/**
 * Розмір сторінки, яку ОТРИМУЄ ПРИНТЕР (саме його передаємо принтеру, а не папір із системи), мм:
 * ширина — етикетки в ряд із проміжками між ними; висота — етикетка (+ проміжок для безперервної
 * стрічки). Роздільність — з драйвера принтера (програма для Windows).
 */
export function printPageSize(template) {
  const t = normalizeTemplate(template)
  const one = labelOnTape(t)
  return {
    width: fix(one.width * t.columns + t.columnGap * (t.columns - 1)),
    height: fix(one.height + (t.media === 'continuous' ? t.feedGap : 0)),
  }
}

/**
 * Повна сторінка етикетки. forPrint — з поворотом за напрямком друку (для принтера);
 * без нього — як у конструкторі (для попереднього перегляду). copies — скільки етикеток (сторінок).
 */
export function labelHtml(
  product,
  priceText,
  rawTemplate = DEFAULT_LABEL_TEMPLATE,
  context = {},
  { forPrint = false, copies = 1 } = {}
) {
  const t = normalizeTemplate(rawTemplate)
  const count = Math.max(1, Math.min(999, Math.round(Number(copies) || 1)))
  const rotation = forPrint ? t.rotation : 0
  const one = rotation % 180 === 0 ? { width: t.width, height: t.height } : { width: t.height, height: t.width }
  // друк: етикетки в ряд (columns), проміжок безперервної стрічки; перегляд — одна етикетка
  const columns = forPrint ? t.columns : 1
  const page = forPrint ? printPageSize(t) : one
  const transform = {
    0: 'none',
    90: `translate(${t.height}mm, 0) rotate(90deg)`,
    180: `translate(${t.width}mm, ${t.height}mm) rotate(180deg)`,
    270: `translate(0, ${t.width}mm) rotate(270deg)`,
  }[rotation]
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${escapeHtml(product.name ?? '')}</title>
<link rel="stylesheet" href="${googleFontsUrl([{ family: t.font, weights: t.fontWeights }, { family: DIGITS_FONT, weights: DIGITS_FONT_WEIGHTS }])}">
<style>
  @page { size: ${page.width}mm ${page.height}mm; margin: 0; }
  html, body { margin: 0; width: ${page.width}mm; background: #fff; }
  /* на екрані (перегляд) — рівно одна етикетка, без смуг прокрутки; друк — сторінками */
  @media screen { html, body { height: ${page.height}mm; overflow: hidden; } }
  /* кожна копія — окрема сторінка розміру етикетки */
  .page { width: ${page.width}mm; height: ${page.height}mm; overflow: hidden; break-after: page; }
  .page:last-child { break-after: auto; }
  .row { display: flex; gap: ${t.columnGap}mm;  }
  .slot { width: ${one.width}mm; height: ${one.height}mm; overflow: hidden; flex: none; }
  .turn { transform-origin: 0 0; transform: ${transform}; width: ${t.width}mm; height: ${t.height}mm; }
  ${LABEL_CSS}
</style></head><body>${(() => {
    // кожна сторінка — ряд із columns етикеток; останній ряд може бути неповним
    const label = `<div class="slot"><div class="turn">${labelInnerHtml(t, product, priceText, context)}</div></div>`
    const rows = []
    for (let left = count; left > 0; left -= columns) rows.push(`<div class="page"><div class="row">${label.repeat(Math.min(columns, left))}</div></div>`)
    return rows.join('')
  })()}</body></html>`
}

/** Зразок товару: мініатюри шаблонів і конструктор етикетки. */
export const LABEL_SAMPLE = {
  product: { name: 'Молоко пастеризоване 2,5% 900 г', sku: '4820000000017', code: '4820000000017', unit: 'pcs' },
  price: '45,65 ₴',
}
