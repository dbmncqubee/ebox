import { useMemo } from 'react'

import { Pill, PillRow } from '@/components/pill'
import { groupTree } from '@/lib/discounts'

/**
 * Групи товарів «пігулками» над списком (каса — рішення власника 2026-11-17; «Товари» — так само, 2026-11-27):
 * «Усі» → групи верхнього рівня, де є товари; вибрали групу з підгрупами — наступним рядком її підгрупи
 * («Усі в «Напої»» → «Вода» → «Соки»). Не вміщаються — прокрутка вбік. Груп немає — рядка немає.
 * value — id групи або null («Усі»); withNone — у першому рядку ще «Без групи» (value 'none'), якщо такі товари є.
 * counts — біля назви тим самим кольором, що й назва (власник 2026-12-04: «цифр майже не видно — колір такий самий, як у тексту»), скільки в групі товарів разом із підгрупами («Генератори 412»; «Товари», новий вигляд 2026-12-02).
 */
export function GroupPills({ groups, products, value, onChange, withNone = false, counts = false, extra = null, extraOn = false }) {
  const tree = useMemo(() => groupTree(groups), [groups])
  const byId = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  // групи, де є хоч один товар (разом із підгрупами); товари без групи (чи з групою, якої вже немає)
  const { used, loose, sizes } = useMemo(() => {
    const set = new Set()
    const n = new Map()
    let without = 0
    for (const p of products) {
      if (!p.groupId || !byId.has(p.groupId)) without++
      // кількість — у групі й усіх її батьках
      for (let id = p.groupId, guard = 0; id && byId.has(id) && guard < 32; id = byId.get(id).parentId, guard++) {
        set.add(id)
        n.set(id, (n.get(id) ?? 0) + 1)
      }
    }
    return { used: set, loose: without, sizes: n }
  }, [byId, products])
  const count = (n) => counts && <span>{n.toLocaleString('uk-UA')}</span>
  const top = tree.filter((g) => g.depth === 0 && used.has(g.id))
  if (top.length === 0 && !extra) return null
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
        <PillRow oneRow key={parent?.id ?? 'top'} label={parent ? `Підгрупи «${parent.name}»` : 'Групи товарів'}>
          <Pill selected={parent ? value === parent.id : value === null && !extraOn} onClick={() => onChange(parent ? parent.id : null)}>
            {parent ? `Усі в «${parent.name}»` : 'Усі'}
            {count(parent ? (sizes.get(parent.id) ?? 0) : products.length)}
          </Pill>
          {!parent && extra}
          {items.map((g) => (
            <Pill key={g.id} selected={chain.includes(g.id)} onClick={() => onChange(g.id)}>
              {g.name}
              {count(sizes.get(g.id) ?? 0)}
            </Pill>
          ))}
          {!parent && withNone && top.length > 0 && loose > 0 && (
            <Pill selected={value === 'none'} onClick={() => onChange('none')}>
              Без групи
              {count(loose)}
            </Pill>
          )}
        </PillRow>
      ))}
    </div>
  )
}
