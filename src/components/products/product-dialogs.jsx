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
import { EXCISE_KINDS, exciseHeading, formatUktzed, isUktzed, stampsByCode, vatByCode, vatChoice } from '@/lib/excise'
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
import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { usePrinterSettings } from '@/hooks/use-printers'
import { useRates } from '@/hooks/use-rates'
import { getPrinterSettings, savePrinterSettings } from '@/lib/printers'
import {
  BASE_CURRENCY,
  currencyChoices,
  currencySymbol,
  formatAmount,
  formatRateLine,
  formatUah,
  kindOf,
  parseDecimal,
  resolveRate,
  toUah,
} from '@/lib/currencies'
import { ProductPhotos } from '@/components/products/product-photos-field'
import {
  addProduct,
  getProductById,
  getProductsSnapshot,
  MAX_PRODUCT_PHOTOS,
  ProductError,
  saveVariants,
  sortSpecs,
  stockAt,
  stockState,
  UNITS,
  updateProduct,
} from '@/lib/products'
import { SpecsTab } from '@/components/products/product-specs'
import { ForAll, VariantAdd, VariantAddSection, VariantNav, VariantsSwitch } from '@/components/products/product-variants'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useMediaQuery } from '@/hooks/use-media-query'
import { plural, VARIANT_FORMS } from '@/lib/plural'
import { baseName, commonPhotosOf, isVariant, labelOf, namesOf, optionsOf, ownPhotosOf, siblingsOf } from '@/lib/variants'
import { qtyError, qtyInput, qtyInputMode } from '@/lib/units'
import { EMPTY_PRODUCT, formToRule, makeProductSchema, productToForm } from '@/lib/product-schema'
import { groupPath, groupsOf, groupTree, inheritedText } from '@/lib/discounts'
import { can, ownStockSight } from '@/lib/networks'
import { prroOf } from '@/lib/prro'
import { DEFAULT_VAT, VAT_ORDER, VAT_RATES, vatKey } from '@/lib/vat'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { correctStock, importStock, recordOpeningStock, recordOpeningStocks } from '@/lib/stock-docs'
import { Hint } from '@/components/ui/tooltip'
import { qtyFormat } from '@/lib/format'
import { showNotice } from '@/lib/notices'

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
  tax: { title: 'УКТЗЕД і акциз', icon: ReceiptText, fields: ['uktzed'] },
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
 * mode — товар з варіантами (власник 2026-12-16): 'common' — вкладка «Загальне»: назва, група й знижка, одиниця, загальні фото;
 * 'variant' — вкладка варіанта: усе решта. slots варіанта: top — значення характеристик, prices — під цінами,
 * section(ключ) — унизу розділу («Поставити всім»); commonPhotos — скільки загальних фото.
 */
function ProductFields({ mode = 'plain', slots = {}, commonPhotos = 0, maxPhotos = MAX_PRODUCT_PHOTOS, formId, form, network, store, currencies, expanded, onToggle, onClose, quantityLocked = false, priceLocked = false, quantityPlaceholder = '0', quantityLabel = 'Кількість у магазині', showPurchase = true, specsSlot = null, specsSummary = '' }) {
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
  const [qtyValue, minValue, groupId, discountMode, discountValue, photos, uktzed, vat] = useWatch({
    control,
    name: ['quantity', 'minStock', 'groupId', 'discountMode', 'discountValue', 'photos', 'uktzed', 'vat'],
  })
  const groups = useMemo(() => groupsOf(network), [network])
  const vatMode = vatChoice({ prro: prroOf(network), hasKasa: hasFiscalKasa(network) })
  const short = UNITS[unit]?.short ?? ''
  const discountShort = discountMode === 'off' ? 'без знижок' : discountMode === 'percent' && discountValue ? `до ${discountValue} %` : discountMode === 'amount' && discountValue ? `до ${discountValue} ₴` : groupId ? 'знижка як у групи' : 'знижка як у мережі'
  const heading = exciseHeading(uktzed)
  // ставка ПДВ за кодом УКТЗЕД — сама, навіть якщо розділ «ПДВ» не відкривали (власник 2026-12-13: «автоматическая ставка
  // налогов взависимости от категории уктзед»): алкоголь і тютюн — 20 %, зерно й насіння — 14 % (вибору немає); ліки — 7 %
  // підставляємо, коли код змінився (збережену вручну ставку не чіпаємо — вона залежить від реєстру, не від коду)
  const vatRule = vatMode === 'payer' ? vatByCode(uktzed) : null
  const codeVat = vatRule?.vat
  const codeFixed = Boolean(vatRule?.fixed)
  const ruleVat = useRef(codeVat)
  useEffect(() => {
    const before = ruleVat.current
    const changed = before !== codeVat
    ruleVat.current = codeVat
    // код прибрали чи змінили на звичайний — ставку, яку поставив попередній код, повертаємо на 20 % (вибрану вручну — не чіпаємо)
    if (!codeVat) {
      if (changed && before && form.getValues('vat') === before) form.setValue('vat', DEFAULT_VAT, { shouldDirty: true })
      return
    }
    if (form.getValues('vat') === codeVat) return
    if (codeFixed || changed) form.setValue('vat', codeVat, { shouldDirty: true })
  }, [codeVat, codeFixed, form])
  const status = {
    vat: [vatMode === 'payer' ? VAT_RATES[vatKey(vat)].label : vatMode === 'free' ? 'Без ПДВ' : 'Немає даних податкової'],
    tax: [
      // підакцизний — за кодом (власник 2026-12-13: без перемикача)
      heading && EXCISE_KINDS[heading.kind],
      isUktzed(uktzed) ? formatUktzed(uktzed) : String(uktzed ?? '').trim() ? 'код УКТЗЕД неповний' : 'УКТЗЕД не вказано',
      heading && (heading.retail5 ? 'акциз 5 %' : 'акциз сплачує виробник'),
      heading && (stampsByCode(uktzed) ? 'марка на кожну' : 'без марок'),
    ],
    stock: [
      String(qtyValue ?? '').trim() ? `${String(qtyValue).trim()} ${short} ${quantityLabel === 'Кількість у приході' ? 'у приході' : 'у магазині'}` : mode === 'plain' ? UNITS[unit]?.label : quantityLocked && quantityPlaceholder ? quantityPlaceholder : 'Не вказано',
      String(minValue ?? '').trim() && `мінімум ${String(minValue).trim()}`,
    ],
    photos: [photos?.length ? `${photos.length} фото` : commonPhotos ? 'Своїх немає — показуємо загальні' : 'Немає'],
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
            <BarcodesField fieldProps={fieldProps} value={field.value} onChange={field.onChange} onBlur={field.onBlur} form={form} networkId={network?.id} onScan={() => setScanning(true)} names={mode !== 'variant'} />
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
  // оптова ціна — у валюті ціни продажу; для видаткових накладних (lib/customer-debts salePriceFor)
  const lockedHint = 'Ціни змінює той, хто має правило «Змінювати ціни продажу».'
  const wholesaleField = text('wholesalePrice', 'Оптова ціна', { inputMode: 'decimal', placeholder: '0,00', readOnly: priceLocked }, { description: priceLocked ? lockedHint : 'Для покупців з оптовими цінами (у відвантаженні). Порожньо — продаємо за ціною продажу.' })
  const salePriceField = <PriceField formId={formId} form={form} name="salePrice" currencyField="saleCurrency" label="Ціна продажу" currencies={currencies} rates={rates} locked={priceLocked} lockedHint={lockedHint} />
  // ціна закупівлі — лише з правилом «Бачити ціну закупівлі»
  const purchaseField = showPurchase && <PriceField formId={formId} form={form} name="purchasePrice" currencyField="purchaseCurrency" label="Ціна закупівлі" currencies={currencies} rates={rates} />
  const photosField = (
    <FormField
      id={`${formId}-photos`}
      label={mode === 'common' ? 'Загальні фото' : 'Фото'}
      hideLabel={mode !== 'common'}
      description={
        mode === 'common'
          ? `Для всіх варіантів; фото одного кольору — у вкладці варіанта. До ${maxPhotos}: JPG, PNG, WebP або GIF, до 10 МБ`
          : mode === 'variant'
            ? `Фото саме цього варіанта${commonPhotos ? ', далі показуємо загальні' : ''}. До ${maxPhotos}: JPG, PNG, WebP або GIF, до 10 МБ`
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
              max={maxPhotos}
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
          {mode === 'variant' ? (
            // одиниця — одна на товар (вкладка «Загальне»)
            <AddonText>{short}</AddonText>
          ) : (
            <EmbeddedSelect
              control={control}
              name="unit"
              label="Одиниця виміру"
              options={Object.entries(UNITS).map(([value, unit]) => ({ value, label: unit.short }))}
            />
          )}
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

  const serverError = errors.root?.server && (
    <Alert variant="destructive">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{errors.root.server.message}</AlertDescription>
    </Alert>
  )
  // розділи рядками «значок · назва · стан · ›» (keys — які саме)
  const sectionList = (keys) => (
    <SummaryList label="Розділи товару">
      {keys.map((key) => {
          const s = SECTIONS[key]
          const open = expanded.includes(key)
          const bad = s.fields.some((f) => errors[f])
          return (
            <div key={key} data-section={key} className={cn('rounded-md', open && 'bg-gs-a100')}>
              <SectionRow
                icon={s.icon}
                title={key === 'stock' && mode === 'variant' ? 'Залишок' : s.title}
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
                  {slots.section?.(key)}
                </div>
              )}
            </div>
          )
        })}
    </SummaryList>
  )

  if (mode === 'common') {
    return (
      <div className="flex flex-col gap-6">
        {serverError}
        {nameField}
        {/* «Варіанти» — одразу під назвою (власник 2026-12-18: «вариант перемести под название сразу») */}
        {slots.afterName}
        <GroupAndDiscount formId={formId} form={form} network={network} />
        <FormField id={`${formId}-unit`} label="Одиниця виміру" error={errors.unit?.message}>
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
        {photosField}
        {/* характеристики для всього товару — однакові в кожного варіанта (власник 2026-12-18: «характеристику можно было добавить
            глобальную а не только варианта»); свої в кожного — у вкладці варіанта */}
        {specsSlot && sectionList(['specs'])}
      </div>
    )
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
      {serverError}
      {slots.top}

      {/* Штрихкоди — цифри з упаковки (EAN-13); Артикул — свій код товару в магазині (літери й цифри: «MD905-BL-M»).
          Штрихкоди — перше поле: відкрили вікно — одразу сканують */}
      <div className={PAIR}>
        {barcodesField}
        {text('sku', 'Артикул', { maxLength: 50, spellCheck: false, placeholder: 'Наприклад: MD905-BL-M' })}
      </div>
      {mode === 'plain' && nameField}
      <div className="flex flex-col gap-3">
        <div className={PAIR}>
          {salePriceField}
          {purchaseField}
        </div>
        {wholesaleField}
        {slots.prices}
      </div>
      {/* Розділ розкривається під своїм рядком — одним блоком з тлом (власник 2026-12-09: «отступы везде одинаковые должны быть
          как от краев так и между элементами»): усередині всюди 12px — від країв блоку до значка й полів, від назви розділу до
          першого поля, між рядами полів і до низу блоку */}
      {sectionList(Object.keys(SECTIONS).filter((key) => (key !== 'specs' || specsSlot) && (key !== 'group' || mode === 'plain')))}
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
  // ставка за кодом УКТЗЕД (lib/excise vatByCode) — ставить сама програма; алкоголь, тютюн, зерно — вибору немає
  // (власник 2026-12-09: «налог автоматически выбирается … чтобы он лишний раз не думал»; 2026-12-13 — за категорією УКТЗЕД)
  const uktzed = useWatch({ control, name: 'uktzed' })
  const rule = vatMode === 'payer' ? vatByCode(uktzed) : null
  const fixed = Boolean(rule?.fixed)
  // ставка ПДВ: лише те, що каже податкова
  const vatHint = rule
    ? rule.hint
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
            <Input {...fieldProps} readOnly disabled value={fixed ? VAT_RATES[rule.vat].label : vatMode === 'free' ? 'Без ПДВ' : 'Немає даних податкової'} />
          )
        }
      </FormField>
    </div>
  )
}

/**
 * «УКТЗЕД і акциз»: лише код УКТЗЕД (з накладної) — за ним EBox сам визначає підакцизність, акциз 5 %, марку на кожну одиницю
 * й ставку ПДВ (власник 2026-12-13: «удали переключатель автоматически если есть код уктзед то он акцизный»). Нічого з цього не
 * вибирається — під полем рядки-пояснення.
 */
function TaxFields({ formId, form, network, store, onLeave }) {
  const {
    control,
    formState: { errors },
  } = form
  const navigate = useNavigate()
  const uktzed = useWatch({ control, name: 'uktzed' })
  const heading = exciseHeading(uktzed)
  // магазин без потрібної ліцензії — каса цей товар не пробиває: кажемо одразу тут (lib/licenses)
  const license = store && heading ? licenseCheck(store, { uktzed }) : { ok: true }
  const owner = network?.ownerId === getCurrentUser()?.id
  const stamps = stampsByCode(uktzed)

  return (
    <>
      <div className={SECTION_ONE}>
        <FormField
          id={`${formId}-uktzed`}
          label="Код УКТЗЕД"
          error={errors.uktzed?.message}
          description={uktzedName(uktzed) ?? (heading ? `${heading.name} — підакцизний товар` : 'З накладної постачальника. За кодом EBox сам визначить акциз, марки й ставку ПДВ. Для алкоголю, пива й тютюну — обов’язковий')}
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
        <p role="status" className="flex items-center gap-3 text-sm text-gs-amber-fg">
          <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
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
          <p className="flex items-center gap-3 text-sm text-muted-foreground">
            <ReceiptText aria-hidden="true" className="size-4 shrink-0" />
            <span>
              <span className="font-medium text-gs-1000">{heading.retail5 ? 'Акцизний податок 5 %' : 'Акциз платить виробник чи імпортер'}</span>
              {heading.retail5 ? ' — окремим рядком у чеку, рахується сам за кодом УКТЗЕД' : ' — у чеку його немає'}
            </span>
          </p>
          {/* марка — теж за кодом, не вимикається (власник 2026-12-12): рядок-пояснення, як акциз */}
          <p className="flex items-center gap-3 text-sm text-muted-foreground">
            <ScanBarcode aria-hidden="true" className="size-4 shrink-0" />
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
function PriceField({ formId, form, name, currencyField, label, currencies, rates, locked = false, lockedHint = '' }) {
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
      description={locked ? lockedHint : description}
      error={errors[name]?.message ?? errors[currencyField]?.message}
    >
      {(fieldProps) => (
        <AddonField>
          <AddonInput
            {...fieldProps}
            {...register(name)}
            readOnly={locked}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
          />
          {locked ? (
            <AddonText>{code && code !== BASE_CURRENCY ? code : '₴'}</AddonText>
          ) : choices.length > 1 ? (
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

/* ---------- варіанти у вікні товару (lib/variants, components/products/product-variants) ---------- */

// загальне товару (вкладка «Загальне») і те, що новий варіант бере з іншого (штрихкод, артикул, залишок, фото — свої)
const SHARED_KEYS = ['name', 'groupId', 'discountMode', 'discountValue', 'unit']
// specs у «Загальному» — характеристики для всіх варіантів (у кожного записуються разом з його власними, withShared)
const COMMON_KEYS = [...SHARED_KEYS, 'photos', 'mainPhoto', 'specs']
const COPY_KEYS = ['salePrice', 'saleCurrency', 'wholesalePrice', 'purchasePrice', 'purchaseCurrency', 'uktzed', 'vat', 'specs']
const pick = (values, keys) => Object.fromEntries(keys.map((key) => [key, values[key]]))
const CARD_KEYS = ['codes', 'sku', 'salePrice', 'saleCurrency', 'wholesalePrice', 'purchasePrice', 'purchaseCurrency', 'uktzed', 'vat', 'specs', 'photos', 'mainPhoto', 'minStock']
/** Власні дані варіанта одним рядком — щоб знати, чи змінили їх у вікні (кількість — окремо, документом). */
const ownData = (options, values) =>
  JSON.stringify([options, { ...pick(values, CARD_KEYS), specs: (values.specs ?? []).filter((s) => s.name.trim()).map((s) => [s.group?.trim() ?? '', s.name.trim(), s.value.trim()]) }])
// характеристика — за розділом і назвою; спільна — ще й за значенням
const specId = (s) => `${(s.group ?? '').trim().toLocaleLowerCase('uk')}\u0000${s.name.trim().toLocaleLowerCase('uk')}`
const specFull = (s) => `${specId(s)}\u0000${s.value.trim()}`
/** Характеристики, однакові в усіх варіантів (та сама назва й значення) — їх показує «Загальне». */
function sharedSpecs(lists) {
  if (!lists.length) return []
  const rest = lists.slice(1).map((list) => new Set(list.filter((s) => s.name.trim()).map(specFull)))
  return lists[0].filter((s) => s.name.trim() && rest.every((set) => set.has(specFull(s))))
}
/** Свої характеристики варіанта + спільні з «Загального» (спільна з тією ж назвою — замість своєї). */
function withShared(own, shared) {
  const common = (shared ?? []).filter((s) => s.name.trim())
  const names = new Set(common.map(specId))
  return sortSpecs([...(own ?? []).filter((s) => !names.has(specId(s))), ...common])
}
const toNum = (text) => Number(String(text ?? '').replace(',', '.')) || 0
const VARIANT_GEN = ['варіанта', 'варіантів', 'варіантів']

/** Що з даних звичайного товару перейде першому варіанту: (підпис) => текст або null. */
const seedNote = (seed, drafts) => {
  if (!seed || drafts.length) return null
  const { codes, sku, quantity } = seed.values
  const has = [codes?.length > 0 && 'штрихкод', sku?.trim() && 'артикул', String(quantity ?? '').trim() && 'залишок'].filter(Boolean)
  if (!has.length) return null
  const text = has.length > 1 ? `${has.slice(0, -1).join(', ')} і ${has.at(-1)}` : has[0]
  return (label) => `${text.charAt(0).toLocaleUpperCase('uk')}${text.slice(1)} цього товару ${has.length > 1 ? 'перейдуть' : 'перейде'} варіанту «${label}», ціна — усім`
}

let draftSeq = 0
/**
 * Варіант у вікні: values — поля форми його вкладки; id — вже збережений; stock і opened — залишок і поля на момент відкриття
 * (як openedStock / openedForm звичайного товару); initial — ownData на той момент (немає — записуємо завжди).
 */
const makeDraft = (options, values, { id = null, stock = null, opened = null, initial = null } = {}) => ({
  initial,
  key: `v${++draftSeq}`,
  id,
  options,
  values,
  stock,
  opened: opened ?? { quantity: '', minStock: '', unit: values.unit },
})

/** Збережений товар з варіантами → { common, drafts, removed } для вікна. */
function variantsToForm(product, currencies, storeId) {
  const list = siblingsOf(getProductsSnapshot(), product)
  const drafts = list.map((p) => {
    const own = ownPhotosOf(p)
    const values = { ...productToForm(p, currencies, storeId), name: baseName(p), photos: own, mainPhoto: own.length ? (p.mainPhoto ?? 0) : 0 }
    return makeDraft(optionsOf(p), values, { id: p.id, stock: stockAt(p, storeId), opened: pick(values, ['quantity', 'minStock', 'unit']), initial: ownData(optionsOf(p), values) })
  })
  // однакові в усіх варіантів характеристики — у «Загальне», у варіантах лишаються свої
  const shared = sharedSpecs(drafts.map((d) => d.values.specs ?? []))
  const sharedSet = new Set(shared.map(specFull))
  for (const d of drafts) d.values = { ...d.values, specs: (d.values.specs ?? []).filter((s) => !sharedSet.has(specFull(s))) }
  const common = { ...pick(productToForm(product, currencies, storeId), COMMON_KEYS), name: baseName(product), photos: commonPhotosOf(product), mainPhoto: product.variant.commonMain ?? 0, specs: shared }
  return { common, drafts, removed: [] }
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
 * Товар з варіантами (власник 2026-12-16): перемикач угорі; увімкнено — вікно ширше, поля — у вкладках (product-variants).
 * product — будь-який із варіантів: відкриваємо його вкладку, openCommon — «Загальне». onSaved(перший, { quantity, all }) —
 * all: [{ product, quantity }] усіх збережених; onPrintLabel дістає масив варіантів.
 * placeName — товар додають з «Уся мережа»: у який саме магазин (видно в назві вікна).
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
  openCommon = false,
  placeName = '',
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
  const title = isNew ? (placeName ? `Новий товар у «${placeName}»` : 'Новий товар') : 'Редагування товару'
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
  // варіанти: null — вимкнено; інакше { common, drafts, removed: [id] }. У формі — поля відкритої вкладки, решта — тут
  const [variants, setVariants] = useState(null)
  const [tab, setTab] = useState('all') // 'all' | key варіанта
  const [toAdd, setToAdd] = useState(false) // щойно ввімкнули варіанти — показати «Додати варіант» унизу «Загального»
  const [groupKey, setGroupKey] = useState(null) // groupId збереженого товару з варіантами
  const [seed, setSeed] = useState(null) // звичайний товар, у якому ввімкнули варіанти: його дані — першому варіанту
  const [restored, setRestored] = useState(null) // варіанти вимкнули, лишився один: { id, removed }
  const [touched, setTouched] = useState(false) // змінили в іншій вкладці (isDirty — лише про відкриту)
  const [badTabs, setBadTabs] = useState([])
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState({ open: false }) // корзинка варіанта: { open, key, label, saved }
  const phone = useMediaQuery('(max-width: 639.98px)')
  // Кожне відкриття — дані товару або порожня форма, головний вигляд
  useEffect(() => {
    if (!open) return
    setExpanded([])
    const blank = { ...EMPTY_PRODUCT, ...initialValues }
    // невідомий штрихкод з приходу ({ code }) — першим у «Штрихкодах»
    if (!blank.codes?.length && blank.code) blank.codes = [blank.code]
    setSeed(null)
    setRestored(null)
    setToAdd(false)
    setTouched(false)
    setBadTabs([])
    setBusy(false)
    if (product && isVariant(product)) {
      const next = variantsToForm(product, currencies, store.id)
      const draft = openCommon ? null : next.drafts.find((d) => d.id === product.id)
      setGroupKey(product.variant.groupId)
      setVariants(next)
      setTab(draft?.key ?? 'all')
      reset(draft?.values ?? { ...EMPTY_PRODUCT, ...next.common })
      return
    }
    setGroupKey(null)
    setVariants(null)
    setTab('all')
    const values = product ? productToForm(product, currencies, store.id) : blank
    reset(values)
    openedStock.current = product ? stockAt(product, store.id) : null
    openedForm.current = { quantity: values.quantity ?? '', minStock: values.minStock ?? '', unit: values.unit }
    // лише в момент відкриття, щоб зміни інших товарів (чи видалений деінде перший варіант) не скидали введене
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset])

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

  // увімкнули варіанти в товарі з назвою — одразу до «Додати варіант» (унизу «Загального»), курсор у перших значеннях
  useEffect(() => {
    if (!toAdd) return
    setToAdd(false)
    const section = document.getElementById(`${formId}-add`)
    if (!section) return
    section.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto' })
    section.querySelector('[data-addon-field] input')?.focus({ preventScroll: true })
  }, [toAdd, formId])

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

  /* ---------- варіанти ---------- */

  const canAdd = can(network, store.id, 'productsAdd')
  const exact = ownStockSight(network, store.id) === 'qty'
  const schema = useMemo(() => makeProductSchema(network.currencies ?? []), [network.currencies])
  // поля відкритої вкладки — назад у свій варіант (чи в загальне)
  const stashed = () => {
    const values = { ...form.getValues() }
    if (tab === 'all') return { ...variants, common: pick(values, COMMON_KEYS) }
    return { ...variants, drafts: variants.drafts.map((d) => (d.key === tab ? { ...d, values } : d)) }
  }
  const openTab = (next, key) => {
    const draft = next.drafts.find((d) => d.key === key)
    reset(draft ? { ...draft.values, ...pick(next.common, SHARED_KEYS) } : { ...EMPTY_PRODUCT, ...next.common })
    setVariants(next)
    setTab(key)
  }
  const goTab = (key) => {
    if (key === tab) return
    if (isDirty) setTouched(true)
    setBadTabs((list) => list.filter((k) => k !== key))
    openTab(stashed(), key)
    // «Загальне» довге («Додати варіант» унизу) — кожна вкладка відкривається з початку
    document.getElementById(formId)?.closest('[data-slot=dialog-body]')?.scrollTo({ top: 0 })
  }
  const turnVariants = (on) => {
    setTouched(true)
    setExpanded([])
    if (on) {
      const values = { ...form.getValues() }
      setSeed({ id: restored ? restored.id : (shown?.id ?? null), values, stock: openedStock.current, opened: openedForm.current })
      setRestored(null)
      openTab({ common: pick(values, COMMON_KEYS), drafts: [], removed: restored?.removed ?? [] }, 'all')
      setToAdd(Boolean(values.name.trim()))
      return
    }
    const { common, drafts, removed } = stashed()
    setVariants(null)
    setTab('all')
    if (!drafts.length) {
      reset({ ...(seed?.values ?? EMPTY_PRODUCT), ...common })
      if (seed && removed.length) setRestored({ id: seed.id, removed })
      return
    }
    // один варіант — знову звичайний товар: свої фото, далі загальні
    const [last] = drafts
    const own = last.values.photos.filter((p) => !common.photos.includes(p))
    reset({ ...last.values, ...common, specs: withShared(last.values.specs, common.specs), photos: [...own, ...common.photos], mainPhoto: own.length ? last.values.mainPhoto : common.mainPhoto })
    openedStock.current = last.stock
    openedForm.current = last.opened
    if (groupKey || removed.length || last.id !== (shown?.id ?? null)) setRestored({ id: last.id, removed })
  }
  const createVariants = (combos, copyFrom) => {
    // «Загальне» з введеним — спершу у variants.common
    const now = stashed()
    const source = now.drafts.find((d) => d.key === copyFrom)?.values ?? seed?.values ?? EMPTY_PRODUCT
    // звичайний товар стає першим варіантом: його штрихкоди, артикул, залишок (і запис — з історією продажів)
    const heir = seed && !now.drafts.length ? seed : null
    const sharedIds = new Set((now.common.specs ?? []).filter((s) => s.name.trim()).map(specId))
    const copied = { ...pick(source, COPY_KEYS), specs: (source.specs ?? []).filter((s) => !sharedIds.has(specId(s))).map((s) => ({ ...s })) }
    const made = combos.map((options, i) =>
      heir && i === 0
        ? makeDraft(options, { ...EMPTY_PRODUCT, ...copied, ...pick(heir.values, ['codes', 'sku', 'quantity', 'minStock']) }, heir)
        : makeDraft(options, { ...EMPTY_PRODUCT, ...copied })
    )
    setTouched(true)
    openTab({ ...now, drafts: [...now.drafts, ...made], removed: now.removed.filter((id) => id !== heir?.id) }, made[0].key)
    // «Додати варіант» — унизу довгого «Загального»: перший новий варіант — з початку
    document.getElementById(formId)?.closest('[data-slot=dialog-body]')?.scrollTo({ top: 0 })
  }
  // видалили відкритий — відкриваємо сусідній; інший — лишаємось, де були
  const removeDraft = (key) => {
    const now = stashed()
    const at = now.drafts.findIndex((d) => d.key === key)
    if (at < 0) return
    const { id } = now.drafts[at]
    const drafts = now.drafts.filter((d) => d.key !== key)
    setTouched(true)
    openTab({ ...now, drafts, removed: id && getProductById(id) ? [...now.removed, id] : now.removed }, key === tab ? ((drafts[at] ?? drafts[at - 1])?.key ?? 'all') : tab)
  }
  // значення цього варіанта — решті (keys — лише цим)
  const spread = (patch, keys = null) => {
    setTouched(true)
    setVariants((v) => ({ ...v, drafts: v.drafts.map((d) => (d.key === tab || (keys && !keys.includes(d.key)) ? d : { ...d, values: { ...d.values, ...patch } })) }))
  }
  const setOption = (name, value) => {
    setTouched(true)
    setVariants((v) => ({
      ...v,
      drafts: v.drafts.map((d) => {
        if (d.key !== tab) return d
        return { ...d, options: d.options.some((o) => o.name === name) ? d.options.map((o) => (o.name === name ? { name, value } : o)) : [...d.options, { name, value }] }
      }),
    }))
  }

  /** Помилки вкладки key (null — вікно звичайного товару): відкрити її, розкрити розділи, фокус на перше хибне поле. */
  const showErrors = (next, key, problems) => {
    if (key && key !== tab) openTab(next, key)
    for (const { name, message } of problems) setError(name, { type: 'server', message })
    onInvalid(Object.fromEntries(problems.map((p) => [p.name, true])))
  }
  /** Кількість і мінімум варіанта: точність одиниці; залишок змінився, поки вікно відкрите → [{ name, message }]. */
  const quantityProblems = (draft, unit) => {
    const out = []
    for (const name of ['quantity', 'minStock']) {
      const text = String(draft.values[name] ?? '').trim()
      const changed = text !== String(draft.opened[name] ?? '').trim() || unit !== draft.opened.unit
      const problem = text && changed ? qtyError(text, unit) : null
      if (problem) out.push({ name, message: problem })
    }
    if (!out.length && typedQuantity(draft)) {
      const live = stockAt(getProductById(draft.id), store.id)
      if (Math.abs(live - draft.stock) > 0.0005) {
        const text = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',')
        const was = draft.stock
        draft.stock = live
        out.push({ name: 'quantity', message: `Залишок змінився: було ${text(was)}, зараз ${text(live)}. Перевірте кількість і збережіть ще раз.` })
      }
    }
    return out
  }
  const typedQuantity = (draft) => Boolean(draft.id && canCorrect && draft.stock != null && Math.abs(toNum(draft.values.quantity) - draft.stock) > 0.0005)

  /** Зберегти варіанти (plain — лишився один, варіанти вимкнено). */
  const saveAll = async ({ common, drafts, removed }, plain = false) => {
    // варіант не чіпали — його дані не перезаписуємо: хтось міг змінити їх з іншого пристрою (видалили — і в нас його немає)
    // у кожного варіанта записуються свої характеристики разом зі спільними з «Загального»
    const full = (d) => ({ ...d.values, specs: withShared(d.values.specs, common.specs) })
    const untouched = (d) => Boolean(d.id && d.initial && !typedQuantity(d) && ownData(d.options, full(d)) === d.initial)
    // копії: перевірка записує в них свіжий залишок
    const list = drafts.filter((d) => !untouched(d) || getProductById(d.id)).map((d) => ({ ...d }))
    if (!list.length) return
    const next = { common, drafts: list, removed }
    const bad = []
    if (!plain) {
      const check = schema.safeParse({ ...EMPTY_PRODUCT, ...common })
      if (!check.success) bad.push({ key: 'all', problems: check.error.issues.map((i) => ({ name: String(i.path[0]), message: i.message })) })
    }
    for (const d of list) {
      const problems = quantityProblems(d, common.unit)
      if (!plain) {
        if (!d.options.some((o) => o.value.trim())) problems.push({ name: 'root.options', message: 'Впишіть значення варіанта' })
        const check = schema.safeParse({ ...d.values, ...pick({ ...EMPTY_PRODUCT, name: '-', unit: common.unit }, SHARED_KEYS) })
        if (!check.success) problems.push(...check.error.issues.map((i) => ({ name: String(i.path[0]), message: i.message })))
      }
      if (problems.length) bad.push({ key: d.key, problems })
    }
    if (bad.length) {
      const first = bad.find((b) => b.key === tab) ?? bad[0]
      setBadTabs(bad.map((b) => b.key).filter((k) => k !== first.key))
      if (!plain) setVariants(next)
      showErrors(next, plain ? null : first.key, first.problems)
      return
    }
    setBadTabs([])
    setBusy(true)
    let saved
    try {
      saved = await saveVariants(network.id, store.id, {
        variantGroupId: groupKey,
        common: { ...common, discount: formToRule(common) },
        items: list.map((d) => ({
          id: d.id ?? undefined,
          options: d.options,
          keep: untouched(d),
          card: {
            ...pick(full(d), ['codes', 'sku', 'salePrice', 'saleCurrency', 'uktzed', 'vat', 'specs', 'photos', 'mainPhoto', 'minStock']),
            ...(showPurchase ? pick(d.values, ['purchasePrice', 'purchaseCurrency']) : {}),
            // з приходу — кількість іде рядками документа
            quantity: toDocument ? '' : d.values.quantity,
          },
        })),
        removeIds: removed.filter((id) => getProductById(id)),
        plain,
      })
    } catch (error) {
      const known = { options: 'root.options', photos: 'photos', codes: 'codes' }
      const key = error?.item !== undefined ? list[error.item].key : error?.field === 'name' ? 'all' : tab
      setBusy(false)
      showErrors(next, plain ? null : key, [{ name: known[error?.field] ?? (EMPTY_PRODUCT[error?.field] !== undefined ? error.field : 'root.server'), message: error?.message || 'Не вдалося зберегти товар. Спробуйте ще раз.' }])
      return
    }
    // товар уже записано: помилка залишку — сповіщенням, а не другим «Зберегти» (нові варіанти записались би двічі)
    const all = saved.map((p, i) => ({ product: p, quantity: list[i].id ? 0 : toNum(list[i].values.quantity) }))
    try {
      const changes = list.map((d) => typedQuantity(d) && { productId: d.id, quantity: toNum(d.values.quantity) }).filter(Boolean)
      if (changes.length) importStock(network.id, store.id, changes, 'Зміна кількості в картці товару')
      if (!toDocument) recordOpeningStocks(network.id, store.id, all)
    } catch (error) {
      showNotice({ title: 'Товар збережено, а залишок — ні', text: error?.message || 'Перевірте кількість варіантів', tone: 'error' })
    }
    setBusy(false)
    close()
    onSaved?.(saved[0], { quantity: all[0].quantity, all })
    if (getPrinterSettings().labelOnSave) onPrintLabel?.(plain ? saved[0] : saved)
  }

  // поля відкритої вкладки — для підписів вкладок і «Поставити всім»
  const LIVE = ['salePrice', 'saleCurrency', 'purchasePrice', 'purchaseCurrency', 'quantity', 'minStock', 'photos', 'mainPhoto', 'uktzed', 'vat', 'specs', 'unit']
  const liveValues = useWatch({ control: form.control, name: LIVE })
  const live = Object.fromEntries(LIVE.map((key, i) => [key, liveValues[i]]))
  const drafts = (variants?.drafts ?? []).map((d) => (d.key === tab ? { ...d, values: { ...d.values, ...live } } : d))
  const current = drafts.find((d) => d.key === tab) ?? null
  const commonPhotos = tab === 'all' && variants ? { photos: live.photos ?? [], mainPhoto: live.mainPhoto } : variants?.common
  const unitShort = UNITS[(tab === 'all' ? live.unit : variants?.common.unit) ?? 'pcs']?.short ?? ''
  const names = drafts.length ? namesOf(drafts.map((d) => ({ variant: { groupId: '-', common: [], options: d.options } }))) : []
  const draftLabel = (d) => labelOf(d.options.map((o) => ({ ...o, value: o.value.trim() }))) || 'Без назви'
  const money = (value, code) => (String(value ?? '').trim() ? formatAmount(parseDecimal(value), code || BASE_CURRENCY, kindOf(currencies, code)) : '')
  const tabItems = drafts.map((d) => {
    const qty = toNum(d.values.quantity)
    const own = d.values.photos?.length > 0
    return {
      key: d.key,
      label: draftLabel(d),
      sub: [money(d.values.salePrice, d.values.saleCurrency) || 'без ціни', (exact || !d.id) && (qty > 0 ? `${qtyFormat.format(qty)} ${unitShort}` : 'немає')].filter(Boolean).join(' · '),
      state: toDocument || (!exact && d.id) ? 'ok' : stockState(qty, toNum(d.values.minStock)),
      photos: own ? d.values.photos : (commonPhotos?.photos ?? []),
      mainPhoto: own ? d.values.mainPhoto : commonPhotos?.mainPhoto,
      bad: badTabs.includes(d.key),
      // новий (чи вже видалений деінде) — прибрати може кожен; збережений — з правилом «Видаляти товари»
      removable: !d.id || !getProductById(d.id) || can(network, store.id, 'productsDelete'),
    }
  })
  const total = drafts.reduce((sum, d) => sum + toNum(d.values.quantity), 0)

  /** «Поставити всім 490,00 ₴» — коли в інших варіантів інша ціна. */
  const priceForAll = (name, currencyName, title) => {
    const mine = money(live[name], live[currencyName])
    const other = drafts.filter((d) => d.key !== tab && money(d.values[name], d.values[currencyName]) !== mine)
    if (!mine || !other.length) return null
    const prices = new Set(other.map((d) => money(d.values[name], d.values[currencyName])))
    const [only] = prices
    const text = prices.size > 1 ? `${title} в інших варіантів — різна` : only ? `У ${plural(other.length, VARIANT_GEN)} ${title.toLocaleLowerCase('uk')} ${only}` : `У ${plural(other.length, VARIANT_GEN)} ${title.toLocaleLowerCase('uk')} не вказана`
    return <ForAll text={text} button={`Поставити всім ${mine}`} onClick={() => spread({ [name]: live[name], [currencyName]: live[currencyName] })} />
  }
  const sectionForAll = (key) => {
    const others = drafts.filter((d) => d.key !== tab)
    if (key === 'photos') {
      // фото одного кольору — однакові: решті варіантів з тим самим першим значенням
      const value = current.options[0]?.value.trim()
      const same = value && live.photos?.length ? others.filter((d) => d.options[0]?.value.trim() === value && JSON.stringify(d.values.photos) !== JSON.stringify(live.photos)) : []
      return same.length > 0 && names.length > 1 ? <ForAll button={`Поставити всім «${value}»`} onClick={() => spread({ photos: live.photos, mainPhoto: live.mainPhoto }, same.map((d) => d.key))} /> : null
    }
    const text = {
      vat: (v) => v.vat,
      tax: (v) => String(v.uktzed ?? '').replace(/\D/g, ''),
      specs: (v) => JSON.stringify((v.specs ?? []).filter((s) => s.name.trim() && s.value.trim()).map((s) => [s.group?.trim() ?? '', s.name.trim(), s.value.trim()])),
    }[key]
    if (!text || others.every((d) => text(d.values) === text(live))) return null
    // ставка ПДВ залежить від коду — разом з ним
    const patch = key === 'vat' ? { vat: live.vat } : key === 'tax' ? { uktzed: live.uktzed, vat: live.vat } : { specs: (live.specs ?? []).map((s) => ({ ...s })) }
    return <ForAll button="Поставити всім варіантам" onClick={() => spread(patch)} />
  }
  const optionError = form.formState.errors.root?.options?.message
  const slots = current && {
    top: (
      <div className="grid gap-6 sm:grid-cols-2 sm:gap-x-3">
        {names.map((name, i) => (
          <FormField key={name} id={`${formId}-option-${i}`} label={name} error={i === 0 ? optionError : undefined}>
            {(f) => <Input {...f} value={current.options.find((o) => o.name.toLocaleLowerCase('uk') === name.toLocaleLowerCase('uk'))?.value ?? ''} maxLength={60} autoComplete="off" onChange={(event) => setOption(name, event.target.value)} />}
          </FormField>
        ))}
      </div>
    ),
    prices: (
      <>
        {priceForAll('salePrice', 'saleCurrency', 'Ціна')}
        {showPurchase && priceForAll('purchasePrice', 'purchaseCurrency', 'Закупівля')}
      </>
    ),
    section: sectionForAll,
  }

  const onSubmit = async (values) => {
    if (restored) {
      // варіанти вимкнули: лишився один — знову звичайний товар
      await saveAll({ common: { ...pick(values, COMMON_KEYS), photos: [], mainPhoto: 0 }, drafts: [makeDraft([], values, { id: restored.id, stock: openedStock.current, opened: openedForm.current })], removed: restored.removed }, true)
      return
    }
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

  const saving = isSubmitting || busy
  const fields = (mode, extra = {}) => (
    <ProductFields
      // вкладка — свої поля: розкрита камера, підказки й ставка за кодом не переходять з варіанта на варіант
      key={variants ? tab : 'plain'}
      mode={mode}
      formId={formId}
      form={form}
      network={network}
      store={store}
      currencies={currencies}
      expanded={expanded}
      onToggle={toggleSection}
      onClose={close}
      quantityLocked={!isNew && !canCorrect}
      // ціни продажу наявного товару — окреме правило (власник 2026-12-20); новий товар — з ціною, як і було
      priceLocked={!isNew && !can(network, store?.id, 'priceChange')}
      quantityPlaceholder={quantityPlaceholder}
      showPurchase={showPurchase}
      quantityLabel={toDocument ? 'Кількість у приході' : undefined}
      specsSlot={fullWindow ? <SpecsTab networkId={network.id} rows={specRows} onChange={setSpecs} /> : null}
      specsSummary={specsSummary}
      {...extra}
    />
  )

  return (
    <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)}>
      <DialogContent
        // з варіантами — ширше й сталої висоти: вкладки різної довжини, а вікно не стрибає
        className={variants ? 'sm:h-[min(48rem,calc(100dvh-1.5rem))] sm:max-w-5xl' : 'sm:max-w-3xl'}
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
          className="flex flex-col gap-6"
          onSubmit={
            variants
              ? (event) => {
                  event.preventDefault()
                  if (!saving && variants.drafts.length) saveAll(stashed())
                }
              : handleSubmit(onSubmit, onInvalid)
          }
        >
          {(variants || canAdd) && (
            <VariantsSwitch
              on={Boolean(variants)}
              onChange={turnVariants}
              disabled={Boolean(variants) && variants.drafts.length > 1}
              note={variants?.drafts.length > 1 ? 'У кожного варіанта — свої дані. Вимкнути можна, коли лишиться один варіант' : undefined}
            />
          )}
          {variants ? (
            <div className={phone ? 'flex flex-col gap-6' : 'grid grid-cols-[17rem_minmax(0,1fr)] gap-3'}>
              {/* режим варіантів — вікно завжди однакове, навіть поки варіантів немає (власник 2026-12-18: «окно всегда должно быть таким
              даже без добавленных вариантов в вариантном режиме просто без варинатов») */}
              <VariantNav
                phone={phone}
                items={tabItems}
                tab={tab}
                onTab={goTab}
                onRemove={(key) => {
                  const draft = drafts.find((d) => d.key === key)
                  setDeleting({ open: true, key, label: draftLabel(draft), saved: Boolean(draft.id && getProductById(draft.id)) })
                }}
                panelId={`${formId}-panel`}
                allSub={[plural(drafts.length, VARIANT_FORMS), exact && `${qtyFormat.format(total)} ${unitShort}`].filter(Boolean).join(' · ')}
              />
              <div id={`${formId}-panel`} role="tabpanel" className="flex min-w-0 flex-col gap-6">
                {tab === 'all' &&
                  fields('common', {
                    maxPhotos: MAX_PRODUCT_PHOTOS - Math.max(0, ...drafts.map((d) => d.values.photos?.length ?? 0)),
                    slots: {
                      afterName: canAdd && (
                        <VariantAddSection id={`${formId}-add`}>
                          <VariantAdd names={names} existing={drafts.map((d) => ({ key: d.key, label: draftLabel(d), options: d.options }))} firstNote={seedNote(seed, drafts)} onCreate={createVariants} />
                        </VariantAddSection>
                      ),
                    },
                  })}
                {current &&
                  fields('variant', {
                    slots,
                    commonPhotos: variants.common.photos.length,
                    maxPhotos: MAX_PRODUCT_PHOTOS - variants.common.photos.length,
                    quantityLocked: Boolean(current.id) && !canCorrect,
                    quantityPlaceholder: current.id ? quantityPlaceholder : '0',
                  })}
              </div>
            </div>
          ) : (
            fields('plain')
          )}
        </form>
        <ConfirmDialog
          open={deleting.open}
          onOpenChange={(open) => setDeleting((d) => ({ ...d, open }))}
          title={`Видалити варіант «${deleting.label ?? ''}»?`}
          description={deleting.saved ? 'Зникне з усіх магазинів і складів разом із залишком, коли збережете товар. У чеках і документах лишиться.' : 'Варіант ще не збережено — те, що ви в ньому вписали, зникне.'}
          confirmLabel="Видалити"
          onConfirm={() => removeDraft(deleting.key)}
        />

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
            disabled={saving || (variants ? !variants.drafts.length : false) || (!isNew && !isDirty && !touched)}
          >
            {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
            {saving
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
