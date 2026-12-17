import { Building2, Store, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'

import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

/** Значення «уся мережа» для PlaceSelect. */
export const ALL_PLACES = 'all'

/** Відкрито не свій магазин (за посиланням): що це за точка → «До «Центр»». choice — hooks/use-place-here. */
export function AwayPlace({ choice }) {
  if (!choice.away) return null
  const Icon = { warehouses: Warehouse, stores: Store }[choice.away.kind] ?? Building2
  return (
    <section aria-label="Відкрита точка" className="flex items-center gap-3 pl-3">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{choice.away.name}</span>
      <Button type="button" variant="secondary" className="min-w-0 max-w-1/2" onClick={choice.back}>
        <span className="truncate">До «{choice.hereName}»</span>
      </Button>
    </section>
  )
}

/**
 * Вибір точки мережі випадним списком (рішення власника 2026-11-24): «Уся мережа» → лінія → магазини → склади, зі значком.
 * places — [{ key, kind, item }]; value — key або ALL_PLACES; all={false} — без «Уся мережа»; allLabel — її
 * назва (працівнику в «Обліку» й «Чеках» — «Усі мої точки»: там лише ті, де він працює). Телефон — на всю ширину рядка.
 */
export function PlaceSelect({ places, value, onChange, all = true, allLabel = 'Уся мережа', label = 'Магазин або склад', className }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger bare aria-label={label} className={cn('w-full sm:w-56', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {all && (
          <>
            <SelectItem value={ALL_PLACES}>
              <Building2 aria-hidden="true" />
              <span className="truncate">{allLabel}</span>
            </SelectItem>
            <SelectSeparator />
          </>
        )}
        {places.map((p) => {
          const Icon = p.kind === 'warehouses' ? Warehouse : Store
          return (
            <SelectItem key={p.key} value={p.key}>
              <Icon aria-hidden="true" />
              <span className="truncate">{p.item.name}</span>
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
