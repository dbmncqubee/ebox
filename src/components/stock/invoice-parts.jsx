/**
 * Частини екрана «Прихід з накладної» (власник 2026-12-12, варіант A «Список з фільтрами»): Боксік, зведення накладної,
 * рядки, вирізка рядка з фото, звірка з товаром, поля кількості й ціни, новий товар, вибір іншого товару.
 * Сторінка — pages/invoice-check-page.jsx; макет, з якого це взято, — pages/mock-photo-receipt-page.jsx.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, CircleCheck, CircleHelp, FileText, Minus, PackagePlus, Plus, Search, Trash2, TriangleAlert, Truck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { FieldRow, FormBox, IconBox } from '@/components/list-box'
import { Pill } from '@/components/pill'
import { ProductThumb } from '@/components/product-thumb'
import { QuantityStepper } from '@/components/quantity-stepper'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, parseDecimal } from '@/lib/currencies'
import { uahOf } from '@/components/money-text'
import { useRates } from '@/hooks/use-rates'
import { groupPath, groupsOf } from '@/lib/discounts-core'
import { getPageImage } from '@/lib/invoice-import'
import { similarProducts, skuKey } from '@/lib/invoice-match'
import { productMatcher } from '@/lib/product-search'
import { stockAt, UNITS } from '@/lib/products'
import { cn } from '@/lib/utils'

/* ───────────── спільне ───────────── */

export const STATUS = {
  doubt: { label: 'Перевірити', text: 'text-gs-amber-fg', icon: CircleHelp },
  new: { label: 'Новий', text: 'text-gs-accent-ink', icon: Plus },
  ok: { label: 'Знайдено', text: 'text-gs-green-fg', icon: Check },
}

const n2 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const n3 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
export const qtyText = (v) => (v == null ? '?' : n3.format(v))
export const moneyField = (v) => (v == null ? '' : n2.format(v).replace(/\s/g, ''))
export const toNumberOrNull = (text) => {
  const v = parseDecimal(text)
  return String(text ?? '').trim() === '' || !Number.isFinite(v) || v < 0 ? null : v
}
const unitShort = (product) => UNITS[product?.unit]?.short ?? 'шт'

/* Списки на сторінці — без рамки й ліній; тло наведення / вибраного — заокруглене, між рядками 12px (як у таблицях). */
export const ROW_BTN =
  'flex w-full items-center gap-3 rounded-md p-2 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue'

/** Боксік «думає» — значок програми з поглядом угору й рівним ротом (лише на екрані читання). Кольори — як у значка (app-logo.jsx, CLAUDE.md), не з палітри. */
export function ThinkingLogo({ className }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('shrink-0', className)}>
      <defs>
        <linearGradient id="inv-think" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4cc3ff" />
          <stop offset="1" stopColor="#2b63f0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#inv-think)" />
      <ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff" />
      <ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff" />
      <circle cx="12.6" cy="12.1" r="1.78" fill="#0b1a3a" />
      <circle cx="22.67" cy="12.1" r="1.78" fill="#0b1a3a" />
      <path d="M14.2 23.1L19.8 22.5" fill="none" stroke="#ffffff" strokeWidth="1.78" strokeLinecap="round" />
    </svg>
  )
}

/* ───────────── зведення накладної ───────────── */

/**
 * Постачальник, № і дата (рядки «значок · назва · стан · ›» відкривають вікно зміни), звірка суми з «Разом».
 * supplier — { name, note }; recon — { total, lines, diff, ok } (lib/invoice-match reconcile).
 */
export function DocSummary({ supplier, number, date, source, recon, onSupplier, onNumber }) {
  return (
    <ul aria-label="Накладна" className="flex flex-col gap-3">
      <li>
        <button type="button" className={ROW_BTN} onClick={onSupplier} aria-haspopup="dialog">
          <IconBox icon={Truck} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn('truncate text-sm font-medium', !supplier.name && 'text-muted-foreground')}>{supplier.name || 'Постачальник не прочитався'}</span>
            {supplier.note && <span className="text-xs text-muted-foreground">{supplier.note}</span>}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
      <li>
        <button type="button" className={ROW_BTN} onClick={onNumber} aria-haspopup="dialog">
          <IconBox icon={FileText} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn('truncate text-sm font-medium tabular-nums', !number && 'text-muted-foreground')}>
              {number ? `№ ${number}${date ? ` від ${date}` : ''}` : 'Номер не прочитався'}
            </span>
            <span className="truncate text-xs text-muted-foreground">{source}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
      {recon.total != null && (
        <li className="flex items-center gap-3 px-2 py-1.5">
          <IconBox icon={recon.ok ? CircleCheck : TriangleAlert} tone={recon.ok ? 'success' : 'warning'} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn('text-sm font-medium', !recon.ok && 'text-gs-amber-fg')}>{recon.ok ? 'Сума збігається' : 'Сума не збігається'}</span>
            <span className="text-xs text-muted-foreground tabular-nums">За накладною {formatUah(recon.total)}</span>
            {!recon.ok && <span className="text-xs text-muted-foreground tabular-nums">У рядках {formatUah(recon.lines)}</span>}
          </span>
          {!recon.ok && (
            <span className="shrink-0 text-sm font-semibold text-gs-amber-fg tabular-nums">
              {recon.diff > 0 ? '+' : '−'}
              {formatUah(Math.abs(recon.diff))}
            </span>
          )}
        </li>
      )}
    </ul>
  )
}

/* ───────────── рядки ───────────── */

/** Назва рядка: знайдений / запропонований товар, інакше — як у накладній. */
// знайдено — назва товару; під сумнівом і новий — як у накладній (з нею людина й звіряє папір)
export const lineTitle = (line, product) =>
  (line.view.status === 'ok' && product?.name) || line.view.fields?.name || line.name || product?.name || `Рядок ${line.n}`

/** Причини сумніву — коротко під назвою. */
export const firstReason = (line) => line.match.reasons.map((r) => r.text).join(' · ')

/** Рядок приходу (телефон): мініатюра, назва, «N шт × ціна», причина сумніву; праворуч сума й стан. */
export function LineItem({ line, product, onOpen }) {
  const s = STATUS[line.view.status]
  const Icon = s.icon
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn(ROW_BTN, 'items-start')}>
        <ProductThumb product={product} name={lineTitle(line, product)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{lineTitle(line, product)}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {qtyText(line.view.qty)} {unitShort(product)} × {line.view.price == null ? '?' : formatUah(line.view.price)}
          </span>
          {line.view.status === 'doubt' && <span className="line-clamp-2 text-xs text-gs-amber-fg">{firstReason(line)}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="text-sm font-semibold tabular-nums">{line.view.sum == null ? '—' : formatUah(line.view.sum)}</span>
          {line.view.status !== 'ok' && (
            <span className={cn('flex items-center gap-1 text-xs font-medium', s.text)}>
              <Icon className="size-3.5" aria-hidden="true" />
              {s.label}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

/** Стан рядка в таблиці (ПК): значок і слово. */
export function StatusText({ status }) {
  const s = STATUS[status]
  const Icon = s.icon
  return (
    <span className={cn('inline-flex items-center gap-1 text-sm font-medium', s.text)}>
      <Icon className="size-4" aria-hidden="true" />
      {s.label}
    </span>
  )
}

/* ───────────── вирізка рядка з фото ───────────── */

/**
 * Рядок з вирівняного фото: дві смуги одна під одною (ліва й права половина таблиці), у кожній — шапка стовпців і сам рядок,
 * щоб на телефоні читалось без збільшення. Фото немає (накладна з файлу) — нічого.
 */
export function RowCrop({ docId, line, wide = false }) {
  const [url, setUrl] = useState(null)
  const box = line.box
  useEffect(() => {
    if (!box) return undefined
    let alive = true
    let made = null
    getPageImage(docId, box.page).then((blob) => {
      if (!alive || !blob) return
      made = URL.createObjectURL(blob)
      setUrl(made)
    })
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [docId, box])
  if (!box) return null
  const head = line.headBox ?? box
  // ПК — одна смуга на всю ширину таблиці; телефон — дві половини
  const parts = wide ? [[box.x, box.w]] : [[box.x, box.w / 2], [box.x + box.w / 2, box.w / 2]]
  // тло — біле в обох темах: це папір накладної, не інтерфейс
  return (
    <figure className="flex flex-col gap-1 overflow-hidden rounded-md border border-gs-line bg-white" aria-label={`Рядок ${line.n} на фото`}>
      {parts.map(([x, w]) => (
        <CropStrip key={x} url={url} x={x} w={w} head={head} box={box} />
      ))}
    </figure>
  )
}

function CropStrip({ url, x, w, head, box }) {
  const ref = useRef(null)
  const h = head.h + box.h
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !url) return
    const img = new Image()
    img.onload = () => {
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, x, head.y, w, head.h, 0, 0, w, head.h)
      ctx.drawImage(img, x, box.y, w, box.h, 0, head.h, w, box.h)
    }
    img.src = url
  }, [url, x, w, head, box])
  return <canvas ref={ref} width={Math.max(1, Math.round(w))} height={Math.max(1, Math.round(h))} className="block h-auto w-full" style={{ aspectRatio: `${w} / ${h}` }} />
}

/* ───────────── звірка з товаром ───────────── */

function Verdict({ kind, children }) {
  const map = {
    ok: ['text-gs-green-fg', CircleCheck],
    bad: ['text-gs-amber-fg', TriangleAlert],
    part: ['text-gs-amber-fg', CircleHelp],
    none: ['text-muted-foreground', Minus],
    info: ['text-muted-foreground', null],
  }
  const [cls, Icon] = map[kind]
  return (
    <span className={cn('flex shrink-0 items-center gap-1 text-xs font-medium', cls)}>
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  )
}

/** Звірка рядка з товаром по кожному параметру; спершу те, що не збіглося. Однакове — одним значенням, різне — «У накладній» / «У товарі». */
export function Compare({ line, product, codeOwner, network }) {
  const rates = useRates()
  const currencies = network?.currencies ?? []
  const codes = [product.code, ...(product.altCodes ?? [])].filter(Boolean)
  const reasons = new Set(line.match.reasons.map((r) => r.kind))
  const score = line.match.productId === product.id ? line.match.score : null
  const rows = [
    {
      label: 'Штрихкод',
      photo: line.code || 'немає',
      product: codes.join(', ') || 'немає',
      verdict: !line.code
        ? ['none', 'Немає в накладній']
        : codes.includes(line.code)
          ? ['ok', 'Збігається']
          : reasons.has('badCode')
            ? ['bad', 'Не прочитався']
            : codeOwner && codeOwner.id !== product.id
              ? ['bad', 'Від іншого товару']
              : ['part', 'Немає в базі'],
      note: codeOwner && codeOwner.id !== product.id ? `Це штрихкод «${codeOwner.name}»` : null,
    },
    {
      label: 'Артикул',
      photo: line.sku || 'немає',
      product: product.sku || 'немає',
      verdict: !line.sku ? ['none', 'Немає в накладній'] : skuKey(line.sku) === skuKey(product.sku) ? ['ok', 'Збігається'] : ['part', 'Різний'],
    },
    {
      label: 'Назва',
      photo: line.name || 'немає',
      product: product.name,
      verdict: score == null ? ['info', 'Вибрано вручну'] : score >= 0.95 ? ['ok', `Збігається · ${Math.round(score * 100)} %`] : ['part', `Схожа на ${Math.round(score * 100)} %`],
    },
  ]
  if (product.purchasePrice != null && line.view.price != null && product.purchasePrice > 0) {
    // накладна — у гривнях; ціна товару може бути у валюті — порівнюємо за курсом мережі (як «≈ … ₴» в «Обліку»)
    const code = product.purchaseCurrency || BASE_CURRENCY
    const was = uahOf(product.purchasePrice, code, currencies, rates)
    const diff = was ? ((line.view.price - was) / was) * 100 : null
    rows.push({
      label: 'Ціна закупівлі',
      photo: formatUah(line.view.price),
      product:
        code === BASE_CURRENCY
          ? formatUah(product.purchasePrice)
          : `${formatAmount(product.purchasePrice, code, kindOf(currencies, code))}${was != null ? ` ≈ ${formatUah(was)}` : ''}`,
      productLabel: 'Була',
      // різко інша (понад 50 %) — бурштином: могли прочитати не ту ціну чи не той товар
      verdict: diff == null ? ['info', 'Курсу немає'] : Math.abs(diff) < 0.05 ? ['ok', 'Та сама'] : [Math.abs(diff) > 50 ? 'part' : 'info', `${diff > 0 ? '+' : '−'}${new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 }).format(Math.abs(diff))} %`],
    })
  }
  const order = { bad: 0, part: 1, none: 2, info: 3, ok: 4 }
  rows.sort((a, b) => order[a.verdict[0]] - order[b.verdict[0]])
  return (
    <ul aria-label="Звірка з товаром" className="flex flex-col gap-3">
      {rows.map((r) => {
        const same = r.verdict[0] === 'ok' && r.photo === r.product
        return (
          <li key={r.label} className="flex flex-col gap-1">
            <span className="flex min-h-5 items-center justify-between gap-3">
              <span className="text-sm font-medium">{r.label}</span>
              <Verdict kind={r.verdict[0]}>{r.verdict[1]}</Verdict>
            </span>
            {same ? (
              <span className="text-xs [overflow-wrap:anywhere] text-muted-foreground tabular-nums">{r.photo}</span>
            ) : (
              <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs tabular-nums">
                <dt className="text-muted-foreground">У накладній</dt>
                <dd className="[overflow-wrap:anywhere]">{r.photo}</dd>
                <dt className="text-muted-foreground">{r.productLabel ?? 'У товарі'}</dt>
                <dd className="[overflow-wrap:anywhere]">{r.product}</dd>
              </dl>
            )}
            {r.note && <span className="text-xs text-gs-amber-fg">{r.note}</span>}
          </li>
        )
      })}
    </ul>
  )
}

/* ───────────── кількість, ціна, новий товар ───────────── */

/** Чернетка полів рядка: кількість і ціна (і поля нового товару) — до натискання головної кнопки. */
export function useRowDraft(line, initialFields) {
  const [qty, setQty] = useState(line.view.qty == null ? '' : String(line.view.qty).replace('.', ','))
  const [price, setPrice] = useState(moneyField(line.view.price))
  const [fields, setFields] = useState(initialFields)
  return {
    qty,
    setQty,
    price,
    setPrice,
    fields,
    setField: (key, value) => setFields((f) => ({ ...f, [key]: value })),
    values: () => ({ qty: toNumberOrNull(qty), price: toNumberOrNull(price) }),
  }
}

/** Кількість і ціна закупівлі; сума не сходиться — підказка й «Так, 16» (підставити число, з яким сходиться). */
export function QtyPrice({ line, draft, title, unit = 'шт' }) {
  const math = line.match.math
  const qtyHint = !math.ok && math.qty != null && math.qty !== line.qty ? math.hint : undefined
  const priceHint = !math.ok && math.price != null && math.price !== line.price ? math.hint : undefined
  const step = (d) => draft.setQty(String(Math.max(0, (toNumberOrNull(draft.qty) ?? 0) + d)).replace('.', ','))
  return (
    <>
      <FieldRow id={`inv-qty-${line.n}`} label="Кількість" hint={qtyHint}>
        {(p) => (
          <div className="flex flex-wrap items-center gap-3">
            <QuantityStepper
              label={title}
              unit={unit}
              input={{ ...p, value: draft.qty, onChange: (e) => draft.setQty(e.target.value), inputMode: 'decimal', 'aria-label': `Кількість «${title}»` }}
              onDec={() => step(-1)}
              onInc={() => step(1)}
            />
            {qtyHint && toNumberOrNull(draft.qty) !== math.qty && (
              <Pill tone="warning" onClick={() => draft.setQty(String(math.qty).replace('.', ','))}>
                Так, {qtyText(math.qty)}
              </Pill>
            )}
          </div>
        )}
      </FieldRow>
      <FieldRow id={`inv-price-${line.n}`} label="Ціна закупівлі" hint={priceHint}>
        {(p) => (
          <div className="flex flex-wrap items-center gap-3">
            <AddonField className="max-w-60">
              <AddonInput {...p} value={draft.price} onChange={(e) => draft.setPrice(e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0,00" />
              <AddonText>₴</AddonText>
            </AddonField>
            {priceHint && toNumberOrNull(draft.price) !== math.price && (
              <Pill tone="warning" onClick={() => draft.setPrice(moneyField(math.price))}>
                Так, {moneyField(math.price)}
              </Pill>
            )}
          </div>
        )}
      </FieldRow>
    </>
  )
}

/** Поля нового товару (товар ще НЕ створено — створиться, коли додасте в прихід). */
export function NewProductFields({ line, draft, network }) {
  const groups = useMemo(() => groupsOf(network), [network])
  const f = draft.fields
  return (
    <>
      <FieldRow id={`inv-new-name-${line.n}`} label="Назва">
        {(p) => <Input {...p} value={f.name} onChange={(e) => draft.setField('name', e.target.value)} maxLength={200} autoComplete="off" />}
      </FieldRow>
      <FieldRow id={`inv-new-code-${line.n}`} label="Штрихкод" optional>
        {(p) => <Input {...p} value={f.code} onChange={(e) => draft.setField('code', e.target.value.trim())} inputMode="numeric" autoComplete="off" className="tabular-nums" />}
      </FieldRow>
      <FieldRow id={`inv-new-sku-${line.n}`} label="Артикул" optional>
        {(p) => <Input {...p} value={f.sku} onChange={(e) => draft.setField('sku', e.target.value)} maxLength={60} autoComplete="off" />}
      </FieldRow>
      {groups.length > 0 && (
        <FieldRow id={`inv-new-group-${line.n}`} label="Група" optional>
          {(p) => (
            <Select value={f.groupId || 'none'} onValueChange={(v) => draft.setField('groupId', v === 'none' ? '' : v)}>
              <SelectTrigger id={p.id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="none">Без групи</SelectItem>
                {groups.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {groupPath(groups, g.id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FieldRow>
      )}
    </>
  )
}

export function SalePriceField({ line, draft }) {
  return (
    <FieldRow id={`inv-new-sale-${line.n}`} label="Ціна продажу" hint="Можна вказати пізніше">
      {(p) => (
        <AddonField className="max-w-60">
          <AddonInput {...p} value={draft.fields.salePrice} onChange={(e) => draft.setField('salePrice', e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0,00" />
          <AddonText>₴</AddonText>
        </AddonField>
      )}
    </FieldRow>
  )
}

/** Тіло сторінки рядка: вирізка → товар (запропонований / знайдений / новий) і інші рішення → звірка → поля. */
export function RowBody({ rec, line, product, codeOwner, draft, network, store, wide, onNew, onOther, onRemove }) {
  const status = line.view.status
  const isNew = status === 'new' || (status === 'doubt' && !product)
  const title = lineTitle(line, product)
  return (
    <div className="flex flex-col gap-6">
      <RowCrop docId={rec.docId} line={line} wide={wide} />
      {product && !isNew ? (
        <section aria-labelledby="inv-product" className="flex flex-col gap-3">
          <h2 id="inv-product" className="text-base font-semibold">
            {status === 'doubt' ? 'Пропоную товар' : 'Товар'}
          </h2>
          <div className="flex items-center gap-3">
            <ProductThumb product={product} name={product.name} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium [overflow-wrap:anywhere]">{product.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {product.sku ? `Арт. ${product.sku} · ` : ''}тут {qtyText(stockAt(product, store.id))} {unitShort(product)}
              </span>
            </span>
          </div>
          {status === 'doubt' && (
            <ul className="flex flex-col gap-1">
              {line.match.reasons.map((r) => (
                <li key={r.kind} className="text-sm text-gs-amber-fg">
                  {r.text}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" onClick={onNew}>
              <Plus aria-hidden="true" />
              Новий товар
            </Button>
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={onOther}>
              <Search aria-hidden="true" />
              Інший товар
            </Button>
          </div>
        </section>
      ) : (
        <section aria-labelledby="inv-new" className="flex flex-col gap-3">
          <p id="inv-new" className="flex items-start gap-3 text-sm text-muted-foreground">
            <IconBox icon={PackagePlus} className="text-gs-accent-ink" />
            <span>Такого товару немає. Створиться, коли додасте в прихід; не потрібен — приберіть.</span>
          </p>
          {line.match.reasons.length > 0 && (
            <ul className="flex flex-col gap-1">
              {line.match.reasons.map((r) => (
                <li key={r.kind} className="text-sm text-gs-amber-fg">
                  {r.text}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={onOther}>
              <Search aria-hidden="true" />
              Це наявний товар
            </Button>
          </div>
        </section>
      )}
      {product && !isNew && (
        <section aria-labelledby="inv-compare" className="flex flex-col gap-3">
          <h2 id="inv-compare" className="text-base font-semibold">
            Звірка
          </h2>
          <Compare line={line} product={product} codeOwner={codeOwner} network={network} />
        </section>
      )}
      <FormBox>
        {isNew && <NewProductFields line={line} draft={draft} network={network} />}
        <QtyPrice line={line} draft={draft} title={isNew ? draft.fields.name || title : title} unit={unitShort(product)} />
        {isNew && <SalePriceField line={line} draft={draft} />}
      </FormBox>
      {/* рідкісне — у самому низу, окремо від головних дій */}
      <div className="flex justify-end">
        <Button type="button" variant="danger" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          Прибрати з накладної
        </Button>
      </div>
    </div>
  )
}

/* ───────────── вибір іншого товару ───────────── */

/** Вікно «Інший товар»: пошук як у «Товарах»; порожній пошук — найсхожіші за назвою з накладної. */
export function ProductPickDialog({ open, onOpenChange, products, store, name, onPick }) {
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    if (!open) return []
    const match = productMatcher(query.trim())
    if (match) return products.filter(match).slice(0, 50)
    return similarProducts(products, name, 8).map((x) => x.product)
  }, [open, query, products, name])
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setQuery('')
        onOpenChange(v)
      }}
    >
      <DialogContent className="sm:max-w-lg" bodyClassName="max-sm:flex-1">
        <DialogHeader>
          <DialogTitle>Інший товар</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Назва, артикул чи штрихкод" aria-label="Пошук товару" autoComplete="off" autoFocus />
          {!query.trim() && shown.length > 0 && <p className="text-xs text-muted-foreground">Схожі за назвою</p>}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{query.trim() ? 'Нічого не знайдено' : 'Почніть вводити назву'}</p>
          ) : (
            <ul aria-label="Товари" className="flex min-h-0 flex-col gap-3 overflow-y-auto">
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={ROW_BTN}
                    onClick={() => {
                      setQuery('')
                      onPick(p)
                    }}
                  >
                    <ProductThumb product={p} name={p.name} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{p.name}</span>
                      <span className="truncate text-xs text-muted-foreground tabular-nums">
                        {p.sku ? `Арт. ${p.sku} · ` : ''}тут {qtyText(stockAt(p, store.id))} {unitShort(p)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ───────────── № і дата ───────────── */

export function NumberDialog({ open, onOpenChange, number, date, onSave }) {
  const [n, setN] = useState(number)
  const [d, setD] = useState(date)
  useEffect(() => {
    if (open) {
      setN(number)
      setD(date)
    }
  }, [open, number, date])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            onSave({ number: n.trim(), date: d.trim() })
          }}
        >
          <DialogHeader>
            <DialogTitle>Накладна</DialogTitle>
          </DialogHeader>
          <FormBox plain>
            <FieldRow id="inv-number" label="№ накладної">
              {(p) => <Input {...p} value={n} onChange={(e) => setN(e.target.value)} maxLength={30} autoComplete="off" />}
            </FieldRow>
            <FieldRow id="inv-date" label="Дата" hint="Запишеться в «№ накладної» приходу">
              {(p) => <Input {...p} value={d} onChange={(e) => setD(e.target.value)} maxLength={10} placeholder="дд.мм.рррр" inputMode="numeric" autoComplete="off" />}
            </FieldRow>
          </FormBox>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Скасувати
            </Button>
            <Button type="submit">Зберегти</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
