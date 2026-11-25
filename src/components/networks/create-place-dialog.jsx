import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { CreateLocationDialog, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { useNetworks } from '@/hooks/use-networks'
import { CreatePlaceContext } from '@/lib/create-place-context'
import { canCreateIn } from '@/lib/networks'
import { locationPath } from '@/lib/routes'

/**
 * Вікно «Створення магазину / складу» з лівої панелі й сторінки «Магазини». Живе в каркасі програми
 * (а не в панелі), щоб на телефоні не зникати разом із панеллю, що виїжджає.
 * Точка завжди в мережі (рішення власника 2026-11-25): openCreate('stores' | 'warehouses', networkId) — «Точки» → «Додати точку».
 */
export function CreatePlaceProvider({ children, onCreated }) {
  // вид лишається й під час закриття — щоб назва вікна не змінювалась
  const [kind, setKind] = useState('stores')
  const [open, setOpen] = useState(false)
  const [networkId, setNetworkId] = useState(null)
  const openDialog = useCallback((value, inNetwork) => {
    setKind(value === 'warehouses' ? 'warehouses' : 'stores')
    setNetworkId(inNetwork)
    setOpen(true)
  }, [])
  const networks = useNetworks()
  const navigate = useNavigate()
  const network = networks.find((n) => n.id === networkId && canCreateIn(n, kind))

  return (
    <CreatePlaceContext.Provider value={openDialog}>
      {children}
      {network && (
        <CreateLocationDialog
          config={kind === 'warehouses' ? WAREHOUSE : STORE}
          network={network}
          open={open}
          onOpenChange={setOpen}
          onCreated={(location) => {
            onCreated?.()
            navigate(locationPath(network.id, kind, location.id))
          }}
        />
      )}
    </CreatePlaceContext.Provider>
  )
}
