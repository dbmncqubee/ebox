import { useState } from 'react'
import { HeaderSlotProvider } from '@/components/networks/settings-header'
import { HelpTip } from '@/components/help-tip'
import { cn } from '@/lib/utils'

/**
 * Сторінка керування (DESIGN.md «Керування мережею», «Рядки налаштувань», варіант «А · Рядки — точно» 2026-12-03): згори вниз,
 * ОДНА колонка 760px, притиснута ліворуч; від шапки до першого розділу 32px (телефон 24). Текст більший, ніж у таблицях:
 * назва рядка 16, пояснення 14 — щоб читалось у будь-якому віці.
 */
// поля: ПК — 40 ліворуч і 32 згори (з полем сторінки 12), телефон — 16 з боків
export const PAGE = 'flex w-full max-w-190 flex-col gap-6 px-1 md:gap-8 lg:max-w-197 lg:pt-5 lg:pr-0 lg:pl-7 [--text-sm:1rem] [--text-xs:0.875rem]'

/**
 * Блоки сторінки через 40px (телефон 32), без ліній між ними — у кожного блока своя рамка-список (будова «Рядки», рішення власника 2026-12-03):
 * [{ title, text?, content, danger?, untitled? }] (false — пропустити). Один блок чи untitled — без назви
 * (вона вже вгорі сторінки); danger — «Видалення»: назва червона, завжди останнім.
 */
export function Blocks({ blocks }) {
  const list = blocks.filter(Boolean)
  return (
    <div className="flex flex-col gap-8 md:gap-10">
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
    // вміст — рамка-список рядків (components/list-box: ListBox + SettingRow / SwitchRow / ListRow / NoteRow)
    <section aria-label={title} className="settings-block @container flex min-w-0 flex-col gap-3">
      {(!single || text) && (
        <div className="flex flex-col gap-1">
          {!single && (
            // висота — за назвою (кнопка розділу, якщо є, робить рядок 36px): інакше назва зсувалась на 4px від розділювача
            // заголовок 32px; кнопки розділу на ПК — 32px (13px), на телефоні — 36px, як усі (варіант «А · Рядки — точно»)
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
              {/* рядок 24px для тексту 18px — над літерами лише 3px, тож розділювач на око посередині; пояснення — за «?» (2026-11-30) */}
              <h2 className={cn('flex items-center gap-1 text-lg leading-6 font-semibold', danger && 'text-destructive')}>
                {title}
                {text && <HelpTip text={text} label={`Пояснення: ${title}`} />}
              </h2>
              <div ref={setSlot} className="flex shrink-0 items-center gap-2 empty:hidden md:[&_[data-size]]:h-8 md:[&_[data-size]]:text-[0.8125rem]" />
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
