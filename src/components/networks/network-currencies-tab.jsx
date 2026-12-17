import { useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Bitcoin, Coins, Loader2, Pencil, Plus, RefreshCw } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { Segmented } from '@/components/segmented'
import { useRates } from '@/hooks/use-rates'
import {
  BASE_CURRENCY,
  catalogCurrency,
  CRYPTO_CURRENCIES,
  currencyName,
  decimalToField,
  FIAT_CURRENCIES,
  formatRateLine,
  parseDecimal,
  resolveRate,
} from '@/lib/currencies'
import { addCurrency, deleteCurrency, NetworkError, updateCurrency } from '@/lib/networks'
import { CUSTOM_CURRENCY, currencySchema } from '@/lib/network-schema'
import { refreshRates } from '@/lib/rates'
import { Hint } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'

/** Опис курсу для рядка й підказки: «1 USD = 45,3849 ₴ · курс НБУ на 13.11.2026». */
export function describeRate(code, info, loading = false) {
  if (!info) return ''
  if (info.mode === 'base') return 'Основна валюта'
  if (info.rate == null) {
    return loading
      ? 'Завантажуємо курс…'
      : 'Курс зараз недоступний — перевірте з’єднання з інтернетом'
  }
  const source =
    info.mode === 'manual'
      ? 'ручний курс'
      : info.source === 'НБУ'
        ? `курс НБУ${info.date ? ` на ${info.date}` : ''}`
        : 'ринковий курс CoinGecko'
  return `${formatRateLine(code, info.rate)} · ${source}`
}

/** Валюта належить до вкладки «Криптовалюти» (з каталогу або власна, позначена як крипто). */
export function isCryptoCurrency(currency) {
  return currency.kind === 'crypto' || (currency.kind === 'custom' && Boolean(currency.crypto))
}

/** Тексти вкладок «Валюти» і «Криптовалюти». */
const GROUPS = {
  fiat: {
    list: 'Валюти',
    add: 'Додати валюту',
    addTitle: 'Додавання валюти',
    editTitle: (code) => `Редагування валюти ${code}`,
    field: 'Валюта',
    placeholder: 'Оберіть валюту',
    other: 'Інша валюта (ручний курс)',
    catalog: FIAT_CURRENCIES,
    official: 'Офіційний — НБУ',
    deleteWord: 'валюту',
    customExample: { code: 'BONUS', name: 'Наприклад: Бонусні бали' },
  },
  crypto: {
    list: 'Криптовалюти',
    add: 'Додати криптовалюту',
    addTitle: 'Додавання криптовалюти',
    editTitle: (code) => `Редагування криптовалюти ${code}`,
    field: 'Криптовалюта',
    placeholder: 'Оберіть криптовалюту',
    other: 'Інша криптовалюта (ручний курс)',
    catalog: CRYPTO_CURRENCIES,
    official: 'Офіційний — ринковий (CoinGecko)',
    deleteWord: 'криптовалюту',
    customExample: { code: 'TOKEN', name: 'Наприклад: Мій токен' },
  },
}

/**
 * Вкладки «Валюти» (group="fiat": гривня — основна, валюти НБУ, власні) і «Криптовалюти»
 * (group="crypto"), як інші вкладки налаштувань (напр. «Друк»), блоки через 16px:
 *   шапка (рядок 40px): перемикач «Валюти / Криптовалюти» ліворуч → «Додати …» праворуч;
 *   список у рамці (рядки з лінією, по боках 16px, зверху/знизу 12px) або порожній стан;
 *   рядок 36px: «Офіційні курси оновлено …» ліворуч → «Оновити курси» праворуч.
 * Курс кожної — офіційний (НБУ / CoinGecko) або ручний.
 */
export function NetworkCurrenciesTab({ network, group = 'fiat', switcher }) {
  const rates = useRates()
  const text = GROUPS[group]
  const all = network.currencies ?? []
  const currencies = all.filter((c) => isCryptoCurrency(c) === (group === 'crypto'))
  // null — закрито; 'new' — додавання; код — редагування цієї валюти
  const [dialogFor, setDialogFor] = useState(null)
  const editing = currencies.find((c) => c.code === dialogFor)
  const hasOfficial = currencies.some((c) => c.kind !== 'custom' && c.rateMode === 'official')
  const empty = group === 'crypto' && currencies.length === 0

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        {switcher}
                {/* кнопка розділу «Валюти» — праворуч від його назви */}
        <HeaderAction>
          <Button type="button" aria-haspopup="dialog" onClick={() => setDialogFor('new')}>
            <Plus aria-hidden="true" />
            {text.add}
          </Button>
        </HeaderAction>
      </div>

      {empty ? (
        <EmptyState icon={Bitcoin} title="Криптовалют поки немає" />
      ) : (
        <ListBox as="ul" aria-label={text.list} className="p-0">
          {group === 'fiat' && (
            <CurrencyRow
              code={BASE_CURRENCY}
              name={currencyName({ code: BASE_CURRENCY })}
              line={describeRate(BASE_CURRENCY, resolveRate([], BASE_CURRENCY, rates))}
              badge="Основна"
            />
          )}
          {currencies.map((currency) => {
            const name = currencyName(currency)
            const info = resolveRate(all, currency.code, rates)
            return (
              <CurrencyRow
                key={currency.code}
                code={currency.code}
                name={name}
                line={describeRate(currency.code, info)}
                lineIsError={info?.rate == null}
                badge={info?.mode === 'manual' ? 'Ручний курс' : 'Офіційний курс'}
                badgeVariant="outline"
                actions={
                  <>
                    <Hint label="Налаштувати курс">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={`Налаштувати курс ${currency.code}`}
                      aria-haspopup="dialog"
                      onClick={() => setDialogFor(currency.code)}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                    </Hint>
                    <ConfirmDeleteButton
                      iconOnly
                      label={`Видалити ${text.deleteWord} ${currency.code}`}
                      title={`Видалити ${text.deleteWord} ${currency.code} (${name})?`}
                      description="Її більше не можна буде обрати для цін товарів. Видалити можна лише валюту, у якій не вказано жодної ціни."
                      errorMessage="Не вдалося видалити валюту. Спробуйте ще раз."
                      onDelete={() => deleteCurrency(network.id, currency.code)}
                    />
                  </>
                }
              />
            )
          })}
        </ListBox>
      )}

      {/* Стан офіційних курсів ліворуч → «Оновити курси» праворуч (рядок 40px) */}
      {hasOfficial && (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
          <RatesStatus rates={rates} />
          <Button
            type="button"
            variant="secondary"
            disabled={rates.loading}
            onClick={() => refreshRates({ force: true })}
          >
            <RefreshCw className={rates.loading ? 'animate-spin' : undefined} aria-hidden="true" />
            {rates.loading ? 'Оновлюємо…' : 'Оновити курси'}
          </Button>
        </div>
      )}

      <CurrencyDialog
        group={group}
        network={network}
        currency={editing}
        open={dialogFor === 'new' || Boolean(editing)}
        onOpenChange={(open) => !open && setDialogFor(null)}
      />
    </div>
  )
}

/** Коли оновлено офіційні курси і чи вдалося. */
function RatesStatus({ rates }) {
  const at = Math.max(rates.fiatAt, rates.cryptoAt)
  const failed = rates.failed.fiat || rates.failed.crypto
  const time = at
    ? new Intl.DateTimeFormat('uk-UA', { dateStyle: 'short', timeStyle: 'short' }).format(at)
    : null

  return (
    <p role="status" className={failed ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
      {failed
        ? `Не вдалося оновити офіційні курси.${time ? ` Показано курси від ${time}.` : ''}`
        : time
          ? `Офіційні курси оновлено ${time}`
          : 'Завантажуємо офіційні курси…'}
    </p>
  )
}

/**
 * Рядок валюти: код (56×40) → назва і курс (6px) → мітка → дії (2 × 40px через 4px), через 16px;
 * по боках 16px, зверху/знизу 12px. Місце дій однакове в усіх рядках (і в гривні без дій),
 * тож мітки стоять рівно. На телефоні мітку ховаємо.
 */
function CurrencyRow({ code, name, line, lineIsError, badge, badgeVariant = 'secondary', actions }) {
  return (
    <li className="flex items-center gap-3 px-3 py-3">
      <span
        className="flex h-10 w-14 shrink-0 items-center justify-center truncate rounded-ctl bg-gs-100 px-1 font-mono text-xs font-semibold"
        aria-hidden="true"
      >
        {code}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-sm font-medium">
          {name}
          <span className="sr-only"> ({code})</span>
        </span>
        <span className={lineIsError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {line}
        </span>
      </div>
      <Badge variant={badgeVariant} className="hidden shrink-0 sm:inline-flex">
        {badge}
      </Badge>
      <div className="flex w-21 shrink-0 justify-end gap-3">{actions}</div>
    </li>
  )
}

/* ---------- окно «Нова валюта» / «Валюта USD» ---------- */

function toForm(currency) {
  if (!currency) {
    return { choice: '', customCode: '', customName: '', rateMode: 'official', manualRate: '' }
  }
  return {
    choice: currency.kind === 'custom' ? CUSTOM_CURRENCY : currency.code,
    customCode: currency.kind === 'custom' ? currency.code : '',
    customName: currency.kind === 'custom' ? (currency.name ?? '') : '',
    rateMode: currency.rateMode,
    manualRate: currency.manualRate ? decimalToField(currency.manualRate, 8) : '',
  }
}

const FIELD_OF = { code: 'choice', customCode: 'customCode', customName: 'customName', manualRate: 'manualRate' }

/**
 * Шапка → поля → кнопка: 24px (gap-4); поле ↔ поле 16px (gap-4).
 * Нова валюта: вибір зі списку (валюти НБУ, криптовалюти) або «Інша валюта» (код + назва).
 * Курс: офіційний (НБУ / CoinGecko, оновлюється сам) або ручний (₴ за 1 одиницю).
 */
function CurrencyDialog({ group, network, currency, open, onOpenChange }) {
  const text = GROUPS[group]
  // Що відкрито — фіксуємо в момент відкриття: поки вікно закривається, заголовок не змінюється
  const [shown, setShown] = useState(currency ?? null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setShown(currency ?? null)
  }
  const isNew = !shown

  const rates = useRates()
  const formId = `currency-${network.id}`
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    getValues,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(currencySchema),
    defaultValues: toForm(currency),
    mode: 'onTouched',
  })

  // Кожне відкриття — свіжі дані
  useEffect(() => {
    if (open) reset(toForm(currency))
  }, [open, currency, reset])

  const [choice, rateMode, customCode] = useWatch({
    control,
    name: ['choice', 'rateMode', 'customCode'],
  })
  const isCustom = choice === CUSTOM_CURRENCY
  const code = isCustom ? customCode.trim().toUpperCase() : choice
  const kind = isCustom ? 'custom' : (catalogCurrency(choice)?.kind ?? group)
  const official = choice && !isCustom ? resolveRate([{ code, kind, rateMode: 'official' }], code, rates) : null

  const added = new Set((network.currencies ?? []).map((c) => c.code))
  const available = (list) => list.filter((c) => !added.has(c.code))

  const onModeChange = (value, onChange) => {
    onChange(value)
    // ручний курс: підставляємо офіційний як відправну точку
    if (value === 'manual' && !getValues('manualRate') && official?.rate) {
      setValue('manualRate', decimalToField(official.rate, official.rate < 1 ? 8 : 4), {
        shouldDirty: true,
      })
    }
  }

  const onSubmit = async (values) => {
    const custom = values.choice === CUSTOM_CURRENCY
    const data = {
      code: custom ? values.customCode.toUpperCase() : values.choice,
      name: values.customName,
      rateMode: custom ? 'manual' : values.rateMode,
      crypto: group === 'crypto', // власна валюта — у вкладці «Криптовалюти»
      manualRate: values.manualRate ? parseDecimal(values.manualRate) : null,
    }
    try {
      if (currency) await updateCurrency(network.id, currency.code, data)
      else await addCurrency(network.id, data)
      onOpenChange(false)
    } catch (error) {
      const field = error instanceof NetworkError ? FIELD_OF[error.field] : null
      if (field) {
        setError(field, { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message:
            error instanceof NetworkError
              ? error.message
              : 'Не вдалося зберегти валюту. Спробуйте ще раз.',
        })
      }
    }
  }

  const titleCode = shown?.code
  const unit = code || 'одиницю'

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isNew ? text.addTitle : text.editTitle(titleCode)}</DialogTitle>
        </DialogHeader>

        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-6">
          {errors.root?.server && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{errors.root.server.message}</AlertDescription>
            </Alert>
          )}

          {isNew && (
            <FormField id={`${formId}-choice`} label={text.field} error={errors.choice?.message}>
              {(fieldProps) => (
                <Controller
                  control={control}
                  name="choice"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        {...fieldProps}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        className="w-full"
                      >
                        <SelectValue placeholder={text.placeholder} />
                      </SelectTrigger>
                      <SelectContent>
                        <CatalogGroup items={available(text.catalog)} />
                        <SelectSeparator />
                        <SelectItem value={CUSTOM_CURRENCY}>{text.other}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </FormField>
          )}

          {isCustom && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-[8rem_1fr] sm:items-start sm:gap-x-3">
              <FormField id={`${formId}-code`} label="Код" error={errors.customCode?.message}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    {...register('customCode')}
                    className="font-mono uppercase"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={10}
                    placeholder={text.customExample.code}
                    readOnly={!isNew}
                  />
                )}
              </FormField>
              <FormField id={`${formId}-name`} label="Назва" error={errors.customName?.message}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    {...register('customName')}
                    autoComplete="off"
                    maxLength={50}
                    placeholder={text.customExample.name}
                  />
                )}
              </FormField>
            </div>
          )}

          {choice && !isCustom && (
            <FormField
              id={`${formId}-mode`}
              label="Курс"
              description={rateMode === 'official' ? describeRate(code, official) : undefined}
              error={errors.rateMode?.message}
            >
              {(fieldProps) => (
                <Controller
                  control={control}
                  name="rateMode"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={(v) => onModeChange(v, field.onChange)}>
                      <SelectTrigger
                        {...fieldProps}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        className="w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="official">
                          {text.official}
                        </SelectItem>
                        <SelectItem value="manual">Ручний</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </FormField>
          )}

          {(isCustom || (choice && rateMode === 'manual')) && (
            <FormField
              id={`${formId}-rate`}
              label={`Курс, ₴ за 1 ${unit}`}
              description={`Скільки гривень коштує 1 ${unit}`}
              error={errors.manualRate?.message}
            >
              {(fieldProps) => (
                <Input
                  {...fieldProps}
                  {...register('manualRate')}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0,00"
                />
              )}
            </FormField>
          )}
        </form>

        <DialogFooter>
          <Button
            type="submit"
            form={formId}
            disabled={isSubmitting || (!isNew && !isDirty)}
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting ? 'Зберігаємо…' : isNew ? 'Додати' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Група списку валют: код моноширинним (одна ширина) → назва, через 8px. */
function CatalogGroup({ items }) {
  if (items.length === 0) return null
  return (
    <SelectGroup>
      {items.map((item) => (
        <SelectItem key={item.code} value={item.code}>
          <span className="w-10 shrink-0 font-mono text-xs font-semibold">{item.code}</span>
          <span className="truncate">{item.name}</span>
        </SelectItem>
      ))}
    </SelectGroup>
  )
}

/**
 * Вкладка «Валюти» з перемикачем «Валюти / Криптовалюти» у шапці (ліворуч, навпроти «Додати»).
 * Перемикач — спільний `Segmented` (як «Спосіб оплати» в кошику), за вмістом.
 */
export function NetworkCurrenciesSection({ network }) {
  const [group, setGroup] = useState('fiat')
  const segments = [
    { value: 'fiat', label: 'Валюти', icon: Coins },
    { value: 'crypto', label: 'Криптовалюти', icon: Bitcoin },
  ]
  const switcher = <Segmented label="Вид валют" options={segments} value={group} onChange={setGroup} stretch={false} />
  // key: перемикання — з чистого вікна додавання
  return <NetworkCurrenciesTab key={group} network={network} group={group} switcher={switcher} />
}
