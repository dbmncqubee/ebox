import { useEffect, useMemo, useRef, useState } from 'react'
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
  getProductsSnapshot,
  MAX_PRODUCT_PHOTOS,
  ProductError,
  saveVariantGroup,
  stockAt,
  UNITS,
  updateProduct,
} from '@/lib/products'
import { emptyVariants, hasVariants, isKept, sharedPhotosOf, variantDefaults, variantMinDefault, variantRows, variantsOf, VariantsTab } from '@/components/products/product-variants'
import { SpecsTab } from '@/components/products/product-specs'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { newId } from '@/lib/utils'
import { EMPTY_PRODUCT, formToPayroll, formToRule, makeProductSchema, productToForm } from '@/lib/product-schema'
import { canFinance } from '@/lib/finance'
import { groupPath, groupsOf, groupTree, inheritedText } from '@/lib/discounts'
import { FormSection } from '@/components/form-section'
import { can, ownStockSight, soloOf } from '@/lib/networks'
import { isVatPayerNetwork } from '@/lib/prro'
import { VAT_ORDER, VAT_RATES } from '@/lib/vat'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { correctStock, recordOpeningStock, recordOpeningStocks } from '@/lib/stock-docs'
import { Hint } from '@/components/ui/tooltip'
import { ListBox, SwitchRow } from '@/components/list-box'
import { emptySerial, InstanceList, InstancesTab, keptRows, serialOf, serialPayload, serialProblem, SerialFields, stockCount, useInstanceConflicts } from '@/components/products/product-serials'
import { instancesOf, serialFields } from '@/lib/serial-core'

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
 * Пара полів в один ряд (з sm): стовпці через 16px; підпис і поле — в одному рядку сітки з сусідом
 * (subgrid — поля стоять рівно, навіть коли підпис чи пояснення в одного довше). На телефоні — одне під одним, 16px.
 */
const PAIR = 'grid gap-3 sm:grid-cols-2 sm:gap-y-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end'

/**
 * Поля товару (рішення власника 2026-11-30, як у Shopify / Square: «спершу видно лише головне»): назва → ціна продажу +
 * штрихкод → фото → згорнуті розділи зі змістом одним рядком: «Закупівля й залишок» (закупівля, артикул, ПДВ, кількість,
 * мінімальний залишок; у новому товарі — розгорнуто), «Група й знижка на касі», «Зарплата продавцю». Розділ з помилкою
 * розгортається сам. «(необов’язково)» не пишемо — обов’язкова лише назва.
 * Між полями — 16px усюди; підпис → поле — 8px; з sm пари полів — у ряд (PAIR).
 */
function ProductFields({ formId, form, network, currencies, quantityLocked = false, quantityPlaceholder = '0', quantityLabel = 'Кількість у магазині', showPurchase = true, vatPayer = false, withVariants = false, serial = false, stockOpen = false }) {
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
  const [purchase, purchaseCur, qtyValue, minValue, sku, groupId, discountMode, discountValue, payrollValue, payrollType] = useWatch({
    control,
    name: ['purchasePrice', 'purchaseCurrency', 'quantity', 'minStock', 'sku', 'groupId', 'discountMode', 'discountValue', 'payrollValue', 'payrollType'],
  })
  const groups = useMemo(() => groupsOf(network), [network])
  const short = UNITS[unit]?.short ?? ''
  const stockSummary = [
    showPurchase && String(purchase ?? '').trim() && `закупівля ${String(purchase).trim()} ${purchaseCur && purchaseCur !== BASE_CURRENCY ? purchaseCur : '₴'}`,
    !withVariants && !serial && String(qtyValue ?? '').trim() && `${String(qtyValue).trim()} ${short}`,
    String(minValue ?? '').trim() && `мін. ${String(minValue).trim()}`,
    !withVariants && String(sku ?? '').trim(),
  ]
    .filter(Boolean)
    .join(' · ')
  const discountShort = discountMode === 'off' ? 'без знижок' : discountMode === 'percent' && discountValue ? `знижка до ${discountValue} %` : discountMode === 'amount' && discountValue ? `знижка до ${discountValue} ₴` : groupId ? 'знижка як у групи' : 'знижка як у мережі'
  const groupSummary = `${groupId ? (groupPath(groups, groupId) || 'Група') : 'Без групи'} · ${discountShort}`
  const payrollSummary = String(payrollValue ?? '').trim() ? `${String(payrollValue).trim()} ${payrollType === 'percent' ? '% від продажу' : '₴ за од.'}` : 'як у групи чи схеми працівника'
  const stockErrors = Boolean(errors.purchasePrice || errors.sku || errors.quantity || errors.unit || errors.minStock || errors.vat)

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
      {(fieldProps) => (
        <AddonField>
          <AddonInput {...fieldProps} {...register(name)} maxLength={50} spellCheck={false} autoComplete="off" {...props} />
          {/* штрихкод камерою — лише на сенсорних пристроях (телефон, планшет), рішення власника 2026-11-28 */}
          {name === 'code' && (
            <AddonButton aria-label="Сканувати штрихкод камерою" className="pointer-fine:hidden" onClick={() => setScanFor(name)}>
              <ScanBarcode aria-hidden="true" />
            </AddonButton>
          )}
        </AddonField>
      )}
    </FormField>
  )

  return (
    <div className="flex flex-col gap-3">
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

      {text(
        'name',
        'Назва товару',
        { maxLength: 200, placeholder: withVariants ? 'Наприклад: Шолом Virtue MD-905' : 'Наприклад: Молоко 2,5% 900 г' },
        withVariants ? { description: 'Без кольору й розміру — їх додадуть варіанти: «Шолом Virtue MD-905 (Синій M)»' } : {}
      )}

      {/* головне (рішення власника 2026-11-30, як у Shopify / Square): ціна продажу й штрихкод; решта — розділами нижче */}
      {withVariants && <p className="-mb-1 text-xs text-muted-foreground">Ціни й фото — для всіх варіантів, де не вписано своїх.</p>}
      <div className={PAIR}>
        <PriceField formId={formId} form={form} name="salePrice" currencyField="saleCurrency" label="Ціна продажу" currencies={currencies} rates={rates} />
        {/* товар з характеристиками: штрихкод — у кожного варіанту (таблиця нижче) */}
        {!withVariants && barcode('code', 'Штрихкод', { inputMode: 'numeric', placeholder: 'Сканувати або вписати' })}
      </div>

      <FormField
        id={`${formId}-photos`}
        label="Фото"
        description={
          withVariants
            ? `Для варіантів без своїх фото (свої — у таблиці нижче). До ${MAX_PRODUCT_PHOTOS} фото, до 10 МБ`
            : `До ${MAX_PRODUCT_PHOTOS} фото: JPG, PNG, WebP або GIF, до 10 МБ`
        }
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

      <div className="flex flex-col">
        <FormSection title={showPurchase ? 'Закупівля й залишок' : 'Залишок'} summary={stockSummary} defaultOpen={stockOpen} forceOpen={stockErrors}>
          {/* Артикул — свій код товару в магазині (літери й цифри: «MD905-BL-M»); Штрихкод — цифри з упаковки (EAN-13) */}
          <div className={PAIR}>
            {/* ціна закупівлі — лише з правилом «Бачити ціну закупівлі» */}
            {showPurchase && <PriceField formId={formId} form={form} name="purchasePrice" currencyField="purchaseCurrency" label="Ціна закупівлі" currencies={currencies} rates={rates} />}
            {!withVariants && text('sku', 'Артикул', { maxLength: 50, spellCheck: false, placeholder: 'Наприклад: MD905-BL-M' })}
          </div>
          {/* Ставка ПДВ — лише для мережі-платника ПДВ (ГО з ІПН у ДПС); пів рядка з sm, як ціна */}
          {vatPayer && (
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
          )}

          <div className={PAIR}>
          {withVariants || serial ? (
            // товар з характеристиками: кількість — у кожного варіанту; з унікальними номерами — скільки екземплярів; тут лише одиниця
            <FormField id={`${formId}-unit`} label="Одиниця виміру">
              {(fieldProps) => (
                <Controller
                  control={control}
                  name="unit"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id={fieldProps.id} aria-describedby={fieldProps['aria-describedby']} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {Object.entries(UNITS).map(([value, u]) => (
                          <SelectItem key={value} value={value}>
                            {u.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </FormField>
          ) : (
          <FormField
            id={`${formId}-quantity`}
            label={quantityLabel}
                error={errors.quantity?.message ?? errors.unit?.message}
          >
            {(fieldProps) => (
              <AddonField>
                <AddonInput
                  {...fieldProps}
                  {...register('quantity')}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={quantityPlaceholder}
                  disabled={quantityLocked}
                />
                <EmbeddedSelect
                  control={control}
                  name="unit"
                  label="Одиниця виміру"
                  options={Object.entries(UNITS).map(([value, unit]) => ({ value, label: unit.short }))}
                />
              </AddonField>
            )}
          </FormField>
          )}
          <FormField id={`${formId}-min`} label="Мінімальний залишок" description={withVariants ? 'Для варіантів, де не вписано свого (таблиця нижче)' : undefined} error={errors.minStock?.message}>
            {(fieldProps) => (
              <AddonField>
                <AddonInput {...fieldProps} {...register('minStock')} inputMode="decimal" autoComplete="off" placeholder="0" />
                <AddonText>{UNITS[unit]?.short ?? ''}</AddonText>
              </AddonField>
            )}
          </FormField>
          </div>


        </FormSection>
        <FormSection title="Група й знижка на касі" summary={groupSummary} forceOpen={Boolean(errors.discountValue)}>
          <GroupAndDiscount formId={formId} form={form} network={network} />
        </FormSection>
        {canFinance(network) && (
          <FormSection title="Зарплата продавцю" summary={payrollSummary} forceOpen={Boolean(errors.payrollValue)}>
            <PayrollField formId={formId} form={form} />
          </FormSection>
        )}
      </div>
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

const PAYROLL_TYPES = [
  { value: 'fixed', label: '₴ за од.' },
  { value: 'percent', label: '% від продажу' },
]

/**
 * «Зарплата продавцю» (рішення власника 2026-11-30; лише з правилом «Фінанси»): за цей товар — сума за одиницю чи відсоток,
 * для всіх працівників. Сильніше за групу й «Усі товари» в схемі людини; слабше лише за правило саме цього товару в її схемі.
 */
function PayrollField({ formId, form }) {
  const {
    control,
    register,
    formState: { errors },
  } = form
  return (
    <div className={PAIR}>
      <FormField id={`${formId}-payroll`} label="За один проданий" error={errors.payrollValue?.message} description="Порожньо — як у групи чи схеми працівника">
        {(fieldProps) => (
          <AddonField>
            <AddonInput {...fieldProps} {...register('payrollValue')} inputMode="decimal" autoComplete="off" placeholder="—" />
            <EmbeddedSelect control={control} name="payrollType" label="Зарплата продавцю: одиниця" options={PAYROLL_TYPES} />
          </AddonField>
        )}
      </FormField>
    </div>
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
  // вид товару (рішення власника 2026-11-27): звичайний — без вкладки «Варіанти»; з варіантами — своє вікно.
  // Наявний товар — за ним самим (є variant — з варіантами), новий — що вибрали в меню «Додати товар»
  const [variantKind, setVariantKind] = useState(product ? Boolean(product.variant) : false)
  const [wasOpen, setWasOpen] = useState(open)
  const currencies = network.currencies ?? []
  // зарплата продавцю за товар — лише з правилом «Фінанси»; без нього поле не видно й правило лишається як було
  const payrollOf = (values) => (canFinance(network) ? { payroll: formToPayroll(values) } : {})
  // таблиця варіантів — свій стан (не у формі): характеристики й рядки варіантів (components/products/product-variants.jsx)
  const [variants, setVariantsState] = useState(emptyVariants)
  const [variantsDirty, setVariantsDirty] = useState(false)
  const [tab, setTab] = useState('main')
  // таблиця варіантів — на «Основне» під полями (рішення власника 2026-11-27): показати її з помилкою
  const variantsRef = useRef(null)
  const showVariants = () => {
    setTab('main')
    requestAnimationFrame(() => variantsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }
  const setVariants = (next) => {
    setVariantsState(next)
    setVariantsDirty(true)
  }
  // унікальні номери (components/products/product-serials.jsx): назви номерів і екземпляри — свій стан, як і варіанти
  const [serial, setSerialState] = useState(emptySerial)
  const [serialDirty, setSerialDirty] = useState(false)
  const setSerial = (next) => {
    setSerialState(next)
    setSerialDirty(true)
  }
  const serialRef = useRef(null)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setShown(product ?? null)
      setVariantKind(product ? Boolean(product.variant) : false)
      setVariantsState(product?.variant ? variantsOf(product, getProductsSnapshot(), store.id, currencies) : emptyVariants())
      setVariantsDirty(false)
      setSerialState(product ? serialOf(product, getProductsSnapshot()) : emptySerial())
      setSerialDirty(false)
      setTab('main')
    }
  }
  // з приходу (toDocument) — лише звичайний товар; вкладки — у вікні «Товарів»
  const tabsOn = !toDocument
  const variantsOn = tabsOn && variantKind
  // є заповнені характеристики варіантів (колір → чорний…)
  const hasRows = tabsOn && hasVariants(variants)
  // вікно товару з варіантами — завжди у вигляді «з варіантами» (артикул, код, кількість — у кожного варіанту)
  const withVariants = variantsOn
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
    // товар з характеристиками: назва без характеристик, ціни й фото — товару (найчастіші серед варіантів без своїх)
    const all = product?.variant ? getProductsSnapshot() : null
    reset(
      product?.variant
        ? {
            ...productToForm({ ...product, ...variantDefaults(product, all) }, currencies, store.id),
            name: product.variant.base || product.name,
            // мінімальний залишок товару — найчастіший серед варіантів (свої — у таблиці варіантів)
            minStock: (() => {
              const n = variantMinDefault(product, all, store.id)
              return n ? String(n).replace('.', ',') : ''
            })(),
            ...(sharedPhotosOf(product, all) ?? {}),
          }
        : product
          ? productToForm(product, currencies, store.id)
          : { ...EMPTY_PRODUCT, ...initialValues }
    )
    // лише в момент відкриття, щоб зміни інших товарів не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId, reset])

  const close = () => onOpenChange(false)
  // кількість у редагуванні змінює лише той, хто може провести інвентаризацію в цій точці
  const canCorrect = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')
  // тут людині видно лише «є / немає» (lib/rules stockMode): кількості в полі немає — так і пишемо
  const quantityPlaceholder = !isNew && ownStockSight(network, store.id) === 'have' ? 'видно лише «є / немає»' : '0'

  const canDelete = can(network, store.id, 'productsDelete')
  // ціни й фото товару — одразу сірими підказками в таблиці варіантів, на кожне введення
  const [livePurchase, livePurchaseCurrency, liveSale, liveSaleCurrency, livePhotos, liveMain, liveMin, liveSpecs] = useWatch({
    control: form.control,
    name: ['purchasePrice', 'purchaseCurrency', 'salePrice', 'saleCurrency', 'photos', 'mainPhoto', 'minStock', 'specs'],
  })
  // вкладка «Характеристики» — поле форми specs (рядки { key, name, value })
  const specRows = liveSpecs ?? []
  const setSpecs = (next) => form.setValue('specs', next, { shouldDirty: true })
  const specCount = specRows.filter((s) => s.name.trim() && s.value.trim()).length

  // ---- унікальні номери ----
  const productsNow = getProductsSnapshot()
  // товари, які це вікно змінює (уся група варіантів): їхні номери рахуємо з вікна, а не з каталогу
  const groupProducts = useMemo(
    () => (!shown ? [] : shown.variant?.groupId ? productsNow.filter((p) => p.networkId === shown.networkId && p.variant?.groupId === shown.variant.groupId) : [shown]),
    [shown, productsNow]
  )
  const groupIds = useMemo(() => groupProducts.map((p) => p.id), [groupProducts])
  const placeName = useMemo(() => {
    const names = new Map([...(network.stores ?? []), ...(network.warehouses ?? [])].map((l) => [l.id, l.name]))
    return (id) => names.get(id) ?? ''
  }, [network])
  const conflicts = useInstanceConflicts(serial, productsNow, network.id, groupIds, placeName)
  const wasSerial = groupProducts.some((p) => serialFields(p).length > 0)
  const savedInstances = groupProducts.reduce((acc, p) => acc + instancesOf(p).length, 0)
  const groupStock = groupProducts.reduce((acc, p) => acc + Object.values(p.stock ?? {}).reduce((a, q) => a + (Number(q) || 0), 0), 0)
  // увімкнути — лише товару без залишку; вимкнути — лише без екземплярів
  const serialLocked = !isNew && (wasSerial ? savedInstances > 0 : groupStock > 0)
  const serialHint = wasSerial && savedInstances > 0
    ? `Є екземпляри (${savedInstances}) — вимкнути не можна`
    : !isNew && !wasSerial && groupStock > 0
      ? 'Товар уже має залишок — унікальні номери вмикаються лише для товару без залишку'
      : 'Номер рами, двигуна, IMEI — кожен екземпляр окремо, номер не повторюється ніколи'
  // є збережені екземпляри — назви номерів лише перейменовуються й додаються в кінець (номери стоять за порядком назв:
  // прибрана назва зсунула б номери проданих)
  const lockedFields = useMemo(() => {
    const any = Object.values(serial.rows).some((rows) => rows.some((r) => r.saved))
    return new Set(any ? serial.fields.map((_, i) => i) : [])
  }, [serial.rows, serial.fields])
  const instanceTotal = Object.values(serial.rows).reduce((acc, rows) => acc + keptRows(rows).length, 0)
  /** Рядки екземплярів варіанту: за ключем, а збереженого варіанту — і за його id (значення характеристик могли перейменувати). */
  const serialRowsKey = (key, productId) => {
    if (serial.rows[key] || !productId) return key
    return Object.entries(serial.rows).find(([, rows]) => rows.some((r) => r.productId === productId))?.[0] ?? key
  }
  /** Перевірка перед збереженням: є проблема — показати її біля екземплярів і не зберігати. */
  const serialFailed = () => {
    const problem = serialProblem(serial, conflicts)
    if (!problem) return false
    setSerialState((s) => ({ ...s, error: problem }))
    if (!isNew && tabsOn && serial.on && Object.values(serial.rows).some((rows) => rows.length)) setTab('instances')
    else {
      setTab('main')
      requestAnimationFrame(() => serialRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    }
    return true
  }

  /**
   * Зберегти товар з характеристиками: кожен варіант — окремий товар (lib/products saveVariantGroup, одним записом).
   * Спершу перевірка рядків (числа, однакові штрихкоди між варіантами) — помилка над таблицею варіантів.
   * plain — характеристики прибрали, лишився один варіант: він знову звичайний товар.
   * → перший створений / змінений товар або undefined (помилка показана).
   */
  const saveVariants = async (values, { plain = false } = {}) => {
    const fail = (message) => {
      setVariantsState((v) => ({ ...v, error: message }))
      showVariants()
    }
    let list
    let all = []
    if (plain) {
      list = [{ key: '', options: [], row: { id: shown.id, sku: values.sku, code: values.code, price: '', purchase: '', photos: null, mainPhoto: 0, qty: '' } }]
    } else {
      all = variantRows(variants, shown, store.id, currencies)
      list = all.filter((x) => isKept(x.row))
      if (!list.length) return fail('Потрібен хоча б один варіант — поверніть прибрані або додайте значення')
      const seen = new Map()
      const money = /^\d{1,12}([.,]\d{1,8})?$/
      for (const { key, row } of list) {
        if (row.price && !money.test(row.price)) return fail(`Варіант «${key}»: ціна — число, наприклад 125,50`)
        if (row.purchase && !money.test(row.purchase)) return fail(`Варіант «${key}»: закупівля — число, наприклад 80,00`)
        if (row.qty && !/^\d{1,9}([.,]\d{1,3})?$/.test(row.qty)) return fail(`Варіант «${key}»: кількість — число, наприклад 2`)
        if (row.min && !/^\d{1,9}([.,]\d{1,3})?$/.test(String(row.min).trim())) return fail(`Варіант «${key}»: мінімальний залишок — число, наприклад 3`)
        // штрихкод — унікальний; артикул у варіантів може бути однаковий (рішення власника 2026-11-29)
        const value = String(row.code ?? '').trim()
        if (value) {
          const k = value.toLocaleLowerCase('uk')
          if (seen.has(k)) return fail(`Варіанти «${seen.get(k)}» і «${key}» мають однаковий штрихкод «${value}»`)
          seen.set(k, key)
        }
      }
    }
    const { quantity: _q, discountMode: _m, discountValue: _v, payrollType: _pt, payrollValue: _pv, sku: _s, code: _c, purchasePrice, purchaseCurrency, ...rest } = values
    const attributes = variants.attributes
      .map((a) => ({ name: a.name.trim(), values: a.values.filter((v) => list.some((x) => x.options.some((o) => o.name === a.name.trim() && o.value === v))) }))
      .filter((a) => a.name && a.values.length)
    // унікальні номери: назви — спільні для групи (shared), екземпляри — у кожного варіанту свої
    const shared = { ...rest, discount: formToRule(values), ...payrollOf(values), attributes, ...(showPurchase ? { purchasePrice, purchaseCurrency } : {}), serial: serial.on ? serialPayload(serial, '', store.id).serial : null }
    const instancesOfItem = (key, row) => {
      if (!serial.on) return {}
      const { instances, instancesRemoved } = serialPayload(serial, serialRowsKey(key, row.id), store.id)
      return { instances, instancesRemoved }
    }
    const serialQty = (key, row) => String(stockCount(serial.rows[serialRowsKey(key, row.id)], store.id))
    const removeIds = plain ? [] : all.filter((x) => x.row.id && x.row.remove).map((x) => x.row.id)
    const { created, updated } = await saveVariantGroup(network.id, store.id, {
      groupId: shown?.variant?.groupId ?? newId(),
      shared,
      removeIds,
      plain,
      items: list.map(({ key, options, row }) => ({
        id: row.id,
        options,
        sku: row.sku ?? '',
        code: row.code ?? '',
        salePrice: row.price,
        saleCurrency: row.saleCurrency,
        ...(showPurchase ? { purchasePrice: row.purchase, purchaseCurrency: row.purchaseCurrency } : {}),
        photos: row.photos,
        mainPhoto: row.mainPhoto ?? 0,
        // з унікальними номерами кількість — скільки екземплярів у цій точці
        quantity: row.id ? '' : serial.on ? serialQty(key, row) : row.qty,
        // свій мінімальний залишок (порожньо — як у товару)
        minStock: String(row.min ?? '').trim(),
        ...instancesOfItem(key, row),
      })),
    })
    // нові — початковий залишок проведеним приходом; наявні — змінена кількість — інвентаризацією (як у звичайного товару)
    recordOpeningStocks(network.id, store.id, created.map((p) => ({ product: p, quantity: stockAt(p, store.id) })))
    if (canCorrect && (!plain || serial.on)) {
      for (const { key, row } of list) {
        if (!row.id) continue
        const p = updated.find((u) => u.id === row.id)
        const qty = serial.on ? Number(serialQty(key, row)) : Number(String(row.qty ?? '').replace(',', '.')) || 0
        if (p && qty !== stockAt(p, store.id)) correctStock(network.id, store.id, p.id, qty)
      }
    }
    return created[0] ?? updated[0]
  }

  const onSubmit = async (values) => {
    let saved
    let quantity = 0
    let docInstances
    // унікальні номери: усі номери вписано й жоден не повторюється в мережі — інакше не зберігаємо
    if (serialFailed()) return
    // товар з характеристиками (або був ним) — окремим шляхом
    const wasVariant = Boolean(shown?.variant)
    if (variantsOn && isNew && !hasRows) {
      setVariantsState((v) => ({ ...v, error: 'Додайте характеристику й значення — наприклад «Колір: Чорний, Синій».' }))
      showVariants()
      return
    }
    if (hasRows || wasVariant) {
      if (!hasRows) {
        // характеристики прибрали: можна, лише коли лишився один варіант
        const count = getProductsSnapshot().filter((p) => p.networkId === shown.networkId && p.variant?.groupId === shown.variant.groupId).length
        if (count > 1) {
          setVariantsState((v) => ({ ...v, error: `У товару ${count} варіантів — щоб прибрати характеристики, спершу залиште один (× у рядках).` }))
          showVariants()
          return
        }
      }
      try {
        saved = await saveVariants(values, { plain: !hasRows })
      } catch (error) {
        if (/номер|екземпляр/i.test(error?.message ?? '') && serial.on) {
          setSerialState((s) => ({ ...s, error: error.message }))
          setTab(isNew ? 'main' : 'instances')
          return
        }
        setVariantsState((v) => ({ ...v, error: error?.message || 'Не вдалося зберегти варіанти. Спробуйте ще раз.' }))
        showVariants()
        return
      }
      if (!saved) return
      close()
      onSaved?.(saved, { quantity: 0 })
      if (getPrinterSettings().labelOnSave) onPrintLabel?.(saved)
      return
    }
    try {
      // унікальні номери: назви й екземпляри (звичайний товар — ключ ''); кількість = екземпляри у залишку тут
      const serialData = serialPayload(serial, '', store.id)
      const serialQty = stockCount(serial.rows[''], store.id)
      if (shown) {
        // кількість — окремо: змінилася — проведена інвентаризація цього товару («Рух товару»)
        const { quantity: newQuantity, discountMode: _m, discountValue: _v, payrollType: _pt, payrollValue: _pv, ...rest } = values
        const card = { ...rest, discount: formToRule(values), ...payrollOf(values), ...serialData }
        // без правила «Бачити ціну закупівлі» поля немає — ціна закупівлі лишається як була
        if (!showPurchase) {
          card.purchasePrice = shown.purchasePrice == null ? '' : String(shown.purchasePrice)
          card.purchaseCurrency = shown.purchaseCurrency
        }
        saved = await updateProduct(shown.id, store.id, card)
        if (canCorrect) {
          correctStock(network.id, store.id, shown.id, serial.on ? serialQty : Number(String(newQuantity ?? '').replace(',', '.')) || 0)
        }
      } else {
        quantity = serial.on ? serialQty : Number(String(values.quantity ?? '').replace(',', '.')) || 0
        const { payrollType: _pt, payrollValue: _pv, ...fields } = values
        const data = { ...fields, discount: formToRule(values), ...payrollOf(values), ...serialData, ...(serial.on ? { quantity: String(quantity) } : {}) }
        if (toDocument) {
          // з приходу: екземпляри йдуть рядком документа (стануть залишком, коли прихід проведуть), а не в товар
          docInstances = serial.on ? serialData.instances.map(({ id, values: v }) => ({ id, values: v })) : undefined
          saved = await addProduct(network.id, store.id, { ...data, quantity: '', ...(serial.on ? { instances: [], instancesRemoved: [] } : {}) })
        } else {
          saved = await addProduct(network.id, store.id, data)
          // початковий залишок — проведений прихід (щоб у «Русі товару» було видно, звідки він)
          recordOpeningStock(network.id, store.id, saved, quantity)
        }
      }
      close()
      onSaved?.(saved, { quantity, ...(docInstances ? { instances: docInstances } : {}) })
    } catch (error) {
      if (error?.field === 'instances') {
        setSerialState((s) => ({ ...s, error: error.message }))
        setTab(isNew ? 'main' : 'instances')
        return
      }
      handleError(error, setError)
      return
    }
    // «Друкувати етикетку» увімкнено — одразу після збереження вікно «Друк етикетки»
    // (шаблон і кількість копій); товар уже збережено
    if (getPrinterSettings().labelOnSave) onPrintLabel?.(saved)
  }

  // перемикач «Унікальні номери» (під блоком «Варіанти»): увімкнено — назви номерів під ним
  const serialSwitch = (
    <SwitchRow
      id={`${formId}-serial`}
      label="Унікальні номери"
      description={serialHint}
      checked={serial.on}
      disabled={serialLocked}
      onChange={(on) => setSerial({ ...serial, on, fields: on && !serial.fields.length ? ['Серійний номер'] : serial.fields, error: '' })}
    >
      {serial.on && <SerialFields idPrefix={formId} state={serial} onChange={setSerial} lockedIndexes={lockedFields} />}
    </SwitchRow>
  )
  // блоки екземплярів: звичайний товар — один; з варіантами — кожен варіант (що піде в збереження) своїм
  const serialSections = withVariants
    ? variantRows(variants, shown, store.id, currencies)
        .filter((x) => isKept(x.row))
        .map((x) => ({ key: serialRowsKey(x.key, x.row.id), label: x.options.map((o) => o.value).join(' · ') }))
    : [{ key: '', label: '' }]
  const serialList = (
    <section ref={serialRef} aria-label="Екземпляри" className="mt-6 scroll-mt-2">
      {serialSections.length ? (
        <InstanceList state={serial} onChange={setSerial} sections={serialSections} conflicts={conflicts} storeId={store.id} />
      ) : (
        <p className="text-sm text-muted-foreground">Додайте варіанти — у кожного будуть свої екземпляри.</p>
      )}
    </section>
  )
  const serialError = serial.error ? (
    <p role="alert" className="mt-3 text-sm text-destructive">
      {serial.error}
    </p>
  ) : null

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      {/* товар з характеристиками — ширше (таблиця варіантів) */}
      <DialogContent className={withVariants ? 'sm:max-w-5xl' : 'sm:max-w-2xl'}>
        <DialogHeader>
          <DialogTitle>
            {isNew ? 'Новий товар' : 'Редагування товару'}
          </DialogTitle>
        </DialogHeader>

        <form
          id={formId}
          noValidate
          onSubmit={handleSubmit(onSubmit, () => setTab('main'))}
        >
          {tabsOn ? (
            // Вкладки «Основне» · «Характеристики» · «Варіанти» (рішення власника 2026-11-22, макет А1; характеристики — 2026-11-26):
            // товар з варіантами (рішення власника 2026-11-27): таблиця варіантів — на «Основне» під полями, окремої вкладки немає
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="w-full justify-start">
                <TabsTrigger value="main" className="flex-none px-0">
                  Основне
                </TabsTrigger>
                <TabsTrigger value="specs" className="flex-none px-0">
                  Характеристики
                  {specCount > 0 && <span className="rounded-sm bg-gs-100 px-1.5 text-xs font-medium tabular-nums text-gs-900">{specCount}</span>}
                </TabsTrigger>
                {/* наявний товар з унікальними номерами — усі екземпляри (у залишку й продані) */}
                {serial.on && !isNew && (
                  <TabsTrigger value="instances" className="flex-none px-0">
                    Екземпляри
                    <span className="rounded-sm bg-gs-100 px-1.5 text-xs font-medium tabular-nums text-gs-900">{instanceTotal}</span>
                  </TabsTrigger>
                )}
              </TabsList>
              <TabsContent value="main" forceMount className="data-[state=inactive]:hidden">
                <ProductFields
                  formId={formId}
                  form={form}
                  network={network}
                  currencies={currencies}
                  quantityLocked={!isNew && !canCorrect}
                  quantityPlaceholder={quantityPlaceholder}
                  showPurchase={showPurchase}
                  vatPayer={isVatPayerNetwork(network)}
                  withVariants={withVariants}
                  serial={serial.on}
                  stockOpen={isNew}
                />
                {/* одне вікно для всіх видів товару (рішення власника 2026-11-28, макет V3aS9ubiFDgZvvLNHAUFb9): варіанти —
                    перемикачем; наявний товар вид не змінює (звичайний у товар з варіантами не перетворюється) */}
                <ListBox className="mt-6">
                  <SwitchRow
                    id={`${formId}-variants`}
                    label="Варіанти"
                    description={isNew ? 'Колір, розмір, об’єм — у кожного своя ціна, штрихкод і залишок' : variantKind ? 'Товар з варіантами' : 'Товар уже створено без варіантів'}
                    checked={variantKind}
                    disabled={!isNew}
                    onChange={setVariantKind}
                  />
                </ListBox>
                {variantsOn && (
                <section ref={variantsRef} aria-label="Варіанти" className="mt-6 scroll-mt-2">
                <VariantsTab
                  state={variants}
                  onChange={setVariants}
                  self={shown}
                  storeId={store.id}
                  defaults={{
                    salePrice: liveSale,
                    saleCurrency: liveSaleCurrency,
                    purchasePrice: livePurchase,
                    purchaseCurrency: livePurchaseCurrency,
                    photos: livePhotos,
                    mainPhoto: liveMain,
                    minStock: liveMin,
                  }}
                  currencies={currencies}
                  showPurchase={showPurchase}
                  canQuantity={isNew || canCorrect}
                  canDelete={canDelete}
                  serialCounts={serial.on ? (key, id) => stockCount(serial.rows[serialRowsKey(key, id)], store.id) : null}
                />
                </section>
                )}
                {/* «Унікальні номери» — під варіантами (рішення власника 2026-11-29): перемикач → назви номерів → екземпляри */}
                <ListBox className="mt-6">{serialSwitch}</ListBox>
                {/* новий товар: екземпляри — тут, під полями (з варіантами — у кожного варіанту свої); наявний — вкладка «Екземпляри» */}
                {serial.on && isNew && serialList}
                {serial.on && !isNew && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    Екземпляри — на вкладці «Екземпляри»: номери, стан, продані.
                  </p>
                )}
                {serialError}
              </TabsContent>
              <TabsContent value="specs">
                <SpecsTab networkId={network.id} rows={specRows} onChange={setSpecs} />
              </TabsContent>
              {serial.on && !isNew && (
                <TabsContent value="instances">
                  <InstancesTab
                    state={serial}
                    onChange={setSerial}
                    sections={serialSections}
                    conflicts={conflicts}
                    storeId={store.id}
                    placeName={placeName}
                    canStock={canCorrect}
                  />
                  {serialError}
                </TabsContent>
              )}
            </Tabs>
          ) : (
            <>
              <ProductFields
                formId={formId}
                form={form}
                network={network}
                currencies={currencies}
                quantityLocked={!isNew && !canCorrect}
                quantityPlaceholder={quantityPlaceholder}
                showPurchase={showPurchase}
                quantityLabel={toDocument ? 'Кількість у приході' : soloOf(network) ? undefined : `Кількість · ${store.name}`}
                vatPayer={isVatPayerNetwork(network)}
                serial={serial.on}
                stockOpen
              />
              {/* з приходу: товар з унікальними номерами — номери екземплярів підуть рядком приходу */}
              <ListBox className="mt-6">{serialSwitch}</ListBox>
              {serial.on && serialList}
              {serialError}
            </>
          )}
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
            disabled={isSubmitting || (!isNew && !isDirty && !variantsDirty && !serialDirty)}
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting
              ? isNew
                ? 'Додаємо…'
                : 'Зберігаємо…'
              : isNew
                ? hasRows
                  ? `Додати · ${variantRows(variants, shown, store.id, currencies).filter((x) => isKept(x.row)).length} вар.`
                  : 'Додати'
                : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
