import { cn } from '@/lib/utils'

/**
 * Сторінка керування (DESIGN.md «Керування мережею»): на всю ширину, згори вниз. Текст більший, ніж у таблицях: назва рядка 16,
 * пояснення 14 — щоб читалось у будь-якому віці.
 */
export const PAGE = 'flex w-full flex-col gap-6 [--text-sm:1rem] [--text-xs:0.875rem]'

/**
 * Блоки сторінки через лінію 24px: [{ title, text?, content, danger?, untitled? }] (false — пропустити). Один блок чи untitled — без назви
 * (вона вже вгорі сторінки); danger — «Видалення»: назва червона, завжди останнім.
 */
export function Blocks({ blocks }) {
  const list = blocks.filter(Boolean)
  return (
    <div className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-gs-a400 [&>*+*]:pt-6">
      {list.map((b) => (
        <Block key={b.title} title={b.title} text={b.text} danger={b.danger} single={b.untitled || (list.length === 1 && !b.danger)}>
          {b.content}
        </Block>
      ))}
    </div>
  )
}

/** Блок: назва 18/600 → пояснення 14 → вміст (12px між ними). */
function Block({ title, text, single, danger, children }) {
  return (
    // останній список блока — без лінії знизу: блоки вже розділяє сторінка
    <section
      aria-label={title}
      className="@container flex min-w-0 flex-col gap-3 [&>*>:is([data-list-box],[data-block]):last-child]:shadow-none! [&>:is([data-list-box],[data-block]):last-child]:shadow-none!"
    >
      {(!single || text) && (
        <div className="flex flex-col gap-1">
          {!single && <h2 className={cn('text-lg font-semibold', danger && 'text-destructive')}>{title}</h2>}
          {text && <p className="text-sm text-muted-foreground">{text}</p>}
        </div>
      )}
      {children}
    </section>
  )
}
