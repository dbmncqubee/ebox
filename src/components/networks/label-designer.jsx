import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  AArrowDown,
  AArrowUp,
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowLeft,
  Barcode,
  Binary,
  Bold,
  CalendarDays,
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Copy,
  Grid3x3,
  Hash,
  Loader2,
  Minus,
  Printer,
  Redo2,
  RotateCcw,
  Ruler,
  Scan,
  Square,
  Store,
  StretchHorizontal,
  Tag,
  Trash2,
  Type,
  Undo2,
  WrapText,
  ZoomIn,
  ZoomOut,
} from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { FontPicker } from '@/components/font-picker'
import { Segmented } from '@/components/segmented'
import {
  addLabelTemplate,
  BAR_GAINS,
  BAR_WIDTHS,
  createElement,
  DEFAULT_LABEL_TEMPLATE,
  ELEMENT_ROTATIONS,
  printPageSize,
  DIGITS_FONT,
  DIGITS_FONT_WEIGHTS,
  defaultElements,
  ELEMENT_TYPES,
  flowOrder,
  LABEL_CSS,
  labelInnerHtml,
  LIMITS,
  loadGoogleFonts,
  moveInFlow,
  newId,
  normalizeElement,
  normalizeTemplate,
  resizeTemplate,
  ROTATIONS,
  templateSize,
  updateLabelTemplate,
  LABEL_SAMPLE,
} from '@/lib/label-templates'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

const PX_PER_MM = 96 / 25.4
const ZOOM = { min: 0.5, max: 12, step: 1.25 }

/** Зразок товару для конструктора (lib/label-templates — щоб мініатюри не тягли весь конструктор). */
const SAMPLE = LABEL_SAMPLE

const PALETTE = [
  ['name', Type],
  ['price', Tag],
  ['sku', Hash],
  ['code', Binary],
  ['barcode', Barcode],
  ['unit', Ruler],
  ['store', Store],
  ['date', CalendarDays],
  ['text', CaseSensitive],
  ['line', Minus],
  ['box', Square],
]

const ICONS = Object.fromEntries(PALETTE)

const PREFIX_TYPES = ['sku', 'code', 'unit', 'store', 'date', 'price']

const fmt = (value) => String(Math.round(value * 10) / 10).replace('.', ',')
const toNumber = (text) => Number(String(text).trim().replace(',', '.'))

/**
 * Конструктор етикетки — вікно майже на весь екран.
 * З lg три стовпці: «Додати елемент» (240px) | панель інструментів + полотно | властивості (320px),
 * кожен прокручується сам; до lg — полотно зверху (320px), під ним елементи й властивості.
 * Полотно: етикетка на тлі з крапок, елементи тягнуться мишею (або пальцем), за кути — розмір;
 * стрілки — на 0,5 мм, із Shift — на 5 мм; Delete — видалити; Ctrl+Z / Ctrl+Y — назад / вперед.
 * «Автовирівнювання» (права панель, увімкнено за замовчуванням): елементи один під одним на всю
 * ширину, висота — за вмістом (коротка назва — один рядок), усі разом по центру етикетки;
 * перетягування вгору-вниз змінює лише порядок.
 * Знизу: «Як за замовчуванням» ліворуч, «Створити» / «Зберегти» праворуч.
 */
export function LabelDesigner({ network, template, open, onOpenChange }) {
  const isNew = !template
  const [history, setHistory] = useState(() => initialHistory(template))
  const [selectedId, setSelectedId] = useState(null)
  const [zoom, setZoom] = useState(null) // null — вписати в полотно
  const [fitZoom, setFitZoom] = useState(1)
  const [grid, setGrid] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [nameError, setNameError] = useState('')

  // кожне відкриття — дані шаблону або новий стандартний
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setHistory(initialHistory(template))
      setSelectedId(null)
      setZoom(null)
      setError('')
      setNameError('')
    }
  }

  const t = history.present

  // шрифти Google для полотна: шрифт шаблону й цифри штрихкода
  useEffect(() => {
    if (open)
      loadGoogleFonts([
        { family: t.font, weights: t.fontWeights },
        { family: DIGITS_FONT, weights: DIGITS_FONT_WEIGHTS },
      ])
  }, [open, t.font, t.fontWeights])
  const selected = t.elements.find((el) => el.id === selectedId) ?? null
  // де елементи насправді (з полотна) — щоб вимкнене автовирівнювання лишило все на місцях
  const rectsRef = useRef({})
  const onRects = useCallback((rects) => {
    rectsRef.current = rects
  }, [])
  const scale = zoom ?? fitZoom
  const context = { storeName: network.stores[0]?.name || 'Назва магазину' }

  /* ---------- історія ---------- */
  const apply = (next, mergeKey = null) =>
    setHistory((h) => ({
      past: mergeKey && h.mergeKey === mergeKey ? h.past : [...h.past, h.present].slice(-100),
      present: next,
      future: [],
      mergeKey,
    }))
  const live = (next) => setHistory((h) => ({ ...h, present: next }))
  const commitFrom = (snapshot) =>
    setHistory((h) =>
      h.present === snapshot ? h : { past: [...h.past, snapshot].slice(-100), present: h.present, future: [], mergeKey: null }
    )
  const undo = () =>
    setHistory((h) =>
      h.past.length
        ? { past: h.past.slice(0, -1), present: h.past.at(-1), future: [h.present, ...h.future], mergeKey: null }
        : h
    )
  const redo = () =>
    setHistory((h) =>
      h.future.length
        ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), mergeKey: null }
        : h
    )

  const updateElement = (id, patch, mergeKey) =>
    apply(
      { ...t, elements: t.elements.map((el) => (el.id === id ? normalizeElement({ ...el, ...patch }, t) : el)) },
      mergeKey
    )
  const addElement = (type) => {
    let el = createElement(type, t)
    // при автовирівнюванні новий елемент — останнім (порядок тримається в y)
    if (t.auto && type !== 'box') el = { ...el, y: Math.max(0, ...flowOrder(t).map((item) => item.y)) + 1 }
    apply({ ...t, elements: [...t.elements, el] })
    setSelectedId(el.id)
  }
  const removeElement = (id) => {
    apply({ ...t, elements: t.elements.filter((el) => el.id !== id) })
    setSelectedId(null)
  }
  const duplicateElement = (el) => {
    const copy = normalizeElement({ ...el, id: newId(), x: el.x + 1, y: el.y + 1 }, t)
    apply({ ...t, elements: [...t.elements, copy] })
    setSelectedId(copy.id)
  }

  /** Перемістити елемент у потоці автовирівнювання на крок вище (−1) / нижче (+1). */
  const reorder = (id, step) => {
    const order = flowOrder(t)
    const index = order.findIndex((el) => el.id === id)
    if (index < 0 || index + step < 0 || index + step >= order.length) return
    apply(moveInFlow(t, id, index + step))
  }

  /** Автовирівнювання: вимкнули — елементи лишаються там, де були (координати з полотна). */
  const toggleAuto = (auto) => {
    if (auto) {
      apply({ ...t, auto: true })
      return
    }
    const rects = rectsRef.current
    apply({
      ...t,
      auto: false,
      elements: t.elements.map((el) =>
        rects[el.id] && el.type !== 'box' ? normalizeElement({ ...el, ...rects[el.id] }, t) : el
      ),
    })
  }

  /** Вирівняти вибраний елемент відносно етикетки (відступ від краю 1 мм). */
  const align = (how) => {
    if (!selected || (t.auto && selected.type !== 'box')) return
    const m = 1
    const patch = {
      left: { x: m },
      centerX: { x: (t.width - selected.w) / 2 },
      right: { x: t.width - selected.w - m },
      top: { y: m },
      centerY: { y: (t.height - selected.h) / 2 },
      bottom: { y: t.height - selected.h - m },
      stretch: { x: m, w: t.width - m * 2 },
    }[how]
    updateElement(selected.id, patch)
  }

  const changeZoom = (factor) =>
    setZoom(Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(scale * factor * 100) / 100)))

  const onKeyDown = (event) => {
    const tag = event.target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault()
      redo()
    }
  }

  const save = async () => {
    if (!t.name.trim()) {
      setNameError('Введіть назву шаблону')
      setSelectedId(null)
      return
    }
    setBusy(true)
    setError('')
    try {
      if (isNew) await addLabelTemplate(network.id, t)
      else await updateLabelTemplate(network.id, template.id, t)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти шаблон. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent
        className="sm:max-w-[min(80rem,calc(100vw-2rem))] lg:h-[calc(100dvh-2rem)]"
        bodyClassName="p-0 gap-0 lg:overflow-hidden"
        onKeyDown={onKeyDown}
      >
        <style>{LABEL_CSS}</style>
        <DialogHeader>
          <DialogTitle>Конструктор етикетки</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[17rem_minmax(0,1fr)_20rem]">
          {/* Полотно (на телефоні — першим) */}
          <div className="order-1 flex min-w-0 flex-col max-lg:border-b lg:order-2 lg:min-h-0">
            <Toolbar
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onUndo={undo}
              onRedo={redo}
              zoom={scale}
              onZoomOut={() => changeZoom(1 / ZOOM.step)}
              onZoomIn={() => changeZoom(ZOOM.step)}
              onFit={() => setZoom(null)}
              grid={grid}
              onGrid={() => setGrid((g) => !g)}
              element={t.auto && selected?.type !== 'box' ? null : selected}
              onAlign={align}
            />
            <Canvas
              template={t}
              context={context}
              scale={scale}
              grid={grid}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onFit={setFitZoom}
              onLive={live}
              onCommit={commitFrom}
              onMove={(el, dx, dy) => updateElement(el.id, { x: el.x + dx, y: el.y + dy }, `move-${el.id}`)}
              onReorder={reorder}
              onDelete={removeElement}
              onRects={onRects}
            />
          </div>

          {/* Додати елемент */}
          <section
            aria-label="Елементи етикетки"
            className="order-2 flex flex-col gap-4 p-4 max-lg:border-b lg:order-1 lg:min-h-0 lg:border-r"
          >
            <h3 id="designer-palette" className="shrink-0 text-sm font-medium">
              Додати елемент
            </h3>
            {/* плитки — рядки 40px: іконка → назва, 8px; 2 стовпці через 8px (до lg — 2 / з sm 4) */}
            <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
              {PALETTE.map(([type, Icon]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => addElement(type)}
                  className="group flex h-10 min-w-0 items-center gap-2 rounded-md bg-control px-2 text-left text-xs transition-colors outline-none hover:border-ring/60 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
                  <span className="truncate">{ELEMENT_TYPES[type].label}</span>
                </button>
              ))}
            </div>
            <Separator className="shrink-0" />
            <ElementList template={t} selectedId={selectedId} onSelect={setSelectedId} onReorder={reorder} />
          </section>

          {/* Властивості */}
          <div className="order-3 flex flex-col gap-4 p-4 lg:min-h-0 lg:overflow-y-auto lg:border-l">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {selected ? (
              <ElementPanel
                key={selected.id}
                element={selected}
                template={t}
                onBack={() => setSelectedId(null)}
                onChange={(patch, mergeKey) => updateElement(selected.id, patch, mergeKey)}
                onDuplicate={() => duplicateElement(selected)}
                onDelete={() => removeElement(selected.id)}
              />
            ) : (
              <TemplatePanel
                template={t}
                nameError={nameError}
                onToggleAuto={toggleAuto}
                onChange={(next, mergeKey) => {
                  if (nameError && next.name.trim()) setNameError('')
                  apply(next, mergeKey)
                }}
              />
            )}
          </div>
        </div>

        <DialogFooter split>
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              apply({
                ...t,
                auto: DEFAULT_LABEL_TEMPLATE.auto,
                padding: DEFAULT_LABEL_TEMPLATE.padding,
                gap: DEFAULT_LABEL_TEMPLATE.gap,
                elements: defaultElements(t.width, t.height),
              })
            }
          >
            <RotateCcw aria-hidden="true" />
            Як за замовчуванням
          </Button>
          <Button type="button" className="max-sm:flex-1" disabled={busy} onClick={save}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Зберігаємо…' : isNew ? 'Створити' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function initialHistory(template) {
  const present = template
    ? normalizeTemplate(template)
    : normalizeTemplate({
        ...DEFAULT_LABEL_TEMPLATE,
        id: undefined,
        name: 'Новий шаблон',
        elements: DEFAULT_LABEL_TEMPLATE.elements.map((el) => ({ ...el, id: newId() })),
      })
  return { past: [], present, future: [], mergeKey: null }
}

/* ---------- панель інструментів ---------- */

/**
 * Назад / вперед | масштаб (−, %, +, вписати) | сітка | вирівнювання вибраного елемента на етикетці
 * (ліворуч, по центру, праворуч, вгору, посередині, вниз, на всю ширину).
 * Налаштування самого елемента (шрифт тощо) — лише в правій панелі.
 * Кнопки 40px через 4px, групи через лінію; рядок від 56px (відступ 8px), що не вміщається — переноситься.
 */
function Toolbar(props) {
  const { canUndo, canRedo, onUndo, onRedo, zoom, onZoomOut, onZoomIn, onFit, grid, onGrid, element, onAlign } = props
  const hasSelection = Boolean(element)
  const divider = <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-6" />
  return (
    <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-1 border-b px-2 py-2">
      <Tool label="Назад (Ctrl+Z)" icon={Undo2} onClick={onUndo} disabled={!canUndo} />
      <Tool label="Вперед (Ctrl+Y)" icon={Redo2} onClick={onRedo} disabled={!canRedo} />
      {divider}
      <Tool label="Зменшити" icon={ZoomOut} onClick={onZoomOut} />
      <span className="w-12 shrink-0 text-center text-sm tabular-nums" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <Tool label="Збільшити" icon={ZoomIn} onClick={onZoomIn} />
      <Tool label="Вписати в екран" icon={Scan} onClick={onFit} />
      {divider}
      <Tool label="Сітка" icon={Grid3x3} onClick={onGrid} pressed={grid} />
      {divider}
      <Tool label="До лівого краю" icon={AlignStartVertical} onClick={() => onAlign('left')} disabled={!hasSelection} />
      <Tool label="По центру по горизонталі" icon={AlignCenterVertical} onClick={() => onAlign('centerX')} disabled={!hasSelection} />
      <Tool label="До правого краю" icon={AlignEndVertical} onClick={() => onAlign('right')} disabled={!hasSelection} />
      <Tool label="До верху" icon={AlignStartHorizontal} onClick={() => onAlign('top')} disabled={!hasSelection} />
      <Tool label="По центру по вертикалі" icon={AlignCenterHorizontal} onClick={() => onAlign('centerY')} disabled={!hasSelection} />
      <Tool label="До низу" icon={AlignEndHorizontal} onClick={() => onAlign('bottom')} disabled={!hasSelection} />
      <Tool label="На всю ширину" icon={StretchHorizontal} onClick={() => onAlign('stretch')} disabled={!hasSelection} />
    </div>
  )
}

/** Кнопка-іконка 40px (панель інструментів, шрифт елемента); pressed — увімкнено. */
export function Tool({ label, icon: Icon, onClick, disabled = false, pressed }) {
  return (
    <Hint label={label}>
    <Button
      type="button"
      variant="secondary"
      size="icon"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn('shrink-0', pressed && 'bg-accent text-accent-foreground')}
    >
      <Icon aria-hidden="true" />
    </Button>
    </Hint>
  )
}

/**
 * Шрифт вибраного елемента (права панель, одразу під назвою елемента), у рамці два рядки через 4px:
 * менше → «N pt» → більше (крок 0,5 pt), жирний; для тексту другим рядком ліворуч / по центру /
 * праворуч і перенос рядків; для штрихкода — лише розмір і жирність цифр. Кнопки 40px через 4px.
 */
function FontControls({ element, onChange }) {
  const isBarcode = element.type === 'barcode'
  const sizeKey = isBarcode ? 'digitsSize' : 'fontSize'
  const boldKey = isBarcode ? 'digitsBold' : 'bold'
  const size = element[sizeKey]
  const setSize = (delta) => {
    const next = Math.min(LIMITS.font.max, Math.max(LIMITS.font.min, Math.round((size + delta) * 2) / 2))
    onChange({ [sizeKey]: next }, `${sizeKey}-${element.id}`)
  }
  return (
    <div role="toolbar" aria-label={isBarcode ? 'Цифри під штрихкодом' : 'Шрифт'} className="flex flex-col gap-1 surface rounded-2xl p-1">
      {/* розмір і жирний */}
      <div className="flex items-center gap-1">
        <Tool
          label={isBarcode ? 'Менші цифри' : 'Менший шрифт'}
          icon={AArrowDown}
          onClick={() => setSize(-0.5)}
          disabled={size <= LIMITS.font.min}
        />
        <span className="w-14 shrink-0 text-center text-sm tabular-nums" aria-live="polite">
          {fmt(size)} pt
          <span className="sr-only">{isBarcode ? ' — розмір цифр' : ' — розмір шрифту'}</span>
        </span>
        <Tool
          label={isBarcode ? 'Більші цифри' : 'Більший шрифт'}
          icon={AArrowUp}
          onClick={() => setSize(0.5)}
          disabled={size >= LIMITS.font.max}
        />
        <Tool
          label={isBarcode ? 'Жирні цифри' : 'Жирний'}
          icon={Bold}
          onClick={() => onChange({ [boldKey]: !element[boldKey] })}
          pressed={element[boldKey]}
        />
      </div>
      {/* вирівнювання тексту і перенос */}
      {!isBarcode && (
        <div className="flex items-center gap-1">
          <Tool label="Текст ліворуч" icon={AlignLeft} onClick={() => onChange({ align: 'left' })} pressed={element.align === 'left'} />
          <Tool label="Текст по центру" icon={AlignCenter} onClick={() => onChange({ align: 'center' })} pressed={element.align === 'center'} />
          <Tool label="Текст праворуч" icon={AlignRight} onClick={() => onChange({ align: 'right' })} pressed={element.align === 'right'} />
          <Tool label="Переносити на кілька рядків" icon={WrapText} onClick={() => onChange({ wrap: !element.wrap })} pressed={element.wrap} />
        </div>
      )}
    </div>
  )
}

/* ---------- полотно ---------- */

const CORNERS = [
  { key: 'nw', cursor: 'nwse-resize', left: 0, top: 0 },
  { key: 'ne', cursor: 'nesw-resize', left: 1, top: 0 },
  { key: 'sw', cursor: 'nesw-resize', left: 0, top: 1 },
  { key: 'se', cursor: 'nwse-resize', left: 1, top: 1 },
]
/** Елемент у потоці автовирівнювання (рамка — завжди на своєму місці). */
const isFlow = (t, el) => t.auto && el.type !== 'box'
/** Висоту в потоці задаємо лише штрихкоду й лінії (решта — за вмістом). */
const hasFlowHeight = (el) => el.type === 'barcode' || el.type === 'line'

/**
 * Полотно: тло з крапок, етикетка по центру (тінь, тонка рамка), під нею розмір 12px.
 * Елементи — тонкий контур; вибраний — 2px кольору primary, над ним назва, кутики 12px.
 * Автовирівнювання: місця елементів беремо з самої намальованої етикетки; перетягування вгору-вниз
 * змінює порядок, стрілки ↑ / ↓ — так само; у штрихкода й лінії — нижній кутик для висоти.
 */
function Canvas({ template: t, context, scale, grid, selectedId, onSelect, onFit, onLive, onCommit, onMove, onReorder, onDelete, onRects }) {
  const areaRef = useRef(null)
  const labelRef = useRef(null)
  const [rects, setRects] = useState({})

  // «вписати»: етикетка займає полотно з відступом 32px (і місцем під підпис розміру)
  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) return
    const measure = () => {
      const w = area.clientWidth - 64
      const h = area.clientHeight - 96
      if (w <= 0 || h <= 0) return
      const fit = Math.min(w / (t.width * PX_PER_MM), h / (t.height * PX_PER_MM))
      onFit(Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(fit * 100) / 100)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    return () => observer.disconnect()
  }, [t.width, t.height, onFit])

  // де елементи насправді (мм) — для автовирівнювання; ще раз, коли довантажились шрифти
  useLayoutEffect(() => {
    const measure = () => {
      const root = labelRef.current?.querySelector('.ebox-label')
      if (!root) return
      const next = {}
      root.querySelectorAll('[data-id]').forEach((node) => {
        next[node.dataset.id] = {
          x: node.offsetLeft / PX_PER_MM,
          y: node.offsetTop / PX_PER_MM,
          w: node.offsetWidth / PX_PER_MM,
          h: node.offsetHeight / PX_PER_MM,
        }
      })
      setRects(next)
      onRects(next)
    }
    measure()
    document.fonts?.addEventListener?.('loadingdone', measure)
    return () => document.fonts?.removeEventListener?.('loadingdone', measure)
  }, [t, onRects])

  const snap = (value) => (grid ? Math.round(value * 2) / 2 : Math.round(value * 10) / 10)
  const perMm = scale * PX_PER_MM
  const boxOf = (el) => (isFlow(t, el) ? rects[el.id] : el)

  /** Почати перетягування (mode: 'move' або кут). */
  const startDrag = (event, el, mode) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    onSelect(el.id)
    event.currentTarget.closest('[data-element]')?.focus({ preventScroll: true })
    const snapshot = t
    const start = { x: event.clientX, y: event.clientY }
    const min = el.type === 'line' ? 0.2 : 1
    const flow = isFlow(t, el)
    const labelTop = labelRef.current.getBoundingClientRect().top
    // центри інших елементів потоку — щоб знайти нове місце
    const others = flow
      ? flowOrder(t)
          .filter((item) => item.id !== el.id && rects[item.id])
          .map((item) => rects[item.id].y + rects[item.id].h / 2)
      : []

    const onPointerMove = (ev) => {
      const dx = (ev.clientX - start.x) / perMm
      const dy = (ev.clientY - start.y) / perMm
      if (flow && mode === 'move') {
        const pointer = (ev.clientY - labelTop) / perMm
        onLive(moveInFlow(snapshot, el.id, others.filter((center) => center < pointer).length))
        return
      }
      let next
      if (mode === 'move') {
        next = { x: snap(el.x + dx), y: snap(el.y + dy) }
      } else if (flow) {
        next = { h: snap(el.h + dy) } // у потоці — лише висота штрихкода / лінії
      } else {
        next = { x: el.x, y: el.y, w: el.w, h: el.h }
        if (mode.includes('e')) next.w = snap(el.w + dx)
        if (mode.includes('s')) next.h = snap(el.h + dy)
        if (mode.includes('w')) {
          const d = Math.min(dx, el.w - min)
          next.x = snap(el.x + d)
          next.w = el.w + el.x - next.x
        }
        if (mode.includes('n')) {
          const d = Math.min(dy, el.h - min)
          next.y = snap(el.y + d)
          next.h = el.h + el.y - next.y
        }
      }
      onLive({
        ...snapshot,
        elements: snapshot.elements.map((item) =>
          item.id === el.id ? normalizeElement({ ...item, ...next }, snapshot) : item
        ),
      })
    }
    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      onCommit(snapshot)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
  }

  const onElementKey = (event, el) => {
    const step = event.shiftKey ? 5 : 0.5
    if (isFlow(t, el)) {
      const dir = { ArrowUp: -1, ArrowDown: 1 }[event.key]
      if (dir) {
        event.preventDefault()
        onReorder(el.id, dir)
        return
      }
    } else {
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      if (moves[event.key]) {
        event.preventDefault()
        onMove(el, ...moves[event.key])
        return
      }
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onDelete(el.id)
    }
  }

  const px = (value) => `${value / scale}px` // стала екранна товщина всередині масштабу
  const width = t.width * PX_PER_MM * scale
  const height = t.height * PX_PER_MM * scale

  return (
    <div
      ref={areaRef}
      className="relative h-80 min-w-0 overflow-auto bg-muted/30 lg:h-auto lg:min-h-0 lg:flex-1"
      style={{
        backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)',
        backgroundSize: '16px 16px',
      }}
      onPointerDown={(event) => {
        if (!event.target.closest('[data-element]')) onSelect(null)
      }}
    >
      {/* етикетка → розмір під нею, 12px */}
      <div className="flex min-h-full min-w-full flex-col items-center justify-center gap-3 p-8" style={{ width: 'max-content' }}>
        <div className="relative shrink-0 rounded-[0.125rem] shadow-lg ring-1 ring-black/10" style={{ width, height }}>
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{ width: `${t.width}mm`, height: `${t.height}mm`, transform: `scale(${scale})` }}
          >
            <div
              ref={labelRef}
              aria-hidden="true"
              // HTML етикетки згенеровано нашою функцією з екрануванням усіх текстів
              dangerouslySetInnerHTML={{ __html: labelInnerHtml(t, SAMPLE.product, SAMPLE.price, context) }}
            />
            {grid && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage: `linear-gradient(to right, rgba(0,0,0,.07) ${px(1)}, transparent ${px(1)}), linear-gradient(to bottom, rgba(0,0,0,.07) ${px(1)}, transparent ${px(1)})`,
                  backgroundSize: '1mm 1mm',
                }}
              />
            )}
            {/* відступ від краю при автовирівнюванні — пунктиром */}
            {t.auto && t.padding > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute"
                style={{
                  inset: `${t.padding}mm`,
                  outline: `${px(1)} dashed rgba(0,0,0,.25)`,
                }}
              />
            )}
            {t.elements.map((el) => {
              const b = boxOf(el)
              if (!b) return null
              const isSelected = el.id === selectedId
              const flow = isFlow(t, el)
              const corners = !isSelected ? [] : flow ? (hasFlowHeight(el) ? [{ key: 's', cursor: 'ns-resize', left: 0.5, top: 1 }] : []) : CORNERS
              return (
                <div
                  key={el.id}
                  data-element
                  role="button"
                  tabIndex={0}
                  aria-label={ELEMENT_TYPES[el.type].label}
                  aria-pressed={isSelected}
                  onPointerDown={(event) => startDrag(event, el, 'move')}
                  onFocus={() => onSelect(el.id)}
                  onKeyDown={(event) => onElementKey(event, el)}
                  className={cn('absolute touch-none outline-none', flow ? 'cursor-ns-resize' : 'cursor-move')}
                  style={{
                    left: `${b.x}mm`,
                    top: `${b.y}mm`,
                    width: `${b.w}mm`,
                    height: `${b.h}mm`,
                    boxShadow: isSelected
                      ? `0 0 0 ${px(2)} var(--primary)`
                      : `0 0 0 ${px(1)} rgba(0,0,0,.18)`,
                    background: isSelected ? 'color-mix(in oklab, var(--primary) 6%, transparent)' : undefined,
                  }}
                >
                  {isSelected && (
                    // назва вибраного елемента над ним
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 rounded-sm bg-primary font-medium whitespace-nowrap text-primary-foreground"
                      style={{ bottom: `calc(100% + ${px(4)})`, fontSize: px(11), lineHeight: 1.4, padding: `${px(1)} ${px(6)}` }}
                    >
                      {ELEMENT_TYPES[el.type].label}
                    </span>
                  )}
                  {corners.map((corner) => (
                    <span
                      key={corner.key}
                      aria-hidden="true"
                      onPointerDown={(event) => startDrag(event, el, corner.key)}
                      className="absolute rounded-full bg-white"
                      style={{
                        width: px(12),
                        height: px(12),
                        left: `calc(${corner.left * 100}% - ${px(6)})`,
                        top: `calc(${corner.top * 100}% - ${px(6)})`,
                        border: `${px(2)} solid var(--primary)`,
                        cursor: corner.cursor,
                      }}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {templateSize(t)}
          {t.rotation ? ` · друк ${t.rotation}°` : ''}
        </span>
      </div>
    </div>
  )
}

/* ---------- список елементів ---------- */

/**
 * «Елементи» (ліва панель, під «Додати елемент», видно завжди): у порядку на етикетці.
 * Рядок 40px: іконка → назва (вибраний — підсвічено); при автовирівнюванні ↑ / ↓ (40px) праворуч.
 */
function ElementList({ template: t, selectedId, onSelect, onReorder }) {
  const order = t.auto
    ? [...flowOrder(t), ...t.elements.filter((el) => el.type === 'box')]
    : [...t.elements].sort((a, b) => a.y - b.y)
  const flowCount = t.auto ? flowOrder(t).length : 0
  return (
    // з lg прокручується лише список (плитки над ним — на місці); поля 4px — для рамки фокуса
    <section aria-labelledby="designer-elements" className="-m-1 flex flex-col gap-2 p-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
      <h3 id="designer-elements" className="text-sm font-medium">
        Елементи
      </h3>
      {order.length === 0 ? (
        <p className="text-sm text-muted-foreground">Немає елементів</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {order.map((el, index) => {
            const Icon = ICONS[el.type]
            const movable = t.auto && el.type !== 'box'
            const active = el.id === selectedId
            return (
              <li key={el.id} className="flex items-center">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelect(el.id)}
                  className={cn(
                    'flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                    active && 'bg-accent font-medium text-accent-foreground'
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{ELEMENT_TYPES[el.type].label}</span>
                </button>
                {movable && (
                  <>
                    <Tool label="Вище" icon={ChevronUp} onClick={() => onReorder(el.id, -1)} disabled={index === 0} />
                    <Tool label="Нижче" icon={ChevronDown} onClick={() => onReorder(el.id, 1)} disabled={index === flowCount - 1} />
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/* ---------- властивості ---------- */

/** Назва категорії правої панелі — як у вікнах налаштувань: великі літери, 12px, сіра. */
const PANEL_HEADING = 'text-xs font-semibold tracking-wide text-muted-foreground uppercase'

/**
 * Права панель без вибраного елемента — три категорії через лінію (24px):
 *   ЕТИКЕТКА — назва шаблону, ширина × висота;
 *   ДРУК НА ПРИНТЕРІ — напрямок друку і рядок «Принтер отримає сторінку …»;
 *   ВИГЛЯД — шрифт, автовирівнювання (+ від краю, між елементами).
 */
function TemplatePanel({ template: t, nameError, onChange, onToggleAuto }) {
  const id = useId()
  const page = printPageSize(t)
  return (
    <>
      <section className="flex flex-col gap-4">
        <h3 className={PANEL_HEADING}>Етикетка</h3>
        <div className="flex flex-col gap-2" data-invalid={nameError ? true : undefined}>
          <Label htmlFor={`${id}-name`} className={cn(nameError && 'text-destructive')}>
            Назва шаблону
          </Label>
          <Input
            id={`${id}-name`}
            value={t.name}
            onChange={(event) => onChange({ ...t, name: event.target.value }, 'name')}
            maxLength={60}
            autoComplete="off"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${id}-name-error` : undefined}
            className="h-10"
          />
          {nameError && (
            <p id={`${id}-name-error`} className="text-sm text-destructive">
              {nameError}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <NumberInput
            id={`${id}-w`}
            label="Ширина"
            unit="мм"
            value={t.width}
            {...LIMITS.width}
            onChange={(value) => onChange(resizeTemplate(t, value, t.height), 'width')}
          />
          <NumberInput
            id={`${id}-h`}
            label="Висота"
            unit="мм"
            value={t.height}
            {...LIMITS.height}
            onChange={(value) => onChange(resizeTemplate(t, t.width, value), 'height')}
          />
        </div>
      </section>

      <Separator />

      {/* Друк на принтері: усе це передається принтеру разом зі сторінкою (а не папір із системи) */}
      <section className="flex flex-col gap-4">
        <h3 className={PANEL_HEADING}>Друк на принтері</h3>
        {/* Напрямок друку — сегменти 40px; сторінку для 90° / 270° друкуємо боком */}
        <Segmented
          label="Напрямок друку"
          showLabel
          options={ROTATIONS.map((rotation) => ({ value: rotation, label: `${rotation}°` }))}
          value={t.rotation}
          onChange={(rotation) => onChange({ ...t, rotation })}
        />
        <p className="flex items-center gap-2 rounded-lg bg-control px-4 py-3 text-sm">
          <Printer className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>
            Принтер отримає сторінку{' '}
            <span className="font-medium tabular-nums">
              {fmt(page.width)} × {fmt(page.height)} мм
            </span>
          </span>
        </p>
      </section>

      <Separator />

      {/* Вигляд: шрифт → автовирівнювання (+ відступи з ним) */}
      <section className="flex flex-col gap-4">
        <h3 className={PANEL_HEADING}>Вигляд</h3>
        {/* увесь каталог Google Fonts — у вікні «Шрифт» */}
        <FontPicker
          id={`${id}-font`}
          value={{ family: t.font, weights: t.fontWeights }}
          onChange={(font) => onChange({ ...t, font: font.family, fontWeights: font.weights })}
        />
        <div className="flex min-h-10 items-center justify-between gap-4">
          <Label htmlFor={`${id}-auto`} className="text-sm font-medium">
            Автовирівнювання
          </Label>
          <Switch id={`${id}-auto`} checked={t.auto} onCheckedChange={onToggleAuto} />
        </div>
        {t.auto && (
          <div className="grid grid-cols-2 gap-4">
            <NumberInput
              id={`${id}-padding`}
              label="Від краю"
              unit="мм"
              value={t.padding}
              {...LIMITS.padding}
              onChange={(padding) => onChange({ ...t, padding }, 'padding')}
            />
            <NumberInput
              id={`${id}-gap`}
              label="Між елементами"
              unit="мм"
              value={t.gap}
              {...LIMITS.gap}
              onChange={(gap) => onChange({ ...t, gap }, 'gap')}
            />
          </div>
        )}
      </section>

    </>
  )
}

/**
 * Властивості вибраного елемента (лише тут, у правій панелі): ← назва → копія / видалити;
 * шрифт (розмір, жирний, вирівнювання тексту, перенос); положення й розмір (при автовирівнюванні —
 * лише висота штрихкода / товщина лінії); своє для типу (текст, підпис, що кодувати, цифри, товщина).
 */
function ElementPanel({ element: el, template, onBack, onChange, onDuplicate, onDelete }) {
  const id = useId()
  const spec = ELEMENT_TYPES[el.type]
  const flow = isFlow(template, el)
  const num = (key, label, unit, limits) => (
    <NumberInput
      id={`${id}-${key}`}
      label={label}
      unit={unit}
      value={el[key]}
      {...limits}
      onChange={(value) => onChange({ [key]: value }, `${key}-${el.id}`)}
    />
  )
  const minSize = el.type === 'line' ? 0.2 : 1
  return (
    <>
      {/* ← до етикетки → назва елемента → копія, видалити */}
      <div className="flex items-center gap-1">
        <Hint label="До налаштувань етикетки">
          <Button type="button" variant="secondary" size="icon" aria-label="До налаштувань етикетки" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </Button>
        </Hint>
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{spec.label}</h3>
        <Hint label="Копіювати">
          <Button type="button" variant="secondary" size="icon" aria-label="Копіювати елемент" onClick={onDuplicate}>
            <Copy aria-hidden="true" />
          </Button>
        </Hint>
        <Hint label="Видалити (Delete)">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label="Видалити елемент"
          className="text-muted-foreground hover:text-destructive"
          onClick={onDelete}
        >
          <Trash2 aria-hidden="true" />
        </Button>
        </Hint>
      </div>

      {(spec.text || (el.type === 'barcode' && el.digits)) && <FontControls element={el} onChange={onChange} />}

      {spec.text && (
        <div className="flex flex-col">
          <SwitchField id={`${id}-upper`} label="Великими літерами" checked={el.upper} onChange={(upper) => onChange({ upper })} />
          <SwitchField id={`${id}-invert`} label="Білим по чорному" checked={el.invert} onChange={(invert) => onChange({ invert })} />
        </div>
      )}

      {el.type === 'price' && (
        <div className="flex flex-col">
          <SwitchField
            id={`${id}-cents`}
            label="Копійки дрібніше"
            checked={el.smallCents}
            onChange={(smallCents) => onChange({ smallCents })}
          />
          <SwitchField
            id={`${id}-sign`}
            label="Знак валюти"
            checked={el.currencySign}
            onChange={(currencySign) => onChange({ currencySign })}
          />
        </div>
      )}

      {/* поворот елемента — лише без автовирівнювання (у потоці елементи завжди прямо) */}
      {!flow && el.type !== 'line' && el.type !== 'box' && (
        <Segmented
          label="Поворот"
          showLabel
          options={ELEMENT_ROTATIONS.map((rotate) => ({ value: rotate, label: `${rotate}°` }))}
          value={el.rotate}
          onChange={(rotate) => {
            // рамка повертається разом із вмістом: 0/180 ↔ 90/270 — міняємо ширину й висоту місцями
            if ((rotate % 180 === 0) === (el.rotate % 180 === 0)) return onChange({ rotate })
            const w = Math.min(el.h, template.width)
            const h = Math.min(el.w, template.height)
            onChange({
              rotate,
              w,
              h,
              x: Math.max(0, Math.min(el.x, template.width - w)),
              y: Math.max(0, Math.min(el.y, template.height - h)),
            })
          }}
        />
      )}

      {!flow ? (
        <div className="grid grid-cols-2 gap-4">
          {num('x', 'Зліва', 'мм', { min: 0, max: template.width - el.w })}
          {num('y', 'Зверху', 'мм', { min: 0, max: template.height - el.h })}
          {num('w', 'Ширина', 'мм', { min: minSize, max: template.width })}
          {num('h', 'Висота', 'мм', { min: minSize, max: template.height })}
        </div>
      ) : (
        hasFlowHeight(el) &&
        num('h', el.type === 'line' ? 'Товщина' : 'Висота', 'мм', { min: minSize, max: template.height })
      )}

      {el.type === 'text' && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-text`}>Текст</Label>
          <Input
            id={`${id}-text`}
            value={el.text}
            onChange={(event) => onChange({ text: event.target.value }, `text-${el.id}`)}
            maxLength={120}
            autoComplete="off"
            className="h-10"
          />
        </div>
      )}

      {PREFIX_TYPES.includes(el.type) && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-prefix`}>Підпис перед значенням</Label>
          <Input
            id={`${id}-prefix`}
            value={el.prefix}
            onChange={(event) => onChange({ prefix: event.target.value }, `prefix-${el.id}`)}
            maxLength={20}
            autoComplete="off"
            className="h-10"
          />
        </div>
      )}

      {el.type === 'barcode' && (
        <>
          {/* завжди EAN-13: код товару 482… — як є, інакше внутрішній 2… (сканер програми його знаходить) */}
          {/* ширина модуля: авто — найширша, що влазить; на принтері — завжди ціле число точок */}
          <Segmented label="Ширина смуги" showLabel options={BAR_WIDTHS} value={el.barWidth} onChange={(barWidth) => onChange({ barWidth })} />
          {/* блідий термодрук: смуги ширші на 1–2 точки принтера (видно лише на друку) */}
          <Segmented label="Щільність смуг" showLabel options={BAR_GAINS} value={el.barGain} onChange={(barGain) => onChange({ barGain })} />
          <SwitchField
            id={`${id}-digits`}
            label="Цифри під штрихкодом"
            checked={el.digits}
            onChange={(digits) => onChange({ digits })}
          />
        </>
      )}

      {el.type === 'box' && num('thickness', 'Товщина лінії', 'мм', { min: 0.1, max: 3 })}
    </>
  )
}

/* ---------- поля ---------- */

/** Число з одиницею праворуч (спільний блок поля). Неправильне — червона рамка й «Від … до …». */
export function NumberInput({ id, label, unit, value, min, max, onChange }) {
  const [text, setText] = useState(fmt(value))
  const [focused, setFocused] = useState(false)
  const shown = focused ? text : fmt(value)
  const parsed = toNumber(shown)
  const invalid = focused && (shown.trim() === '' || !Number.isFinite(parsed) || parsed < min || parsed > max)

  useEffect(() => {
    if (!focused) setText(fmt(value))
  }, [value, focused])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id} className={cn(invalid && 'text-destructive')}>
        {label}
      </Label>
      <AddonField>
        <AddonInput
          id={id}
          value={shown}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onFocus={() => {
            setText(fmt(value))
            setFocused(true)
          }}
          onBlur={() => setFocused(false)}
          onChange={(event) => {
            setText(event.target.value)
            const next = toNumber(event.target.value)
            if (event.target.value.trim() !== '' && Number.isFinite(next) && next >= min && next <= max) onChange(next)
          }}
        />
        <AddonText>{unit}</AddonText>
      </AddonField>
      {invalid && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          Від {fmt(min)} до {fmt(Math.max(min, max))}
        </p>
      )}
    </div>
  )
}

export function ChoiceField({ id, label, value, options, onChange }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Перемикач → підпис, 8px; рядок 40px (натискається весь). */
export function SwitchField({ id, label, checked, onChange }) {
  return (
    <label htmlFor={id} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      {label}
    </label>
  )
}

