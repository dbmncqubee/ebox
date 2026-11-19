import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  FileText,
  Gift,
  ImageIcon,
  ListOrdered,
  Loader2,
  Lock,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
  Ruler,
  Save,
  Sigma,
  Store,
  Trash2,
  Type,
  Upload,
  UserRound,
  Wallet,
  X,
  Rows3,
} from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { FontPicker } from '@/components/font-picker'
import { Segmented } from '@/components/segmented'
import { ChoiceField, NumberInput, SwitchField } from '@/components/networks/label-designer'
import { ReceiptPaper } from '@/components/store/receipt-dialog'
import { receiptPlace, unitOfStore } from '@/lib/prro'
import {
  ADDABLE,
  addBlock,
  ALIGNS,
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
 * Конструктор чека — вікно майже на весь екран.
 * Шапка: «Конструктор чека» → «Стрічка N мм» (сірим під назвою).
 * З lg два стовпці: ліворуч (544px) перемикач «Блоки / Папір і шрифт» (закріплений) і вміст, що
 * прокручується; праворуч — чек як надрукований на тлі з крапок (прокручується сам; над ним
 * «Чек / Z-звіт»). До lg — чек зверху (до 384px), під ним перемикач і вміст.
 * «Блоки»: картки в порядку друку — іконка → назва → ⌄ (налаштування розгортаються в картці) …
 * ↑ ↓ → ✕ (прибрати) або замок (обов’язковий реквізит); «Фіскальні дані» завжди останні.
 * Під списком «Додати блок» (назва магазину, текст, лінія, логотип). Натиснули блок на чеку —
 * відкривається його картка. «Папір і шрифт»: ширина стрічки (58 / 80 / своя), лінія-роздільник,
 * шрифт, розмір шрифту (px) і поля збоку (мм), відступ знизу, логотип.
 * Знизу: «Стандартний чек» ліворуч, «Зберегти» праворуч.
 */
export function ReceiptDesigner({ network, open, onOpenChange }) {
  const [layout, setLayout] = useState(() => receiptLayoutOf(network))
  const [tab, setTab] = useState('blocks')
  const [openId, setOpenId] = useState(null)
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
      setLayout(receiptLayoutOf(network))
      setTab('blocks')
      setOpenId(null)
      setPreview('sale')
      setError('')
      setNow(new Date().toISOString())
    }
  }

  // натиснули блок на чеку — його картка розгорнута й видна
  useEffect(() => {
    if (!openId || tab !== 'blocks') return
    listRef.current?.querySelector(`[data-card="${openId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [openId, tab])

  const change = (patch) => setLayout((current) => normalizeReceiptLayout({ ...current, ...patch }))
  const setBlocks = (blocks) => change({ blocks })
  const updateBlock = (id, patch) => setBlocks(layout.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)))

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
          <DialogDescription>Стрічка {mm(layout.width)} мм</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[34rem_minmax(0,1fr)]">
          {/* Чек (на телефоні — першим): тло з крапок, над чеком «Чек / Z-звіт» */}
          <div
            className="order-1 flex min-w-0 flex-col gap-4 overflow-y-auto p-4 max-lg:max-h-96 max-lg:border-b lg:order-2 lg:min-h-0 lg:border-l"
            style={{ backgroundImage: 'radial-gradient(var(--color-border) 1px, transparent 1px)', backgroundSize: '16px 16px' }}
          >
            <div className="flex justify-center">
              <Segments
                label="Зразок"
                options={[
                  { value: 'sale', label: 'Чек' },
                  { value: 'z', label: 'Z-звіт' },
                ]}
                value={preview}
                onChange={setPreview}
              />
            </div>
            <ReceiptPaper
              plain
              doc={sampleDoc(preview, now)}
              place={samplePlace(network, layout)}
              selected={preview === 'sale' ? openId : null}
              onPick={(id) => {
                if (id === 'seller' || id === 'fiscal') return // блоки Z-звіту
                setTab('blocks')
                setOpenId(id)
              }}
            />
          </div>

          {/* Ліва панель: перемикач закріплений, вміст прокручується */}
          <div className="order-2 flex min-w-0 flex-col lg:order-1 lg:min-h-0">
            <div className="shrink-0 p-4 pb-0">
              <Segments
                label="Розділ конструктора"
                options={[
                  { value: 'blocks', label: 'Блоки', icon: Rows3 },
                  { value: 'paper', label: 'Папір і шрифт', icon: FileText },
                ]}
                value={tab}
                onChange={setTab}
                stretch
              />
            </div>
            <div ref={listRef} className="flex flex-col gap-4 p-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {tab === 'blocks' ? (
                <BlocksTab
                  layout={layout}
                  openId={openId}
                  onToggle={(id) => setOpenId((current) => (current === id ? null : id))}
                  onMove={(id, step) => setBlocks(moveBlock(layout.blocks, id, step))}
                  onRemove={(id) => {
                    setBlocks(layout.blocks.filter((b) => b.id !== id))
                    if (openId === id) setOpenId(null)
                  }}
                  onAdd={(type) => {
                    const blocks = addBlock(layout.blocks, type)
                    setBlocks(blocks)
                    const added = blocks.find((b) => !layout.blocks.some((old) => old.id === b.id))
                    if (added && BLOCK_TYPES[type].settings) setOpenId(added.id)
                  }}
                  onUpdate={updateBlock}
                />
              ) : (
                <PaperTab layout={layout} onChange={change} />
              )}
            </div>
          </div>
        </div>

        <DialogFooter split>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLayout(normalizeReceiptLayout({ ...DEFAULT_RECEIPT_LAYOUT, blocks: defaultBlocks() }))
              setOpenId(null)
            }}
          >
            <RotateCcw aria-hidden="true" />
            Стандартний чек
          </Button>
          <Button type="button" className="max-sm:flex-1" disabled={busy} onClick={save}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ---------- «Блоки» ---------- */

/**
 * Картки блоків через 8px. Картка: рядок 56px (по боках 16px, праворуч 8px): іконка → назва
 * (і ⌄, якщо є налаштування) … ↑ ↓ ✕ / замок (40px через 4px). Розгорнута — під лінією
 * налаштування (16px). Відкрита картка підсвічена рамкою.
 */
function BlocksTab({ layout, openId, onToggle, onMove, onRemove, onAdd, onUpdate }) {
  const blocks = layout.blocks
  const lastMovable = blocks.findIndex((b) => BLOCK_TYPES[b.type].last) - 1
  const addable = ADDABLE.filter((type) => {
    if (type === 'logo') return layout.logo && !blocks.some((b) => b.type === 'logo')
    return !(BLOCK_TYPES[type].single && blocks.some((b) => b.type === type))
  })
  return (
    <>
      <ul className="flex flex-col gap-2">
        {blocks.map((block, index) => {
          const spec = BLOCK_TYPES[block.type]
          const Icon = ICONS[block.type]
          const expanded = openId === block.id && spec.settings
          return (
            <li
              key={block.id}
              data-card={block.id}
              className={cn('surface rounded-2xl transition-colors', openId === block.id && 'border-ring ring-[3px] ring-ring/20')}
            >
              <div className="flex min-h-14 items-center gap-1 py-2 pr-2 pl-4">
                <button
                  type="button"
                  aria-expanded={spec.settings ? Boolean(expanded) : undefined}
                  onClick={() => onToggle(block.id)}
                  className="-my-2 flex min-h-14 min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium outline-none focus-visible:underline"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 break-words">{blockTitle(block)}</span>
                  {spec.settings && (
                    <ChevronDown
                      className={cn('size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')}
                      aria-hidden="true"
                    />
                  )}
                </button>
                {!spec.last && (
                  <>
                    <IconButton label={`Вище: ${spec.label}`} icon={ArrowUp} disabled={index === 0} onClick={() => onMove(block.id, -1)} />
                    <IconButton label={`Нижче: ${spec.label}`} icon={ArrowDown} disabled={index >= lastMovable} onClick={() => onMove(block.id, 1)} />
                  </>
                )}
                {spec.required ? (
                  <Hint label="Обов’язковий реквізит">
                    <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">
                      <Lock className="size-4" aria-label="Обов’язковий реквізит" />
                    </span>
                  </Hint>
                ) : (
                  <IconButton label={`Прибрати: ${spec.label}`} icon={X} onClick={() => onRemove(block.id)} />
                )}
              </div>
              {expanded && (
                <div className="flex flex-col gap-4 border-t p-4">
                  <BlockSettings block={block} onChange={(patch) => onUpdate(block.id, patch)} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" disabled={addable.length === 0} className="self-start">
            <Plus aria-hidden="true" />
            Додати блок
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52">
          {addable.map((type) => {
            const Icon = ICONS[type]
            return (
              <DropdownMenuItem key={type} className="min-h-10" onSelect={() => onAdd(type)}>
                <Icon aria-hidden="true" />
                {BLOCK_TYPES[type].label}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** Назва картки: для тексту — початок самого тексту. */
function blockTitle(block) {
  if (block.type === 'text' && block.text.trim()) {
    const first = block.text.trim().split('\n')[0]
    return `Текст: ${first.length > 32 ? `${first.slice(0, 32)}…` : first}`
  }
  return BLOCK_TYPES[block.type].label
}

/** Налаштування блока в розгорнутій картці; поля через 16px. */
function BlockSettings({ block, onChange }) {
  const id = useId()
  switch (block.type) {
    case 'logo':
      return (
        <Segments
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
                className="bg-control min-h-20 w-full min-w-0 resize-y rounded-lg px-3 py-2 text-base transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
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
          <div className="grid gap-4 sm:grid-cols-2">
            <ChoiceField
              id={`${id}-size`}
              label="Розмір"
              value={block.size}
              options={TEXT_SIZES}
              onChange={(size) => onChange({ size })}
            />
            <ChoiceField
              id={`${id}-align`}
              label="Вирівнювання"
              value={block.align}
              options={ALIGNS}
              onChange={(align) => onChange({ align })}
            />
          </div>
          <SwitchField id={`${id}-bold`} label="Жирний" checked={block.bold} onChange={(bold) => onChange({ bold })} />
        </>
      )
    case 'seller':
      return (
        <Segments
          label="Вирівнювання"
          options={ALIGNS}
          value={block.align}
          onChange={(align) => onChange({ align })}
          stretch
          showLabel
        />
      )
    case 'lines':
      return (
        <div className="flex flex-col">
          <SwitchField id={`${id}-sku`} label="Артикул" checked={block.showSku} onChange={(showSku) => onChange({ showSku })} />
          <SwitchField id={`${id}-code`} label="Код товару" checked={block.showCode} onChange={(showCode) => onChange({ showCode })} />
          <SwitchField id={`${id}-bold`} label="Назва жирним" checked={block.boldName} onChange={(boldName) => onChange({ boldName })} />
        </div>
      )
    case 'total':
      return <SwitchField id={`${id}-big`} label="СУМА великим шрифтом" checked={block.big} onChange={(big) => onChange({ big })} />
    default:
      return null
  }
}

/* ---------- «Папір і шрифт» ---------- */

/**
 * Розділи через 16px: ширина стрічки (58 мм · 80 мм · Своя → поле «мм») → лінія-роздільник →
 * шрифт (вікно «Шрифт» — увесь каталог Google Fonts) → розмір шрифту (px) | поля збоку
 * (мм) — повзунки зі значенням праворуч, з sm у два стовпці → відступ знизу (мм) → логотип.
 */
function PaperTab({ layout, onChange }) {
  const id = useId()
  const custom = !PAPER_WIDTHS.includes(layout.width)
  const [customOpen, setCustomOpen] = useState(custom)
  return (
    <>
      <div className="flex flex-col gap-4">
        <Segments
          label="Ширина стрічки"
          options={[
            ...PAPER_WIDTHS.map((w) => ({ value: String(w), label: `${w} мм` })),
            { value: 'custom', label: 'Своя', icon: Ruler },
          ]}
          value={custom || customOpen ? 'custom' : String(layout.width)}
          onChange={(value) => {
            if (value === 'custom') setCustomOpen(true)
            else {
              setCustomOpen(false)
              onChange({ width: Number(value) })
            }
          }}
          showLabel
        />
        {(custom || customOpen) && (
          <div className="sm:max-w-60">
            <NumberInput
              id={`${id}-width`}
              label="Своя ширина"
              unit="мм"
              value={layout.width}
              {...RECEIPT_LIMITS.width}
              onChange={(width) => onChange({ width })}
            />
          </div>
        )}
      </div>

      <Segments
        label="Лінія-роздільник"
        options={SEPARATORS}
        value={layout.separator}
        onChange={(separator) => onChange({ separator })}
        stretch
        showLabel
      />

      {/* увесь каталог Google Fonts — у вікні «Шрифт» */}
      <FontPicker
        id={`${id}-font`}
        value={{ family: layout.font, weights: layout.fontWeights }}
        onChange={(font) => onChange({ font: font.family, fontWeights: font.weights })}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Slider
          id={`${id}-size`}
          label="Розмір шрифту, px"
          value={layout.fontSize}
          {...RECEIPT_LIMITS.fontSize}
          onChange={(fontSize) => onChange({ fontSize })}
        />
        <Slider
          id={`${id}-margin`}
          label="Поля збоку, мм"
          value={layout.margin}
          {...RECEIPT_LIMITS.margin}
          onChange={(margin) => onChange({ margin })}
        />
      </div>
      <Slider
        id={`${id}-feed`}
        label="Відступ знизу, мм"
        value={layout.feed}
        {...RECEIPT_LIMITS.feed}
        onChange={(feed) => onChange({ feed })}
      />

      <LogoField layout={layout} onChange={onChange} />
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
    <div className="flex flex-col gap-2">
      <span className="text-sm leading-none font-medium">Логотип</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="sr-only"
        tabIndex={-1}
        aria-label="Файл логотипа"
        onChange={pick}
      />
      <div className="flex items-center gap-2">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white text-neutral-400">
          {layout.logo ? (
            <img src={layout.logo} alt="Логотип" className="max-h-9 max-w-9 object-contain" />
          ) : (
            <ImageIcon className="size-4" aria-hidden="true" />
          )}
        </div>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
          {layout.logo ? 'Замінити' : 'Завантажити логотип'}
        </Button>
        {layout.logo && (
          <IconButton
            label="Видалити логотип"
            icon={Trash2}
            onClick={() => onChange({ logo: null, blocks: layout.blocks.filter((b) => b.type !== 'logo') })}
          />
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

/* ---------- дрібні ---------- */

function IconButton({ label, icon: Icon, onClick, disabled = false }) {
  return (
    <Hint label={label}>
    <Button
      type="button"
      variant="secondary"
      size="icon"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="shrink-0 text-muted-foreground hover:text-foreground"
    >
      <Icon aria-hidden="true" />
    </Button>
    </Hint>
  )
}

/** Повзунок: підпис → повзунок і значення праворуч (48px), 8px. */
function Slider({ id, label, value, min, max, step, onChange }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex h-10 items-center gap-4">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="h-10 min-w-0 flex-1 cursor-pointer accent-primary"
        />
        <span className="w-10 shrink-0 text-right text-sm tabular-nums">{mm(value)}</span>
      </div>
    </div>
  )
}

/** Спільний перемикач (`Segmented`, як «Спосіб оплати» в кошику); тут за замовчуванням — за вмістом. */
function Segments({ stretch = false, ...props }) {
  return <Segmented stretch={stretch} {...props} />
}
