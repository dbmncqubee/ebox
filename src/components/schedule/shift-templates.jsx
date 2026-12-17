/*
 * Шаблони змін (власник 2026-12-17: «можно создавать шаблоны смен свои к примеру смена в сети магазин А и её можно выбрать у сотрудников
 * потом сеть магазин А смена 2 и для других содрудников этого магазина»): вкладка «Зміни» в «Графіку» — зміни кожної точки; сторінка
 * зміни — назва, години й хто в ній працює; вибір зміни плитками — у «Змінити графік» і в «Редагуванні». Дані — lib/work-hours «ШАБЛОНИ ЗМІН».
 */
import { useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, Check, Ellipsis, Plus, Trash2, UserPlus, Users } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { FieldRow, FormBox, SettingRow } from '@/components/list-box'
import { Dot, overlaps, ShiftsFields } from '@/components/schedule/shifts-fields'
import { SummaryList, SummaryRow } from '@/components/summary'
import { TimeField } from '@/components/time-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { UserAvatar } from '@/components/user-avatar'
import { assignShift, getNetworkPeople, removeShift, saveShift, workPlacesOf } from '@/lib/networks'
import { schedulePath } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { addDays, plansWithShift, replaceShifts, sameShift, shiftsOf, todayIn, worksShift } from '@/lib/work-hours'

const tomorrow = () => addDays(todayIn('Europe/Kyiv'), 1)
const MAX_NAME = 40
const nameOf = (p) => [p.lastName, p.firstName].filter(Boolean).join(' ') || 'Працівник'
const timesOf = (s) => `${s.from}–${s.to}`

/** Працівники й власник, якщо теж працює. */
const peopleOf = (network) => {
  const { owner, members } = getNetworkPeople(network)
  return [owner, ...members.filter((p) => p.id !== network.ownerId)].filter(Boolean)
}
const inShift = (network, shift) => peopleOf(network).filter((p) => worksShift(network.staffAccess?.[p.id], shift, todayIn('Europe/Kyiv')))

/* ───────────── плитки вибору ───────────── */

/** Плитка вибору одного (зміна, «Що потрібно») — як картки «Як працює» у вікні графіка. */
export const TILE = 'flex min-w-0 rounded-md text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
export const tileOn = (on) => (on ? 'border-2 border-gs-accent p-[11px]' : 'border border-gs-line p-3')
export const Tick = () => (
  <span aria-hidden="true" className="accent-fill flex size-5 shrink-0 items-center justify-center rounded-full">
    <Check className="size-3" />
  </span>
)

/** Стрілки між плитками одного вибору (role="radio"). */
export function onRadioKeys(event) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!step) return
  const all = [...event.currentTarget.querySelectorAll('[role="radio"]')]
  const at = all.indexOf(document.activeElement)
  if (at < 0) return
  event.preventDefault()
  const next = all[(at + step + all.length) % all.length]
  next.focus()
  next.click()
}

/**
 * Години дня: плитки змін, що є в точках людини (mine), і «Свої години» — під нею поля. Шаблонів немає — лише поля.
 * canAdd — власник одразу додає нову зміну.
 */
export function ShiftPick({ id, network, value, onChange, places, mine, canAdd = false, wide = false }) {
  const all = shiftsOf(network).filter((s) => mine.some((p) => p.id === s.at))
  const [own, setOwn] = useState(false)
  const [adding, setAdding] = useState(false)
  const fields = useRef(null)
  const found = value.length === 1 ? all.find((t) => sameShift(t, value[0])) : null
  const picked = own || !found ? 'own' : found.id
  const many = new Set(all.map((t) => t.at)).size > 1
  if (!all.length) return <ShiftsFields id={id} shifts={value} onChange={onChange} mine={mine} places={places} />
  const pick = (t) => {
    setOwn(!t)
    if (t) onChange([{ at: t.at, from: t.from, to: t.to }])
    // поля «Своїх годин» — нижче за край панелі: показати їх
    else requestAnimationFrame(() => fields.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }
  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="flex min-h-6 items-center text-sm font-medium">Зміна</span>
        <div role="radiogroup" aria-label="Зміна" onKeyDown={onRadioKeys} className={cn('grid grid-cols-2 gap-3', wide && 'sm:grid-cols-4')}>
          {[...all, null].map((t) => {
            const on = picked === (t?.id ?? 'own')
            return (
              <button key={t?.id ?? 'own'} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => pick(t)} className={cn(TILE, 'flex-col gap-1', tileOn(on))}>
                <span className="flex min-h-5 w-full min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{t?.name ?? 'Свої години'}</span>
                  {on && <Tick />}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{t ? timesOf(t) : 'Вказати час'}</span>
                {many && t && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{places.get(t.at)?.name}</span>}
              </button>
            )
          })}
        </div>
        {canAdd && (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Нова зміна
            </Button>
          </div>
        )}
      </div>
      {picked === 'own' && (
        <div ref={fields} className="flex flex-col gap-6">
          <ShiftsFields id={id} shifts={value} onChange={onChange} mine={mine} places={places} />
        </div>
      )}
      {adding && <ShiftDialog network={network} choices={mine} at={value[0]?.at} onClose={() => setAdding(false)} onAdded={pick} />}
    </>
  )
}

/* ───────────── поля зміни ───────────── */

function ShiftFields({ value, onChange, choices = [], errorOnName }) {
  const set = (patch) => onChange({ ...value, ...patch })
  return (
    <>
      <FieldRow id="shift-name" label="Назва" error={errorOnName}>
        {(props) => <Input {...props} value={value.name} maxLength={MAX_NAME} placeholder="Перша" autoComplete="off" onChange={(e) => set({ name: e.target.value })} />}
      </FieldRow>
      {choices.length > 1 && (
        <SettingRow
          label="Магазин чи склад"
          control={
            <Select value={value.at} onValueChange={(at) => set({ at })}>
              <SelectTrigger className="w-full" aria-label="Магазин чи склад">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      )}
      <div className="flex flex-col gap-2">
        <span className="flex min-h-6 items-center text-sm font-medium">Години</span>
        <div className="flex items-center gap-3">
          <TimeField id="shift-from" value={value.from} onChange={(from) => from && set({ from })} label="З" className="min-w-0 flex-1" />
          <span className="text-muted-foreground" aria-hidden="true">
            –
          </span>
          <TimeField id="shift-to" value={value.to} onChange={(to) => to && set({ to })} label="До" className="min-w-0 flex-1" />
        </div>
      </div>
    </>
  )
}

const wrongShift = (v) => (v.from === v.to ? 'Початок і кінець зміни однакові' : null)

/** Нова зміна. choices — точки на вибір (одна — не питаємо). */
export function ShiftDialog({ network, choices, at, onClose, onAdded }) {
  const formId = useId()
  const [value, setValue] = useState({ name: '', at: choices.some((p) => p.id === at) ? at : (choices[0]?.id ?? ''), from: '09:00', to: '15:00' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    // вікно — всередині вікна «Графік роботи»: Enter не має зачепити й його
    event.stopPropagation()
    if (!value.name.trim()) return setError({ name: 'Вкажіть назву' })
    const wrong = wrongShift(value)
    if (wrong) return setError({ text: wrong })
    setBusy(true)
    try {
      const saved = await saveShift(network.id, value)
      onAdded?.(saved)
      onClose()
    } catch (err) {
      setError({ text: err?.message || 'Не вдалося зберегти' })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader closeDisabled={busy}>
          <DialogTitle>Нова зміна</DialogTitle>
          <DialogDescription>{choices.length > 1 ? 'Її можна вибрати в графіку кожного, хто там працює' : choices[0]?.name}</DialogDescription>
        </DialogHeader>
        <FormBox as="form" id={formId} noValidate onSubmit={submit}>
          <ShiftFields
            value={value}
            onChange={(next) => {
              setError(null)
              setValue(next)
            }}
            choices={choices}
            errorOnName={error?.name}
          />
        </FormBox>
        {/* нижня панель — поза формою (DialogFooter), тож кнопка знає її за id */}
        <DialogFooter>
          {error?.text && (
            <p role="alert" className="mr-auto text-sm text-destructive max-sm:basis-full">
              {error.text}
            </p>
          )}
          <Button type="submit" form={formId} disabled={busy}>
            Додати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ───────────── вкладка «Зміни» ───────────── */

export function AddShiftButton({ network, places }) {
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Button type="button" onClick={() => setAdding(true)}>
        <Plus aria-hidden="true" />
        Додати зміну
      </Button>
      {adding && <ShiftDialog network={network} choices={[...places.values()]} onClose={() => setAdding(false)} onAdded={(s) => navigate(schedulePath(network.id, 'shifts', s.id))} />}
    </>
  )
}

/** Зміни всіх точок: назва точки (коли їх кілька) → рядки «колір · назва · години · хто працює · ›». */
export function ShiftsList({ network, places }) {
  const all = shiftsOf(network)
  if (!all.length)
    return (
      <EmptyState icon={CalendarClock} title="Змін ще немає">
        Додайте, наприклад, «Першу» 09:00–15:00 — і вибирайте її в графіку кожного, хто працює в цьому магазині.
      </EmptyState>
    )
  const shown = [...places.values()].filter((p) => all.some((s) => s.at === p.id))
  return (
    <div className="flex flex-col gap-6">
      {shown.map((p) => (
        <section key={p.id} aria-label={p.name} className="flex flex-col gap-3">
          {places.size > 1 && <h2 className="text-lg leading-6 font-semibold [overflow-wrap:anywhere]">{p.name}</h2>}
          <SummaryList label={p.name}>
            {all
              .filter((s) => s.at === p.id)
              .map((s) => (
                <SummaryRow
                  key={s.id}
                  media={
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      <Dot place={places.get(s.at)} />
                    </span>
                  }
                  title={s.name}
                  status={[timesOf(s), inShift(network, s).map(nameOf).join(', ') || 'ще ні в кого'].join(' · ')}
                  to={schedulePath(network.id, 'shifts', s.id)}
                />
              ))}
          </SummaryList>
        </section>
      ))}
    </div>
  )
}

/* ───────────── сторінка зміни ───────────── */

/** Чиї зміни накладуться, якщо так змінити постійні графіки: імена або ''. */
const clashes = (people, plansOf) =>
  people
    .filter((p) => (plansOf(p) ?? []).some((plan) => (plan.to == null || plan.to >= tomorrow()) && plan.days.some(overlaps)))
    .map(nameOf)
    .join(', ')

/** «⋯» біля назви зміни: видалити. */
export function ShiftMenu({ network, shift }) {
  const navigate = useNavigate()
  const [removing, setRemoving] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label="Ще дії">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-52">
          <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            Видалити зміну…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDeleteButton
        open={removing}
        onOpenChange={setRemoving}
        label="Видалити зміну…"
        title={`Видалити зміну «${shift.name}»?`}
        description="Її більше не можна буде вибрати. Графіки людей не зміняться."
        onDelete={() => removeShift(network.id, shift.id)}
        onDeleted={() => navigate(schedulePath(network.id, 'shifts'), { replace: true })}
      />
    </>
  )
}

/** Назва й години; нижче — хто працює. ruleText(userId) — графік людини одним реченням. */
export function ShiftForm({ network, shift, ruleText }) {
  const [value, setValue] = useState(shift)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const workers = inShift(network, shift)
  const moved = !sameShift(value, shift)
  const save = async (event) => {
    event.preventDefault()
    if (!value.name.trim()) return setError({ name: 'Вкажіть назву' })
    const wrong = wrongShift(value)
    if (wrong) return setError({ text: wrong })
    const retime = (shifts) => shifts.map((s) => (sameShift(s, shift) ? { ...s, from: value.from, to: value.to } : s))
    const names = moved && clashes(workers, (p) => replaceShifts(network.staffAccess?.[p.id], tomorrow(), retime).plans)
    if (names) return setError({ text: `Зміни накладуться — ${names}. Спершу змініть графік` })
    setBusy(true)
    try {
      await saveShift(network.id, value)
      setError(null)
    } catch (err) {
      setError({ text: err?.message || 'Не вдалося зберегти' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <FormBox as="form" noValidate onSubmit={save}>
        <ShiftFields
          value={value}
          onChange={(next) => {
            setError(null)
            setValue(next)
          }}
          errorOnName={error?.name}
        />
        {workers.length > 0 && <p className="-mt-4 text-xs text-muted-foreground">Нові години діятимуть із завтра в усіх, хто працює в цю зміну. Їм прийде сповіщення.</p>}
        {error?.text && (
          <p role="alert" className="text-sm text-destructive">
            {error.text}
          </p>
        )}
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || (!moved && value.name.trim() === shift.name)}>
            Зберегти
          </Button>
        </div>
      </FormBox>
      <section aria-label="Хто працює в цю зміну" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg leading-6 font-semibold">Хто працює в цю зміну</h2>
          <Button type="button" variant="secondary" className="ml-auto" onClick={() => setAdding(true)}>
            <UserPlus aria-hidden="true" />
            Додати людей
          </Button>
        </div>
        {workers.length ? (
          <SummaryList label="Хто працює в цю зміну">
            {workers.map((p) => (
              <SummaryRow key={p.id} media={<UserAvatar user={p} className="size-10" fallbackClassName="text-sm" />} title={nameOf(p)} status={ruleText(p.id)} to={schedulePath(network.id, 'people', p.id)} />
            ))}
          </SummaryList>
        ) : (
          <EmptyState icon={Users} title="Ще ніхто">
            Додайте людей тут або виберіть цю зміну в їхньому графіку.
          </EmptyState>
        )}
      </section>
      {adding && <PeopleDialog network={network} shift={shift} ruleText={ruleText} onClose={() => setAdding(false)} />}
    </>
  )
}

/** Вибрати людей для зміни: ті, хто має доступ до точки й ще не в ній. */
function PeopleDialog({ network, shift, ruleText, onClose }) {
  const busyWith = new Set(inShift(network, shift).map((p) => p.id))
  const people = peopleOf(network).filter((p) => p.id !== network.ownerId && !busyWith.has(p.id) && workPlacesOf(network, p.id).includes(shift.at))
  const [chosen, setChosen] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const names = clashes(
      people.filter((p) => chosen.includes(p.id)),
      (p) => plansWithShift(network, p.id, workPlacesOf(network, p.id), shift, tomorrow())
    )
    if (names) return setError(`Зміни накладуться — ${names}. Змініть графік людини окремо`)
    setBusy(true)
    try {
      await assignShift(network.id, shift, chosen)
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader closeDisabled={busy}>
          <DialogTitle>Додати людей</DialogTitle>
          <DialogDescription>{`${shift.name}, ${timesOf(shift)}`}</DialogDescription>
        </DialogHeader>
        {people.length ? (
          <div role="group" aria-label="Працівники" className="flex flex-col gap-3">
            {people.map((p) => (
              <PersonTile
                key={p.id}
                user={p}
                hint={ruleText(p.id)}
                on={chosen.includes(p.id)}
                onChange={(on) => {
                  setError('')
                  setChosen(on ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))
                }}
              />
            ))}
          </div>
        ) : (
          <EmptyState icon={Users} title="Додавати нікого">
            Усі, хто має доступ до цієї точки, вже працюють у цю зміну.
          </EmptyState>
        )}
        {people.length > 0 && (
          <DialogFooter>
            <div className="mr-auto flex min-w-0 flex-col gap-1 text-xs max-sm:basis-full sm:flex-1">
              <span className="text-muted-foreground">Робочі дні не зміняться, лише години. Діє із завтра.</span>
              {error && (
                <span role="alert" className="text-sm text-destructive">
                  {error}
                </span>
              )}
            </div>
            <Button type="button" disabled={busy || !chosen.length} onClick={save}>
              Додати
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Людина плиткою з позначкою — можна кількох (зміна, підміна). */
export function PersonTile({ user, hint, on, onChange }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={() => onChange(!on)} className={cn(TILE, 'items-center gap-3', tileOn(on))}>
      <UserAvatar user={user} className="size-10" fallbackClassName="text-sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium break-words">{user.name ?? nameOf(user)}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      {on && <Tick />}
    </button>
  )
}
