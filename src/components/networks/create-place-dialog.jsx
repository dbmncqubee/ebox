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
 * Магазин створюється окремо (без мережі) або підключається до свого магазину / складу / мережі —
 * тоді друга точка робить мережу (поле «Назва мережі», один раз).
 * Відкрити: const openCreate = useCreatePlace(); openCreate('stores' | 'warehouses').
 */
export function CreatePlaceProvider({ children, onCreated }) {
  // вид лишається й під час закриття — щоб назва вікна не змінювалась
  const [kind, setKind] = useState('stores')
  const [open, setOpen] = useState(false)
  const openDialog = useCallback((value) => {
    setKind(value === 'warehouses' ? 'warehouses' : 'stores')
    setOpen(true)
  }, [])
  const networks = useNetworks()
  const navigate = useNavigate()
  // куди можна підключити: свої мережі й точки та ті, де є правило «Створювати магазини / склади»
  const targets = networks.filter((n) => canCreateIn(n, kind))

  return (
    <CreatePlaceContext.Provider value={openDialog}>
      {children}
      <CreateLocationDialog
        config={kind === 'warehouses' ? WAREHOUSE : STORE}
        targets={targets}
        open={open}
        onOpenChange={setOpen}
        onCreated={(location, network) => {
          onCreated?.()
          navigate(locationPath(network.id, kind, location.id))
        }}
      />
    </CreatePlaceContext.Provider>
  )
}
