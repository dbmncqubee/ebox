import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { settingsPath } from '@/lib/routes'
import { settingsMenuOf } from '@/lib/settings-menu'

/**
 * Верх сторінки налаштувань: назва 24/600. Над нею «‹ …»: parent ({ to, label }) — на рівень вище (магазин → «Магазини й склади»);
 * без parent — «‹ Налаштування мережі» на телефоні й планшеті (на ПК список завжди ліворуч). actions — кнопки праворуч.
 */
export function SettingsHeader({ network, title, parent = null, actions = null }) {
  const roomy = useMediaQuery('(min-width: 1280px)')
  const many = settingsMenuOf(network).flatMap((g) => g.items).length > 1
  const back = parent ?? (!roomy && many ? { to: settingsPath(network.id), label: 'Налаштування мережі' } : null)
  return (
    <header className="flex flex-col gap-1">
      {back && (
        <Button asChild variant="quiet" className="self-start pl-0 has-[>svg:first-child]:pl-0">
          <Link to={back.to}>
            <ChevronLeft aria-hidden="true" />
            {back.label}
          </Link>
        </Button>
      )}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 truncate text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
        {actions}
      </div>
    </header>
  )
}
