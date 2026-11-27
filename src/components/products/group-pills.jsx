import { useMemo } from 'react'

import { Pill, PillRow } from '@/components/pill'
import { groupTree } from '@/lib/discounts'

/**
 * Групи товарів «пігулками» над списком (каса — рішення власника 2026-11-17; «Товари» — так само, 2026-11-27):
 * «Усі» → групи верхнього рівня, де є товари; вибрали групу з підгрупами — наступним рядком її підгрупи
 * («Усі в «Напої»» → «Вода» → «Соки»). Не вміщаються — прокрутка вбік. Груп немає — рядка немає.
 * value — id групи або null («Усі»); withNone — у першому рядку ще «Без групи» (value 'none'), якщо такі товари є.
 */
export function GroupPills({ groups, products, value, onChange, withNone = false }) {
  const tree = useMemo(() => groupTree(groups), [groups])
  const byId = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  // групи, де є хоч один товар (разом із підгрупами); товари без групи (чи з групою, якої вже немає)
  const { used, loose } = useMemo(() => {
    const set = new Set()
    let without = 0
    for (const p of products) {
      if (!p.groupId || !byId.has(p.groupId)) without++
      let id = p.groupId
      while (id && byId.has(id) && !set.has(id)) {
        set.add(id)
        id = byId.get(id).parentId
      }
    }
    return { used: set, loose: without }
  }, [byId, products])
  const top = tree.filter((g) => g.depth === 0 && used.has(g.id))
  if (top.length === 0) return null
  // ланцюжок вибраної групи: верхня → … → вибрана; підгрупи показуємо для кожної в ланцюжку, що їх має
  const chain = []
  for (let id = value; id && byId.has(id); id = byId.get(id).parentId) chain.unshift(id)
  const rows = [{ parent: null, items: top }]
  for (const id of chain) {
    const children = tree.filter((g) => g.parentId === id && used.has(g.id))
    if (children.length) rows.push({ parent: byId.get(id), items: children })
  }
  return (
    <div className="flex flex-col gap-3">
      {rows.map(({ parent, items }) => (
        <PillRow key={parent?.id ?? 'top'} label={parent ? `Підгрупи «${parent.name}»` : 'Групи товарів'}>
          <Pill selected={parent ? value === parent.id : value === null} onClick={() => onChange(parent ? parent.id : null)}>
            {parent ? `Усі в «${parent.name}»` : 'Усі'}
          </Pill>
          {items.map((g) => (
            <Pill key={g.id} selected={chain.includes(g.id)} onClick={() => onChange(g.id)}>
              {g.name}
            </Pill>
          ))}
          {!parent && withNone && loose > 0 && (
            <Pill selected={value === 'none'} onClick={() => onChange('none')}>
              Без групи
            </Pill>
          )}
        </PillRow>
      ))}
    </div>
  )
}
