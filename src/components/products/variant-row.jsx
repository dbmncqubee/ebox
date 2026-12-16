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

/*
 * Розгорнутий товар і його варіанти — ОДИН блок (власник 2026-12-16: «отступов вариантов не должно быть … в таблице нужно 1 блоком»):
 * спільне м’яке тло з заокругленими зовнішніми кутами, рядки впритул, без відступу ліворуч. part: 'start' — сам товар, 'mid' —
 * варіант, 'end' — останній варіант, null — звичайний рядок.
 */
const blockPart = (x) => (x.child ? (x.last ? 'end' : 'mid') : x.group && x.open ? 'start' : null)
// тон блока; у темній темі — трохи сильніший (інакше блока не видно), тож і рядок під мишкою в ньому світліший
const BLOCK = '[--table-block:color-mix(in_srgb,var(--background)_97%,var(--gs-gray-1000))] dark:[--table-block:color-mix(in_srgb,var(--background)_95%,var(--gs-gray-1000))] dark:[--table-row-hover:color-mix(in_srgb,var(--background)_91%,var(--gs-gray-1000))]'
// кути — 20px усередині прозорої рамки 6px (ui/table.jsx); у першого рядка таблиці рамка згори 12px
const ROW_PART = {
  start: '[&>td]:border-b-0 [&>td:first-child]:[border-radius:20px_0_0_0/26px_0_0_0] [&>td:last-child]:[border-radius:0_20px_0_0/0_26px_0_0] first:[&>td:first-child]:[border-radius:20px_0_0_0/32px_0_0_0] first:[&>td:last-child]:[border-radius:0_20px_0_0/0_32px_0_0]',
  mid: '[&>td]:border-y-0 [&>td:first-child]:rounded-none [&>td:last-child]:rounded-none',
  end: '[&>td]:border-t-0 [&>td:first-child]:[border-radius:0_0_0_20px/0_0_0_26px] [&>td:last-child]:[border-radius:0_0_20px_0/0_0_26px_0]',
}
/** Класи рядка таблиці (TableRow). */
export const blockRow = (x) => {
  const part = blockPart(x)
  return part ? `${BLOCK} [&>td]:bg-(--table-block) ${ROW_PART[part]}` : ''
}
/** Класи рядка списку на телефоні: li (відступ 12px лише після блока) і його вмісту. */
export const blockCard = (x) => {
  const part = blockPart(x)
  return {
    li: part === 'start' || part === 'mid' ? '' : 'pb-3',
    box: part ? cn('overflow-hidden bg-(--table-block)', BLOCK, part === 'start' && 'rounded-t-md', part === 'end' && 'rounded-b-md') : '',
  }
}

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
