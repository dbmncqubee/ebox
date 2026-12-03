import { useState } from 'react'
import { HeaderSlotProvider } from '@/components/networks/settings-header'
import { HelpTip } from '@/components/help-tip'
import { cn } from '@/lib/utils'

/**
 * Сторінка керування (DESIGN.md «Керування мережею», «Рядки налаштувань»): згори вниз, ОДНА колонка на всю ширину сторінки (власник 2026-12-03: «щоб елементи були на всю сторінку», раніше — до 896px)
 * (рішення власника 2026-12-03: не «то посередині, то ліворуч, то на всю ширину»). Текст більший, ніж у таблицях: назва рядка 16,
 * пояснення 14 — щоб читалось у будь-якому віці.
 */
export const PAGE = 'flex w-full flex-col gap-6 [--text-sm:1rem] [--text-xs:0.875rem]'

/**
 * Блоки сторінки через 32px, без ліній між ними — у кожного блока своя рамка-список (будова «Рядки», рішення власника 2026-12-03):
 * [{ title, text?, content, danger?, untitled?, titled? }] (false — пропустити). Один блок чи untitled — без назви
 * (вона вже вгорі сторінки); titled — назва є й у єдиного блока (біля неї стоїть кнопка розділу: «Додати термінал»);
 * danger — «Видалення»: назва червона, завжди останнім.
 * Так само будують КОЖНУ вкладку вікна «Налаштування» (DESIGN.md «Одна будова налаштувань») — не лише сторінки.
 */
export function Blocks({ blocks }) {
  const list = blocks.filter(Boolean)
  return (
    <div className="flex flex-col gap-8">
      {list.map((b) => (
        <Block key={b.title} title={b.title} text={b.text} danger={b.danger} single={!b.titled && (b.untitled || (list.length === 1 && !b.danger))}>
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
function Block({ title, text, single, danger, className, children }) {
  const [slot, setSlot] = useState(null)
  const body = single ? children : <HeaderSlotProvider value={slot}>{children}</HeaderSlotProvider>
  return (
    // вміст — рамка-список рядків (components/list-box: ListBox + SettingRow / SwitchRow / ListRow / NoteRow)
    <section aria-label={title} className={cn('settings-block @container flex min-w-0 flex-col gap-3', className)}>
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

/** Один розділ окремо (назва 18/600 → картка) — коли розділ треба поставити самому (прилипає згори: «Додати організацію»). */
export { Block as SettingsSection }
/** Відстань між розділами — як у Blocks. */
export const SECTIONS = 'flex flex-col gap-8'
