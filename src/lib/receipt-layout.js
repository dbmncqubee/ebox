/**
 * Шаблон чека мережі (налаштування мережі → «Друк» → «Чеки» → конструктор чека).
 * Один на мережу, зберігається в network.receiptLayout; діє на чеки продажу, видаткові чеки
 * (і папір / шрифт — на Z-звіти) усіх кас мережі.
 *
 * Шаблон = папір і шрифт (ширина стрічки, лінія-роздільник, шрифт Google, розмір, поля, відступ
 * знизу, логотип) + БЛОКИ в порядку друку. Блоки із замком — обов’язкові реквізити фіскального
 * чека (Положення № 13 Мінфіну): їх не можна прибрати; «Фіскальні дані» (ЧЕК №, ФН ПРРО, дата,
 * QR, «ФІСКАЛЬНИЙ ЧЕК») завжди останні. Інші блоки (назва магазину, лінія, текст, логотип)
 * додаються, прибираються й переставляються.
 */
import { DEFAULT_WEIGHTS, isFontFamily, isFontWeights } from '@/lib/google-fonts'
import { newId } from '@/lib/utils'
import { updateNetworkWithRule } from '@/lib/networks'

export const PAPER_WIDTHS = [58, 80]
export const SEPARATORS = [
  { value: 'dashed', label: 'Пунктир' },
  { value: 'solid', label: 'Суцільна' },
  { value: 'dotted', label: 'Крапки' },
]
export const ALIGNS = [
  { value: 'left', label: 'Ліворуч' },
  { value: 'center', label: 'По центру' },
  { value: 'right', label: 'Праворуч' },
]
export const TEXT_SIZES = [
  { value: 'small', label: 'Дрібний', factor: 0.85 },
  { value: 'normal', label: 'Звичайний', factor: 1 },
  { value: 'large', label: 'Великий', factor: 1.3 },
  { value: 'xl', label: 'Найбільший', factor: 1.6 },
]
/** Ширина логотипа — частка ширини друку, %. */
export const LOGO_WIDTHS = [40, 60, 80, 100]

export const RECEIPT_LIMITS = {
  width: { min: 40, max: 112 },
  fontSize: { min: 8, max: 18, step: 0.5 },
  margin: { min: 0, max: 8, step: 0.5 },
  feed: { min: 0, max: 30, step: 1 },
  text: 300,
}

/**
 * Типи блоків. required — обов’язковий (замок, не прибирається); last — завжди останній;
 * single — лише один на чек; settings — є налаштування (стрілка розгортає їх у списку).
 */
export const BLOCK_TYPES = {
  logo: { label: 'Логотип', single: true, settings: true },
  storeName: { label: 'Назва магазину', single: true, settings: true },
  seller: { label: 'Продавець: ФОП, адреса, ІД', required: true, settings: true },
  cashier: { label: 'Касир і каса', required: true },
  lines: { label: 'Товари', required: true, settings: true },
  total: { label: 'Сума', required: true, settings: true },
  payment: { label: 'Оплата', required: true },
  // лише коли в чеку є покупець (бонусна програма)
  bonuses: { label: 'Бонуси покупця', single: true },
  text: { label: 'Текст', settings: true },
  separator: { label: 'Лінія' },
  fiscal: { label: 'Фіскальні дані: ЧЕК №, ФН, дата, QR', required: true, last: true },
}

/** Що можна додати кнопкою «+» (логотип — коли його завантажено). */
export const ADDABLE = ['storeName', 'text', 'separator', 'bonuses', 'logo']

const BLOCK_DEFAULTS = {
  logo: { width: 60 },
  storeName: { text: '', align: 'center', size: 'large', bold: true },
  seller: { align: 'center' },
  cashier: {},
  lines: { showSku: true, showCode: false, boldName: true },
  total: { big: true },
  payment: {},
  bonuses: {},
  text: { text: '', align: 'center', size: 'normal', bold: false },
  separator: {},
  fiscal: {},
}

export function createBlock(type, patch = {}) {
  return { id: newId(), type, ...BLOCK_DEFAULTS[type], ...patch }
}

/** Стандартний чек. */
export function defaultBlocks() {
  return [
    createBlock('storeName'),
    createBlock('seller'),
    createBlock('separator'),
    createBlock('cashier'),
    createBlock('separator'),
    createBlock('lines'),
    createBlock('separator'),
    createBlock('total'),
    createBlock('separator'),
    createBlock('payment'),
    createBlock('bonuses'),
    createBlock('text', { text: 'Дякуємо за покупку!' }),
    createBlock('separator'),
    createBlock('fiscal'),
  ]
}

export const DEFAULT_RECEIPT_LAYOUT = {
  width: 80,
  separator: 'dashed',
  font: 'JetBrains Mono',
  fontWeights: '12345678',
  fontSize: 11.5,
  margin: 3.5,
  feed: 6,
  logo: null, // dataURL: PNG, чорно-білий, до 576px завширшки
}

const oneOf = (value, options, fallback) => (options.some((o) => (o.value ?? o) === value) ? value : fallback)
const clamp = (value, { min, max }, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const clampText = (value) => (typeof value === 'string' ? value.slice(0, RECEIPT_LIMITS.text) : '')

function normalizeBlock(raw) {
  const type = BLOCK_TYPES[raw?.type] ? raw.type : null
  if (!type) return null
  const d = BLOCK_DEFAULTS[type]
  const block = { id: typeof raw.id === 'string' && raw.id ? raw.id : newId(), type }
  if ('width' in d) block.width = oneOf(Number(raw.width), LOGO_WIDTHS, d.width)
  if ('text' in d) block.text = raw.text !== undefined ? clampText(raw.text) : d.text
  if ('align' in d) block.align = oneOf(raw.align, ALIGNS, d.align)
  if ('size' in d) block.size = oneOf(raw.size, TEXT_SIZES, d.size)
  for (const key of ['bold', 'showSku', 'showCode', 'boldName', 'big']) {
    if (key in d) block[key] = raw[key] !== undefined ? Boolean(raw[key]) : d[key]
  }
  return block
}

/** Порядок і склад: обов’язкові — завжди є (по одному), «Фіскальні дані» — в кінці, single — по одному. */
function normalizeBlocks(rawBlocks, hasLogo) {
  const seen = new Set()
  const blocks = []
  for (const raw of Array.isArray(rawBlocks) ? rawBlocks : []) {
    const block = normalizeBlock(raw)
    if (!block) continue
    const spec = BLOCK_TYPES[block.type]
    if ((spec.required || spec.single) && seen.has(block.type)) continue
    if (block.type === 'logo' && !hasLogo) continue
    seen.add(block.type)
    blocks.push(block)
  }
  const standard = defaultBlocks()
  for (const type of Object.keys(BLOCK_TYPES)) {
    if (BLOCK_TYPES[type].required && !seen.has(type)) {
      blocks.push(standard.find((b) => b.type === type))
    }
  }
  const fiscal = blocks.filter((b) => BLOCK_TYPES[b.type].last)
  return [...blocks.filter((b) => !BLOCK_TYPES[b.type].last), ...fiscal]
}

/** Колишній формат (логотип / текст угорі / текст унизу перемикачами) → блоки. */
function legacyBlocks(raw) {
  const blocks = defaultBlocks()
  const lines = blocks.find((b) => b.type === 'lines')
  if (raw.showSku === false) lines.showSku = false
  if (raw.showCode) lines.showCode = true
  const footer = blocks.find((b) => b.type === 'text')
  if (raw.showFooter === false || !raw.footerText) blocks.splice(blocks.indexOf(footer), 1)
  else Object.assign(footer, { text: raw.footerText, align: raw.footerAlign ?? 'center', bold: Boolean(raw.footerBold) })
  if (raw.showHeader && raw.headerText) {
    const at = blocks.findIndex((b) => b.type === 'seller') + 1
    blocks.splice(at, 0, createBlock('text', { text: raw.headerText, align: raw.headerAlign ?? 'center', bold: Boolean(raw.headerBold) }))
  }
  if (raw.showLogo && raw.logo) blocks.unshift(createBlock('logo', { width: raw.logo.width }))
  return blocks
}

/** Блоки з сирих даних; шаблони до появи бонусів (v < 2) — блок «Бонуси покупця» після оплати. */
function withBonuses(raw) {
  const blocks = Array.isArray(raw.blocks) ? raw.blocks : raw.font ? legacyBlocks(raw) : defaultBlocks()
  if (!Array.isArray(raw.blocks) || raw.v >= 2 || blocks.some((b) => b?.type === 'bonuses')) return blocks
  const at = blocks.findIndex((b) => b?.type === 'payment')
  const next = [...blocks]
  next.splice(at === -1 ? next.length : at + 1, 0, createBlock('bonuses'))
  return next
}

/** Логотип чека: лише PNG / JPEG / WebP / GIF у base64 — без лапок і пробілів. */
export const LOGO_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/

export function normalizeReceiptLayout(raw = {}) {
  const d = DEFAULT_RECEIPT_LAYOUT
  const logoSrc = typeof raw.logo === 'string' ? raw.logo : raw.logo?.src
  // лише картинка base64 (аудит 2026-12-06: «data:image/…" onerror=…» виходило з атрибута src і запускало чужий код на друці)
  const logo = typeof logoSrc === 'string' && LOGO_RE.test(logoSrc) ? logoSrc : null
  return {
    width: clamp(raw.width, RECEIPT_LIMITS.width, d.width),
    separator: oneOf(raw.separator, SEPARATORS, d.separator),
    // лише шрифт Google (будь-який із каталогу); інше — типовий
    font: isFontFamily(raw.font) ? raw.font.trim() : d.font,
    fontWeights: isFontFamily(raw.font) ? (isFontWeights(raw.fontWeights) ? raw.fontWeights : DEFAULT_WEIGHTS) : d.fontWeights,
    fontSize: clamp(raw.fontSize, RECEIPT_LIMITS.fontSize, d.fontSize),
    margin: clamp(raw.margin, RECEIPT_LIMITS.margin, d.margin),
    feed: clamp(raw.feed, RECEIPT_LIMITS.feed, d.feed),
    logo,
    blocks: normalizeBlocks(withBonuses(raw), Boolean(logo)),
    v: 2,
  }
}

export function receiptLayoutOf(network) {
  return normalizeReceiptLayout(network?.receiptLayout ?? {})
}

/** Підзаголовок / рядок у вкладці «Друк»: «Стрічка 80 мм · JetBrains Mono». */
export function receiptLayoutSummary(layout) {
  return [`Стрічка ${String(layout.width).replace('.', ',')} мм`, layout.font, layout.logo && 'з логотипом']
    .filter(Boolean)
    .join(' · ')
}

/** Зберегти шаблон чека (лише власник мережі). */
export async function updateReceiptLayout(networkId, layout) {
  const saved = normalizeReceiptLayout(layout)
  await updateNetworkWithRule(networkId, 'print', (network) => ({ ...network, receiptLayout: saved }))
  return saved
}

/* ---------- зміни блоків (конструктор) ---------- */

/** Перемістити блок на step (−1 вгору, +1 вниз); «Фіскальні дані» лишаються останніми. */
export function moveBlock(blocks, id, step) {
  const from = blocks.findIndex((b) => b.id === id)
  const to = from + step
  const lastMovable = blocks.findIndex((b) => BLOCK_TYPES[b.type].last)
  const limit = lastMovable === -1 ? blocks.length - 1 : lastMovable - 1
  if (from < 0 || to < 0 || to > limit || BLOCK_TYPES[blocks[from].type].last) return blocks
  const next = [...blocks]
  const [block] = next.splice(from, 1)
  next.splice(to, 0, block)
  return next
}

/** Додати блок перед «Фіскальними даними» (логотип — на самий верх). */
export function addBlock(blocks, type) {
  const block = createBlock(type)
  if (type === 'logo') return [block, ...blocks]
  const at = blocks.findIndex((b) => BLOCK_TYPES[b.type].last)
  const next = [...blocks]
  next.splice(at === -1 ? next.length : at, 0, block)
  return next
}

/**
 * Логотип для чекового принтера: зменшити до 576px завширшки (друк 80-мм стрічки при 203 dpi),
 * зробити чорно-білим (поріг яскравості) на білому тлі, PNG. Файл — PNG / JPG / WEBP / SVG до 5 МБ.
 */
export async function prepareLogo(file) {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
    throw new Error('Оберіть зображення PNG, JPG, WEBP або SVG')
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('Зображення завелике — до 5 МБ')
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('Не вдалося відкрити зображення'))
      img.src = url
    })
    const maxWidth = 576
    const naturalWidth = image.naturalWidth || maxWidth
    const naturalHeight = image.naturalHeight || maxWidth / 2
    const ratio = Math.min(1, maxWidth / naturalWidth)
    const width = Math.max(1, Math.round(naturalWidth * ratio))
    const height = Math.max(1, Math.round(naturalHeight * ratio))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    const data = ctx.getImageData(0, 0, width, height)
    for (let i = 0; i < data.data.length; i += 4) {
      const gray = 0.299 * data.data[i] + 0.587 * data.data[i + 1] + 0.114 * data.data[i + 2]
      const value = gray < 160 ? 0 : 255
      data.data[i] = data.data[i + 1] = data.data[i + 2] = value
      data.data[i + 3] = 255
    }
    ctx.putImageData(data, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
