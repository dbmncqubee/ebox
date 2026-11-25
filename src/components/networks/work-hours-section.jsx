import { useState } from 'react'
import { Clock } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Segmented } from '@/components/segmented'
import { setStaffHours } from '@/lib/networks'
import { DAY_FULL, daysOf, hoursSummary, presetDays, presetOf } from '@/lib/work-hours'

const MODES = [
  { value: 'everyday', label: 'Щодня' },
  { value: 'weekdays', label: 'Пн–Пт' },
  { value: 'custom', label: 'Свій графік' },
]

export const DEFAULT_TIME = { from: '09:00', to: '21:00' }

/**
 * «Робочий час працівників» («Налаштування мережі» → «Робочий час», лише власник) — ОДИН загальний графік для всіх працівників мережі
 * (network.staffHours). Блок: іконка → назва й графік коротко → перемикач; увімкнено — редактор днів (ScheduleEditor).
 * Кожному працівнику можна задати свій графік або «Без обмежень» — у вікні «Що бачить і може», вкладка «Робочий час».
 * Поза графіком (± 30 хв) працівник не працює, навіть з відкритою зміною (server/staff.js): пристрій блокується. Зберігається одразу.
 */
export function StaffHoursSection({ network }) {
  const days = daysOf(network.staffHours)
  const [error, setError] = useState('')
  const save = async (next) => {
    setError('')
    try {
      await setStaffHours(network.id, next ? { days: next } : null)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <label className="-mx-2 flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-gs-a100">
        <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">Обмежити робочий час</span>
          <span className="text-xs text-muted-foreground">
            {days ? hoursSummary(days) : 'Зараз працівники можуть працювати будь-коли'} · свій графік людині — «Працівники», «Що бачить і може»
          </span>
        </span>
        <Switch
          checked={Boolean(days)}
          onCheckedChange={(on) => save(on ? presetDays('weekdays', DEFAULT_TIME) : null)}
          aria-label="Робочий час працівників"
        />
      </label>
      {days && <ScheduleEditor id={`staff-hours-${network.id}`} label="Робочий час працівників" days={days} onChange={save} />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function TimeRange({ id, value, onChange, label }) {
  const set = (key) => (e) => e.target.value && onChange({ ...value, [key]: e.target.value })
  return (
    <span className="flex items-center gap-2">
      <Input id={`${id}-from`} type="time" value={value.from} onChange={set('from')} aria-label={`${label}: з`} className="w-28 tabular-nums" />
      <span className="text-sm text-muted-foreground" aria-hidden="true">
        –
      </span>
      <Input id={`${id}-to`} type="time" value={value.to} onChange={set('to')} aria-label={`${label}: до`} className="w-28 tabular-nums" />
    </span>
  )
}

/**
 * Редактор днів і часу: «Щодня / Пн–Пт / Свій графік» → «Щодня», «Пн–Пт» — один рядок «З» / «До» (сб, нд — вихідні);
 * «Свій графік» — сім рядків днів (перемикач «працює» → назва → «З» / «До» або «Вихідний»). Поля 40px.
 * days — 7 днів (з понеділка), кожен { from, to } або null; onChange(days).
 */
export function ScheduleEditor({ id, label, days, onChange }) {
  const [mode, setMode] = useState(() => presetOf(days))
  const time = days.find(Boolean) ?? DEFAULT_TIME
  const choose = (next) => {
    setMode(next)
    if (next !== 'custom') onChange(presetDays(next, time))
  }
  return (
    <>
      <Segmented label={`Графік: ${label}`} options={MODES} value={mode} onChange={choose} />
      {mode === 'custom' ? (
        <ul className="flex flex-col gap-2">
          {DAY_FULL.map((name, i) => (
            <li key={name} className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-2">
              <label className="flex w-36 items-center gap-2">
                <Switch
                  checked={Boolean(days[i])}
                  onCheckedChange={(on) => onChange(days.map((d, j) => (j === i ? (on ? { ...time } : null) : d)))}
                  aria-label={`${name}: робочий день`}
                />
                <span className="text-sm">{name}</span>
              </label>
              {days[i] ? (
                <TimeRange id={`${id}-${i}`} label={name} value={days[i]} onChange={(v) => onChange(days.map((d, j) => (j === i ? v : d)))} />
              ) : (
                <span className="text-sm text-muted-foreground">Вихідний</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          <span className="text-sm">{mode === 'weekdays' ? 'Пн–Пт' : 'Щодня'}</span>
          <TimeRange id={id} label={label} value={time} onChange={(v) => onChange(presetDays(mode, v))} />
          {mode === 'weekdays' && <span className="text-sm text-muted-foreground">Сб, Нд — вихідні</span>}
        </div>
      )}
    </>
  )
}
