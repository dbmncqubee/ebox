import { useEffect, useId, useRef, useState } from 'react'
import {
  Bold,
  ChevronDown,
  ChevronUp,
  FileText,
  Gift,
  ImageIcon,
  ListOrdered,
  Loader2,
  Lock,
  Minus,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
  Sigma,
  Store,
  Trash2,
  Type,
  Upload,
  UserRound,
  Wallet,
  X,
} from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FontPicker } from '@/components/font-picker'
import { Segmented } from '@/components/segmented'
import { NumberInput, PANEL_HEADING, TEXT_ALIGNS, Tool, ToolGroup } from '@/components/networks/label-designer'
import { SliderField, SwitchLine, ToggleStrip } from '@/components/designer-controls'
import { ReceiptPaper } from '@/components/store/receipt-dialog'
import { receiptPlace, unitOfStore } from '@/lib/prro'
import {
  ADDABLE,
  addBlock,
  BLOCK_TYPES,
  DEFAULT_RECEIPT_LAYOUT,
  defaultBlocks,
  LOGO_WIDTHS,
  moveBlock,
  normalizeReceiptLayout,
  PAPER_WIDTHS,
  prepareLogo,
  RECEIPT_LIMITS,
  receiptLayoutOf,
  SEPARATORS,
  TEXT_SIZES,
  updateReceiptLayout,
} from '@/lib/receipt-layout'
import { Block } from '@/components/list-box'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

const ICONS = {
  logo: ImageIcon,
  storeName: Store,
  seller: FileText,
  cashier: UserRound,
  lines: ListOrdered,
  total: Sigma,
  payment: Wallet,
  bonuses: Gift,
  text: Type,
  separator: Minus,
  fiscal: QrCode,
}

const mm = (value) => String(value).replace('.', ',')

/** Зразок чека: реквізити мережі, а де їх ще немає (каси не синхронізовано) — назви полів. */
function samplePlace(network, layout) {
  const store = network.stores[0]
  const unit = store ? unitOfStore(network, store.id) : null
  const registrar = unit?.registrars?.[0]
  const place = receiptPlace(network, store?.id, registrar?.id)
  return {
    ...place,
    subject: place.subject || 'Найменування продавця',
    unitName: place.unitName || 'Назва господарської одиниці',
    address: place.address || 'Адреса',
    taxLine: place.taxLine || 'ІД ··········',
    fiscalNumber: place.fiscalNumber || '··········',
    registrarName: place.registrarName || 'Каса 1',
    storeName: place.storeName || 'Назва магазину',
    layout,
  }
}

function sampleDoc(kind, now) {
  const receipt = {
    id: 'sample',
    type: 'sale',
    mode: 'production',
    number: '1',
    fiscalNumber: '··········',
    createdAt: now,
    cashierName: 'Касир',
    total: 115.8,
    payments: { method: 'cash', cash: 115.8, card: 0, received: 200, change: 84.2 },
    // зразок покупця — щоб було видно блок «Бонуси покупця»
    customer: { id: 'sample', name: 'Ім’я Прізвище', phone: '0000000000' },
    bonus: { accrued: 2.9, balance: 56.1 },
    lines: [
      { name: 'Молоко пастеризоване 2,5% 900 г', sku: 'A-001', code: '4820000000011', unit: 'pcs', quantity: 2, price: 45.65 },
      { name: 'Хліб житній', sku: 'B-17', code: '', unit: 'pcs', quantity: 1, price: 24.5 },
    ],
  }
  if (kind === 'z') {
    return {
      kind: 'z',
      shift: { id: 'sample', number: 1, mode: 'production', openedAt: now, closedAt: now, cashierName: 'Касир', receipts: [receipt] },
    }
  }
  return { kind: 'receipt', receipt }
}

/**
 * Конструктор чека — вікно майже на весь екран, розкладка як у конструкторі етикеток (рішення власника 2026-11-21:
 * обидва конструктори — одна продумана програма):
 *   ліворуч (320px) — «Блоки» в порядку друку: рядки 36px (значок → назва … ↑ ↓ → ✕ або замок обов’язкового реквізиту),
 *     «Фіскальні дані» завжди останні; під списком «Додати блок»;
 *   по центру — панель інструментів («Чек / Z-звіт») і чек як надрукований на тлі з крапок (прокручується сам);
 *     натиснули блок на чеку — він вибраний; натиснули тло — вибір знято;
 *   праворуч (336px) — налаштування вибраного блока, а без вибору — «Папір», «Шрифт», «Логотип».
 * Знизу: «Як за замовчуванням» ліворуч, «Зберегти» праворуч. До lg — чек зверху, далі блоки й налаштування.
 */
export function ReceiptDesigner({ network, open, onOpenChange }) {
  const [layout, setLayout] = useState(() => receiptLayoutOf(network))
  // з чим порівнюємо: змін немає — «Зберегти» недоступна (як скрізь у програмі)
  const [base, setBase] = useState(layout)
  const dirty = JSON.stringify(layout) !== JSON.stringify(base)
  const [selectedId, setSelectedId] = useState(null)
  const [preview, setPreview] = useState('sale')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // час зразка — один на відкриття (інакше чек перемальовується з новим часом)
  const [now, setNow] = useState(() => new Date().toISOString())
  const listRef = useRef(null)

  // кожне відкриття — збережений шаблон
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      const fresh = receiptLayoutOf(network)
      setLayout(fresh)
      setBase(fresh)
      setSelectedId(null)
      setPreview('sale')
      setError('')
      setNow(new Date().toISOString())
    }
  }

  // вибрали блок на чеку — його рядок у списку видно
  useEffect(() => {
    if (!selectedId) return
    listRef.current?.querySelector(`[data-row="${selectedId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedId])

  const change = (patch) => setLayout((current) => normalizeReceiptLayout({ ...current, ...patch }))
  const setBlocks = (blocks) => change({ blocks })
  const updateBlock = (id, patch) => setBlocks(layout.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)))
  const removeBlock = (id) => {
    setBlocks(layout.blocks.filter((b) => b.id !== id))
    if (selectedId === id) setSelectedId(null)
  }
  const selected = layout.blocks.find((b) => b.id === selectedId) ?? null

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await updateReceiptLayout(network.id, layout)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти шаблон чека. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent
        className="sm:max-w-[min(80rem,calc(100vw-2rem))] lg:h-[calc(100dvh-2rem)]"
        bodyClassName="p-0 gap-0 lg:overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>Конструктор чека</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[20rem_minmax(0,1fr)_21rem]">
          {/* Чек (на телефоні — першим): панель інструментів → чек на тлі з крапок */}
          <div className="order-1 flex min-w-0 flex-col max-lg:border-b lg:order-2 lg:min-h-0">
            <div role="toolbar" aria-label="Інструменти" className="flex shrink-0 flex-wrap items-center gap-3 p-3">
              <Segmented
                label="Зразок"
                stretch={false}
                options={[
                  { value: 'sale', label: 'Чек', icon: ReceiptText },
                  { value: 'z', label: 'Z-звіт', icon: FileText },
                ]}
                value={preview}
                onChange={setPreview}
              />
              <span className="ml-auto text-sm text-muted-foreground tabular-nums">Стрічка {mm(layout.width)} мм</span>
            </div>
            <div
              className="min-w-0 overflow-y-auto p-6 max-lg:max-h-96 lg:min-h-0 lg:flex-1"
              style={{ backgroundImage: 'radial-gradient(var(--color-border) 1px, transparent 1px)', backgroundSize: '16px 16px' }}
              onPointerDown={(event) => {
                if (!event.target.closest('[data-block]')) setSelectedId(null)
              }}
            >
              <ReceiptPaper
                plain
                doc={sampleDoc(preview, now)}
                place={samplePlace(network, layout)}
                selected={preview === 'sale' ? selectedId : null}
                onPick={(id) => {
                  if (preview !== 'sale') return // у Z-звіті свої блоки
                  if (layout.blocks.some((b) => b.id === id)) setSelectedId(id)
                }}
              />
            </div>
          </div>

          {/* Блоки */}
          <section
            aria-labelledby="receipt-blocks"
            className="order-2 flex flex-col gap-3 p-3 max-lg:border-b lg:order-1 lg:min-h-0 lg:border-r"
          >
            <h3 id="receipt-blocks" className={cn(PANEL_HEADING, 'shrink-0')}>
              Блоки
            </h3>
            <BlockList
              ref={listRef}
              layout={layout}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId((current) => (current === id ? null : id))}
              onMove={(id, step) => setBlocks(moveBlock(layout.blocks, id, step))}
              onRemove={removeBlock}
            />
            <AddBlockButton
              layout={layout}
              onAdd={(type) => {
                const blocks = addBlock(layout.blocks, type)
                setBlocks(blocks)
                const added = blocks.find((b) => !layout.blocks.some((old) => old.id === b.id))
                if (added) setSelectedId(added.id)
              }}
            />
          </section>

          {/* Налаштування: вибраного блока або паперу */}
          <div className="order-3 flex flex-col gap-3 p-3 lg:min-h-0 lg:overflow-y-auto lg:border-l">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {selected ? (
              <BlockPanel
                key={selected.id}
                block={selected}
                onChange={(patch) => updateBlock(selected.id, patch)}
                onRemove={() => removeBlock(selected.id)}
              />
            ) : (
              <PaperPanel layout={layout} onChange={change} />
            )}
          </div>
        </div>

        <DialogFooter split>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLayout(normalizeReceiptLayout({ ...DEFAULT_RECEIPT_LAYOUT, blocks: defaultBlocks() }))
              setSelectedId(null)
            }}
          >
            <RotateCcw aria-hidden="true" />
            Як за замовчуванням
          </Button>
          <Button type="button" className="max-sm:flex-1" disabled={busy || !dirty} onClick={save}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ---------- «Блоки» ---------- */

/**
 * Список блоків у порядку друку (як «Елементи» в конструкторі етикеток): рядок 36px — значок → назва (вибраний підсвічено)
 * → 12px → ↑ ↓ ✕ «Прибрати» (або замок обов’язкового реквізиту) групою через 4px. З lg прокручується лише список.
 */
function BlockList({ ref, layout, selectedId, onSelect, onMove, onRemove }) {
  const blocks = layout.blocks
  const lastMovable = blocks.findIndex((b) => BLOCK_TYPES[b.type].last) - 1
  return (
    // поля 4px — для рамки фокуса
    <ul ref={ref} className="-m-1 flex flex-col gap-3 p-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
      {blocks.map((block, index) => {
        const spec = BLOCK_TYPES[block.type]
        const Icon = ICONS[block.type]
        const active = block.id === selectedId
        return (
          <li key={block.id} data-row={block.id} className="flex items-center gap-3">
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(block.id)}
              className={cn(
                'flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md px-3 text-left text-sm outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                active && 'bg-accent font-medium text-accent-foreground'
              )}
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate" title={blockTitle(block)}>{blockTitle(block)}</span>
            </button>
            <ToolGroup>
            {!spec.last && (
              <>
                <Tool label={`Вище: ${spec.label}`} icon={ChevronUp} disabled={index === 0} onClick={() => onMove(block.id, -1)} />
                <Tool label={`Нижче: ${spec.label}`} icon={ChevronDown} disabled={index >= lastMovable} onClick={() => onMove(block.id, 1)} />
              </>
            )}
            {spec.required ? (
              <Hint label="Обов’язковий реквізит — прибрати не можна">
                <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">
                  <Lock className="size-4" aria-label="Обов’язковий реквізит" />
                </span>
              </Hint>
            ) : (
              <Tool label={`Прибрати: ${spec.label}`} icon={X} onClick={() => onRemove(block.id)} />
            )}
            </ToolGroup>
          </li>
        )
      })}
    </ul>
  )
}

/** «Додати блок» під списком — меню (назва магазину, текст, лінія, логотип; що вже є одне — не пропонуємо). */
function AddBlockButton({ layout, onAdd }) {
  const blocks = layout.blocks
  const addable = ADDABLE.filter((type) => {
    if (type === 'logo') return layout.logo && !blocks.some((b) => b.type === 'logo')
    return !(BLOCK_TYPES[type].single && blocks.some((b) => b.type === type))
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" disabled={addable.length === 0} className="shrink-0 self-start">
          <Plus aria-hidden="true" />
          Додати блок
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {addable.map((type) => {
          const Icon = ICONS[type]
          return (
            <DropdownMenuItem key={type} onSelect={() => onAdd(type)}>
              <Icon aria-hidden="true" />
              {BLOCK_TYPES[type].label}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Права панель вибраного блока (як «Властивості» елемента етикетки): назва → «Прибрати» (якщо не обов’язковий);
 * налаштування блока в панелі; немає налаштувань — так і пишемо.
 */
function BlockPanel({ block, onChange, onRemove }) {
  const spec = BLOCK_TYPES[block.type]
  return (
    <>
      <div className="flex min-h-9 items-center gap-3">
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold">{spec.label}</h3>
        {!spec.required && (
          <Hint label="Прибрати з чека">
            <Button type="button" variant="danger" size="icon" aria-label={`Прибрати: ${spec.label}`} onClick={onRemove}>
              <Trash2 aria-hidden="true" />
            </Button>
          </Hint>
        )}
      </div>
      {spec.settings ? (
        <Block as="div">
          <BlockSettings block={block} onChange={onChange} />
        </Block>
      ) : (
        <p className="text-sm text-muted-foreground">
          {spec.required ? 'Обов’язковий реквізит чека: друкується завжди, налаштувань немає.' : 'У цього блока немає налаштувань.'}
        </p>
      )}
    </>
  )
}

/** Назва блока в списку: для тексту — початок самого тексту. */
function blockTitle(block) {
  if (block.type === 'text' && block.text.trim()) {
    const first = block.text.trim().split('\n')[0]
    return `Текст: ${first.length > 24 ? `${first.slice(0, 24)}…` : first}`
  }
  return BLOCK_TYPES[block.type].label
}

/** Налаштування блока (права панель), як у налаштуваннях програми; усе через 12px, підпис → поле 8px. */
function BlockSettings({ block, onChange }) {
  const id = useId()
  switch (block.type) {
    case 'logo':
      return (
        <Segmented
          label="Ширина логотипа"
          options={LOGO_WIDTHS.map((w) => ({ value: w, label: `${w}%` }))}
          value={block.width}
          onChange={(width) => onChange({ width })}
          stretch
          showLabel
        />
      )
    case 'storeName':
    case 'text':
      return (
        <>
          {block.type === 'text' ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-text`}>Текст</Label>
              <textarea
                id={`${id}-text`}
                rows={3}
                maxLength={RECEIPT_LIMITS.text}
                value={block.text}
                onChange={(event) => onChange({ text: event.target.value })}
                placeholder="Наприклад: Дякуємо за покупку!"
                className="bg-gs-field hover:bg-gs-field-hover focus-visible:bg-gs-field-hover min-h-16 w-full min-w-0 resize-y rounded-md px-3 py-2 text-base transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue md:text-sm"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-text`}>Назва</Label>
              <Input
                id={`${id}-text`}
                value={block.text}
                maxLength={80}
                onChange={(event) => onChange({ text: event.target.value })}
                placeholder="Як у магазину"
                className="h-10"
              />
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-size`}>Розмір</Label>
            <Select value={block.size} onValueChange={(size) => onChange({ size })}>
              <SelectTrigger id={`${id}-size`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEXT_SIZES.map((size) => (
                  <SelectItem key={size.value} value={size.value}>
                    {size.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
            <Segmented label="Вирівнювання" showLabel iconOnly options={TEXT_ALIGNS} value={block.align} onChange={(align) => onChange({ align })} />
            <ToggleStrip
              label="Стиль"
              stretch={false}
              items={[{ key: 'bold', label: 'Жирний', icon: Bold, pressed: Boolean(block.bold), onClick: () => onChange({ bold: !block.bold }) }]}
            />
          </div>
        </>
      )
    case 'seller':
      return (
        <Segmented label="Вирівнювання" showLabel iconOnly options={TEXT_ALIGNS} value={block.align} onChange={(align) => onChange({ align })} />
      )
    case 'lines':
      return (
        <div className="flex flex-col gap-3">
          <SwitchLine id={`${id}-sku`} label="Артикул" checked={block.showSku} onChange={(showSku) => onChange({ showSku })} />
          <SwitchLine id={`${id}-code`} label="Штрихкод" checked={block.showCode} onChange={(showCode) => onChange({ showCode })} />
          <SwitchLine id={`${id}-bold`} label="Назва жирним" checked={block.boldName} onChange={(boldName) => onChange({ boldName })} />
        </div>
      )
    case 'total':
      return <SwitchLine id={`${id}-big`} label="СУМА великим шрифтом" checked={block.big} onChange={(big) => onChange({ big })} />
    default:
      return null
  }
}

/* ---------- папір, шрифт, логотип ---------- */

/**
 * Права панель без вибраного блока — розділи через 12px (назва → панель, без ліній):
 *   Папір — ширина стрічки (58 мм · 80 мм · Своя → поле «мм»), лінія-роздільник, відступ знизу;
 *   Шрифт — шрифт (вікно «Шрифт» — увесь каталог Google Fonts), розмір (px), поля збоку (мм);
 *   Логотип — мініатюра → «Завантажити логотип» / «Замінити» → кошик.
 */
function PaperPanel({ layout, onChange }) {
  const id = useId()
  const custom = !PAPER_WIDTHS.includes(layout.width)
  const [customOpen, setCustomOpen] = useState(custom)
  return (
    <>
      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>Папір</h3>
        <Block as="div">
          <Segmented
            label="Ширина стрічки"
            showLabel
            options={[
              ...PAPER_WIDTHS.map((w) => ({ value: String(w), label: `${w} мм` })),
              { value: 'custom', label: 'Своя' },
            ]}
            value={custom || customOpen ? 'custom' : String(layout.width)}
            onChange={(value) => {
              if (value === 'custom') setCustomOpen(true)
              else {
                setCustomOpen(false)
                onChange({ width: Number(value) })
              }
            }}
          />
          {(custom || customOpen) && (
            <NumberInput id={`${id}-width`} label="Своя ширина" unit="мм" value={layout.width} {...RECEIPT_LIMITS.width} onChange={(width) => onChange({ width })} />
          )}
          <Segmented label="Лінія-роздільник" showLabel options={SEPARATORS} value={layout.separator} onChange={(separator) => onChange({ separator })} />
          <SliderField id={`${id}-feed`} label="Відступ знизу, мм" value={layout.feed} {...RECEIPT_LIMITS.feed} onChange={(feed) => onChange({ feed })} />
        </Block>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>Шрифт</h3>
        <Block as="div">
          <FontPicker
            id={`${id}-font`}
            value={{ family: layout.font, weights: layout.fontWeights }}
            onChange={(font) => onChange({ font: font.family, fontWeights: font.weights })}
          />
          <SliderField id={`${id}-size`} label="Розмір шрифту, px" value={layout.fontSize} {...RECEIPT_LIMITS.fontSize} onChange={(fontSize) => onChange({ fontSize })} />
          <SliderField id={`${id}-margin`} label="Поля збоку, мм" value={layout.margin} {...RECEIPT_LIMITS.margin} onChange={(margin) => onChange({ margin })} />
        </Block>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>Логотип</h3>
        <Block as="div">
          <LogoField layout={layout} onChange={onChange} />
        </Block>
      </section>
    </>
  )
}

/**
 * Логотип: мініатюра 40px (біле тло) → «Завантажити логотип» / «Замінити» → кошик (40px).
 * Завантажили — зображення стає чорно-білим, а блок «Логотип» додається на верх чека.
 */
function LogoField({ layout, onChange }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pick = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const logo = await prepareLogo(file)
      const hasBlock = layout.blocks.some((b) => b.type === 'logo')
      onChange({ logo, blocks: hasBlock ? layout.blocks : addBlock(layout.blocks, 'logo') })
    } catch (err) {
      setError(err?.message || 'Не вдалося завантажити зображення.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="sr-only"
        tabIndex={-1}
        aria-label="Файл логотипа"
        onChange={pick}
      />
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-white shadow-gs-border text-gs-700">
          {layout.logo ? (
            <img src={layout.logo} alt="Логотип" className="max-h-8 max-w-8 object-contain" />
          ) : (
            <ImageIcon className="size-4" aria-hidden="true" />
          )}
        </div>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
          {layout.logo ? 'Замінити' : 'Завантажити логотип'}
        </Button>
        {layout.logo && (
          <Tool label="Видалити логотип" icon={Trash2} onClick={() => onChange({ logo: null, blocks: layout.blocks.filter((b) => b.type !== 'logo') })} />
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
