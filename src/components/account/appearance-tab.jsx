import { useId, useSyncExternalStore } from 'react'
import { Moon, Sun, SunMoon } from 'lucide-react'

import { Block } from '@/components/list-box'
import { getThemePref, setThemePref, subscribeTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const OPTIONS = [
  { value: 'system', label: 'Як у системі', icon: SunMoon },
  { value: 'light', label: 'Світла', icon: Sun },
  { value: 'dark', label: 'Темна', icon: Moon },
]

/** Кольори мініатюр — сталі (мініатюра показує ІНШУ тему, тож не з поточних змінних теми). */
const TONES = {
  light: { bg: 'bg-[#f4f4f5]', block: 'bg-white', line: 'border-black/5' },
  dark: { bg: 'bg-[#18181b]', block: 'bg-[#27272a]', line: 'border-white/5' },
}

/**
 * Мініатюра екрана: ліва панель → два рядки → зелена кнопка (акцентний колір).
 * part: 'all' / 'base' (без кнопки) / 'button' (лише кнопка на прозорому — шар поверх половинок).
 */
function Screen({ tone, part = 'all', className }) {
  const t = TONES[tone]
  const hidden = part === 'button' ? 'invisible' : ''
  return (
    <div className={cn('absolute inset-0 flex gap-[6%] p-[7%]', part !== 'button' && t.bg, className)} aria-hidden="true">
      <div className={cn('w-[26%] rounded-md border', t.block, t.line, hidden)} />
      <div className="flex flex-1 flex-col gap-[9%]">
        <div className={cn('h-[20%] rounded-md border', t.block, t.line, hidden)} />
        <div className={cn('h-[20%] rounded-md border', t.block, t.line, hidden)} />
        <div className={cn('h-[20%] w-[60%] rounded-md bg-primary', part === 'base' && 'invisible')} />
      </div>
    </div>
  )
}

/**
 * Мініатюра теми; «Як у системі» — світла ліворуч і темна праворуч по діагоналі. Кожна половина
 * обрізана своєю частиною (світлої під темною немає — інакше по заокругленому краю просвічує біле);
 * світла заходить під темну лише на 1% по діагоналі, щоб не було щілини. Зелена кнопка однакова
 * в обох темах — тож окремим шаром ПОВЕРХ (інакше край темної половини лягає на неї темною рискою).
 */
function Preview({ value }) {
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-lg">
      {value === 'system' ? (
        <>
          <Screen tone="light" part="base" className="[clip-path:polygon(0_0,63%_0,39%_100%,0_100%)]" />
          <Screen tone="dark" part="base" className="[clip-path:polygon(62%_0,100%_0,100%_100%,38%_100%)]" />
          <Screen tone="dark" part="button" />
        </>
      ) : (
        <Screen tone={value} />
      )}
    </div>
  )
}

/**
 * Вкладка «Вигляд» (налаштування цього пристрою): «Тема» → панель (Block, як решта розділів — рішення власника 2026-11-19) → три КАРТКИ в ряд через 8px
 * (і на телефоні): мініатюра екрана в цій темі (16:10) → іконка й назва під нею (40px; на телефоні
 * без іконки — назва по центру, може в 2 рядки):
 * «Як у системі» (світла й темна по діагоналі) / «Світла» / «Темна». Вибрана — зелена рамка 2px.
 * Картки — перемикачі (radiogroup), діє одразу, без «Зберегти». Підказок під назвою немає.
 */
export function AppearanceTab() {
  const id = useId()
  const theme = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)

  return (
    <section className="flex flex-col gap-2">
      <h3 id={`${id}-label`} className="text-sm font-medium">
        Тема
      </h3>
      <Block as="div">
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-3 gap-2">
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const active = theme === value
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setThemePref(value)}
              className={cn(
                'flex min-w-0 flex-col gap-1 rounded-xl border-2 p-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                active ? 'border-primary' : 'border-transparent hover:border-border'
              )}
            >
              <Preview value={value} />
              <span
                className={cn(
                  'flex min-h-10 items-center justify-center gap-2 text-center text-sm',
                  active ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
                )}
              >
                <Icon className={cn('size-4 shrink-0 max-sm:hidden', active && 'text-primary')} aria-hidden="true" />
                <span className="min-w-0">{label}</span>
              </span>
            </button>
          )
        })}
      </div>
      </Block>
    </section>
  )
}
