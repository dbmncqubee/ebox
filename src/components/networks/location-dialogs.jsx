import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AlertCircle, Building2, Loader2, Plus, Store, Warehouse } from '@/components/icons'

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
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/form-field'
import { NetworkSelectField } from '@/components/networks/network-select'
import {
  addLocation,
  createPlace,
  defaultNetworkName,
  needsNetworkName,
  NetworkError,
  placeName,
  soloOf,
  updateLocation,
} from '@/lib/networks'
import { storeSchema, warehouseSchema } from '@/lib/network-schema'

/** Назва мережі — лише коли до «просто магазину» підключають другу точку. */
const withNetworkName = (schema) =>
  schema.extend({ networkName: z.string().trim().max(100, 'Не більше 100 символів').optional().default('') })

/**
 * Окна магазина и склада — разные (свои заголовки, подписи, сообщения),
 * но поля одинаковые: название и адрес.
 */
export const STORE = {
  kind: 'stores',
  schema: storeSchema,
  createSchema: withNetworkName(storeSchema),
  createTitle: 'Створення магазину',
  settingsTitle: 'Налаштування магазину',
  generalDescription: 'Назва та адреса магазину',
  nameLabel: 'Назва магазину',
  namePlaceholder: 'Наприклад: Магазин на Хрещатику',
  addressPlaceholder: 'Наприклад: Київ, вул. Хрещатик, 22',
  deleteHint: 'Магазин і його залишки буде видалено. Цю дію не можна скасувати.',
  archiveHint: 'Магазин зникне зі списків і з’явиться в папці «Архів» на головній. Залишки, чеки й документи збережуться — його можна відновити.',
  deleteLabel: 'Видалити магазин',
  deleteTitle: (item) => `Видалити магазин «${item.name}»?`,
  deleteError: 'Не вдалося видалити магазин. Спробуйте ще раз.',
}

export const WAREHOUSE = {
  kind: 'warehouses',
  schema: warehouseSchema,
  createSchema: withNetworkName(warehouseSchema),
  createTitle: 'Створення складу',
  settingsTitle: 'Налаштування складу',
  generalDescription: 'Назва та адреса складу',
  nameLabel: 'Назва складу',
  namePlaceholder: 'Наприклад: Центральний склад',
  addressPlaceholder: 'Наприклад: Київ, вул. Промислова, 5',
  deleteHint: 'Склад і його залишки буде видалено. Цю дію не можна скасувати.',
  archiveHint: 'Склад зникне зі списків і з’явиться в папці «Архів» на головній. Залишки й документи збережуться — його можна відновити.',
  deleteLabel: 'Видалити склад',
  deleteTitle: (item) => `Видалити склад «${item.name}»?`,
  deleteError: 'Не вдалося видалити склад. Спробуйте ще раз.',
}

/* ---------- создание ---------- */

/** Окно «Новий магазин». */
export function CreateStoreDialog(props) {
  return <CreateLocationDialog config={STORE} {...props} />
}

/** Окно «Новий склад». */
export function CreateWarehouseDialog(props) {
  return <CreateLocationDialog config={WAREHOUSE} {...props} />
}

/* ---------- общая разметка ---------- */

function useLocationForm(schema, defaultValues) {
  return useForm({ resolver: zodResolver(schema), defaultValues, mode: 'onTouched' })
}

function handleSaveError(error, setError) {
  if (error instanceof NetworkError && error.field === 'name') {
    setError('name', { type: 'server', message: error.message }, { shouldFocus: true })
  } else {
    setError('root.server', {
      type: 'server',
      message: error instanceof NetworkError ? error.message : 'Не вдалося зберегти. Спробуйте ще раз.',
    })
  }
}

/** Поля «Назва» и «Адреса». Поле → поле 16px (gap-4). */
function LocationFields({ formId, config, register, errors }) {
  return (
    <>
      {errors.root?.server && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errors.root.server.message}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col gap-4">
        <FormField id={`${formId}-name`} label={config.nameLabel} error={errors.name?.message}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('name')}
              autoComplete="off"
              maxLength={100}
              placeholder={config.namePlaceholder}
            />
          )}
        </FormField>

        <FormField
          id={`${formId}-address`}
          label="Адреса"
          optional
          error={errors.address?.message}
        >
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('address')}
              autoComplete="street-address"
              maxLength={200}
              placeholder={config.addressPlaceholder}
            />
          )}
        </FormField>
      </div>
    </>
  )
}

function DialogButtons({ formId, isSubmitting, disabled, label, busyLabel }) {
  return (
    <DialogFooter>
      <Button type="submit" form={formId} disabled={isSubmitting || disabled}>
        {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
        {isSubmitting ? busyLabel : label}
      </Button>
    </DialogFooter>
  )
}

const SEPARATE = '__separate'
const NEW_NETWORK = '__new-network'

/**
 * Окно создания магазина / склада. Шапка → поля → кнопки: 16px (gap-4).
 *   network — створити в цій мережі (сторінка мережі, «Склади» магазину); linkTo — одразу зв’язати
 *     з цією точкою іншого виду;
 *   без network («Створити магазин / склад» з лівої панелі чи сторінки «Магазини») — поле «Підключити до»:
 *     окремо (магазин без мережі), до свого магазину / складу / мережі (targets), останнім пунктом
 *     після лінії «Створити мережу» — нова мережа з цією точкою (поле «Назва мережі»).
 * Друга точка в «просто магазині» робить його мережею — тоді ж поле «Назва мережі»
 * (за замовчуванням «Мережа {назва}»), один раз.
 * onCreated(location, network)
 */
export function CreateLocationDialog({ config, network, targets = [], linkTo, open, onOpenChange, onCreated }) {
  const formId = `create-${config.kind}-form`
  const [target, setTarget] = useState(SEPARATE)
  const chosen = network ?? targets.find((n) => n.id === target) ?? null
  const newNetwork = !network && target === NEW_NETWORK
  const askName = newNetwork || needsNetworkName(chosen)
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useLocationForm(config.createSchema, { name: '', address: '', networkName: '' })

  // Каждое открытие — чистая форма.
  useEffect(() => {
    if (open) {
      reset({ name: '', address: '', networkName: network ? defaultNetworkName(network) : '' })
      setTarget(SEPARATE)
    }
  }, [open, reset, network])

  const onTarget = (value) => {
    setTarget(value)
    const next = targets.find((n) => n.id === value)
    const name = getValues('name').trim()
    setValue('networkName', next ? defaultNetworkName(next) : value === NEW_NETWORK && name ? `Мережа ${name}`.slice(0, 100) : '')
  }

  const onSubmit = async ({ networkName, ...values }) => {
    try {
      if (!chosen) {
        const created = await createPlace(
          config.kind,
          values,
          newNetwork ? { networkName: networkName || `Мережа ${values.name}` } : undefined
        )
        onOpenChange(false)
        onCreated?.(created.location, created.network)
        return
      }
      // до «просто магазину» іншого виду — одразу зв’язок «склад постачає магазин»
      const solo = soloOf(chosen)
      const autoLink = linkTo ?? (solo && solo.kind !== config.kind ? solo.item.id : undefined)
      const location = await addLocation(chosen.id, config.kind, values, {
        networkName: askName ? networkName : undefined,
        linkTo: autoLink,
      })
      onOpenChange(false)
      onCreated?.(location, chosen)
    } catch (error) {
      if (error instanceof NetworkError && error.field === 'networkName') {
        setError('networkName', { type: 'server', message: error.message }, { shouldFocus: true })
      } else handleSaveError(error, setError)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{config.createTitle}</DialogTitle>
        </DialogHeader>

        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          <LocationFields formId={formId} config={config} register={register} errors={errors} />

          {/* «Підключити до» — лише коли вже є до чого (перший магазин чи склад — просто окремо) */}
          {!network && targets.length > 0 && (
            <FormField id={`${formId}-target`} label="Підключити до">
              {(fieldProps) => (
                <Select value={target} onValueChange={onTarget}>
                  <SelectTrigger {...fieldProps} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SEPARATE} className="min-h-10">
                      Без мережі
                    </SelectItem>
                    {targets.map((n) => {
                      const solo = soloOf(n)
                      const Icon = solo ? (solo.kind === 'stores' ? Store : Warehouse) : Building2
                      return (
                        <SelectItem key={n.id} value={n.id} className="min-h-10">
                          <Icon aria-hidden="true" />
                          {placeName(n)}
                        </SelectItem>
                      )
                    })}
                    <SelectSeparator />
                    <SelectItem value={NEW_NETWORK} className="min-h-10">
                      <Plus aria-hidden="true" />
                      Створити мережу
                    </SelectItem>
                  </SelectContent>
                </Select>
              )}
            </FormField>
          )}

          {askName && (
            <FormField id={`${formId}-network-name`} label="Назва мережі" error={errors.networkName?.message}>
              {(fieldProps) => (
                <Input {...fieldProps} {...register('networkName')} autoComplete="off" maxLength={100} />
              )}
            </FormField>
          )}
        </form>

        <DialogButtons
          formId={formId}
          isSubmitting={isSubmitting}
          label="Створити"
          busyLabel="Створюємо…"
        />
      </DialogContent>
    </Dialog>
  )
}

/** «Загальні»: назва та адреса → «Мережа» (лише власник) → кнопки, через 16px (gap-4). */
export function LocationGeneralTab({ config, network, item, onClose, readOnly = false }) {
  const formId = `${config.kind}-settings-${item.id}`
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useLocationForm(config.schema, { name: item.name, address: item.address ?? '' })

  const onSubmit = async (values) => {
    try {
      await updateLocation(network.id, config.kind, item.id, values)
      onClose()
    } catch (error) {
      handleSaveError(error, setError)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
        <fieldset disabled={readOnly} className="contents">
          <LocationFields formId={formId} config={config} register={register} errors={errors} />
        </fieldset>
      </form>

      {/* мережу точки змінює лише власник: «Без мережі» / мережа / «Створити мережу» — одразу, без «Зберегти» */}
      {network.access?.isOwner && <NetworkSelectField network={network} kind={config.kind} item={item} />}

      {!readOnly && (
        <DialogButtons
          formId={formId}
          isSubmitting={isSubmitting}
          disabled={!isDirty}
          label="Зберегти"
          busyLabel="Зберігаємо…"
        />
      )}
    </div>
  )
}
