import { useEffect } from 'react'
import { BarChart3 } from '@/components/icons'

import { EmptyState } from '@/components/empty-state'
import { Page, PageHeader } from '@/components/page'
import { ReportsView } from '@/components/reports/reports-view'
import { useNetworks } from '@/hooks/use-networks'
import { can } from '@/lib/networks'

/**
 * «Звіти» — на головній (папка «Звіти» й пункт у лівій панелі): одне місце на всі бізнеси людини.
 * Звіт по всіх магазинах, мережі чи магазину (правило «Бачити звіти»), «Декларація» ФОП (власник — по всіх
 * його мережах із тим самим РНОКПП) і спільна «Історія звітів». Немає магазинів зі звітами — «порожньо».
 */
export function ReportsPage() {
  const networks = useNetworks()

  useEffect(() => {
    document.title = 'Звіти — EBox'
  }, [])

  const hasStores = networks.some((n) => n.stores.some((s) => can(n, s.id, 'reportsView')))
  if (!hasStores) {
    return (
      <Page className="max-w-none">
        <PageHeader title="Звіти" />
        <EmptyState icon={BarChart3} title="Магазинів зі звітами поки немає" />
      </Page>
    )
  }
  return <ReportsView networks={networks} canDeclare={networks.some((n) => n.access.isOwner)} title="Звіти" />
}
