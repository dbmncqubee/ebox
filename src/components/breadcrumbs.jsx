import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Шлях угорі сторінки (власник 2026-12-09: «в самом верху путь по которому можно перейти назад на любой шаг»):
 * «Магазини й склади › Магазин на Соборній › Каса». items — [{ label, to | onClick }], останній — поточна сторінка (без to).
 * onClick — крок усередині вікна (вікно товару: «Новий товар › Податки й акциз»), без адреси.
 *
 * Кроки назад — слова сірим, 40px заввишки (при наведенні — темніші, без тла), між ними «›»; поточна — основним кольором.
 * Текст першого кроку стоїть рівно над назвою сторінки — 12px від краю (власник 2026-12-17); нічого не виходить за цей відступ
 * (власник 2026-12-09: «отступы не соблюдаются!»). Поточна сторінка не натискається (aria-current).
 * Вузько (<640px): поточного кроку немає — він і так назвою сторінки нижче; довгі назви скорочуються «…», крок «назад»
 * (останній натискний) скорочується останнім, тож його завжди видно.
 * Ним користуються й інші сторінки (форми) — лише імпортом.
 */
export function Breadcrumbs({ items, className }) {
  const list = items.filter(Boolean)
  if (list.length < 2) return null
  const back = list.length - 2
  return (
    <nav aria-label="Шлях" className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 items-center">
        {list.map((item, i) => {
          const last = i === list.length - 1
          return (
            <li
              key={`${i}:${item.label}`}
              className={cn(
                'flex min-w-0 items-center',
                // крок «назад» — скорочується останнім; решта поступаються місцем першими
                i === back ? 'shrink-0 max-w-[75%]' : 'shrink',
                last && 'max-sm:hidden'
              )}
            >
              {i > 0 && <ChevronRight aria-hidden="true" className={cn('mx-2 size-4 shrink-0 text-muted-foreground', i === list.length - 1 && 'max-sm:hidden')} />}
              {!last && item.onClick ? (
                // у вікні (товар): крок — не адреса, а повернення на зведення вікна
                <Button type="button" variant="secondary" size="sm" onClick={item.onClick} className="min-w-0 shrink gap-1 bg-transparent px-0 font-medium text-muted-foreground hover:bg-transparent active:bg-transparent hover:text-gs-1000 focus-visible:bg-transparent has-[>svg]:px-0">
                  {list.length === 2 && <ChevronLeft aria-hidden="true" className="-ml-1 sm:hidden" />}
                  <span className="truncate">{item.label}</span>
                </Button>
              ) : last || !item.to ? (
                <span aria-current={last ? 'page' : undefined} className="flex h-10 min-w-0 items-center text-sm font-medium text-gs-1000">
                  <span className="truncate">{item.label}</span>
                </span>
              ) : (
                <Button asChild variant="secondary" size="sm" className="min-w-0 shrink gap-1 bg-transparent px-0 font-medium text-muted-foreground hover:bg-transparent active:bg-transparent hover:text-gs-1000 focus-visible:bg-transparent has-[>svg]:px-0">
                  <Link to={item.to}>
                    {/* вузько, коли видно лише один крок, — «‹», щоб було видно, що це «назад» */}
                    {list.length === 2 && <ChevronLeft aria-hidden="true" className="-ml-1 sm:hidden" />}
                    <span className="truncate">{item.label}</span>
                  </Link>
                </Button>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
