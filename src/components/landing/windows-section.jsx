import { useEffect, useState } from 'react'
import { Check, Download, Minus, Square, X } from 'lucide-react'

import { AppLogo } from '@/components/app-logo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/*
 * Програма для Windows на головній гостя (рішення власника 2026-12-02: «на головній — завантаження програми для Windows»).
 * Останній випуск — з /desktop/latest.json (server.js, server/desktop.js: те саме, звідки оновлюються встановлені EBox);
 * установник — /desktop/<файл>. Випуску немає чи не вдалося прочитати — кнопки немає, лише текст.
 * На телефоні замість кнопки — «Відкрийте на комп’ютері» (установник .exe там не запуститься).
 */

const isPhone = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/.test(navigator.userAgent)

let releasePromise = null
/** Останній випуск програми: { version, href, sizeMb } | null (поки читаємо — undefined). */
export function useDesktopRelease() {
  const [release, setRelease] = useState(undefined)
  useEffect(() => {
    let alive = true
    releasePromise ??= fetch('/desktop/latest.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((r) =>
        r?.file && r?.version
          ? { version: r.version, href: `/desktop/${encodeURIComponent(r.file)}`, sizeMb: r.size ? Math.round(r.size / 1024 / 1024) : null }
          : null,
      )
      .catch(() => null)
    releasePromise.then((r) => alive && setRelease(r))
    return () => {
      alive = false
    }
  }, [])
  return release
}

/** Чи можна завантажити тут: є випуск і це не телефон. */
export const canDownloadDesktop = (release) => Boolean(release) && !isPhone()

/** Кнопка «Завантажити для Windows» (на телефоні й без випуску — нічого). */
export function WindowsDownloadButton({ release, variant = 'default', className }) {
  if (!canDownloadDesktop(release)) return null
  return (
    <Button asChild variant={variant} className={className}>
      <a href={release.href} download>
        <Download />
        Завантажити для Windows
      </a>
    </Button>
  )
}

const POINTS = [
  'Друк чеків і етикеток на принтер магазину',
  'Термінал оплати карткою прямо з каси',
  'Запуск разом з Windows і робота у треї',
  'Оновлюється сама — завжди остання версія',
]

/** Вікно програми — малюнок (вигадані дані). */
function AppWindowArt() {
  const tiles = [
    ['Кава зернова', '420,00'],
    ['Чашка', '90,00'],
    ['Шоколад', '55,00'],
    ['Чай зелений', '140,00'],
    ['Печиво', '65,00'],
    ['Цукор 1 кг', '52,00'],
  ]
  return (
    <div className="glass-card w-full max-w-lg overflow-hidden" aria-hidden="true">
      {/* шапка вікна, як у програмі (electron/titlebar.html) */}
      <div className="flex h-9 items-center justify-between border-b px-3">
        <span className="flex items-center gap-2 text-xs font-medium">
          <AppLogo className="size-4" />
          EBox
        </span>
        <span className="flex items-center gap-3 text-muted-foreground">
          <Minus className="size-3.5" />
          <Square className="size-3" />
          <X className="size-3.5" />
        </span>
      </div>
      <div className="grid grid-cols-[5.5rem_1fr] sm:grid-cols-[7rem_1fr]">
        <div className="flex flex-col gap-1 border-r p-2 text-xs">
          {['Каса', 'Товари', 'Облік', 'Покупці'].map((item, i) => (
            <span key={item} className={cn('rounded-md px-2 py-1.5', i === 0 ? 'bg-gs-accent/15 font-medium text-gs-accent-ink' : 'text-muted-foreground')}>
              {item}
            </span>
          ))}
        </div>
        <div className="flex flex-col gap-2 p-3">
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {tiles.map(([name, price]) => (
              <div key={name} className="rounded-lg bg-gs-a100 p-2">
                <p className="truncate text-xs">{name}</p>
                <p className="text-xs font-semibold tabular-nums">{price}</p>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-lg bg-gs-a100 px-3 py-2">
            <span className="text-xs text-muted-foreground">Разом</span>
            <span className="text-sm font-bold tabular-nums">575,00 ₴</span>
          </div>
          <div className="accent-fill flex h-8 items-center justify-center rounded-ctl text-xs font-semibold text-gs-accent-fg">Оплатити</div>
        </div>
      </div>
    </div>
  )
}

export function WindowsSection({ release }) {
  const phone = isPhone()
  return (
    <div className="glass-card grid grid-cols-1 items-center gap-10 p-3 lg:grid-cols-2">
      <div className="flex flex-col items-start">
        <span className="inline-flex items-center gap-2 rounded-full bg-gs-a100 px-3 py-1 text-small font-medium text-muted-foreground">
          <span className="size-1.5 rounded-full bg-gs-accent" />
          Програма для Windows
        </span>
        <h2 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">EBox на комп’ютері — як справжня каса</h2>
        <p className="mt-2 text-muted-foreground">Ті самі дані, що й на сайті та телефоні, плюс робота з обладнанням магазину.</p>
        <ul className="mt-5 flex flex-col gap-2.5">
          {POINTS.map((p) => (
            <li key={p} className="flex gap-2.5 text-sm">
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-gs-green/15 text-gs-green-fg">
                <Check className="size-3" strokeWidth={2.5} />
              </span>
              {p}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-col gap-2">
          {phone ? (
            <p className="text-sm text-muted-foreground">Відкрийте цю сторінку на комп’ютері з Windows, щоб завантажити програму.</p>
          ) : release ? (
            <WindowsDownloadButton release={release} />
          ) : release === null ? (
            <p className="text-sm text-muted-foreground">Програма для Windows скоро буде доступна для завантаження.</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {[release?.version && `Версія ${release.version}`, release?.sizeMb && `${release.sizeMb} МБ`, 'Windows 10 і 11'].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <div className="flex justify-center lg:justify-end">
        <AppWindowArt />
      </div>
    </div>
  )
}
