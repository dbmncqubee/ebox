import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, BadgePercent, Building2, CircleDollarSign, Coins, Gift, Globe, Loader2, Printer, Receipt, Settings2, Store, Users, Warehouse } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { CountBadge } from '@/components/count-badge'
import { SettingsDialog, SettingsLayout } from '@/components/settings-dialog'
import { NetworkCashTab } from '@/components/networks/cash-registers'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { LocationGeneralTab, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { NetworkRoundingTab } from '@/components/networks/network-rounding-tab'
import { storeCashState } from '@/lib/prro'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkDiscountsTab } from '@/components/networks/network-groups-tab'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkShopTab } from '@/components/networks/network-shop-tab'
import {
  can,
  canNetwork,
  canEditLocationIn,
  archiveLocation,
  deleteLocation,
  deleteNetwork,
  kindOfLocation,
  NetworkError,
  renameNetwork,
  soloOf,
} from '@/lib/networks'
import { networkNameSchema } from '@/lib/network-schema'
import { usePointSettings } from '@/lib/place-settings-context'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { peoplePath } from '@/lib/routes'

/**
 * Окно «Налаштування мережі» (только у владельца):
 *   «Загальні»  — название;
 *   «Учасники» — запрошения по ID и список участников;
 *   «Валюти»       — внутри переключатель: валюты (гривна, НБУ, свои) / криптовалюты;
 *   «Каси»         — кассы (ПРРО) из ДПС: господарська одиниця ↔ магазин, режим тест/бойовий;
 *   «Друк»         — шаблоны этикеток сети (минимум один; основным печатаем), окно тонкой настройки;
 *   «Знижки»       — обмеження знижок на касі для всієї мережі (групи товарів — на сторінці «Товари»);
 *   «Бонуси»       — бонусная программа: процент или фиксированная сумма, мин. чек, максимум за чек;
 * «Видалити мережу» — в самом низу левой панели (на телефоне — последний пункт списка вкладок).
 * Мережа з однієї точки — «Налаштування магазину» (складу): вкладки точки й мережі разом, без слова «мережа».
 * Каркас окна — общий для сетей, магазинов и складов (components/settings-dialog.jsx).
 */
export function NetworkSettingsDialog({ network, open, onOpenChange, tab }) {
  return (
    <SettingsDialog item={network} open={open} onOpenChange={onOpenChange}>
      {(shown) => (
        <NetworkSettings key={`${shown.id}:${tab ?? ''}`} network={shown} tab={tab} onClose={() => onOpenChange(false)} />
      )}
    </SettingsDialog>
  )
}

function NetworkSettings({ network, onClose, tab }) {
  // магазин / склад без мережі — «Налаштування магазину» (вид фіксуємо на час відкриття вікна:
  // підключили склад з вкладки «Склади» — вікно лишається тим самим, мережа з’явиться при наступному)
  const [soloId] = useState(() => soloOf(network)?.item.id ?? null)
  const soloKind = soloId ? kindOfLocation(network, soloId) : null
  const soloItem = soloKind ? network[soloKind].find((l) => l.id === soloId) : null
  if (soloItem) return <SoloSettings network={network} kind={soloKind} item={soloItem} onClose={onClose} tab={tab} />

  const parts = []
  if (network.stores.length > 0) parts.push(plural(network.stores.length, STORE_FORMS))
  if (network.warehouses.length > 0) parts.push(plural(network.warehouses.length, WAREHOUSE_FORMS))
  if ((network.memberIds?.length ?? 0) > 0) parts.push('учасники')
  const withContents = parts.length > 0 ? `Разом із мережею буде видалено ${parts.join(', ')}. ` : ''
  const tabs = useNetworkTabs(network, onClose)
  const openPoint = usePointSettings()
  // точки мережі — пункти-переходи у їхні вікна (лише ті, які людина може налаштовувати)
  const points = ['stores', 'warehouses'].flatMap((kind) =>
    network[kind]
      .filter((item) => canEditLocationIn(network, kind, item.id))
      .map((item) => ({
        value: `point-${item.id}`,
        group: 'Магазини й склади',
        label: item.name,
        keywords: [kind === 'stores' ? 'магазин' : 'склад', item.address ?? ''],
        icon: kind === 'stores' ? Store : Warehouse,
        onOpen: () => openPoint(network.id, kind, item.id),
      }))
  )

  return (
    <SettingsLayout
      defaultTab={tab}
      titlePrefix={`Налаштування мережі «${network.name}»: `}
      // чиє вікно: мережа — спільне для всіх її точок; налаштування точки — у її вікні (пункти «Магазини й склади»)
      place={{ icon: Building2, name: network.name, sub: 'Мережа · усі точки' }}
      // В самом низу левой панели (на телефоне — последний пункт списка вкладок): красная
      bottomAction={
        network.access.isOwner && (
        <ConfirmDeleteButton
          look="panel"
          label="Видалити мережу"
          title={`Видалити мережу «${network.name}»?`}
          description={`${withContents}Цю дію не можна скасувати.`}
          confirmText={network.name}
          errorMessage="Не вдалося видалити мережу. Спробуйте ще раз."
          onDelete={() => deleteNetwork(network.id)}
          onDeleted={onClose}
        />
        )
      }
      // вкладки — за правилами мережі (власник бачить усі; назву мережі змінює лише він)
      tabs={[
        network.access.isOwner && {
          value: 'general',
          group: 'Мережа',
          label: 'Загальні',
          keywords: ['назва', 'мережа', 'перейменувати'],
          icon: Settings2,
          description: 'Назва мережі',
          content: <GeneralTab network={network} onClose={onClose} />,
        },
        tabs.members && { ...tabs.members, group: 'Мережа' },
        tabs.cash && { ...tabs.cash, group: 'Каса й оплата' },
        tabs.currencies && { ...tabs.currencies, group: 'Каса й оплата' },
        tabs.rounding && { ...tabs.rounding, group: 'Каса й оплата' },
        tabs.groups && { ...tabs.groups, group: 'Продажі' },
        tabs.bonuses && { ...tabs.bonuses, group: 'Продажі' },
        tabs.print && { ...tabs.print, group: 'Продажі' },
        tabs.shop && { ...tabs.shop, group: 'Продажі' },
        ...points,
      ].filter(Boolean)}
    />
  )
}

/**
 * Вкладки мережі за правилами (власник бачить усі): { members, cash, currencies, bonuses, print }
 * (немає правила — немає вкладки). Групу задає вікно.
 */
function useNetworkTabs(network, onClose) {
  const navigate = useNavigate()
  // магазины без кассы (закон: минимум 1 касса на магазин) — счётчик на вкладке «Каси»
  const noCashStores = network.stores.filter((s) => storeCashState(network, s.id) === 'none').length
  return {
    members: canNetwork(network, 'members') && {
      value: 'members',
      label: 'Працівники',
      keywords: ['учасники', 'працівник', 'додати', 'посилання', 'робочий час', 'звільнити', 'права', 'доступ', 'магазини', 'склади', 'працівники', 'продавець', 'касир'],
      icon: Users,
      // люди — на своїй сторінці (ліва панель «Працівники»)
      onOpen: () => {
        onClose()
        navigate(peoplePath(network.id))
      },
    },
    cash: canNetwork(network, 'cash') && {
      value: 'cash',
      // окремий магазин (без мережі): тут і термінали його кас
      label: soloOf(network) ? 'Каси й термінали' : 'Каси',
      keywords: ['ПРРО', 'ДПС', 'фіскальний', 'господарська одиниця', 'автозакриття', 'зміна', 'тестовий', 'бойовий', ...(soloOf(network) ? ['термінал', 'еквайринг', 'ПриватБанк', 'картка'] : [])],
      icon: Receipt,
      badge: noCashStores > 0 && (
        <CountBadge count={noCashStores} label={`магазинів без каси: ${noCashStores}`} variant="destructive" />
      ),
      content: <NetworkCashTab network={network} />,
    },
    currencies: canNetwork(network, 'currencies') && {
      value: 'currencies',
      label: 'Валюти',
      keywords: ['курс', 'НБУ', 'долар', 'євро', 'криптовалюти', 'гривня'],
      icon: Coins,
      // одна вкладка: усередині перемикач «Валюти / Криптовалюти»
      content: <NetworkCurrenciesSection network={network} />,
    },
    rounding: canNetwork(network, 'currencies') && {
      value: 'rounding',
      label: 'Заокруглення',
      keywords: ['заокруглення', 'копійки', '10 коп', 'кругла ціна', 'готівка', 'курс'],
      icon: CircleDollarSign,
      content: <NetworkRoundingTab network={network} />,
    },
    groups: canNetwork(network, 'productGroups') && {
      value: 'groups',
      label: 'Знижки',
      keywords: ['знижка', 'знижки', 'максимальна знижка', 'ціна закупівлі', 'каса'],
      icon: BadgePercent,
      content: <NetworkDiscountsTab network={network} />,
    },
    bonuses: canNetwork(network, 'bonuses') && {
      value: 'bonuses',
      label: 'Бонуси',
      keywords: ['бонусна програма', 'бонус', 'кешбек', 'відсоток', 'нарахування', 'мінімальна сума', 'максимум', 'лояльність'],
      icon: Gift,
      content: <NetworkBonusTab key={JSON.stringify(network.bonusProgram ?? null)} network={network} />,
    },
    print: canNetwork(network, 'print') && {
      value: 'print',
      label: 'Друк',
      keywords: ['етикетка', 'шаблон', 'конструктор', 'штрихкод', 'цінник', 'шрифт'],
      icon: Printer,
      content: <NetworkPrintTab network={network} />,
    },
    // сайт власника бачить товари за ключем API (server/shop.js, рішення власника 2026-11-21)
    shop: canNetwork(network, 'shop') && {
      value: 'shop',
      label: 'Інтернет-магазин',
      keywords: ['сайт', 'API', 'ключ', 'інтернет', 'онлайн', 'магазин', 'Prom', 'Rozetka', 'вивантаження', 'залишки на сайті'],
      icon: Globe,
      content: <NetworkShopTab network={network} />,
    },
  }
}

/**
 * «Налаштування магазину» (складу) без мережі — одне вікно замість двох: вкладки точки
 * («Загальні», «Склади» / «Магазини») і мережі («Учасники», «Каси», «Валюти», «Бонуси», «Друк»),
 * без слова «мережа». Унизу — «Видалити магазин» (власник: разом з усім, що в ньому).
 */
function SoloSettings({ network, kind, item, onClose, tab }) {
  const config = kind === 'stores' ? STORE : WAREHOUSE
  const isStore = kind === 'stores'
  const own = isStore ? 'Магазин' : 'Склад'
  const tabs = useNetworkTabs(network, onClose)
  const canEdit = can(network, item.id, 'editLocation')

  return (
    <SettingsLayout
      defaultTab={tab}
      titlePrefix={`${config.settingsTitle} «${item.name}»: `}
      place={{ icon: isStore ? Store : Warehouse, name: item.name, sub: own }}
      bottomAction={
        network.access.isOwner ? (
          <ConfirmDeleteButton
            look="panel"
            label={config.deleteLabel}
            title={config.deleteTitle(item)}
            description={`${own} буде видалено разом із товарами, залишками, учасниками й налаштуваннями. Цю дію не можна скасувати.`}
            confirmText={item.name}
            errorMessage={config.deleteError}
            onDelete={() => deleteNetwork(network.id)}
            onArchive={() => archiveLocation(network.id, kind, item.id)}
            archiveHint={config.archiveHint}
            onDeleted={onClose}
          />
        ) : (
          can(network, item.id, 'deleteLocation') && (
            <ConfirmDeleteButton
              look="panel"
              label={config.deleteLabel}
              title={config.deleteTitle(item)}
              description={config.deleteHint}
              confirmText={item.name}
              errorMessage={config.deleteError}
              onDelete={() => deleteLocation(network.id, kind, item.id)}
              onArchive={() => archiveLocation(network.id, kind, item.id)}
              archiveHint={config.archiveHint}
              onDeleted={onClose}
            />
          )
        )
      }
      tabs={[
        {
          value: 'general',
          group: own,
          label: 'Загальні',
          keywords: ['назва', 'адреса'],
          icon: Settings2,
          content: <LocationGeneralTab config={config} network={network} item={item} onClose={onClose} readOnly={!canEdit} />,
        },
        canEdit && {
          value: 'links',
          group: own,
          label: isStore ? 'Склади' : 'Магазини',
          keywords: ['зв’язок', 'постачання', 'переміщення', isStore ? 'склад' : 'магазин', 'підключити', 'мережа'],
          icon: isStore ? Warehouse : Store,
          content: <LinkedLocationsTab network={network} kind={kind} item={item} />,
        },
        tabs.members && { ...tabs.members, group: own },
        ...(isStore
          ? [
              tabs.cash && { ...tabs.cash, group: 'Каса й оплата' },
              tabs.currencies && { ...tabs.currencies, group: 'Каса й оплата' },
              tabs.rounding && { ...tabs.rounding, group: 'Каса й оплата' },
              tabs.groups && { ...tabs.groups, group: 'Продажі' },
              tabs.bonuses && { ...tabs.bonuses, group: 'Продажі' },
              tabs.print && { ...tabs.print, group: 'Продажі' },
              tabs.shop && { ...tabs.shop, group: 'Продажі' },
            ]
          : [
              tabs.currencies && { ...tabs.currencies, group: 'Товари' },
              tabs.print && { ...tabs.print, group: 'Товари' },
              tabs.shop && { ...tabs.shop, group: 'Товари' },
            ]),
      ].filter(Boolean)}
    />
  )
}

/** «Загальні»: назва → кнопки, через 24px (gap-4). */
function GeneralTab({ network, onClose }) {
  const formId = `network-settings-${network.id}`
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(networkNameSchema),
    defaultValues: { name: network.name },
    mode: 'onTouched',
  })

  const onSubmit = async ({ name }) => {
    try {
      await renameNetwork(network.id, name)
      onClose()
    } catch (error) {
      if (error instanceof NetworkError && error.field === 'name') {
        setError('name', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message:
            error instanceof NetworkError
              ? error.message
              : 'Не вдалося зберегти зміни. Спробуйте ще раз.',
        })
      }
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-2">
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}

        <FormField id={`${formId}-name`} label="Назва мережі" error={errors.name?.message}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('name')}
              autoComplete="off"
              maxLength={100}
            />
          )}
        </FormField>
      </form>

      <DialogFooter>
        <Button type="submit" form={formId} disabled={isSubmitting || !isDirty}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </div>
  )
}
