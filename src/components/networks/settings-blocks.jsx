import { useState } from 'react'
import { HeaderSlotProvider } from '@/components/networks/settings-header'
import { HelpTip } from '@/components/help-tip'
import { SummaryBlocks } from '@/components/summary'
import { cn } from '@/lib/utils'

/**
 * Сторінка керування (DESIGN.md «Рядки як у налаштуваннях Claude»): на всю ширину робочої області з тими самими полями, що й
 * «Товари» (власник 2026-12-04: «отступы огромные по бокам — сделай как на странице с товаром везде»; до того того ж дня — колонка
 * до 880px по центру, ще раніше — сітка карток до 1280px). Текст більший, ніж у таблицях: назва рядка 16, пояснення 14.
 */
export const PAGE = 'flex w-full flex-col gap-6 [--text-sm:1rem] [--text-xs:0.875rem]'

/**
 * Розділи сторінки — як у налаштуваннях Claude (рішення власника 2026-12-04): назва розділу → рядки через тонку лінію, БЕЗ карток
 * і рамок; між розділами 24px (було 40 — власник 2026-12-04: «відступи величезні»). [{ title, text?, content, danger?, untitled?, titled? }] (false — пропустити). Один блок чи untitled —
 * без назви (вона вже вгорі сторінки); titled — назва є й у єдиного блока (біля неї стоїть кнопка розділу: «Додати термінал»);
 * danger — «Видалення»: назва червона, завжди останнім.
 * Так само будують КОЖНУ вкладку вікна «Налаштування» (DESIGN.md «Одна будова налаштувань») — не лише сторінки.
 * summary — розділ у спокої рядком зведення, натиск — його підсторінка (components/summary, власник 2026-12-09); key — ключ
 * підсторінки в адресі (?sub=key). Хоч один розділ зі summary — сторінка стає зведенням.
 */
export function Blocks({ blocks }) {
  const list = blocks.filter(Boolean).map((b, i) => (b.summary && !b.key ? { ...b, key: `s${i + 1}` } : b))
  if (list.some((b) => b.summary)) return <SummaryBlocks blocks={list} renderBlocks={(rest) => <PlainBlocks list={rest} titled />} />
  return <PlainBlocks list={list} />
}

/** titled — у зведенні: кожен розділ зі своєю назвою, навіть один. */
function PlainBlocks({ list, titled = false }) {
  return (
    <div className={SECTIONS}>
      {list.map((b) => (
        <Block key={b.title} title={b.title} text={b.text} danger={b.danger} single={!titled && !b.titled && (b.untitled || (list.length === 1 && !b.danger))}>
          {b.content}
        </Block>
      ))}
    </div>
  )
}

/**
 * Розділ: назва 18/600 і «?» з поясненням (рішення власника 2026-11-30: «мало тексту»; праворуч — кнопка розділу) → поля (12px).
 * Кнопка, що стосується лише цього розділу (<HeaderAction> у вмісті: «Додати валюту», «Отримати каси з ДПС»), стоїть праворуч
 * від назви розділу, а не вгорі сторінки (рішення власника 2026-11-29). Блок без назви — кнопка йде в шапку сторінки.
 */
function Block({ title, text, single, danger, className, children }) {
  const [slot, setSlot] = useState(null)
  const body = single ? children : <HeaderSlotProvider value={slot}>{children}</HeaderSlotProvider>
  return (
    // вміст — рядки (components/list-box: ListBox / FormBox + SettingRow / SwitchRow / ListRow / NoteRow) — без рамок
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
              <div ref={setSlot} className="ml-auto flex shrink-0 items-center gap-3 empty:hidden" />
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

/** Один розділ окремо (назва 18/600 → рядки) — коли розділ треба поставити самому (прилипає згори: «Додати організацію»). */
export { Block as SettingsSection }
/** Відстань між розділами — як у Blocks. */
export const SECTIONS = 'flex flex-col gap-6'
