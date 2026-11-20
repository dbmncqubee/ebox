import { useEffect, useMemo, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, WandSparkles } from 'lucide-react'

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
import { Block } from '@/components/list-box'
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
  generateSku,
  getProductsSnapshot,
  MAX_PRODUCT_PHOTOS,
  ProductError,
  saveVariantGroup,
  stockAt,
  UNITS,
  updateProduct,
} from '@/lib/products'
import { emptyVariants, isKept, sharedPhotosOf, variantDefaults, variantRows, variantsOf, VariantsPanel } from '@/components/products/product-variants'
import { newId } from '@/lib/utils'
import { EMPTY_PRODUCT, formToRule, makeProductSchema, productToForm } from '@/lib/product-schema'
import { groupsOf, groupTree, inheritedText } from '@/lib/discounts'
import { can } from '@/lib/networks'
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

/** Розділ вікна товару: назва (14px) → панель (Block) з полями; усе через 8px. */
function FormSection({ title, children }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <Block as="div">{children}</Block>
    </section>
  )
}

/**
 * Поля товару — розділами, кожен у своїй панелі (рішення власника 2026-11-19: «не вся інформація на одній панелі»).
 * Звичайний товар: «Товар» (назва → артикул + код) → «Ціни» (закупівля + продаж, ставка ПДВ) → «Група і знижка» →
 * «Залишок» (кількість з одиницею + мінімальний залишок) → «Фото».
 * Товар з варіантами (variantsOn, рішення власника 2026-11-20 — своє вікно): «Товар» (назва без ознак → одиниця +
 * мінімальний залишок) → «Ознаки» → «Варіанти» (variants) → «Ціни за замовчуванням» → «Група і знижка» → «Спільні фото».
 * Усе через 8px; з sm пари полів — у ряд.
 */
function ProductFields({ formId, form, network, currencies, quantityLocked = false, quantityLabel = 'Кількість у магазині', showPurchase = true, vatPayer = false, variants = null, variantsOn = false }) {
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

  const text = (name, label, props = {}, extra = {}) => (
    <FormField id={`${formId}-${name}`} label={label} error={errors[name]?.message} {...extra}>
      {(fieldProps) => (
        <Input {...fieldProps} {...register(name)} autoComplete="off" {...props} />
      )}
    </FormField>
  )

  // Артикул + праворуч у полі іконка «Згенерувати» — 13 цифр EAN-13, яких немає НІДЕ
  // (у жодного товару всіх мереж, і не збігається з сусіднім полем other)
  const generated = (name, label, other, hint, props = {}) => (
    <FormField id={`${formId}-${name}`} label={label} optional error={errors[name]?.message}>
      {(fieldProps) => (
        <AddonField>
          <AddonInput {...fieldProps} {...register(name)} maxLength={50} spellCheck={false} autoComplete="off" {...props} />
          <Hint label={hint}>
            <AddonButton
              aria-label={hint}
              onClick={() =>
                setValue(name, generateSku([form.getValues(other)]), { shouldDirty: true, shouldValidate: true })
              }
            >
              <WandSparkles aria-hidden="true" />
            </AddonButton>
          </Hint>
        </AddonField>
      )}
    </FormField>
  )

  return (
    <div className="flex flex-col gap-2">
      {errors.root?.server && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errors.root.server.message}</AlertDescription>
        </Alert>
      )}

      <FormSection title="Товар">
      {text(
        'name',
        'Назва товару',
        { maxLength: 200, placeholder: variantsOn ? 'Наприклад: Футболка базова' : 'Наприклад: Молоко 2,5% 900 г' },
        variantsOn ? { description: 'Без кольору й розміру — їх додадуть варіанти: «Футболка базова (Чорний M)»' } : {}
      )}

      {/* товар з варіантами: одиниця й мінімальний залишок — спільні; артикул, код і кількість — у кожного варіанту */}
      {variantsOn && (
        <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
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
                        <SelectItem key={value} value={value} className="min-h-10">
                          {u.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </FormField>
          <FormField id={`${formId}-min`} label="Мінімальний залишок" optional description="Для кожного варіанту в цій точці" error={errors.minStock?.message}>
            {(fieldProps) => (
              <AddonField>
                <AddonInput {...fieldProps} {...register('minStock')} inputMode="decimal" autoComplete="off" placeholder="0" />
                <AddonText>{UNITS[unit]?.short ?? ''}</AddonText>
              </AddonField>
            )}
          </FormField>
        </div>
      )}
      <div hidden={variantsOn} className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
        {generated('sku', 'Артикул', 'code', 'Згенерувати артикул')}
        {text(
          'code',
          'Код товару',
          { maxLength: 50, spellCheck: false, inputMode: 'numeric' },
          { optional: true },
        )}
      </div>
      </FormSection>

      {/* «Ознаки» й «Варіанти» (колір, розмір…) — лише у вікні товару з варіантами; свій стан у вікні */}
      {variantsOn && variants}

      <FormSection title={variantsOn ? 'Ціни за замовчуванням' : 'Ціни'}>
      {variantsOn && <p className="text-xs text-muted-foreground">Для варіантів, у яких ціну чи валюту в таблиці не вказано.</p>}
      {/* Ціни — закупівля і продаж в один ряд (з sm); на телефоні — одна під одною */}
      <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
        {/* ціна закупівлі — лише з правилом «Бачити ціну закупівлі» */}
        {showPurchase && (
          <PriceField
            formId={formId}
            form={form}
            name="purchasePrice"
            currencyField="purchaseCurrency"
            label="Ціна закупівлі"
            currencies={currencies}
            rates={rates}
          />
        )}
        <PriceField
          formId={formId}
          form={form}
          name="salePrice"
          currencyField="saleCurrency"
          label="Ціна продажу"
          currencies={currencies}
          rates={rates}
        />
      </div>

      {/* Ставка ПДВ — лише для мережі-платника ПДВ (ГО з ІПН у ДПС); пів рядка з sm, як ціна */}
      {vatPayer && (
        <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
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
      </FormSection>

      <FormSection title="Група і знижка">
        <GroupAndDiscount formId={formId} form={form} network={network} />
      </FormSection>

      {!variantsOn && (
      <FormSection title="Залишок">

      {/* Кількість + одиниця — одне поле (одиниця вбудована справа, як валюта в ціні) — і при
          створенні (перший прихід), і при редагуванні (зміна — проведена інвентаризація товару).
          quantityLocked — без правил «Інвентаризація» й «Проводити документи»: кількість лише видно. */}
      {/* Кількість (з одиницею) → «Мінімальний залишок» праворуч — в один ряд з sm, 16px;
          одиниця мінімального залишку — та сама, що в кількості (сама, без вибору) */}
      <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
      <FormField
        id={`${formId}-quantity`}
        label={quantityLabel}
        optional
        error={errors.quantity?.message ?? errors.unit?.message}
      >
        {(fieldProps) => (
          <AddonField>
            <AddonInput
              {...fieldProps}
              {...register('quantity')}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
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
      <FormField id={`${formId}-min`} label="Мінімальний залишок" optional error={errors.minStock?.message}>
        {(fieldProps) => (
          <AddonField>
            <AddonInput {...fieldProps} {...register('minStock')} inputMode="decimal" autoComplete="off" placeholder="0" />
            <AddonText>{UNITS[unit]?.short ?? ''}</AddonText>
          </AddonField>
        )}
      </FormField>
      </div>
      </FormSection>
      )}

      <FormSection title={variantsOn ? 'Спільні фото' : 'Фото'}>
      <FormField
        id={`${formId}-photos`}
        label="Фото"
        hideLabel
        description={
          variantsOn
            ? `Для варіантів без своїх фото. Фото одного кольору — квадрат у рядку кольору в таблиці. До ${MAX_PRODUCT_PHOTOS} фото, до 10 МБ`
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
      </FormSection>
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
      <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
        <FormField id={`${formId}-group`} label="Група" optional>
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
                    <SelectItem value={NO_GROUP} className="min-h-10">
                      Без групи
                    </SelectItem>
                    {tree.map((g) => (
                      <SelectItem key={g.id} value={g.id} className="min-h-10">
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
                      <SelectItem key={m.value} value={m.value} className="min-h-10">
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
        <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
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
      optional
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
  // вид нового товару (components/products/add-product-menu.jsx): 'plain' | 'variants'; у наявного — за ним самим
  kind = 'plain',
  // лише ЦЕЙ варіант товару з варіантами (рішення власника 2026-11-20): звичайне вікно з його власними даними
  // (назва, артикул, код, ціни, фото, кількість) — інші варіанти й ознаки не змінюються
  variantOnly = false,
}) {
  // Що відкрито — фіксуємо в момент відкриття: поки вікно закривається (зокрема після
  // видалення), заголовок і поля не змінюються
  const [shown, setShown] = useState(product ?? null)
  const [wasOpen, setWasOpen] = useState(open)
  const currencies = network.currencies ?? []
  // розділ «Варіанти» — свій стан (не у формі): ознаки й рядки варіантів (components/products/product-variants.jsx)
  const [variants, setVariantsState] = useState(emptyVariants)
  const [variantsDirty, setVariantsDirty] = useState(false)
  const setVariants = (next) => {
    setVariantsState(next)
    setVariantsDirty(true)
  }
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setShown(product ?? null)
      // вікно товару з варіантами — розділи «Ознаки» й «Варіанти» увімкнені одразу
      setVariantsState(product && !variantOnly ? variantsOf(product, getProductsSnapshot(), store.id, currencies) : { ...emptyVariants(), on: !product && kind === 'variants' && !toDocument })
      setVariantsDirty(false)
    }
  }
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
    // варіант — у полі «Назва» назва без ознак («Футболка базова»), у «Фото» — спільні фото (не свої фото варіанту)
    const shared = product?.variant && !variantOnly ? sharedPhotosOf(product, getProductsSnapshot()) : null
    reset(
      product && variantOnly
        ? productToForm(product, currencies, store.id)
        : product
        ? {
            // товар з варіантами: «Ціни за замовчуванням» — найчастіші серед варіантів (не ціна саме відкритого варіанту)
            ...productToForm(product.variant ? { ...product, ...variantDefaults(product, getProductsSnapshot()) } : product, currencies, store.id),
            ...(product.variant?.base ? { name: product.variant.base } : {}),
            ...(shared ?? {}),
          }
        : { ...EMPTY_PRODUCT, ...initialValues }
    )
    // лише в момент відкриття, щоб зміни інших товарів не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId, reset])

  const close = () => onOpenChange(false)
  // кількість у редагуванні змінює лише той, хто може провести інвентаризацію в цій точці
  const canCorrect = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')

  const canDelete = can(network, store.id, 'productsDelete')
  // «Ціни за замовчуванням» і «Спільні фото» — одразу в таблиці варіантів (підказки в полях, діапазон у рядку групи),
  // на кожне введення, а не після збереження
  const [livePurchase, livePurchaseCurrency, liveSale, liveSaleCurrency, livePhotos, liveMain] = useWatch({
    control: form.control,
    name: ['purchasePrice', 'purchaseCurrency', 'salePrice', 'saleCurrency', 'photos', 'mainPhoto'],
  })

  /**
   * Зберегти товар із варіантами: кожен варіант — окремий товар (lib/products saveVariantGroup, одним записом).
   * Спершу перевірка рядків (числа, однакові артикули / коди між варіантами) — помилка в розділі «Варіанти».
   * → перший створений / змінений товар або undefined (помилка показана).
   */
  const saveVariants = async (values) => {
    const all = variantRows(variants, shown, store.id, currencies)
    const list = all.filter((x) => isKept(x.row))
    const fail = (message) => setVariantsState((v) => ({ ...v, error: message }))
    if (!list.length) return fail('Додайте значення ознак — потрібен хоча б один варіант')
    const seen = new Map()
    const money = /^\d{1,12}([.,]\d{1,8})?$/
    for (const { key, row } of list) {
      if (row.price && !money.test(row.price)) return fail(`Варіант «${key}»: ціна — число, наприклад 125,50`)
      if (row.purchase && !money.test(row.purchase)) return fail(`Варіант «${key}»: закупівля — число, наприклад 80,00`)
      if (row.qty && !/^\d{1,9}([.,]\d{1,3})?$/.test(row.qty)) return fail(`Варіант «${key}»: кількість — число, наприклад 2`)
      for (const value of [row.sku, row.code].map((v) => String(v ?? '').trim()).filter(Boolean)) {
        const k = value.toLocaleLowerCase('uk')
        if (seen.has(k)) return fail(`Варіанти «${seen.get(k)}» і «${key}» мають однаковий артикул чи код «${value}»`)
        seen.set(k, key)
      }
    }
    const { quantity: _q, discountMode: _m, discountValue: _v, sku: _s, code: _c, purchasePrice, purchaseCurrency, salePrice, saleCurrency, ...rest } = values
    // ознаки зі значеннями — у заданому порядку (для показу варіантів на касі, в таблиці й обліку)
    const attributes = variants.attributes
      .map((a) => ({ name: a.name.trim(), values: a.values.filter((v) => list.some((x) => x.options.some((o) => o.name === a.name.trim() && o.value === v))) }))
      .filter((a) => a.name && a.values.length)
    const shared = { ...rest, discount: formToRule(values), attributes }
    const removeIds = all.filter((x) => x.row.id && x.row.remove).map((x) => x.row.id)
    const { created, updated } = await saveVariantGroup(network.id, store.id, {
      groupId: shown?.variant?.groupId ?? newId(),
      shared,
      removeIds,
      items: list.map(({ options, row }) => ({
        id: row.id,
        options,
        sku: row.sku ?? '',
        code: row.code ?? '',
        salePrice: row.price || salePrice,
        saleCurrency: row.saleCurrency || saleCurrency,
        // без правила «Бачити ціну закупівлі» — ціна закупівлі кожного варіанту лишається як була
        ...(showPurchase ? { purchasePrice: row.purchase || purchasePrice, purchaseCurrency: row.purchaseCurrency || purchaseCurrency } : {}),
        photos: row.photos,
        mainPhoto: row.mainPhoto ?? 0,
        quantity: row.id ? '' : row.qty,
      })),
    })
    // нові — початковий залишок проведеним приходом; наявні — змінена кількість — інвентаризацією (як у звичайного товару)
    for (const p of created) recordOpeningStock(network.id, store.id, p, stockAt(p, store.id))
    if (canCorrect) {
      for (const { row } of list) {
        if (!row.id) continue
        const p = updated.find((u) => u.id === row.id)
        const qty = Number(String(row.qty ?? '').replace(',', '.')) || 0
        if (p && qty !== stockAt(p, store.id)) correctStock(network.id, store.id, p.id, qty)
      }
    }
    return created[0] ?? updated[0]
  }

  const onSubmit = async (values) => {
    let saved
    let quantity = 0
    if (variants.on && !toDocument) {
      try {
        saved = await saveVariants(values)
      } catch (error) {
        setVariantsState((v) => ({ ...v, error: error?.message || 'Не вдалося зберегти варіанти. Спробуйте ще раз.' }))
        return
      }
      if (!saved) return
      close()
      onSaved?.(saved, { quantity: 0 })
      if (getPrinterSettings().labelOnSave) onPrintLabel?.(saved)
      return
    }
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
        // варіант окремо: змінили фото — тепер у нього свої (спільні фото товару їх не перепишуть)
        if (variantOnly && shown.variant && JSON.stringify(card.photos ?? []) !== JSON.stringify(shown.photos ?? [])) {
          card.variant = { ...shown.variant, ownPhotos: true }
        }
        saved = await updateProduct(shown.id, store.id, card)
        if (canCorrect) {
          correctStock(network.id, store.id, shown.id, Number(String(newQuantity ?? '').replace(',', '.')) || 0)
        }
      } else {
        quantity = Number(String(values.quantity ?? '').replace(',', '.')) || 0
        const data = { ...values, discount: formToRule(values) }
        if (toDocument) {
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
      <DialogContent className={variants.on && !toDocument ? 'sm:max-w-6xl' : 'sm:max-w-2xl'}>
        <DialogHeader>
          <DialogTitle>
            {variants.on && !toDocument
              ? isNew
                ? 'Новий товар з варіантами'
                : 'Товар з варіантами'
              : isNew
                ? 'Новий товар'
                : variantOnly
                  ? 'Редагування варіанту'
                  : 'Редагування товару'}
          </DialogTitle>
        </DialogHeader>

        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)}>
          <ProductFields
            formId={formId}
            form={form}
            network={network}
            currencies={currencies}
            quantityLocked={!isNew && !canCorrect}
            showPurchase={showPurchase}
            quantityLabel={toDocument ? 'Кількість у приході' : undefined}
            vatPayer={isVatPayerNetwork(network)}
            variantsOn={variants.on && !toDocument}
            variants={
              toDocument ? null : (
                <VariantsPanel
                  fixed
                  state={variants}
                  onChange={setVariants}
                  self={shown}
                  storeId={store.id}
                  defaults={{ purchasePrice: livePurchase, purchaseCurrency: livePurchaseCurrency, salePrice: liveSale, saleCurrency: liveSaleCurrency }}
                  sharedPhoto={(livePhotos ?? [])[liveMain ?? 0]}
                  currencies={currencies}
                  showPurchase={showPurchase}
                  canQuantity={canCorrect}
                  canDelete={canDelete}
                />
              )
            }
          />
        </form>

        {/*
          Перемикач «Друкувати етикетку» ліворуч, «Зберегти» / «Додати» праворуч — в один ряд і на телефоні
        */}
        <DialogFooter split>
          <label
            htmlFor={`${formId}-print`}
            className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 text-sm"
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
            disabled={isSubmitting || (!isNew && !isDirty && !variantsDirty)}
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting ? (isNew ? 'Додаємо…' : 'Зберігаємо…') : isNew ? 'Додати' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
