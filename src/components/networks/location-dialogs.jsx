import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AlertCircle, Loader2 } from 'lucide-react'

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
import { FormField } from '@/components/form-field'
import {
  addLocation,
  defaultNetworkName,
  needsNetworkName,
  NetworkError,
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
  archiveHint: 'Магазин зникне зі списків і з’явиться в «Архіві» (ліва панель, «Історія»). Залишки, чеки й документи збережуться — його можна відновити.',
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
  archiveHint: 'Склад зникне зі списків і з’явиться в «Архіві» (ліва панель, «Історія»). Залишки й документи збережуться — його можна відновити.',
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

      {/* широка сторінка налаштувань — в ряд (контейнер блока); у вікні — одне під одним */}
      <div className="grid gap-2 @min-[36rem]:grid-cols-2">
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

/**
 * Окно создания магазина / склада. Шапка → поля → кнопки: 16px (gap-4).
 *   network — мережа, у якій створюємо (точка завжди в мережі; рішення власника 2026-11-25); linkTo — одразу зв’язати з цією точкою
 *     іншого виду. Стара мережа без власної назви отримує її тут (поле «Назва мережі», один раз).
 * onCreated(location, network)
 */
export function CreateLocationDialog({ config, network, linkTo, open, onOpenChange, onCreated }) {
  const formId = `create-${config.kind}-form`
  const askName = needsNetworkName(network)
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useLocationForm(config.createSchema, { name: '', address: '', networkName: '' })

  // Каждое открытие — чистая форма.
  useEffect(() => {
    if (open) {
      reset({ name: '', address: '', networkName: network ? defaultNetworkName(network) : '' })
    }
  }, [open, reset, network])

  const onSubmit = async ({ networkName, ...values }) => {
    try {
      // до «Один магазин» / «Один склад» іншого виду — одразу зв’язок «склад постачає магазин»
      const solo = soloOf(network)
      const autoLink = linkTo ?? (solo && solo.kind !== config.kind ? solo.item.id : undefined)
      const location = await addLocation(network.id, config.kind, values, {
        networkName: askName ? networkName : undefined,
        linkTo: autoLink,
      })
      onOpenChange(false)
      onCreated?.(location, network)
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

        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-2">
          <LocationFields formId={formId} config={config} register={register} errors={errors} />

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
export function LocationGeneralTab({ config, network, item, readOnly = false }) {
  const formId = `${config.kind}-settings-${item.id}`
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: zodResolver(config.schema),
    // змінили на іншому пристрої — поля оновляться, крім тих, де саме пишуть
    values: { name: item.name, address: item.address ?? '' },
    resetOptions: { keepDirtyValues: true },
    mode: 'onTouched',
    shouldFocusError: false,
  })

  const save = handleSubmit(async (values) => {
    if (values.name === item.name && values.address === (item.address ?? '')) return
    try {
      await updateLocation(network.id, config.kind, item.id, values)
    } catch (error) {
      handleSaveError(error, setError)
    }
  })

  return (
    <form
      id={formId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        e.target.contains(document.activeElement) && document.activeElement.blur()
      }}
      // вийшли з поля (або Enter) — збережено; кнопки немає
      onBlur={() => (dirtyFields.name || dirtyFields.address) && save()}
    >
      <fieldset disabled={readOnly} className="contents">
        <LocationFields formId={formId} config={config} register={register} errors={errors} />
      </fieldset>
      {/* без кнопки Enter усе одно надсилає форму з двома полями */}
      <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
    </form>
  )
}
