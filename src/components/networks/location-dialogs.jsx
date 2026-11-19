import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AlertCircle, Building2, Loader2, Plus, Receipt, Settings2, Store, Users, Warehouse } from 'lucide-react'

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
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { SettingsDialog, SettingsLayout } from '@/components/settings-dialog'
import { StoreCashCard } from '@/components/networks/cash-registers'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { NetworkSelectField } from '@/components/networks/network-select'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { canOpenNetworkSettings, usePlaceSettings } from '@/lib/place-settings-context'
import { prroOf } from '@/lib/prro'
import {
  addLocation,
  archiveLocation,
  can,
  canNetwork,
  createPlace,
  defaultNetworkName,
  deleteLocation,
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

/* ---------- настройки ---------- */

/** Окно «Налаштування магазину»: название, адрес, удаление. */
export function StoreSettingsDialog(props) {
  return <LocationSettingsDialog config={STORE} {...props} />
}

/** Окно «Налаштування складу»: название, адрес, удаление. */
export function WarehouseSettingsDialog(props) {
  return <LocationSettingsDialog config={WAREHOUSE} {...props} />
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

/**
 * Окно настроек магазина / склада — тот же каркас, что у сети:
 * слева вкладка «Загальні» (название, адрес), в самом низу левой панели —
 * красная «Видалити магазин / склад» (с вводом полного названия).
 */
function LocationSettingsDialog({ config, network, item, open, onOpenChange, tab }) {
  const onClose = () => onOpenChange(false)
  const openPlace = usePlaceSettings()
  const own = config.kind === 'stores' ? 'Магазин' : 'Склад'

  return (
    <SettingsDialog item={item} open={open} onOpenChange={onOpenChange}>
      {(shown) => (
        <SettingsLayout
          key={`${shown.id}:${tab ?? ''}`}
          defaultTab={tab}
          titlePrefix={`${config.settingsTitle} «${shown.name}»: `}
          // чиє вікно: точка мережі — лише її налаштування; спільне — у вікні мережі (пункт-перехід унизу списку)
          place={{ icon: config.kind === 'stores' ? Store : Warehouse, name: shown.name, sub: `${own} · ${network.name}` }}
          bottomAction={
            can(network, shown.id, 'deleteLocation') && (
            <ConfirmDeleteButton
              look="panel"
              label={config.deleteLabel}
              title={config.deleteTitle(shown)}
              description={config.deleteHint}
              confirmText={shown.name}
              errorMessage={config.deleteError}
              onDelete={() => deleteLocation(network.id, config.kind, shown.id)}
              onArchive={() => archiveLocation(network.id, config.kind, shown.id)}
              archiveHint={config.archiveHint}
              onDeleted={onClose}
            />
            )
          }
          // вкладки — за правилами: «Змінювати назву, адресу й пов’язані точки», каси — правило мережі «Каси»
          tabs={[
            // «Загальні» є завжди; без правила «Змінювати…» — лише перегляд
            {
              value: 'general',
              group: config.kind === 'stores' ? 'Магазин' : 'Склад',
              label: 'Загальні',
              keywords: ['назва', 'адреса'],
              icon: Settings2,
              description: config.generalDescription,
              content: (
                <LocationGeneralTab
                  config={config}
                  network={network}
                  item={shown}
                  onClose={onClose}
                  readOnly={!can(network, shown.id, 'editLocation')}
                />
              ),
            },
            // Магазин — «Склади» (які склади його постачають), склад — «Магазини» (кого він постачає):
            // один і той самий зв’язок, видно з обох боків
            can(network, shown.id, 'editLocation') && {
              value: 'links',
              group: config.kind === 'stores' ? 'Магазин' : 'Склад',
              label: config.kind === 'stores' ? 'Склади' : 'Магазини',
              keywords: ['зв’язок', 'постачання', 'переміщення', config.kind === 'stores' ? 'склад' : 'магазин'],
              icon: config.kind === 'stores' ? Warehouse : Store,
              content: <LinkedLocationsTab key={shown.id} network={network} kind={config.kind} item={shown} />,
            },
            // хто має правила в цій точці (лише перегляд; змінюють у «Команді» мережі)
            canNetwork(network, 'members') && {
              value: 'people',
              group: own,
              label: 'Працівники',
              keywords: ['учасники', 'працівники', 'права', 'доступ', 'команда', 'продавець', 'касир'],
              icon: Users,
              content: <PlacePeopleTab network={network} item={shown} />,
            },
            // У магазину — його каси (господарська одиниця ДПС і каси) з терміналами (лише тут, не в мережі); у складу кас немає
            ...(config.kind === 'stores' && canNetwork(network, 'cash')
              ? [
                  {
                    value: 'cash',
                    group: 'Каса',
                    label: 'Каси й термінали',
                    keywords: ['ПРРО', 'ДПС', 'господарська одиниця', 'фіскальний', 'термінал', 'еквайринг', 'ПриватБанк', 'картка'],
                    icon: Receipt,
                    content: prroOf(network) ? (
                      <StoreCashCard network={network} store={shown} canManage={canNetwork(network, 'cash')} terminals />
                    ) : (
                      <p className="text-sm text-muted-foreground">Каси ще не отримано з ДПС</p>
                    ),
                  },
                ]
              : []),
            // спільне для всіх точок (валюти, знижки, бонуси, друк, команда) — перехід у вікно мережі
            canOpenNetworkSettings(network) && {
              value: 'network',
              group: 'Спільне для всіх точок',
              label: 'Мережа',
              keywords: ['мережа', 'валюти', 'заокруглення', 'знижки', 'бонуси', 'друк', 'етикетка', 'команда', 'учасники', 'каси', 'ФОП'],
              icon: Building2,
              onOpen: () => openPlace(network.id),
            },
          ].filter(Boolean)}
        />
      )}
    </SettingsDialog>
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
