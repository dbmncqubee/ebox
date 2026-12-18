import { useRef } from 'react'
import { LIST_ROW } from '@/components/panel-styles'
import { useVirtualList, VirtualGap } from '@/components/virtual-rows'
import { cn } from '@/lib/utils'
import { initials } from '@/lib/user-name'

/*
 * Список на телефоні — рядками-картками, ОДНАКОВО на всіх сторінках («Покупці», «Працівники», «Постачальники», «Журнал», як
 * «Товари» й «Облік»; власник 2026-12-18, варіант А): ліворуч значок чи фото → назва (не обрізається — переноситься) → під нею
 * дрібно сірим головне → праворуч головне число (і дрібно під ним). Шапки таблиці немає, ліній немає, між рядками 12px.
 *
 * row(item) → { lead, title, sub, value, valueSub, label, onClick, selected }; onClick немає — рядок лише показує.
 * Тисячі рядків — віртуальний список (у сторінці лише видимі).
 */
export function PhoneRows({ items, label, keyOf, row, estimate = 64 }) {
  const listRef = useRef(null)
  const virtual = useVirtualList({ items, count: items.length, listRef, keyOf: (i) => keyOf(items[i]), estimate })
  return (
    <ul ref={listRef} aria-label={label} className="flex flex-col">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index, key }) => {
        const r = row(items[index])
        const Tag = r.onClick ? 'button' : 'div'
        return (
          <li key={key} ref={virtual.virtualizer.measureElement} data-index={index} className="pb-3">
            <Tag
              {...(r.onClick ? { type: 'button', onClick: r.onClick, 'aria-label': r.label } : {})}
              data-state={r.selected ? 'selected' : undefined}
              className={cn(LIST_ROW, 'flex-row items-center gap-3 data-[state=selected]:bg-gs-a100')}
            >
              {r.lead && <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-5">{r.lead}</span>}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-base font-medium [overflow-wrap:anywhere]">{r.title}</span>
                {r.sub && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere] tabular-nums">{r.sub}</span>}
              </span>
              {(r.value || r.valueSub) && (
                <span className="flex shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
                  {r.value && <span className="text-base font-semibold">{r.value}</span>}
                  {r.valueSub && <span className="text-xs text-muted-foreground">{r.valueSub}</span>}
                </span>
              )}
            </Tag>
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ul>
  )
}

/** Кружок з ініціалами — для людей без фото (покупці). */
export function RowInitials({ name }) {
  return <span className="grid size-10 place-items-center rounded-full border border-gs-line bg-gs-a100 text-xs font-semibold text-muted-foreground">{initials(name || '?')}</span>
}
