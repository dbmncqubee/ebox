import { useRef, useSyncExternalStore } from 'react'
import { Check } from 'lucide-react'

import { FormBox, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { getThemePref, setThemePref, subscribeTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const THEMES = [
  { value: 'system', label: 'Як у системі' },
  { value: 'light', label: 'Світла' },
  { value: 'dark', label: 'Темна' },
]

/** Кольори мініатюри — як у самих темах (src/index.css: «Індиго», акцент «Бриз»). */
const SKIN = {
  light: { bg: '#fafafa', card: '#ffffff', line: '#e4e4e7', text: '#d4d4d8', strong: '#a1a1aa' },
  dark: { bg: '#09090b', card: '#131316', line: '#27272a', text: '#3f3f46', strong: '#52525b' },
}
// акцент «Бриз» — свій у кожній темі (--gs-accent-grad)
const ACCENT = { light: 'linear-gradient(135deg,#3a8dff,#2457e6)', dark: 'linear-gradient(135deg,#5aa9ff,#3b6cff)' }

/**
 * Мініатюра вікна EBox у темі: ліва панель, рядки, картка, синя кнопка. Відступи від країв і між елементами однакові
 * (власник 2026-12-11: «отступы от краев и между ними были одинаковые как везде») — у частках ширини плитки (cqw),
 * тож на телефоні мініатюра така сама, лише менша.
 */
function Window({ skin }) {
  const s = SKIN[skin]
  const bar = { background: ACCENT[skin] }
  const line = { background: s.text }
  return (
    <span className="flex size-full" style={{ background: s.bg }}>
      <span className="flex w-[30%] flex-col gap-[5cqw] p-[5cqw]" style={{ borderRight: `1px solid ${s.line}` }}>
        <span className="h-[4cqw] rounded-full" style={bar} />
        <span className="h-[3cqw] w-4/5 rounded-full" style={line} />
        <span className="h-[3cqw] w-3/5 rounded-full" style={line} />
        <span className="h-[3cqw] w-4/5 rounded-full" style={line} />
      </span>
      <span className="flex flex-1 flex-col gap-[5cqw] p-[5cqw]">
        <span className="h-[4cqw] w-1/2 rounded-full" style={{ background: s.strong }} />
        <span className="flex-1 rounded-[3cqw]" style={{ background: s.card, border: `1px solid ${s.line}` }} />
        <span className="ml-auto h-[4cqw] w-1/3 rounded-full" style={bar} />
      </span>
    </span>
  )
}

/** «Як у системі» — навпіл: світла зліва вгорі, темна справа внизу. */
function Preview({ theme }) {
  if (theme !== 'system') return <Window skin={theme} />
  return (
    <span className="relative block size-full">
      <Window skin="light" />
      <span className="absolute inset-0 flex" style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}>
        <Window skin="dark" />
      </span>
    </span>
  )
}

/**
 * Вибір теми мініатюрами вікна (власник 2026-12-11, варіант T1 «Віконця»): три плитки — «Як у системі» (навпіл), «Світла»,
 * «Темна»; вибрана — синя рамка й галочка. Стрілки ←→ — сусідня тема (як у звичайних перемикачів).
 */
function ThemeWindows({ value, onChange, labelledBy, describedBy }) {
  const refs = useRef([])
  const onKeyDown = (event, index) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = (index + step + THEMES.length) % THEMES.length
    refs.current[next]?.focus()
    onChange(THEMES[next].value)
  }
  return (
    <div role="radiogroup" aria-label={labelledBy ? undefined : 'Тема'} aria-labelledby={labelledBy} aria-describedby={describedBy} className="grid grid-cols-3 gap-3">
      {THEMES.map((t, index) => {
        const active = t.value === value
        return (
          <button
            key={t.value}
            ref={(el) => (refs.current[index] = el)}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className="group flex min-w-0 flex-col gap-2 rounded-md text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
          >
            <span
              className={cn(
                '@container relative block aspect-[16/10] w-full overflow-hidden rounded-md border transition-colors',
                active ? 'border-gs-accent ring-1 ring-gs-accent' : 'border-gs-line group-hover:border-gs-900'
              )}
            >
              <Preview theme={t.value} />
              {active && (
                <span className="absolute top-[5cqw] right-[5cqw] grid size-5 place-items-center rounded-full bg-gs-accent text-white">
                  <Check className="size-3 stroke-[3]" aria-hidden="true" />
                </span>
              )}
            </span>
            <span className={cn('truncate text-sm', active ? 'font-medium text-foreground' : 'text-gs-900')}>{t.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * Вкладка «Вигляд» (налаштування цього пристрою): «Тема» → мініатюри вікна «Як у системі» (як у Windows чи телефоні) / «Світла» /
 * «Темна». Діє одразу, без «Зберегти».
 */
export function AppearanceTab() {
  const theme = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)
  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Тема',
            untitled: true,
            content: (
              <FormBox>
                <SettingRow label="Тема" hint="Діє одразу, лише на цьому пристрої" control={<ThemeWindows value={theme} onChange={setThemePref} />} />
              </FormBox>
            ),
          },
        ]}
      />
    </div>
  )
}
