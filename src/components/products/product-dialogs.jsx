import { useEffect, useMemo, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, ScanBarcode } from 'lucide-react'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'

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
import { AddonButton, AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { BarcodeNames } from '@/components/products/barcode-names'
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
  MAX_PRODUCT_PHOTOS,
  ProductError,
  UNITS,
  updateProduct,
} from '@/lib/products'
import { SpecsTab } from '@/components/products/product-specs'
import { EMPTY_PRODUCT, formToRule, makeProductSchema, productToForm } from '@/lib/product-schema'
import { groupPath, groupsOf, groupTree, inheritedText } from '@/lib/discounts'
import { FormSection } from '@/components/form-section'
import { can, ownStockSight } from '@/lib/networks'
import { isVatPayerNetwork } from '@/lib/prro'
import { VAT_ORDER, VAT_RATES } from '@/lib/vat'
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
const PAIR = 'grid gap-6 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end'

/**
 * Поля товару (рішення власника 2026-11-30, як у Shopify / Square: «спершу видно лише головне»): назва → ціна продажу +
 * штрихкод → фото → згорнуті розділи зі змістом одним рядком: «Ціни й залишок» (закупівля, артикул, ПДВ, кількість,
 * мінімальний залишок; у новому товарі — розгорнуто), «Характеристики», «Група й знижка на касі». Розділ з помилкою
 * розгортається сам. «(необов’язково)» не пишемо — обов’язкова лише назва.
 * Між рядами полів — 24px; підпис → поле — 8px; з sm пари полів — у ряд через 12px (PAIR). Вікно 768px (власник 2026-12-09, A1).
 */
function ProductFields({ formId, form, network, currencies, quantityLocked = false, quantityPlaceholder = '0', quantityLabel = 'Кількість у магазині', showPurchase = true, vatPayer = false, specsSlot = null, specsSummary = '' }) {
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
  // камера для поля штрихкоду (телефон і планшет): яке поле заповнюємо скануванням
  const [scanFor, setScanFor] = useState(null)
  // що в згорнутих розділах — одним рядком (рішення власника 2026-11-30)
  const [sale, saleCur, purchase, purchaseCur, qtyValue, minValue, groupId, discountMode, discountValue] = useWatch({
    control,
    name: ['salePrice', 'saleCurrency', 'purchasePrice', 'purchaseCurrency', 'quantity', 'minStock', 'groupId', 'discountMode', 'discountValue'],
  })
  const groups = useMemo(() => groupsOf(network), [network])
  const short = UNITS[unit]?.short ?? ''
  const money = (v, cur) => `${String(v).trim()} ${cur && cur !== BASE_CURRENCY ? cur : '₴'}`
  const stockSummary = [
    String(sale ?? '').trim() && `продаж ${money(sale, saleCur)}`,
    showPurchase && String(purchase ?? '').trim() && `закупівля ${money(purchase, purchaseCur)}`,
    String(qtyValue ?? '').trim() && `${String(qtyValue).trim()} ${short}`,
    String(minValue ?? '').trim() && `мін. ${String(minValue).trim()}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const discountShort = discountMode === 'off' ? 'без знижок' : discountMode === 'percent' && discountValue ? `знижка до ${discountValue} %` : discountMode === 'amount' && discountValue ? `знижка до ${discountValue} ₴` : groupId ? 'знижка як у групи' : 'знижка як у мережі'
  const groupSummary = `${groupId ? (groupPath(groups, groupId) || 'Група') : 'Без групи'} · ${discountShort}`
  const stockErrors = Boolean(errors.salePrice || errors.saleCurrency || errors.purchasePrice || errors.quantity || errors.unit || errors.minStock || errors.vat)

  const text = (name, label, props = {}, extra = {}) => (
    <FormField id={`${formId}-${name}`} label={label} error={errors[name]?.message} {...extra}>
      {(fieldProps) => (
        <Input {...fieldProps} {...register(name)} autoComplete="off" {...props} />
      )}
    </FormField>
  )

  // Штрихкод: вписати або сканером; на сенсорних пристроях праворуч у полі — камера («Згенерувати» прибрано 2026-11-29)
  const barcode = (name, label, props = {}) => (
    <FormField id={`${formId}-${name}`} label={label} error={errors[name]?.message}>
      {(fieldProps) => {
        const field = (
          <AddonField>
            <AddonInput {...fieldProps} {...register(name)} maxLength={50} spellCheck={false} autoComplete="off" {...props} />
            {/* штрихкод камерою — лише на сенсорних пристроях (телефон, планшет), рішення власника 2026-11-28 */}
            {name === 'code' && (
              <AddonButton aria-label="Сканувати штрихкод камерою" className="pointer-fine:hidden" onClick={() => setScanFor(name)}>
                <ScanBarcode aria-hidden="true" />
              </AddonButton>
            )}
          </AddonField>
        )
        // як цей товар називають інші мережі — список під полем, вибирати не обов’язково (власник 2026-12-09)
        return name === 'code' ? <BarcodeNames form={form} networkId={network?.id} inputId={fieldProps.id}>{field}</BarcodeNames> : field
      }}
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
  // Ставка ПДВ — лише для мережі-платника ПДВ (ГО з ІПН у ДПС); пів рядка з sm, як ціна
  const vatField = vatPayer && (
    <div className={PAIR}>
      <FormField id={`${formId}-vat`} label="Ставка ПДВ">
        {(fieldProps) => (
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
        )}
      </FormField>
    </div>
  )
  const quantityField = (
    <FormField id={`${formId}-quantity`} label={quantityLabel} error={errors.quantity?.message ?? errors.unit?.message}>
      {(fieldProps) => (
        <AddonField>
          <AddonInput {...fieldProps} {...register('quantity')} inputMode="decimal" autoComplete="off" placeholder={quantityPlaceholder} disabled={quantityLocked} />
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
          <AddonInput {...fieldProps} {...register('minStock')} inputMode="decimal" autoComplete="off" placeholder="0" />
          <AddonText>{UNITS[unit]?.short ?? ''}</AddonText>
        </AddonField>
      )}
    </FormField>
  )
  // характеристики (Бренд → Bosch…; рішення власника 2026-12-01: не вкладкою, а розділом, що згортається, як «Група й знижка»)
  const specsSection = specsSlot && (
    <FormSection title="Характеристики" summary={specsSummary} forceOpen={Boolean(errors.specs)}>
      {specsSlot}
    </FormSection>
  )
  const groupSection = (
    <FormSection title="Група й знижка на касі" summary={groupSummary} forceOpen={Boolean(errors.discountValue)}>
      <GroupAndDiscount formId={formId} form={form} network={network} />
    </FormSection>
  )

  return (
    <div className="flex flex-col gap-6">
      <BarcodeScannerDialog
        open={Boolean(scanFor)}
        onOpenChange={(open) => !open && setScanFor(null)}
        onDetected={(code) => {
          setValue(scanFor, code, { shouldDirty: true, shouldValidate: true })
          setScanFor(null)
        }}
      />
      {errors.root?.server && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errors.root.server.message}</AlertDescription>
        </Alert>
      )}

      {/* звичайний товар — інших немає (власник 2026-12-06: «удали вообще вариантные товары»); порядок (власник 2026-12-09: «вверх слева
          штрихкод потом код товара а потом название»): штрихкод + артикул → назва → фото → «Ціни й залишок» (закупівля + продаж,
          кількість + мінімум; розгорнуто) → «Група й знижка на касі». Штрихкод — перше поле: відкрили вікно — одразу сканують */}
        <>
          {/* Штрихкод — цифри з упаковки (EAN-13); Артикул — свій код товару в магазині (літери й цифри: «MD905-BL-M») */}
          <div className={PAIR}>
            {barcode('code', 'Штрихкод', { inputMode: 'numeric', placeholder: 'Сканувати або вписати' })}
            {text('sku', 'Артикул', { maxLength: 50, spellCheck: false, placeholder: 'Наприклад: MD905-BL-M' })}
          </div>
          {nameField}
          {photosField}
          <div className="flex flex-col">
            <FormSection title={showPurchase ? 'Ціни й залишок' : 'Ціна й залишок'} summary={stockSummary} defaultOpen forceOpen={stockErrors}>
              <div className={PAIR}>
                {purchaseField}
                {salePriceField}
              </div>
              {vatField}
              <div className={PAIR}>
                {quantityField}
                {minField}
              </div>
            </FormSection>
            {specsSection}
            {groupSection}
          </div>
        </>
    </div>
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
  const printSettings = usePrinterSettings()
  const formId = `product-${store.id}`
  const form = useProductForm(EMPTY_PRODUCT, currencies)
  const {
    handleSubmit,
    reset,
    setError,
    formState: { isSubmitting, isDirty },
  } = form

  // Кожне відкриття — дані товару або порожня форма
  const openedId = open ? (product?.id ?? 'new') : null
  useEffect(() => {
    if (!openedId) return
    reset(
      product ? productToForm(product, currencies, store.id) : { ...EMPTY_PRODUCT, ...initialValues }
    )
    // лише в момент відкриття, щоб зміни інших товарів не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId, reset])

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
    try {
      if (shown) {
        // кількість — окремо: змінилася — проведена інвентаризація цього товару («Рух товару»)
        const { quantity: newQuantity, discountMode: _m, discountValue: _v, ...rest } = values
        const card = { ...rest, discount: formToRule(values) }
        // без правила «Бачити ціну закупівлі» поля немає — ціна закупівлі лишається як була
        if (!showPurchase) {
          card.purchasePrice = shown.purchasePrice == null ? '' : String(shown.purchasePrice)
          card.purchaseCurrency = shown.purchaseCurrency
        }
        saved = await updateProduct(shown.id, store.id, card)
        if (canCorrect) {
          correctStock(network.id, store.id, shown.id, Number(String(newQuantity ?? '').replace(',', '.')) || 0)
        }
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
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {isNew ? 'Новий товар' : 'Редагування товару'}
          </DialogTitle>
        </DialogHeader>

        <form
          id={formId}
          noValidate
          onSubmit={handleSubmit(onSubmit)}
        >
          {/* без вкладок (рішення власника 2026-12-01): усе на одній сторінці розділами; характеристики — розділом, що згортається */}
          <ProductFields
            formId={formId}
            form={form}
            network={network}
            currencies={currencies}
            quantityLocked={!isNew && !canCorrect}
            quantityPlaceholder={quantityPlaceholder}
            showPurchase={showPurchase}
            quantityLabel={toDocument ? 'Кількість у приході' : undefined}
            vatPayer={isVatPayerNetwork(network)}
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
