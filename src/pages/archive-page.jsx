import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Archive, ArchiveRestore, Loader2, Store, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FolderSection, FolderTile } from '@/components/folder-tile'
import { SettingsHeader } from '@/components/networks/settings-header'
import { Page, PageHeader } from '@/components/page'
import { deleteArchivedLocation, NetworkError, restoreLocation } from '@/lib/networks'
import { useArchive } from '@/hooks/use-archive'
import { useNetwork } from '@/hooks/use-networks'
import { EmptyState } from '@/components/empty-state'
import { useAuth } from '@/hooks/use-auth'
import { settingsPath } from '@/lib/routes'
import { isStaff } from '@/lib/staff'

const dateFormat = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })

/**
 * «Архів»: розділи «Магазини» й «Склади» (лише непорожні), у плитці — назва, мережа й дата;
 * праворуч «Відновити» (точка повертається в мережу з залишками, чеками й документами) і
 * «Видалити назавжди» (з вводом назви). Порожній архів — один рядок тексту.
 */
export function ArchivePage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const all = useArchive()
  // у налаштуваннях мережі — лише її точки
  const archive = network ? all.filter((e) => e.network.id === network.id) : all
  const { currentUser } = useAuth()

  useEffect(() => {
    document.title = 'Архів — EBox'
  }, [])

  // працівник не має свого бізнесу — архіву немає
  if (isStaff(currentUser)) return <Navigate to="/" replace />
  if (network && !network.access?.isOwner) return <Navigate to={settingsPath(network.id)} replace />

  const stores = archive.filter((e) => e.kind === 'stores')
  const warehouses = archive.filter((e) => e.kind === 'warehouses')

  return (
    <Page className="max-w-none">
      {network ? <SettingsHeader network={network} title="Архів" text="Закриті магазини й склади: можна відновити з усіма залишками й чеками." /> : <PageHeader title="Архів" />}
      {archive.length === 0 ? (
        <EmptyState icon={Archive} title="Архів порожній" />
      ) : (
        <div className="flex flex-col gap-8">
          {stores.length > 0 && <FolderSection title="Магазини">{stores.map((e) => <ArchiveTile key={e.item.id} entry={e} />)}</FolderSection>}
          {warehouses.length > 0 && (
            <FolderSection title="Склади">{warehouses.map((e) => <ArchiveTile key={e.item.id} entry={e} />)}</FolderSection>
          )}
        </div>
      )}
    </Page>
  )
}

function ArchiveTile({ entry }) {
  const { network, kind, item, archivedAt } = entry
  const what = kind === 'stores' ? 'магазин' : 'склад'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const restore = async () => {
    setBusy(true)
    setError('')
    try {
      await restoreLocation(network.id, item.id)
    } catch (err) {
      setError(err instanceof NetworkError ? err.message : 'Не вдалося відновити. Спробуйте ще раз.')
      setBusy(false)
    }
  }

  return (
    <FolderTile
      icon={kind === 'stores' ? Store : Warehouse}
      title={item.name}
      description={[!network.place && network.name, archivedAt && `в архіві з ${dateFormat.format(new Date(archivedAt))}`]
        .filter(Boolean)
        .join(' · ')}
      showDescription
      warning={error || null}
      action={
        <div className="flex gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={`Відновити ${what} «${item.name}»`}
                disabled={busy}
                onClick={restore}
                className="text-muted-foreground"
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArchiveRestore aria-hidden="true" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>Відновити</TooltipContent>
          </Tooltip>
          <ConfirmDeleteButton
            iconOnly
            label={`Видалити ${what} «${item.name}» назавжди`}
            title={`Видалити ${what} «${item.name}» назавжди?`}
            description={`${kind === 'stores' ? 'Магазин' : 'Склад'} і його залишки буде видалено. Цю дію не можна скасувати.`}
            confirmText={item.name}
            onDelete={() => deleteArchivedLocation(network.id, item.id)}
          />
        </div>
      }
    />
  )
}
