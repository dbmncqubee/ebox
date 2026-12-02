import { useState } from 'react'
import { HeaderSlotProvider } from '@/components/networks/settings-header'
import { HelpTip } from '@/components/help-tip'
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
  // лінія над кожним блоком, крім першого — саме «:not(:first-child)», а не «* + *»: правило «будь-що після будь-чого»
  // браузер перевіряє на КОЖЕН новий елемент сторінки й перераховує все навколо — на прокрутці таблиць це ~1000
  // елементів щокадру (ривки; рішення власника 2026-12-02 «таблиці мають працювати плавно»)
  return (
    <div className="flex flex-col gap-6 [&>*:not(:first-child)]:border-t [&>*:not(:first-child)]:border-gs-a400 [&>*:not(:first-child)]:pt-6">
      {list.map((b) => (
        <Block key={b.title} title={b.title} text={b.text} danger={b.danger} single={b.untitled || (list.length === 1 && !b.danger)}>
          {b.content}
        </Block>
      ))}
    </div>
  )
}

/**
 * Блок: назва 18/600 і «?» з поясненням (рішення власника 2026-11-30: «мало тексту»; праворуч — кнопка розділу) → вміст (12px).
 * Кнопка, що стосується лише цього розділу (<HeaderAction> у вмісті: «Додати валюту», «Отримати каси з ДПС»), стоїть праворуч
 * від назви розділу, а не вгорі сторінки (рішення власника 2026-11-29). Блок без назви — кнопка йде в шапку сторінки.
 */
function Block({ title, text, single, danger, children }) {
  const [slot, setSlot] = useState(null)
  const body = single ? children : <HeaderSlotProvider value={slot}>{children}</HeaderSlotProvider>
  return (
    // останній список блока — без лінії знизу: блоки вже розділяє сторінка
    <section
      aria-label={title}
      className="settings-block @container flex min-w-0 flex-col gap-3 [&>*>:is([data-list-box],[data-block]):last-child]:shadow-none! [&>:is([data-list-box],[data-block]):last-child]:shadow-none!"
    >
      {(!single || text) && (
        <div className="flex flex-col gap-1">
          {!single && (
            // висота — за назвою (кнопка розділу, якщо є, робить рядок 36px): інакше назва зсувалась на 4px від розділювача
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* рядок 24px для тексту 18px — над літерами лише 3px, тож розділювач на око посередині; пояснення — за «?» (2026-11-30) */}
              <h2 className={cn('flex items-center gap-1 text-lg leading-6 font-semibold', danger && 'text-destructive')}>
                {title}
                {text && <HelpTip text={text} label={`Пояснення: ${title}`} />}
              </h2>
              <div ref={setSlot} className="flex shrink-0 items-center gap-3 empty:hidden" />
            </div>
          )}
          {/* розділ без назви — пояснення рядком (немає біля чого поставити «?») */}
          {text && single && <p className="text-sm text-muted-foreground">{text}</p>}
        </div>
      )}
      {body}
    </section>
  )
}
