import { useId, useState } from 'react'

import { TimeField } from '@/components/time-field'
import { Switch } from '@/components/ui/switch'
import { Segmented } from '@/components/segmented'
import { FieldPair, FormBox, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
import { setNetworkHours, setPointHours, setStaffHours } from '@/lib/networks'
import { DAY_FULL, daysOf, hoursSummary, pointHoursOf, presetDays, presetOf } from '@/lib/work-hours'

const MODES = [
  { value: 'everyday', label: 'Щодня' },
  { value: 'weekdays', label: 'Пн–Пт' },
  { value: 'custom', label: 'Свій графік' },
]

export const DEFAULT_TIME = { from: '09:00', to: '21:00' }

/*
 * Робочий час (рішення власника 2026-12-01: «перенеси в «Магазини й склади» загальним, і окремо в магазині й складі — час
 * роботи може бути різний; для працівників — один загальний і свій кожному»):
 *   «Магазини й склади» → «Робочий час» (NetworkHoursSection) — загальний графік точок network.hours;
 *                       → «Робочий час працівників» (StaffHoursSection) — як у точок або окремий network.staffHours;
 *   сторінка магазину чи складу → «Робочий час» (PointHoursSection) — як у мережі / свій / цілодобово;
 *   «Працівники» → «Що бачить і може» → «Робочий час» — свій графік людини.
 * Поза графіком (± 30 хв) працівник лише переглядає (server/members.js). Усе — лише власник; зберігається одразу.
 */

/** Збереження одразу з текстом помилки рядком у рамці. */
function useSave(fn) {
  const [error, setError] = useState('')
  const save = async (...args) => {
    setError('')
    try {
      await fn(...args)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
    }
  }
  return [save, error]
}

function SaveError({ error }) {
  return error ? (
    <NoteRow className="text-destructive">
      <span role="alert">{error}</span>
    </NoteRow>
  ) : null
}

/** Загальний графік магазинів і складів мережі (network.hours); вимкнено — цілодобово. Рамка: «Графік роботи» → дні й час. */
export function NetworkHoursSection({ network }) {
  const days = daysOf(network.hours)
  const id = useId()
  const [save, error] = useSave((next) => setNetworkHours(network.id, next ? { days: next } : null))
  return (
    <FormBox>
      <SwitchRow
        id={id}
        label="Графік роботи"
        description={days ? hoursSummary(days) : 'Зараз — цілодобово, без вихідних'}
        checked={Boolean(days)}
        onChange={(on) => save(on ? presetDays('everyday', DEFAULT_TIME) : null)}
      />
      {days && <ScheduleEditor id={`network-hours-${network.id}`} label="Магазини й склади" days={days} onChange={save} />}
      <SaveError error={error} />
    </FormBox>
  )
}

const POINT_KINDS = [
  { value: 'network', label: 'Як у мережі' },
  { value: 'own', label: 'Свій графік' },
  { value: 'any', label: 'Цілодобово' },
]

/** Графік магазину чи складу: як у мережі / свій / цілодобово (item.hours). Рамка: «Графік» (що діє — під назвою) → дні й час. */
export function PointHoursSection({ network, kind, item }) {
  const hours = pointHoursOf(network, item)
  const common = daysOf(network.hours)
  const [save, error] = useSave((value) => setPointHours(network.id, kind, item.id, value))
  const place = kind === 'stores' ? 'Магазин' : 'Склад'
  return (
    <FormBox>
      <SettingRow
        label="Графік"
        hint={
          hours.kind === 'own'
            ? 'Свій графік — дні й час нижче'
            : hours.kind === 'any'
              ? `${place} працює цілодобово, без вихідних`
              : common
                ? `Як у мережі: ${hoursSummary(common)}`
                : 'У мережі графік не задано — цілодобово. Задати його можна в «Магазини й склади»'
        }
        control={
          <Segmented
            label={`Графік: ${item.name}`}
            options={POINT_KINDS}
            value={hours.kind}
            onChange={(next) => save(next === 'own' ? { days: hours.days ?? common ?? presetDays('everyday', DEFAULT_TIME) } : next === 'any' ? 'any' : null)}
          />
        }
      />
      {hours.kind === 'own' && <ScheduleEditor id={`point-hours-${item.id}`} label={item.name} days={hours.days} onChange={(days) => save({ days })} />}
      <SaveError error={error} />
    </FormBox>
  )
}

const STAFF_KINDS = [
  { value: 'points', label: 'Як у точок' },
  { value: 'own', label: 'Окремий графік' },
]

/** Як коротко сказати загальний графік працівників: «Як у магазинів і складів» чи окремий. */
export function staffCommonText(network) {
  const own = daysOf(network.staffHours)
  if (own) return hoursSummary(own)
  return 'Як у своїх магазинів і складів'
}

/**
 * Загальний графік працівників: «Як у точок» — працюють, коли відкрито їхній магазин чи склад; «Окремий графік» — свій для всіх
 * (network.staffHours). Свій графік людині — «Працівники» → «Що бачить і може» → «Робочий час».
 */
export function StaffHoursSection({ network }) {
  const days = daysOf(network.staffHours)
  const [save, error] = useSave((next) => setStaffHours(network.id, next ? { days: next } : null))
  const points = daysOf(network.hours)
  return (
    <FormBox>
      <SettingRow
        label="Графік працівників"
        hint={
          days
            ? 'Окремий графік — дні й час нижче'
            : `Працюють, коли відкрито їхній магазин чи склад${points ? ` (у мережі — ${hoursSummary(points)}; у точки може бути свій графік)` : ''}. Без графіка точок — будь-коли`
        }
        control={
          <Segmented
            label="Графік працівників"
            options={STAFF_KINDS}
            value={days ? 'own' : 'points'}
            onChange={(next) => save(next === 'own' ? (points ?? presetDays('weekdays', DEFAULT_TIME)) : null)}
          />
        }
      />
      {days && <ScheduleEditor id={`staff-hours-${network.id}`} label="Працівники" days={days} onChange={save} />}
      <SaveError error={error} />
    </FormBox>
  )
}

function TimeRange({ id, value, onChange, label }) {
  // час — з вікна вибору (components/time-field)
  const set = (key) => (v) => v && onChange({ ...value, [key]: v })
  return (
    <span className="flex items-center gap-2">
      <TimeField id={`${id}-from`} value={value.from} onChange={(v) => set('from')(v)} label={`${label}: з`} />
      <span className="text-sm text-muted-foreground" aria-hidden="true">
        –
      </span>
      <TimeField id={`${id}-to`} value={value.to} onChange={(v) => set('to')(v)} label={`${label}: до`} />
    </span>
  )
}

/**
 * Редактор днів і часу — поля тієї самої картки-форми (варіант «Б», 2026-12-03): «Дні» (Щодня / Пн–Пт / Свій графік) і поруч
 * «Щодня» / «Пн–Пт» — час «з – до» (сб, нд — вихідні); «Свій графік» — сім днів по два в ряд: назва зверху → перемикач «працює»
 * і час (або «Вихідний»).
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
      <FieldPair>
        <SettingRow label="Дні" control={<Segmented label={`Графік: ${label}`} options={MODES} value={mode} onChange={choose} />} />
        {mode !== 'custom' && (
          <SettingRow
            label={mode === 'weekdays' ? 'Пн–Пт' : 'Щодня'}
            hint={mode === 'weekdays' ? 'Сб, Нд — вихідні' : undefined}
            inline
            control={<TimeRange id={id} label={label} value={time} onChange={(v) => onChange(presetDays(mode, v))} />}
          />
        )}
      </FieldPair>
      {mode === 'custom' && (
        <FieldPair>
          {DAY_FULL.map((name, i) => (
            <SettingRow
              key={name}
              label={name}
              inline
              control={
                // перемикач «працює» — перед часом, як у всіх перемикачів (перед тим, що він вмикає)
                <span className="flex min-h-10 items-center gap-3">
                  <Switch
                    checked={Boolean(days[i])}
                    onCheckedChange={(on) => onChange(days.map((d, j) => (j === i ? (on ? { ...time } : null) : d)))}
                    aria-label={`${name}: робочий день`}
                  />
                  {days[i] ? (
                    <TimeRange id={`${id}-${i}`} label={name} value={days[i]} onChange={(v) => onChange(days.map((d, j) => (j === i ? v : d)))} />
                  ) : (
                    <span className="text-sm text-muted-foreground">Вихідний</span>
                  )}
                </span>
              }
            />
          ))}
        </FieldPair>
      )}
    </>
  )
}
