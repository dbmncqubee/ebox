import { useEffect, useMemo, useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Boxes, Coins, FolderTree, Image as ImageIcon, ImagePlus, LayoutGrid, Loader2, Package, Star, WandSparkles, X } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { SettingsLayout } from '@/components/settings-dialog'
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
import { fileToProductPhoto, ImageError } from '@/lib/image'
import { ProductPhoto } from '@/components/product-photo'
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
import { emptyVariants, variantRows, variantsOf, VariantsPanel } from '@/components/products/product-variants'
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

/**
 * Поля товару однієї вкладки вікна (tab): «main» — назва, артикул, код; «prices» — закупівля + продаж, ставка ПДВ;
 * «group» — група і знижка; «stock» — кількість з одиницею + мінімальний залишок; «photos» — фото.
 * Кожна вкладка — одна панель (Block); усе через 8px; з sm пари полів — у ряд.
 */
function ProductFields({ formId, form, network, currencies, quantityLocked = false, quantityLabel = 'Кількість у магазині', showPurchase = true, vatPayer = false, tab = 'main', variantsOn = false }) {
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

      {tab === 'main' && (
      <Block as="div">
      {text('name', 'Назва товару', {
        maxLength: 200,
        placeholder: 'Наприклад: Молоко 2,5% 900 г',
      })}

      {/* з варіантами артикул і код — у кожного варіанту свої (вкладка «Варіанти») */}
      {variantsOn && <p className="text-sm text-muted-foreground">Назва без ознак — до неї додасться «· M · Чорний». Артикул і код — у кожного варіанту свої.</p>}
      <div hidden={variantsOn} className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
        {generated('sku', 'Артикул', 'code', 'Згенерувати артикул')}
        {text(
          'code',
          'Код товару',
          { maxLength: 50, spellCheck: false, inputMode: 'numeric' },
          { optional: true },
        )}
      </div>
      </Block>
      )}

      {tab === 'prices' && (
      <Block as="div">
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
      </Block>
      )}

      {tab === 'group' && (
        <Block as="div">
          <GroupAndDiscount formId={formId} form={form} network={network} />
        </Block>
      )}

      {tab === 'stock' && (
      <Block as="div">
      {/* Кількість + одиниця — одне поле (одиниця вбудована справа, як валюта в ціні) — і при
          створенні (перший прихід), і при редагуванні (зміна — проведена інвентаризація товару).
          quantityLocked — без правил «Інвентаризація» й «Проводити документи»: кількість лише видно. */}
      {/* Кількість (з одиницею) → «Мінімальний залишок» праворуч — в один ряд з sm, 16px;
          одиниця мінімального залишку — та сама, що в кількості (сама, без вибору) */}
      <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
      <FormField
        id={`${formId}-quantity`}
        label={variantsOn ? 'Одиниця виміру' : quantityLabel}
        optional={!variantsOn}
        description={variantsOn ? 'Кількість — у кожного варіанту (вкладка «Варіанти»)' : undefined}
        error={errors.quantity?.message ?? errors.unit?.message}
      >
        {(fieldProps) => (
          <AddonField>
            <AddonInput
              {...fieldProps}
              {...register('quantity')}
              inputMode="decimal"
              autoComplete="off"
              placeholder={variantsOn ? '—' : '0'}
              disabled={quantityLocked || variantsOn}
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
      </Block>
      )}

      {tab === 'photos' && (
      <Block as="div">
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
      </Block>
      )}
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

/**
 * Фото товару: плитки-квадрати 3 в ряд (з sm — 4), між ними 8px (gap-2).
 * На плитці: «×» (прибрати) і «★» (зробити головним; у головного — зафарбована й не
 * натискається) — кнопки 40px, від краю 4px.
 * Остання плитка — «Додати фото» (кілька файлів за раз).
 */
function ProductPhotos({ fieldProps, value = [], onChange, main = 0, onMain }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const left = MAX_PRODUCT_PHOTOS - value.length

  const onFiles = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = '' // можна вибрати ті самі файли ще раз
    if (files.length === 0) return
    setError('')
    setBusy(true)
    const added = []
    const problems = []
    for (const file of files.slice(0, left)) {
      try {
        added.push(await fileToProductPhoto(file))
      } catch (err) {
        problems.push(
          err instanceof ImageError ? err.message : `«${file.name}»: не вдалося прочитати файл.`,
        )
      }
    }
    if (files.length > left) {
      problems.push(`Можна додати ще лише ${left} фото — решту пропущено.`)
    }
    onChange([...value, ...added])
    setError(problems.join(' '))
    setBusy(false)
  }

  // Порядок фото не змінюється: головне — лише позначка (номер), а не перше місце
  const remove = (index) => {
    onChange(value.filter((_, i) => i !== index))
    if (index === main) onMain(0)
    else if (index < main) onMain(main - 1)
  }
  const makeMain = (index) => onMain(index)

  return (
    <div className="flex flex-col gap-2">
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {value.map((src, index) => (
          <li
            key={`${index}-${src.length}`}
            className="relative aspect-square overflow-hidden rounded-md border bg-white"
          >
            <ProductPhoto
              src={src}
              alt={index === main ? 'Головне фото товару' : `Фото товару ${index + 1}`}
              className="size-full object-cover"
            />
            {/* ★ «Зробити головним»: у головного фото зірка зафарбована і не натискається */}
            <Hint label={index === main ? 'Головне фото' : 'Зробити головним'}>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className={
                index === main
                  ? 'pointer-events-none absolute bottom-1 left-1 bg-background/85'
                  : 'absolute bottom-1 left-1 bg-background/85 hover:bg-background'
              }
              aria-label={index === main ? 'Головне фото' : `Зробити фото ${index + 1} головним`}
              aria-disabled={index === main ? true : undefined}
              tabIndex={index === main ? -1 : undefined}
              onClick={index === main ? undefined : () => makeMain(index)}
            >
              <Star
                aria-hidden="true"
                className={index === main ? 'fill-amber-400 text-amber-400' : undefined}
              />
            </Button>
            </Hint>
            <Hint label="Прибрати фото">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="absolute top-1 right-1 bg-background/85 hover:bg-background hover:text-destructive"
              aria-label={`Прибрати фото ${index + 1}`}
              onClick={() => remove(index)}
            >
              <X aria-hidden="true" />
            </Button>
            </Hint>
          </li>
        ))}
        {left > 0 && (
          <li>
            <button
              type="button"
              {...fieldProps}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed p-2 text-center text-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              ) : (
                <ImagePlus className="size-5" aria-hidden="true" />
              )}
              {busy ? 'Обробляємо…' : 'Додати фото'}
            </button>
          </li>
        )}
      </ul>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFiles}
      />
    </div>
  )
}

/* ---------- одне вікно: «Новий товар» і редагування товару ---------- */

/**
 * Вкладки вікна товару (рішення власника 2026-11-19: як у вікнах налаштувань — ліворуч список, праворуч поля):
 * «Основне» (назва, артикул, код) · «Варіанти» (розмір, колір — лічильник) · «Ціни» · «Група і знижка» · «Залишок» · «Фото» (лічильник).
 */
const PRODUCT_TABS = [
  { value: 'main', label: 'Основне', icon: Package },
  { value: 'variants', label: 'Варіанти', icon: LayoutGrid },
  { value: 'prices', label: 'Ціни', icon: Coins },
  { value: 'group', label: 'Група і знижка', icon: FolderTree },
  { value: 'stock', label: 'Залишок', icon: Boxes },
  { value: 'photos', label: 'Фото', icon: ImageIcon },
]
/** Поле форми → вкладка, де воно (для червоної крапки й переходу до помилки). */
const TAB_OF_FIELD = {
  name: 'main', sku: 'main', code: 'main',
  purchasePrice: 'prices', purchaseCurrency: 'prices', salePrice: 'prices', saleCurrency: 'prices', vat: 'prices',
  groupId: 'group', discountMode: 'group', discountValue: 'group',
  quantity: 'stock', unit: 'stock', minStock: 'stock',
  photos: 'photos', mainPhoto: 'photos',
}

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
  // вкладка вікна (рішення власника 2026-11-19: не все на одній): «Основне» / «Фото»; кожне відкриття — з «Основне»
  const [tab, setTab] = useState('main')
  // вкладка «Варіанти» — свій стан (не у формі): ознаки й рядки варіантів (components/products/product-variants.jsx)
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
      setTab('main')
      setVariantsState(product ? variantsOf(product, getProductsSnapshot(), store.id) : emptyVariants())
      setVariantsDirty(false)
    }
  }
  const isNew = !shown

  const currencies = network.currencies ?? []
  const printSettings = usePrinterSettings()
  const formId = `product-${store.id}`
  const form = useProductForm(EMPTY_PRODUCT, currencies)
  const {
    handleSubmit,
    reset,
    setError,
    formState: { isSubmitting, isDirty, errors },
  } = form
  const photoCount = (useWatch({ control: form.control, name: 'photos' }) ?? []).length
  // помилка в іншій вкладці — червона крапка на її назві; «Зберегти» з помилкою — відкриваємо вкладку з нею
  const errorTabs = new Set(Object.keys(errors).map((key) => TAB_OF_FIELD[key]).filter(Boolean))
  const onInvalid = (errs) => {
    const first = PRODUCT_TABS.find((t) => Object.keys(errs).some((key) => TAB_OF_FIELD[key] === t.value))
    if (first) setTab(first.value)
  }

  // Кожне відкриття — дані товару або порожня форма
  const openedId = open ? (product?.id ?? 'new') : null
  useEffect(() => {
    if (!openedId) return
    // варіант — у полі «Назва» назва без ознак («Футболка базова»), ознаки додаються самі
    reset(
      product
        ? { ...productToForm(product, currencies, store.id), ...(product.variant?.base ? { name: product.variant.base } : {}) }
        : { ...EMPTY_PRODUCT, ...initialValues }
    )
    // лише в момент відкриття, щоб зміни інших товарів не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId, reset])

  const close = () => onOpenChange(false)
  // кількість у редагуванні змінює лише той, хто може провести інвентаризацію в цій точці
  const canCorrect = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')

  /**
   * Зберегти товар із варіантами: кожен варіант — окремий товар (lib/products saveVariantGroup, одним записом).
   * Спершу перевірка рядків (числа, однакові артикули / коди між варіантами) — помилка у вкладці «Варіанти».
   * → перший створений / змінений товар або undefined (помилка показана).
   */
  const saveVariants = async (values) => {
    const list = variantRows(variants, shown, store.id).filter((x) => x.row.id || x.row.create !== false)
    const fail = (message) => {
      setVariantsState((v) => ({ ...v, error: message }))
      setTab('variants')
    }
    if (!list.length) return fail('Додайте значення ознак — потрібен хоча б один варіант')
    const seen = new Map()
    for (const { key, row } of list) {
      if (row.price && !/^\d{1,12}([.,]\d{1,2})?$/.test(row.price)) return fail(`Варіант «${key}»: ціна — число, наприклад 125,50`)
      if (row.qty && !/^\d{1,9}([.,]\d{1,3})?$/.test(row.qty)) return fail(`Варіант «${key}»: кількість — число, наприклад 2`)
      for (const value of [row.sku, row.code].map((v) => String(v ?? '').trim()).filter(Boolean)) {
        const k = value.toLocaleLowerCase('uk')
        if (seen.has(k)) return fail(`Варіанти «${seen.get(k)}» і «${key}» мають однаковий артикул чи код «${value}»`)
        seen.set(k, key)
      }
    }
    const { quantity: _q, discountMode: _m, discountValue: _v, sku: _s, code: _c, ...rest } = values
    const shared = { ...rest, discount: formToRule(values) }
    // без правила «Бачити ціну закупівлі» — ціна закупівлі кожного варіанту лишається як була
    if (!showPurchase) {
      delete shared.purchasePrice
      delete shared.purchaseCurrency
    }
    const { created, updated } = await saveVariantGroup(network.id, store.id, {
      groupId: shown?.variant?.groupId ?? newId(),
      shared,
      items: list.map(({ options, row }) => ({
        id: row.id,
        options,
        sku: row.sku ?? '',
        code: row.code ?? '',
        salePrice: row.price || values.salePrice,
        quantity: row.qty,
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
        setTab('variants')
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

  const fieldsProps = {
    formId,
    form,
    network,
    currencies,
    quantityLocked: !isNew && !canCorrect,
    showPurchase,
    quantityLabel: toDocument ? 'Кількість у приході' : undefined,
    vatPayer: isVatPayerNetwork(network),
    variantsOn: variants.on && !toDocument,
  }
  // лічильник фото і червона крапка, якщо у вкладці помилка (крім відкритої)
  const badgeOf = (value, count = 0) =>
    count > 0 || (errorTabs.has(value) && tab !== value) ? (
      <span className="flex shrink-0 items-center gap-1.5">
        {count > 0 && <span className="inline-grid h-5 min-w-5 place-items-center rounded-full bg-control px-1.5 text-xs text-muted-foreground tabular-nums">{count}</span>}
        {errorTabs.has(value) && tab !== value && <span aria-label="є помилка" className="size-2 rounded-full bg-destructive" />}
      </span>
    ) : null
  // вкладка «Варіанти»: лічильник — скільки варіантів буде; помилка рядків — червона крапка
  const variantCount = variants.on ? variantRows(variants, shown, store.id).filter((x) => x.row.id || x.row.create !== false).length : 0
  if (variants.error) errorTabs.add('variants')
  // товар із приходу — без варіантів (кількість іде рядком документа)
  const tabs = PRODUCT_TABS.filter((t) => !(toDocument && t.value === 'variants')).map((t) => ({
    ...t,
    badge: badgeOf(t.value, t.value === 'photos' ? photoCount : t.value === 'variants' ? variantCount : 0),
    content:
      t.value === 'variants' ? (
        <VariantsPanel
          state={variants}
          onChange={setVariants}
          self={shown}
          storeId={store.id}
          salePrice={form.getValues('salePrice')}
          canQuantity={canCorrect}
        />
      ) : (
        <ProductFields {...fieldsProps} tab={t.value} />
      ),
  }))

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      {/* той самий вигляд, що й вікна налаштувань: ліворуч вкладки, праворуч поля вкладки; на телефоні — список вкладок угорі */}
      <DialogContent
        bare
        showCloseButton
        className="sm:max-w-4xl"
        // одразу можна вводити назву (як було до вкладок); на телефоні — без клавіатури, що закриє пів екрана
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (window.matchMedia('(min-width: 640px)').matches) document.getElementById(`${formId}-name`)?.focus()
        }}
      >
        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit, onInvalid)} className="contents">
          <SettingsLayout
            titlePrefix={isNew ? 'Створення товару: ' : 'Редагування товару: '}
            place={{ icon: Package, name: isNew ? 'Новий товар' : shown?.name, sub: isNew ? 'Створення товару' : 'Редагування товару' }}
            tabs={tabs}
            tab={tab}
            onTabChange={setTab}
            search={false}
            footer={
              <DialogFooter split>
                <label htmlFor={`${formId}-print`} className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 text-sm">
                  <Switch
                    id={`${formId}-print`}
                    checked={printSettings.labelOnSave}
                    onCheckedChange={(checked) => savePrinterSettings({ labelOnSave: checked })}
                  />
                  Друкувати етикетку
                </label>
                <Button type="submit" form={formId} className="max-sm:flex-1" disabled={isSubmitting || (!isNew && !isDirty && !variantsDirty)}>
                  {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
                  {isSubmitting ? (isNew ? 'Додаємо…' : 'Зберігаємо…') : isNew ? 'Додати' : 'Зберегти'}
                </Button>
              </DialogFooter>
            }
          />
        </form>
      </DialogContent>
    </Dialog>
  )
}
