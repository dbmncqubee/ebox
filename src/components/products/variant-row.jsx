import { useCallback, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'

import { formatUah } from '@/lib/currencies'
import { plural, VARIANT_FORMS } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { collapseVariants, priceRange, variantGroups, variantRows } from '@/lib/variants'

/*
 * Товар з варіантами у списках «Товари» й «Каса» (власник 2026-12-16, варіант Б): один рядок на товар — «6 варіантів», ціна «від»,
 * залишок разом; варіанти — рядками під ним. У спокої згорнуто; натиснули на товар або шукають — розгорнуто.
 */

/** Розгорнуті товари сторінки й групи варіантів каталогу: { groups, open, toggle, show }. */
export function useVariantList(products) {
  const groups = useMemo(() => variantGroups(products), [products])
  const [open, setOpen] = useState(() => new Set())
  const toggle = useCallback(
    (groupId) =>
      setOpen((cur) => {
        const next = new Set(cur)
        if (!next.delete(groupId)) next.add(groupId)
        return next
      }),
    []
  )
  return { groups, open, toggle }
}

/** Рядки таблиці каси (порядок — як у products): товари, товари з варіантами й розгорнуті варіанти. */
export const useVariantRows = (products, { groups, open }, searching) =>
  useMemo(() => variantRows(collapseVariants(products, groups), open, searching), [products, groups, open, searching])

/** «6 варіантів» — а коли шукали й знайшлись не всі, «2 з 6 варіантів». */
export const countText = ({ group, matches }) =>
  matches.length < group.variants.length ? `${matches.length} з ${group.variants.length} варіантів` : plural(group.variants.length, VARIANT_FORMS)

/** Ціна товару: в усіх однакова — сама ціна, різна — «від 450,00 ₴». uah — (варіант) => ціна в гривнях. */
export function groupPriceText(variants, uah) {
  const range = priceRange(variants, (p) => uah(p) ?? Number.NaN)
  if (!range) return '—'
  return range.same ? formatUah(range.min) : `від ${formatUah(range.min)}`
}

/** Стан залишку товару: немає жодного варіанта — 'out'; усіх мало чи немає — 'low'; інакше 'ok' (якого саме мало — у рядках варіантів). */
export function groupState(variants, stateOf) {
  const states = variants.map(stateOf)
  if (states.every((s) => s === 'out')) return 'out'
  return states.includes('ok') ? 'ok' : 'low'
}

/** Стрілка «розгорнути»: вниз — згорнуто, вгору — розгорнуто (рядок натискається весь). */
export const RowChevron = ({ open, className }) => (
  <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-180', className)} />
)
