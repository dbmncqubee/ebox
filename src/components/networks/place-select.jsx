import { Building2, Store, Warehouse } from 'lucide-react'

import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

/** Значення «уся мережа» для PlaceSelect. */
export const ALL_PLACES = 'all'

/**
 * Вибір точки мережі випадним списком (рішення власника 2026-11-24): «Уся мережа» → лінія → магазини → склади, зі значком.
 * places — [{ key, kind, item }]; value — key або ALL_PLACES; all={false} — без «Уся мережа»; allLabel — її
 * назва (працівнику в «Обліку» й «Чеках» — «Усі мої точки»: там лише ті, де він працює). Телефон — на всю ширину рядка.
 */
export function PlaceSelect({ places, value, onChange, all = true, allLabel = 'Уся мережа', label = 'Магазин або склад', className }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={cn('w-full sm:w-56', className)}>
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
