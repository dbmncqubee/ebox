import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { settingsPath } from '@/lib/routes'
import { settingsMenuOf } from '@/lib/settings-menu'

/**
 * Верх сторінки налаштувань: назва 24/600 → одне речення, для чого сторінка (text). Над назвою «‹ …»: parent ({ to, label }) — на
 * рівень вище (магазин → «Магазини й склади»); без parent — «‹ Усі налаштування» на телефоні й планшеті (на ПК список завжди ліворуч).
 */
export function SettingsHeader({ network, title, text = '', parent = null }) {
  const roomy = useMediaQuery('(min-width: 1280px)')
  const many = settingsMenuOf(network).flatMap((g) => g.items).length > 1
  const back = parent ?? (!roomy && many ? { to: settingsPath(network.id), label: 'Усі налаштування' } : null)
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
      <h1 className="flex min-h-9 min-w-0 items-center text-2xl leading-tight font-semibold tracking-tight">
        <span className="truncate">{title}</span>
      </h1>
      {text && <p className="text-sm text-muted-foreground">{text}</p>}
    </header>
  )
}
