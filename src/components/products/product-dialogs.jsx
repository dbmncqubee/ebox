import { useEffect, useMemo, useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, ChevronRight, ImageIcon, List as ListIcon, Loader2, Package, Percent, ReceiptText, ScanBarcode, Tag } from 'lucide-react'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { SUMMARY_ROW, SummaryList } from '@/components/summary'
import { BarcodesField } from '@/components/products/barcodes-field'
import { UktzedField } from '@/components/products/uktzed-field'
import { uktzedName } from '@/lib/uktzed-codes'
import { licenseCheck } from '@/lib/licenses'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { getCurrentUser } from '@/lib/auth'
import { EXCISE_KINDS, exciseHeading, formatUktzed, isUktzed, stampsByCode, vatChoice } from '@/lib/excise'
import { kasaPrro, kasyOf } from '@/lib/kasy-core'
import { pointPartPath, pointSettingsPath } from '@/lib/routes'
import { cn } from '@/lib/utils'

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
import { Switch } from '@/components/ui/switch'
import { Segmented } from '@/components/segmented'
import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { usePrinterSettings } from '@/hooks/use-printers'
import { useRates } from '@/hooks/use-rates'
import { getPrinterSettings, savePrinterSettings } from '@/lib/printers'
import {
  BASE_CURRENCY,
  currencyChoices,
  currencySymbol,
  formatRateLine,
  formatUah,
  parseDecimal,
  resolveRate,
  toUah,
} from '@/lib/currencies'
import { ProductPhotos } from '@/components/products/product-photos-field'
import {
  addProduct,
  getProductById,
  MAX_PRODUCT_PHOTOS,
  ProductError,
  stockAt,
  UNITS,
  updateProduct,
} from '@/lib/products'
import { SpecsTab } from '@/components/products/product-specs'
import { qtyError, qtyInput, qtyInputMode } from '@/lib/units'
import { EMPTY_PRODUCT, formToRule, makeProductSchema, productToForm } from '@/lib/product-schema'
import { groupPath, groupsOf, groupTree, inheritedText } from '@/lib/discounts'
import { can, ownStockSight } from '@/lib/networks'
import { prroOf } from '@/lib/prro'
import { DEFAULT_VAT, VAT_ORDER, VAT_RATES, vatKey } from '@/lib/vat'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { correctStock, recordOpeningStock } from '@/lib/stock-docs'
import { Hint } from '@/components/ui/tooltip'

/* ---------- общие поля ---------- */

function useProductForm(defaultValues, currencies) {
  const schema = useMemo(() => makeProductSchema(currencies), [currencies])
  return useForm({ resolver: zodResolver(schema), defaultValues, mode: 'onTouched' })
}

function handleError(error, setError) {
  if (error instanceof ProductError && error.field) {
    setError(error.field, { type: 'server', message: error.message }, { shouldFocus: true })
  } else {
    setError('root.server', {
      type: 'server',
      message: error?.message || 'Не вдалося зберегти товар. Спробуйте ще раз.',
    })
  }
}

/**
 * Пара полів в один ряд (з sm): стовпці через 12px; підпис і поле — в одному рядку сітки з сусідом
 * (subgrid — поля стоять рівно, навіть коли підпис чи пояснення в одного довше). На телефоні — одне під одним, 24px.
 */
// sm:[&>*]:grid-cols-1 sm:[&>*]:min-w-0 — поле не ширше своєї половини (штрихкоди з кількома кодами не наїжджають на «Артикул»)
const PAIR = 'grid gap-6 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-cols-1 sm:[&>*]:min-w-0 sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end'
// у розкритому розділі (блок із тлом) — між рядами полів 12px, як від країв блоку (на телефоні поля пари одне під одним)
const SECTION_PAIR = PAIR.replace('grid gap-6 ', 'grid gap-3 ')
// одне поле в розділі — на всю ширину блоку (власник 2026-12-09: «много пустого места … на всю ширину»); пара — двома половинами
const SECTION_ONE = 'flex min-w-0 flex-col'

/**
 * Розділи вікна товару: угорі головне, нижче — рядки «значок · назва · стан · ›». Рядок розкриває розділ НА МІСЦІ, під собою
 * (власник 2026-12-09, варіант A: «не удобно … будто новое окно», «шрихкод и тд не видно когда выбираю елемент»): штрихкод,
 * назва, ціни й інші рядки лишаються видно; розкритими можуть бути кілька. fields — поля форми розділу: помилка в них — рядок
 * червоним, а «Додати» / «Зберегти» розкриває всі такі розділи й ставить фокус на перше хибне поле.
 */
const SECTIONS = {
  // ПДВ — у кожного товару, акциз — лише в підакцизного: окремими розділами (власник 2026-12-09: «почему статус налога пдв
  // именно в акцизе … сделай для него отдельный контейнер»)
  vat: { title: 'ПДВ', icon: Percent, fields: ['vat'] },
  tax: { title: 'УКТЗЕД і акциз', icon: ReceiptText, fields: ['exciseKind', 'uktzed'] },
  stock: { title: 'Залишок і одиниця', icon: Package, fields: ['quantity', 'unit', 'minStock'] },
  photos: { title: 'Фото', icon: ImageIcon, fields: ['photos'] },
  specs: { title: 'Характеристики', icon: ListIcon, fields: ['specs'] },
  group: { title: 'Група й знижка', icon: Tag, fields: ['groupId', 'discountMode', 'discountValue'] },
}

/** Розділи з помилкою (порожньо — помилка лише в головних полях угорі). */
const sectionsWithError = (errors) => Object.keys(SECTIONS).filter((key) => SECTIONS[key].fields.some((f) => errors[f]))

/** Хоч одна каса мережі з ПРРО з ДПС — без неї ставку ПДВ не вибрати (lib/excise vatChoice). */
const hasFiscalKasa = (network) => (network?.stores ?? []).some((s) => kasyOf(network, s.id).some((k) => kasaPrro(network, k)))

/**
 * Поля товару. expanded — розкриті розділи (ключі SECTIONS), onToggle(key, touch) — розкрити / згорнути (touch — пальцем).
 * Головне (власник 2026-12-09: «вверх слева штрихкод потом код товара а потом название»): штрихкоди + артикул → назва →
 * ціна продажу + закупівлі. Між рядами — 24px; з sm пари — у ряд через 12px (PAIR). Вікно 768px.
 */
function ProductFields({ formId, form, network, store, currencies, expanded, onToggle, onClose, quantityLocked = false, quantityPlaceholder = '0', quantityLabel = 'Кількість у магазині', showPurchase = true, specsSlot = null, specsSummary = '' }) {
  const rates = useRates()
  const {
    register,
    control,
    setValue,
    formState: { errors },
  } = form
  const mainPhoto = useWatch({ control, name: 'mainPhoto' }) ?? 0
  // одиниця з поля кількості — і для мінімального залишку
  const unit = useWatch({ control, name: 'unit' }) ?? 'pcs'
  // камера для поля штрихкодів (телефон і планшет)
  const [scanning, setScanning] = useState(false)
  // стан розділів — одним рядком у зведенні
  const [qtyValue, minValue, groupId, discountMode, discountValue, photos, uktzed, vat, exciseKind] = useWatch({
    control,
    name: ['quantity', 'minStock', 'groupId', 'discountMode', 'discountValue', 'photos', 'uktzed', 'vat', 'exciseKind'],
  })
  const groups = useMemo(() => groupsOf(network), [network])
  const vatMode = vatChoice({ prro: prroOf(network), hasKasa: hasFiscalKasa(network) })
  const short = UNITS[unit]?.short ?? ''
  const discountShort = discountMode === 'off' ? 'без знижок' : discountMode === 'percent' && discountValue ? `до ${discountValue} %` : discountMode === 'amount' && discountValue ? `до ${discountValue} ₴` : groupId ? 'знижка як у групи' : 'знижка як у мережі'
  const heading = exciseHeading(uktzed)
  // підакцизний у платника ПДВ — ставка 20 % сама, навіть якщо розділ «ПДВ» не відкривали (VatField)
  const vatFixed = vatMode === 'payer' && Boolean(heading)
  useEffect(() => {
    if (vatFixed && form.getValues('vat') !== DEFAULT_VAT) form.setValue('vat', DEFAULT_VAT, { shouldDirty: true })
  }, [vatFixed, form])
  const status = {
    vat: [vatMode === 'payer' ? VAT_RATES[vatKey(vat)].label : vatMode === 'free' ? 'Без ПДВ' : 'Немає даних податкової'],
    tax: [
      // підакцизний без коду — каса не продасть: кажемо прямо в зведенні
      (heading || exciseKind) && EXCISE_KINDS[heading?.kind ?? exciseKind],
      isUktzed(uktzed) ? formatUktzed(uktzed) : String(uktzed ?? '').trim() ? 'код УКТЗЕД неповний' : exciseKind ? 'без коду УКТЗЕД не продати' : 'УКТЗЕД не вказано',
      heading && (heading.retail5 ? 'акциз 5 %' : 'акциз сплачує виробник'),
      heading && (stampsByCode(uktzed) ? 'марка на кожну' : 'без марок'),
    ],
    stock: [
      String(qtyValue ?? '').trim() ? `${String(qtyValue).trim()} ${short} ${quantityLabel === 'Кількість у приході' ? 'у приході' : 'у магазині'}` : UNITS[unit]?.label,
      String(minValue ?? '').trim() && `мінімум ${String(minValue).trim()}`,
    ],
    photos: [photos?.length ? `${photos.length} фото` : 'Немає'],
    specs: [specsSummary],
    group: [groupId ? (groupPath(groups, groupId) || 'Група') : 'Без групи', discountShort],
  }

  const text = (name, label, props = {}, extra = {}) => (
    <FormField id={`${formId}-${name}`} label={label} error={errors[name]?.message} {...extra}>
      {(fieldProps) => (
        <Input {...fieldProps} {...register(name)} autoComplete="off" {...props} />
      )}
    </FormField>
  )

  // Штрихкоди: кілька в одному полі (BarcodesField); перший — головний. Як цей товар називають інші мережі — список під полем
  const barcodesField = (
    <FormField
      id={`${formId}-codes`}
      label="Штрихкоди"
      error={errors.codes?.message ?? errors.codes?.find?.((e) => e)?.message}
    >
      {(fieldProps) => (
        <Controller
          control={control}
          name="codes"
          render={({ field }) => (
            <BarcodesField fieldProps={fieldProps} value={field.value} onChange={field.onChange} onBlur={field.onBlur} form={form} networkId={network?.id} onScan={() => setScanning(true)} />
          )}
        />
      )}
    </FormField>
  )

  const nameField = text(
    'name',
    'Назва товару',
    { maxLength: 200, placeholder: 'Наприклад: Молоко 2,5% 900 г' },
  )
  const salePriceField = <PriceField formId={formId} form={form} name="salePrice" currencyField="saleCurrency" label="Ціна продажу" currencies={currencies} rates={rates} />
  // ціна закупівлі — лише з правилом «Бачити ціну закупівлі»
  const purchaseField = showPurchase && <PriceField formId={formId} form={form} name="purchasePrice" currencyField="purchaseCurrency" label="Ціна закупівлі" currencies={currencies} rates={rates} />
  const photosField = (
    <FormField
      id={`${formId}-photos`}
      label="Фото"
      hideLabel
      description={`До ${MAX_PRODUCT_PHOTOS} фото: JPG, PNG, WebP або GIF, до 10 МБ`}
      error={errors.photos?.message}
    >
      {(fieldProps) => (
        <Controller
          control={control}
          name="photos"
          render={({ field }) => (
            <ProductPhotos
              fieldProps={fieldProps}
              value={field.value}
              onChange={field.onChange}
              main={mainPhoto}
              onMain={(index) => setValue('mainPhoto', index, { shouldDirty: true })}
            />
          )}
        />
      )}
    </FormField>
  )
  const quantityField = (
    <FormField id={`${formId}-quantity`} label={quantityLabel} error={errors.quantity?.message ?? errors.unit?.message}>
      {(fieldProps) => (
        <AddonField>
          {/* точність — за одиницею (lib/units): штуки — лише цифри, кг — до 3 знаків після коми */}
          <AddonInput {...fieldProps} {...register('quantity')} inputMode={qtyInputMode(unit)} filter={(text) => qtyInput(text, unit)} autoComplete="off" placeholder={quantityPlaceholder} disabled={quantityLocked} />
          <EmbeddedSelect
            control={control}
            name="unit"
            label="Одиниця виміру"
            options={Object.entries(UNITS).map(([value, unit]) => ({ value, label: unit.short }))}
          />
        </AddonField>
      )}
    </FormField>
  )
  const minField = (
    <FormField id={`${formId}-min`} label="Мінімальний залишок" error={errors.minStock?.message}>
      {(fieldProps) => (
        <AddonField>
          <AddonInput {...fieldProps} {...register('minStock')} inputMode={qtyInputMode(unit)} filter={(text) => qtyInput(text, unit)} autoComplete="off" placeholder="0" />
          <AddonText>{UNITS[unit]?.short ?? ''}</AddonText>
        </AddonField>
      )}
    </FormField>
  )
  const sectionBody = {
    vat: <VatField formId={formId} form={form} network={network} store={store} vatMode={vatMode} onLeave={onClose} />,
    tax: <TaxFields formId={formId} form={form} network={network} store={store} onLeave={onClose} />,
    stock: (
      <div className={SECTION_PAIR}>
        {quantityField}
        {minField}
      </div>
    ),
    photos: photosField,
    specs: specsSlot,
    group: <GroupAndDiscount formId={formId} form={form} network={network} />,
  }

  return (
    <div className="flex flex-col gap-6">
      <BarcodeScannerDialog
        open={scanning}
        onOpenChange={(open) => !open && setScanning(false)}
        onDetected={(code) => {
          const list = form.getValues('codes') ?? []
          if (!list.includes(code)) setValue('codes', [...list, code], { shouldDirty: true, shouldValidate: true })
          setScanning(false)
        }}
      />
      {errors.root?.server && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errors.root.server.message}</AlertDescription>
        </Alert>
      )}

      {/* Штрихкоди — цифри з упаковки (EAN-13); Артикул — свій код товару в магазині (літери й цифри: «MD905-BL-M»).
          Штрихкоди — перше поле: відкрили вікно — одразу сканують */}
      <div className={PAIR}>
        {barcodesField}
        {text('sku', 'Артикул', { maxLength: 50, spellCheck: false, placeholder: 'Наприклад: MD905-BL-M' })}
      </div>
      {nameField}
      <div className={PAIR}>
        {salePriceField}
        {purchaseField}
      </div>
      {/* Розділ розкривається під своїм рядком — одним блоком з тлом (власник 2026-12-09: «отступы везде одинаковые должны быть
          как от краев так и между элементами»): усередині всюди 12px — від країв блоку до значка й полів, від назви розділу до
          першого поля, між рядами полів і до низу блоку */}
      <SummaryList label="Розділи товару">
        {Object.entries(SECTIONS)
          .filter(([key]) => key !== 'specs' || specsSlot)
          .map(([key, s]) => {
            const open = expanded.includes(key)
            const bad = s.fields.some((f) => errors[f])
            return (
              <div key={key} data-section={key} className={cn('rounded-md', open && 'bg-gs-a100')}>
                <SectionRow
                  icon={s.icon}
                  title={s.title}
                  // розкритий — стан не дублюємо: поля й так видно
                  status={open ? null : bad ? 'Є помилка — розкрийте' : status[key].filter(Boolean).join(' · ')}
                  tone={bad ? 'danger' : undefined}
                  expanded={open}
                  controls={`${formId}-section-${key}`}
                  id={`${formId}-row-${key}`}
                  // пальцем — фокус лишається на рядку: інакше на телефоні вискакує клавіатура й закриває щойно розкритий розділ
                  onClick={(event) => onToggle(key, event.nativeEvent?.pointerType === 'touch' || (event.detail > 0 && window.matchMedia('(pointer: coarse)').matches))}
                />
                {open && (
                  <div id={`${formId}-section-${key}`} role="region" aria-labelledby={`${formId}-row-${key}`} data-product-section={key} className="flex min-w-0 flex-col gap-3 px-3 pb-3">
                    {sectionBody[key]}
                  </div>
                )}
              </div>
            )
          })}
      </SummaryList>
    </div>
  )
}

/** Рядок розділу у вікні товару: як SummaryRow сторінок (значок · назва · стан · ›), але розкриває розділ під собою; › повертається вниз. */
function SectionRow({ id, icon: Icon, title, status, tone, expanded, controls, onClick }) {
  return (
    <button
      type="button"
      id={id}
      data-section-row=""
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={onClick}
      // розкритий — заголовок блоку: без зайвої висоти (12px зверху й знизу, як усі відступи в блоці), тло дає сам блок
      className={cn(SUMMARY_ROW, 'text-left outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', expanded ? 'min-h-0' : 'hover:bg-gs-a100 focus-visible:bg-gs-a100')}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        {status && (
          <span className={cn('text-xs [overflow-wrap:anywhere]', tone === 'danger' ? 'text-destructive' : tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>
            {status}
          </span>
        )}
      </span>
      <ChevronRight aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none', expanded && 'rotate-90')} />
    </button>
  )
}

/**
 * «ПДВ» — окремим розділом: ставка є в кожного товару, не лише в підакцизного (власник 2026-12-09). Лише те, що дає податкова
 * (власник 2026-12-09: «давать выбирать только из допустимых… если ключа и в сети не выбрана хотя бы 1 касса — параметр не
 * доступен»): платник — ставки ПДВ; не платник — «Без ПДВ»; без ключа чи каси — вибору немає (vatMode, lib/excise).
 */
function VatField({ formId, form, network, store, vatMode, onLeave }) {
  const { control } = form
  const navigate = useNavigate()
  const openAccountSettings = useAccountSettings()
  const owner = network?.ownerId === getCurrentUser()?.id
  // підакцизний (алкоголь, пиво, тютюн) у платника ПДВ — завжди 20 %: ставить сама програма, вибору немає
  // (власник 2026-12-09: «налог автоматически выбирается … чтобы он лишний раз не думал»)
  const uktzed = useWatch({ control, name: 'uktzed' })
  const fixed = vatMode === 'payer' && Boolean(exciseHeading(uktzed))
  // ставка ПДВ: лише те, що каже податкова
  const vatHint = fixed
    ? 'Алкоголь і тютюн — завжди 20 %, ставиться сама'
    : vatMode === 'payer'
      ? 'Ви платник ПДВ за даними податкової. Зазвичай 20 %; 7 % — ліки й медвироби, 14 % — частина агротоварів'
      : vatMode === 'free'
        ? 'Ви не платник ПДВ за даними податкової — ставиться сама'
        : null
  const connect = (
    <>
      {vatMode === 'nokey' ? 'Ставку дає податкова — спершу додайте ключ КЕП і отримайте каси. ' : 'Ставку дає податкова — спершу виберіть касу (ПРРО) хоча б в одному магазині. '}
      {owner ? (
        <button
          type="button"
          className="font-medium text-gs-blue underline-offset-4 hover:underline"
          onClick={() => {
            onLeave?.()
            if (vatMode === 'nokey') openAccountSettings('kep')
            else navigate(pointSettingsPath(network.id, 'stores', store.id))
          }}
        >
          {vatMode === 'nokey' ? 'Додати ключ' : 'Підключити касу'}
        </button>
      ) : (
        'Попросіть власника мережі.'
      )}
    </>
  )

  return (
    <div className={SECTION_ONE}>
      <FormField id={`${formId}-vat`} label="Ставка ПДВ" description={vatHint ?? connect}>
        {(fieldProps) =>
          vatMode === 'payer' && !fixed ? (
            <Controller
              control={control}
              name="vat"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id={fieldProps.id} aria-describedby={fieldProps['aria-describedby']} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {VAT_ORDER.map((key) => (
                      <SelectItem key={key} value={key}>
                        {VAT_RATES[key].letter} — {VAT_RATES[key].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          ) : (
            // не платник — «Без ПДВ», вибору немає; без ключа чи каси — ставку не вибрати
            <Input {...fieldProps} readOnly disabled value={fixed ? VAT_RATES[DEFAULT_VAT].label : vatMode === 'free' ? 'Без ПДВ' : 'Немає даних податкової'} />
          )
        }
      </FormField>
    </div>
  )
}

/** «Підакцизний»: ні / алкоголь / тютюн (product.exciseKind; lib/excise EXCISE_KINDS). */
const EXCISE_OPTIONS = [{ value: '', label: 'Ні' }, ...Object.entries(EXCISE_KINDS).map(([value, label]) => ({ value, label }))]

/**
 * «УКТЗЕД і акциз»: «Підакцизний» (ні / алкоголь / тютюн) і код УКТЗЕД (з накладної). Підакцизний код сам ставить «Підакцизний»
 * (інше тоді не вибрати); позначений без коду — каса його не продасть (власник 2026-12-12: «так и сделай»). Акциз 5 % і марка на
 * кожну одиницю — лише за кодом, не змінюються (марки для алкоголю не вимкнути; власник 2026-12-10 прибрав «Марок на одиницю»,
 * «Міцність» і «Об’єм»).
 */
function TaxFields({ formId, form, network, store, onLeave }) {
  const {
    control,
    formState: { errors },
  } = form
  const navigate = useNavigate()
  const [uktzed, exciseKind] = useWatch({ control, name: ['uktzed', 'exciseKind'] })
  const heading = exciseHeading(uktzed)
  // магазин без потрібної ліцензії — каса цей товар не пробиває: кажемо одразу тут (lib/licenses)
  const license = store && heading ? licenseCheck(store, { uktzed }) : { ok: true }
  const owner = network?.ownerId === getCurrentUser()?.id
  const stamps = stampsByCode(uktzed)
  // код підакцизний — «Підакцизний» за ним: алкоголь чи тютюн
  useEffect(() => {
    if (heading && form.getValues('exciseKind') !== heading.kind) form.setValue('exciseKind', heading.kind, { shouldDirty: true })
  }, [heading, form])
  const kindHint = heading
    ? 'За кодом УКТЗЕД'
    : exciseKind
      ? 'Без коду УКТЗЕД каса цей товар не продасть — впишіть код нижче'
      : 'Алкоголь, пиво, тютюн, рідини для е-сигарет — лише з кодом УКТЗЕД'

  return (
    <>
      <Controller
        control={control}
        name="exciseKind"
        render={({ field }) => (
          <div className="flex min-w-0 flex-col gap-2">
            <Segmented
              label="Підакцизний"
              showLabel
              options={EXCISE_OPTIONS.map((o) => ({ ...o, disabled: Boolean(heading) && o.value !== heading.kind }))}
              value={field.value ?? ''}
              onChange={field.onChange}
            />
            <p className={cn('text-sm', !heading && exciseKind ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{kindHint}</p>
          </div>
        )}
      />
      <div className={SECTION_ONE}>
        <FormField
          id={`${formId}-uktzed`}
          label="Код УКТЗЕД"
          error={errors.uktzed?.message}
          description={uktzedName(uktzed) ?? (heading ? `${heading.name} — підакцизний товар` : 'З накладної постачальника. Обов’язковий для алкоголю, пива й тютюну')}
        >
          {(fieldProps) => (
            <Controller
              control={control}
              name="uktzed"
              render={({ field }) => (
                // список кодів під полем: цифри чи назва («горілка») — вибрати (власник 2026-12-09, варіант A)
                <UktzedField {...fieldProps} inputRef={field.ref} value={field.value} onChange={field.onChange} onBlur={field.onBlur} placeholder="Цифри з накладної або назва" />
              )}
            />
          )}
        </FormField>
      </div>

      {!license.ok && (
        <p role="status" className="flex items-start gap-3 text-sm text-gs-amber-fg">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {store.name} не має ліцензії на {license.need} — касир не зможе пробити цей товар.{' '}
            {owner ? (
              <button
                type="button"
                className="font-medium text-gs-blue underline-offset-4 hover:underline"
                onClick={() => {
                  onLeave?.()
                  navigate(pointPartPath(network.id, 'stores', store.id, 'excise'))
                }}
              >
                Додати ліцензію
              </button>
            ) : (
              'Попросіть власника мережі додати ліцензію.'
            )}
          </span>
        </p>
      )}
      {heading && (
        <>
          {/* акциз — не вибирається (за кодом УКТЗЕД), тож не поле, а рядок-пояснення на всю ширину */}
          <p className="flex items-start gap-3 text-sm text-muted-foreground">
            <ReceiptText aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="font-medium text-gs-1000">{heading.retail5 ? 'Акцизний податок 5 %' : 'Акциз платить виробник чи імпортер'}</span>
              {heading.retail5 ? ' — окремим рядком у чеку, рахується сам за кодом УКТЗЕД' : ' — у чеку його немає'}
            </span>
          </p>
          {/* марка — теж за кодом, не вимикається (власник 2026-12-12): рядок-пояснення, як акциз */}
          <p className="flex items-start gap-3 text-sm text-muted-foreground">
            <ScanBarcode aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="font-medium text-gs-1000">{stamps ? 'Марка акцизу на кожній одиниці' : 'Без марок акцизу'}</span>
              {stamps
                ? ' — касир сканує марку кожної пляшки, серія й номер ідуть у чек'
                : heading.kind === 'tobacco'
                  ? ' — марку тютюну в чек не вносять'
                  : heading.stamps
                    ? ' — сидр і перрі без спирту'
                    : ' — пиво'}
            </span>
          </p>
        </>
      )}
    </>
  )
}

const NO_GROUP = '__none'

/**
 * «Група» (дерево: підгрупи з відступом; «Без групи») і «Знижка на касі» — в один ряд з sm, 16px:
 * «Як у групи (до 5%)» / «Заборонено» / «Свій максимум, %» / «Свій максимум, ₴ за од.»;
 * свій максимум — поле «Не більше» на пів рядка під ними.
 */
function GroupAndDiscount({ formId, form, network }) {
  const {
    control,
    register,
    formState: { errors },
  } = form
  const groups = useMemo(() => groupsOf(network), [network])
  const tree = useMemo(() => groupTree(groups), [groups])
  const [groupId, mode] = useWatch({ control, name: ['groupId', 'discountMode'] })
  const inherited = inheritedText(network, groupId, groups)
  const modes = [
    { value: 'inherit', label: `${groupId ? 'Як у групи' : 'Як у мережі'} (${inherited})` },
    { value: 'off', label: 'Заборонено' },
    { value: 'percent', label: 'Свій максимум, %' },
    { value: 'amount', label: 'Свій максимум, ₴ за од.' },
  ]
  const limited = mode === 'percent' || mode === 'amount'
  return (
    <>
      <div className={PAIR}>
        <FormField id={`${formId}-group`} label="Група">
          {(fieldProps) => (
            <Controller
              control={control}
              name="groupId"
              render={({ field }) => (
                <Select value={field.value || NO_GROUP} onValueChange={(value) => field.onChange(value === NO_GROUP ? '' : value)}>
                  <SelectTrigger id={fieldProps.id} aria-describedby={fieldProps['aria-describedby']} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value={NO_GROUP}>
                      Без групи
                    </SelectItem>
                    {tree.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {/* у списку — з відступом за глибиною; у полі — увесь шлях */}
                        <span className="truncate in-data-[slot=select-trigger]:hidden" style={{ paddingLeft: `${g.depth}rem` }}>
                          {g.name}
                        </span>
                        <span className="hidden truncate in-data-[slot=select-trigger]:inline">{g.path}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </FormField>
        <FormField id={`${formId}-discount`} label="Знижка на касі">
          {(fieldProps) => (
            <Controller
              control={control}
              name="discountMode"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id={fieldProps.id} aria-describedby={fieldProps['aria-describedby']} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {modes.map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </FormField>
      </div>
      {limited && (
        <div className={PAIR}>
          <span className="max-sm:hidden" aria-hidden="true" />
          <FormField id={`${formId}-discount-value`} label="Не більше" error={errors.discountValue?.message}>
            {(fieldProps) => (
              <AddonField>
                <AddonInput {...fieldProps} {...register('discountValue')} inputMode="decimal" autoComplete="off" placeholder={mode === 'percent' ? '10' : '0,00'} />
                <AddonText>{mode === 'percent' ? '%' : '₴ за од.'}</AddonText>
              </AddonField>
            )}
          </FormField>
        </div>
      )}
    </>
  )
}

/** Вбудований вибір (валюта, одиниця) — спільний AddonSelect, підключений до форми. */
function EmbeddedSelect({ control, name, label, options, mono = false }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <AddonSelect
          ref={field.ref}
          value={field.value}
          onValueChange={field.onChange}
          onBlur={field.onBlur}
          label={label}
          options={options}
          mono={mono}
        />
      )}
    />
  )
}

/**
 * Ціна + валюта — одне поле (валюта вбудована справа). Під полем — сума в гривнях за курсом
 * (обов’язково, якщо валюта не гривня). Якщо в мережі немає інших валют — знак «₴».
 */
function PriceField({ formId, form, name, currencyField, label, currencies, rates }) {
  const {
    register,
    control,
    formState: { errors },
  } = form
  const [amount, code] = useWatch({ control, name: [name, currencyField] })
  const choices = currencyChoices(currencies)

  let description
  if (code && code !== BASE_CURRENCY) {
    const info = resolveRate(currencies, code, rates)
    const number = parseDecimal(amount)
    if (info?.rate == null) {
      description = rates.loading
        ? `Завантажуємо курс ${code}…`
        : `Курс ${code} зараз недоступний — суму в гривнях буде показано, щойно він з’явиться`
    } else {
      const uah = Number.isFinite(number) ? formatUah(toUah(number, info)) : '—'
      description = `≈ ${uah} · ${formatRateLine(code, info.rate)}`
    }
  }

  return (
    <FormField
      id={`${formId}-${name}`}
      label={label}
      description={description}
      error={errors[name]?.message ?? errors[currencyField]?.message}
    >
      {(fieldProps) => (
        <AddonField>
          <AddonInput
            {...fieldProps}
            {...register(name)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
          />
          {choices.length > 1 ? (
            <EmbeddedSelect
              control={control}
              name={currencyField}
              label={`Валюта: ${label.toLowerCase()}`}
              mono
              options={choices.map((currency) => ({
                value: currency.code,
                label: currency.code,
                symbol: currencySymbol(currency.code, currency.kind),
              }))}
            />
          ) : (
            <Hint label="Гривня. Інші валюти додає власник у налаштуваннях («Валюти»)">
              <AddonText>₴</AddonText>
            </Hint>
          )}
        </AddonField>
      )}
    </FormField>
  )
}

/* ---------- одне вікно: «Новий товар» і редагування товару ---------- */

/**
 * Одне й те саме вікно для створення і редагування товару, без вкладок.
 * product — товар, який редагуємо (поля заповнюються його даними); без нього — новий товар.
 * Шапка → поля → нижня панель: 24px (gap-4).
 * Нижня панель (закріплена, і на телефоні теж): ліворуч перемикач «Друкувати етикетку»
 * (запам’ятовується на пристрої; увімкнено — етикетка друкується одразу після збереження),
 * праворуч «Зберегти» / «Додати»; 16px (gap-4). «Видалити» — у правій панелі товару.
 * toDocument — товар створюють із приходу: те саме вікно, але кількість («Кількість у приході»)
 * не стає залишком, а передається в onSaved(product, { quantity }) і йде рядком документа
 * (залишок додасться, коли прихід проведуть, — не двічі).
 */
export function ProductDialog({
  network,
  store,
  product,
  open,
  onOpenChange,
  onPrintLabel,
  initialValues,
  onSaved,
  toDocument = false,
  showPurchase = true,
}) {
  // Що відкрито — фіксуємо в момент відкриття: поки вікно закривається (зокрема після
  // видалення), заголовок і поля не змінюються
  const [shown, setShown] = useState(product ?? null)
  const [wasOpen, setWasOpen] = useState(open)
  const currencies = network.currencies ?? []
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setShown(product ?? null)
    }
  }
  // з приходу (toDocument) — без характеристик; усе — у вікні «Товарів»
  const fullWindow = !toDocument
  const isNew = !shown
  const title = isNew ? 'Новий товар' : 'Редагування товару'
  const printSettings = usePrinterSettings()
  const formId = `product-${store.id}`
  const form = useProductForm(EMPTY_PRODUCT, currencies)
  const {
    handleSubmit,
    reset,
    setError,
    formState: { isSubmitting, isDirty },
  } = form

  // розкриті розділи вікна (ключі SECTIONS); focusRef — куди поставити фокус після рендеру:
  // { open: key } — на перше поле розкритого розділу, { row: key } — на рядок згорнутого, { invalid: true } — на перше хибне поле
  const [expanded, setExpanded] = useState([])
  const focusRef = useRef(null)
  // кількість у магазині на момент відкриття: «Зберегти» без зміни кількості залишок не чіпає — інакше продажі й приходи,
  // що пройшли, поки вікно було відкрите, зникали з обліку (власник 2026-12-12: «да делай все»)
  const openedStock = useRef(null)
  // кількість, мінімум і одиниця на момент відкриття: точність одиниці (штуки — цілі) перевіряємо лише в тому, що змінили, —
  // старий товар з «2,5 шт» зберігається, як був
  const openedForm = useRef({ quantity: '', minStock: '', unit: 'pcs' })
  // Кожне відкриття — дані товару або порожня форма, головний вигляд
  const openedId = open ? (product?.id ?? 'new') : null
  useEffect(() => {
    if (!openedId) return
    setExpanded([])
    const blank = { ...EMPTY_PRODUCT, ...initialValues }
    // невідомий штрихкод з приходу ({ code }) — першим у «Штрихкодах»
    if (!blank.codes?.length && blank.code) blank.codes = [blank.code]
    const values = product ? productToForm(product, currencies, store.id) : blank
    reset(values)
    openedStock.current = product ? stockAt(product, store.id) : null
    openedForm.current = { quantity: values.quantity ?? '', minStock: values.minStock ?? '', unit: values.unit }
    // лише в момент відкриття, щоб зміни інших товарів не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId, reset])

  // розкрили клавішею чи мишею — фокус на першому полі розділу (пальцем — лишається на рядку); згорнули — на його рядку
  const toggleSection = (key, touch = false) => {
    const open = expanded.includes(key)
    focusRef.current = open ? { row: key } : { open: key, touch }
    setExpanded((list) => (open ? list.filter((k) => k !== key) : [...list, key]))
  }
  useEffect(() => {
    const want = focusRef.current
    const root = document.getElementById(formId)
    if (!want || !root || !open) return
    focusRef.current = null
    if (want.row) {
      root.querySelector(`[data-section="${want.row}"] [data-section-row]`)?.focus()
      return
    }
    const target = want.invalid
      ? root.querySelector('[aria-invalid="true"]')
      : root.querySelector(
          `[data-product-section="${want.open}"] :is(input:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]):not([aria-disabled="true"]), [role=combobox]:not([disabled]):not([aria-disabled="true"]))`
        )
    if (!want.touch) target?.focus({ preventScroll: true })
    // хибне поле — по центру. Розкритий розділ: низ розділу — до низу вікна, але його рядок не вище верху. На телефоні —
    // завжди (розділ відкривається нижче краю екрана); на ПК — лише коли перше поле не видно, щоб штрихкод і назва лишались
    const scroller = root.closest('[data-slot=dialog-body]')
    const smooth = window.matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto'
    if (want.invalid) {
      target?.scrollIntoView({ block: 'center', behavior: smooth })
      return
    }
    const section = root.querySelector(`[data-section="${want.open}"]`)
    if (!scroller || !section) return
    const box = scroller.getBoundingClientRect()
    const phone = window.matchMedia('(max-width: 639.98px)').matches
    if (!phone && target && target.getBoundingClientRect().bottom <= box.bottom) return
    const rect = section.getBoundingClientRect()
    const by = Math.min(rect.bottom - box.bottom, rect.top - box.top)
    if (by > 0) scroller.scrollBy({ top: by, behavior: smooth })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded])
  // «Додати» / «Зберегти» з помилкою — розкрити всі розділи з помилкою й поставити фокус на перше хибне поле
  const onInvalid = (errors) => {
    const bad = sectionsWithError(errors)
    focusRef.current = { invalid: true }
    setExpanded((list) => [...list, ...bad.filter((k) => !list.includes(k))])
  }

  const close = () => onOpenChange(false)
  // кількість у редагуванні змінює лише той, хто може провести інвентаризацію в цій точці
  const canCorrect = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')
  // тут людині видно лише «є / немає» (lib/rules stockMode): кількості в полі немає — так і пишемо
  const quantityPlaceholder = !isNew && ownStockSight(network, store.id) === 'have' ? 'видно лише «є / немає»' : '0'

  const liveSpecs = useWatch({ control: form.control, name: 'specs' })
  // вкладка «Характеристики» — поле форми specs (рядки { key, name, value })
  const specRows = liveSpecs ?? []
  const setSpecs = (next) => form.setValue('specs', next, { shouldDirty: true })
  // згорнутий розділ «Характеристики» — що всередині одним рядком: «Бренд: Bosch · Колір: чорний» чи «не вказано»
  const filledSpecs = specRows.filter((s) => s.name.trim() && s.value.trim())
  const specsSummary = filledSpecs.length ? filledSpecs.map((s) => `${s.name.trim()}: ${s.value.trim()}`).join(' · ') : 'не вказано'

  const onSubmit = async (values) => {
    let saved
    let quantity = 0
    // штуки — лише цілі, кг — до 3 знаків після коми (lib/units); підказка під полем
    for (const name of ['quantity', 'minStock']) {
      const text = String(values[name] ?? '').trim()
      const changed = text !== String(openedForm.current[name] ?? '').trim() || (name === 'minStock' && values.unit !== openedForm.current.unit)
      const problem = text && changed ? qtyError(text, values.unit) : null
      if (problem) {
        setExpanded((list) => (list.includes('stock') ? list : [...list, 'stock']))
        setError(name, { type: 'unit', message: problem }, { shouldFocus: true })
        return
      }
    }
    try {
      if (shown) {
        // кількість — окремо: змінилася — проведена інвентаризація цього товару («Рух товару»)
        const { quantity: newQuantity, discountMode: _m, discountValue: _v, ...rest } = values
        const next = Number(String(newQuantity ?? '').replace(',', '.')) || 0
        const typed = canCorrect && openedStock.current != null && Math.abs(next - openedStock.current) > 0.0005
        // кількість змінили, а залишок тим часом теж змінився (продали, провели прихід) — спершу показати, нічого не зберігаючи
        const live = stockAt(getProductById(shown.id) ?? shown, store.id)
        if (typed && Math.abs(live - openedStock.current) > 0.0005) {
          const text = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',')
          const was = openedStock.current
          openedStock.current = live
          setExpanded((list) => (list.includes('stock') ? list : [...list, 'stock']))
          setError('quantity', { type: 'server', message: `Залишок змінився: було ${text(was)}, зараз ${text(live)}. Перевірте кількість і збережіть ще раз.` }, { shouldFocus: true })
          return
        }
        const card = { ...rest, discount: formToRule(values) }
        // без правила «Бачити ціну закупівлі» поля немає — ціна закупівлі лишається як була
        if (!showPurchase) {
          card.purchasePrice = shown.purchasePrice == null ? '' : String(shown.purchasePrice)
          card.purchaseCurrency = shown.purchaseCurrency
        }
        saved = await updateProduct(shown.id, store.id, card)
        // лише якщо кількість справді змінили — інакше залишок лишається тим, що є зараз
        if (typed) correctStock(network.id, store.id, shown.id, next)
      } else {
        quantity = Number(String(values.quantity ?? '').replace(',', '.')) || 0
        const data = { ...values, discount: formToRule(values) }
        if (toDocument) {
          // з приходу: кількість іде рядком документа (стане залишком, коли прихід проведуть), а не в товар
          saved = await addProduct(network.id, store.id, { ...data, quantity: '' })
        } else {
          saved = await addProduct(network.id, store.id, data)
          // початковий залишок — проведений прихід (щоб у «Русі товару» було видно, звідки він)
          recordOpeningStock(network.id, store.id, saved, quantity)
        }
      }
      close()
      onSaved?.(saved, { quantity })
    } catch (error) {
      handleError(error, setError)
      return
    }
    // «Друкувати етикетку» увімкнено — одразу після збереження вікно «Друк етикетки»
    // (шаблон і кількість копій); товар уже збережено
    if (getPrinterSettings().labelOnSave) onPrintLabel?.(saved)
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      <DialogContent
        className="sm:max-w-3xl"
        // Esc у розкритому розділі (фокус у його полях чи на його рядку) — згорнути розділ, а не закрити вікно з усім введеним
        onEscapeKeyDown={(event) => {
          const key = document.activeElement?.closest?.('[data-section]')?.dataset.section
          if (!key || !expanded.includes(key)) return
          event.preventDefault()
          toggleSection(key)
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <form
          id={formId}
          noValidate
          onSubmit={handleSubmit(onSubmit, onInvalid)}
        >
          <ProductFields
            formId={formId}
            form={form}
            network={network}
            store={store}
            currencies={currencies}
            expanded={expanded}
            onToggle={toggleSection}
            onClose={close}
            quantityLocked={!isNew && !canCorrect}
            quantityPlaceholder={quantityPlaceholder}
            showPurchase={showPurchase}
            quantityLabel={toDocument ? 'Кількість у приході' : undefined}
            specsSlot={fullWindow ? <SpecsTab networkId={network.id} rows={specRows} onChange={setSpecs} /> : null}
            specsSummary={specsSummary}
          />
        </form>

        {/*
          Перемикач «Друкувати етикетку» ліворуч, «Зберегти» / «Додати» праворуч — в один ряд і на телефоні
        */}
        <DialogFooter split>
          <label
            htmlFor={`${formId}-print`}
            className="flex min-h-9 shrink-0 cursor-pointer items-center gap-2 text-sm"
          >
            <Switch
              id={`${formId}-print`}
              checked={printSettings.labelOnSave}
              onCheckedChange={(checked) => savePrinterSettings({ labelOnSave: checked })}
            />
            Друкувати етикетку
          </label>
          <Button
            type="submit"
            form={formId}
            className="max-sm:flex-1"
            disabled={isSubmitting || (!isNew && !isDirty)}
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting
              ? isNew
                ? 'Додаємо…'
                : 'Зберігаємо…'
              : isNew
                ? 'Додати'
                : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
