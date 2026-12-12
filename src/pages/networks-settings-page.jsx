import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Building2, Clock, Plus, Tags } from 'lucide-react'

import { DeleteNetwork, networkEdit } from '@/components/networks/network-actions'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NetworkHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { SummaryList, SummaryRow, SummarySwitchRow } from '@/components/summary'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork, useNetworks } from '@/hooks/use-networks'
import { sharesProductNames } from '@/lib/barcode-names'
import { isStaffAccount } from '@/lib/members'
import { setShareProductNames } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networkPath, networkSettingsPath, networksListPath } from '@/lib/routes'
import { daysOf, hoursSummary } from '@/lib/work-hours'

/*
 * «Мережі» (власник 2026-12-12, варіант A: «вместо назвы товаров сделай сети … их настройку перенеси в них и удаление»; пункт —
 * у переключачі мережі вгорі панелі замість «Створити мережу»: «кнопку мережи перемести вместо кнопки создать сеть в этом списке»).
 * Зведення → підсторінка: усі мережі рядками → сторінка мережі «Мережі › Квітка»: назва ✎, робочий час ›, «Ділитися назвами
 * товарів» перемикачем у рядку, червоне «Видалення» внизу. «Створити мережу» — головна дія вгорі праворуч.
 */

const ROOT = 'Мережі'
const WORKER_FORMS = ['працівник', 'працівники', 'працівників']

/** Що в мережі: «2 магазини, 1 склад · 4 працівники». */
function countsOf(network) {
  const places = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS)].filter(Boolean).join(', ')
  const people = network.memberIds?.length ? plural(network.memberIds.length, WORKER_FORMS) : ''
  return [places || 'Ще без магазинів і складів', people].filter(Boolean).join(' · ')
}

/** Список мереж. Свою мережу відкриває її сторінка; чужа (ви працівник) — перехід у неї: налаштовує її власник. */
export function NetworksListPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const networks = useNetworks()
  const navigate = useNavigate()
  const staff = isStaffAccount(useAuth().currentUser)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    document.title = `${ROOT} — EBox`
  }, [])

  if (!network) return <NotFound title="Мережу не знайдено" />
  // акаунт працівника (створив власник): своїх мереж немає
  if (staff) return <Navigate to={networkPath(network.id)} replace />
  return (
    <div className={PAGE}>
      <SettingsHeader
        title={ROOT}
        text="Назва, робочий час, назви товарів і видалення — на сторінці мережі."
        actions={
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {/* телефон — коротко, щоб назва сторінки поруч не обрізалась (як «Додати магазин чи склад» → «Додати») */}
            <span className="sm:hidden">Створити</span>
            <span className="max-sm:hidden">Створити мережу</span>
          </Button>
        }
      />
      <SummaryList label={ROOT}>
        {networks.map((n) => {
          const owner = Boolean(n.access?.isOwner)
          const status = [countsOf(n), !owner && 'ви працівник', n.id === network.id && 'відкрита зараз'].filter(Boolean).join(' · ')
          return <SummaryRow key={n.id} icon={Building2} title={n.name} status={status} to={owner ? networkSettingsPath(network.id, n.id) : networkPath(n.id)} />
        })}
      </SummaryList>
      <CreateNetworkDialog open={creating} onOpenChange={setCreating} onCreated={({ network: created }) => navigate(networkPath(created.id))} />
    </div>
  )
}

/** Сторінка мережі (лише власник): «Мережі › Квітка»; part = hours — «Мережі › Квітка › Робочий час мережі». */
export function NetworkPage() {
  const { networkId, targetId, part } = useParams()
  const network = useNetwork(networkId)
  const target = useNetwork(targetId)

  useEffect(() => {
    if (target) document.title = `${target.name} · ${ROOT} — EBox`
  }, [target])

  if (!network || !target) return <NotFound title="Мережу не знайдено" />
  if (!target.access?.isOwner) return <Navigate to={networksListPath(network.id)} replace />
  const list = { label: ROOT, to: networksListPath(network.id) }
  const page = networkSettingsPath(network.id, target.id)
  if (part === 'hours') {
    return (
      <div className={PAGE}>
        <SettingsHeader title="Робочий час мережі" crumbs={[list, { label: target.name, to: page }, { label: 'Робочий час мережі' }]} />
        <Blocks blocks={[{ title: 'Робочий час мережі', untitled: true, content: <NetworkHoursSection network={target} /> }]} />
      </div>
    )
  }
  if (part) return <Navigate to={page} replace />
  const days = daysOf(target.hours)
  return (
    <div className={PAGE}>
      <SettingsHeader key={`head:${target.id}`} title={target.name} text={countsOf(target)} edit={networkEdit(target)} crumbs={[list, { label: target.name }]} />
      <Blocks
        key={target.id}
        blocks={[
          {
            title: 'Налаштування',
            untitled: true,
            content: (
              <SummaryList label="Налаштування мережі">
                <SummaryRow key="hours" icon={Clock} title="Робочий час мережі" status={days ? hoursSummary(days) : 'Цілодобово'} to={networkSettingsPath(network.id, target.id, 'hours')} />
                {/* підказки назв за штрихкодом між мережами (власник 2026-12-09: «делиться можно выключить и включить») */}
                <SummarySwitchRow
                  key="share"
                  icon={Tags}
                  title="Ділитися назвами товарів"
                  status="Інші бачать назву за штрихкодом — без цін і залишків"
                  checked={sharesProductNames(target)}
                  onChange={(on) => setShareProductNames(target.id, on)}
                />
              </SummaryList>
            ),
          },
          { title: 'Видалення', danger: true, content: <DeleteNetwork network={target} /> },
        ]}
      />
    </div>
  )
}

/** Старі адреси (сторінка мережі в «Магазинах і складах», «Назви товарів») — на сторінку мережі в «Мережах». */
export function NetworkPageRedirect() {
  const { networkId } = useParams()
  return <Navigate to={networkSettingsPath(networkId)} replace />
}
