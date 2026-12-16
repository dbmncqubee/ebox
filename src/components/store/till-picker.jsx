import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, Loader2 } from 'lucide-react'

import { PhoneSheet } from '@/components/app/phone-sheet'
import { LOCK_TEXT, useStartWork } from '@/components/app/workplace'
import { ChoiceCards } from '@/components/choice-cards'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useCartDesks } from '@/hooks/use-cart'
import { useShifts } from '@/hooks/use-shifts'
import { deskIdsOf, getCartSnapshot } from '@/lib/carts'
import { pickRegistrar, useCashStatus } from '@/lib/cash'
import { kasaMode, kasaPrro, kasyOf, noDpsParts } from '@/lib/kasy-core'
import { cardOfCart } from '@/lib/pay-attempts'
import { registrarsHere } from '@/lib/prro'
import { salePath } from '@/lib/routes'
import { pendingPayment } from '@/lib/terminal-remote'
import { chooseTill, getTillChoiceSnapshot, subscribeTillChoice, tillDay } from '@/lib/till-choice'
import { formatShortName } from '@/lib/user-name'
import { tillsElsewhere, useWorkplace } from '@/lib/workplace'

const dayFormat = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })

/** Сьогоднішній день — і коли «Каса» лишилась відкритою на ніч. */
function useToday() {
  const [today, setToday] = useState(tillDay)
  useEffect(() => {
    const check = () => setToday(tillDay())
    const timer = setInterval(check, 60 * 1000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return today
}

/**
 * Чи питати «На якій касі працюєте?» на початку роботи (власник 2026-12-16: «выбор кассы только в самом начале когда смена
 * закрыта»): у магазині кілька кас, зміна вибраної закрита, і на цьому пристрої ще не вибирали, зміну щойно закрили або настав
 * новий день. Посеред роботи — з відкритою зміною чи товаром у кошику — сам не питає.
 */
export function useAsksTill(network, storeId) {
  const choice = useSyncExternalStore(subscribeTillChoice, getTillChoiceSnapshot, getTillChoiceSnapshot)[storeId]
  const shifts = useShifts()
  const today = useToday()
  const filled = useCartDesks(storeId).desks.some((d) => d.count > 0)
  const kasy = network ? kasyOf(network, storeId) : []
  const only = kasy.length === 1 ? kasy[0].id : null
  // єдину касу теж пам’ятаємо: додали другу — екран не вискочить посеред продажу
  useEffect(() => {
    if (only) chooseTill(storeId, only)
  }, [only, storeId, today])
  if (kasy.length < 2) return false
  const till = kasy.find((k) => k.id === choice?.id)
  if (!till) return true
  return !shifts[till.id] && (!choice.day || (choice.day < today && !filled))
}

/**
 * «Змінити касу» в меню зміни (store/shift-bar.jsx; власник 2026-12-16: «на пк … как полноценное окно», «на телефоне оставь как было
 * красивое окно с низу»): ПК — TillPicker на всю сторінку, телефон — TillSheet. Пішли будь-куди (і ще раз «Каса») — вибір закрито.
 * → [відкрито, setOpen]
 */
export function useTillSwitch() {
  const { key } = useLocation()
  const [at, setAt] = useState(null)
  const setOpen = useCallback((open) => setAt(open ? key : null), [key])
  return [at === key, setOpen]
}

/** Що з касою — рядком під назвою: чия зміна відкрита, чому продавати не можна. */
function tillNote(registrar, shifts) {
  const shift = shifts[registrar.id]
  if (shift) return `Зміна відкрита · ${shift.cashierName}`
  return (registrar.noDps && noDpsParts(registrar.noDps)?.title) || 'Зміну не відкрито'
}

/**
 * Банк уже списав гроші (чи ще не відповів), а чека немає — касу не міняють: чек і повернення на картку мають пройти на тій самій
 * касі й тому самому терміналі.
 */
const cardHeld = (network, storeId) =>
  deskIdsOf(storeId).some((desk) => cardOfCart(getCartSnapshot(storeId, desk).nonce)) || Boolean(pendingPayment({ networkId: network.id, storeId }))

/** Чому на касі іншого магазину продавати не можна (за налаштуваннями мережі; чи є ключ касира, знає лише сервер — скаже сама каса). */
function noDpsHere(network, kasa) {
  if (!kasaPrro(network, kasa)) return 'no-prro'
  if (!kasa.cashierId) return 'no-cashier'
  return kasaMode(network, kasa) === 'off' ? 'prro-off' : null
}

/**
 * Каси цього магазину (магазин вибирають у меню мережі; власник 2026-12-16: «для выбора кассы только кассы без подписи точки»):
 * current — де зараз (нічого не вибрали — та, на якій тут працювали востаннє), lock — чому іншу не вибрати.
 * Каса в магазині одна або жодна не підключена до ДПС — ще й каси інших магазинів, де людина продає, з назвою магазину: інакше
 * з такої каси не вийти (власник 2026-12-16). open(id, done) — перейти на касу, свого магазину чи іншого.
 */
function useTills(network, storeId) {
  const shifts = useShifts()
  const cash = useCashStatus(network.id, storeId, shifts)
  const registrars = registrarsHere(network, storeId, cash)
  const workplace = useWorkplace(network)
  const navigate = useNavigate()
  const [picked, setPicked] = useState(null)
  const current = pickRegistrar(registrars, shifts)
  const others = registrars.length < 2 || registrars.every((r) => r.noDps) ? tillsElsewhere(network, storeId).map((k) => ({ ...k, noDps: noDpsHere(network, k) })) : []
  // є каси інших магазинів — магазин підписано в кожної, інакше дві «Каса 1» не відрізнити
  const hereName = network.stores.find((s) => s.id === storeId)?.name
  const all = others.length ? [...registrars.map((r) => ({ ...r, storeName: hereName })), ...others] : registrars
  const held = all.length > 1 && cardHeld(network, storeId) ? 'Спершу проведіть чек або поверніть гроші на картку — тоді можна змінити касу' : null
  // своя зміна відкрита — з магазину не виходять (як у меню мережі), каси цього магазину вибрати можна
  const away = others.length > 0 && workplace.locked ? LOCK_TEXT[workplace.locked](workplace, 'касу') : null
  // без ДПС продавати не можна — таку касу не вибрати (причина під назвою); відкрита зміна на ній — можна, щоб закрити
  const locked = (r) => Boolean(held || (away && r.storeId !== storeId) || (r.noDps && !shifts[r.id])) && r.id !== current?.id
  const chosen = all.find((r) => r.id === picked && !locked(r)) ?? current
  const { start, busy, error } = useStartWork(network)
  const open = async (id, done) => {
    const till = all.find((r) => r.id === id)
    if (!till) return
    if (till.storeId !== storeId) {
      if (!(await start(till.storeId))) return
      chooseTill(till.storeId, till.id)
      navigate(salePath(network.id, till.storeId), { replace: true })
    } else chooseTill(storeId, till.id)
    done?.()
  }
  return { all, shifts, current, chosen, lock: held ?? away, locked, setPicked, open, busy, error }
}

/** Каси картками: назва (разом із касами інших магазинів — «Ринок · Каса 1») і що з її зміною. instant — телефон: каса міняється одразу, натиснути можна й поточну. */
function TillCards({ tills, value, onChange, instant = false, describedBy }) {
  return (
    <ChoiceCards
      label="Каса"
      options={tills.all.map((r) => ({
        value: r.id,
        label: <span className="block break-words">{r.storeName ? `${r.storeName} · ${r.name}` : r.name}</span>,
        description: tillNote(r, tills.shifts),
        disabled: tills.locked(r),
      }))}
      disabled={tills.busy}
      value={value}
      onChange={onChange}
      instant={instant}
      describedBy={describedBy}
    />
  )
}

/**
 * Вибір каси на всю сторінку, картками, як «Де ви сьогодні працюєте?»: початок роботи → «Почати роботу»; «Змінити касу» на ПК
 * (onDone) → «Перейти» і «Назад до каси» вгорі. Зміна на попередній касі лишається відкритою.
 */
export function TillPicker({ network, storeId, onDone }) {
  const { currentUser } = useAuth()
  const tills = useTills(network, storeId)
  const { chosen, lock } = tills
  const current = tills.all.find((r) => r.id === tills.current?.id) ?? null
  const others = Boolean(current?.storeName)
  const id = useId()
  const heading = useRef(null)
  const switching = Boolean(onDone)
  useEffect(() => {
    document.title = 'Каса — EBox'
  }, [])
  // меню зміни, з якого прийшли, вже немає — фокус на заголовок (без рамки: на картці вона виглядала другою обводкою)
  useEffect(() => {
    if (switching) heading.current?.focus()
  }, [switching])
  const note = lock ?? (switching && current && chosen?.id !== current.id && tills.shifts[current.id] ? `Зміна на касі «${others ? `${current.storeName} · ` : ''}${current.name}» лишиться відкритою` : null)
  return (
    <div className="relative flex w-full flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 py-8">
        <div className="flex flex-col items-center gap-1 pb-3 text-center">
          <h1 ref={heading} tabIndex={-1} className="text-2xl leading-tight font-semibold tracking-tight outline-none">На якій касі працюєте?</h1>
          <p className="text-sm text-muted-foreground">
            {currentUser ? `${formatShortName(currentUser)} · ` : ''}
            {dayFormat.format(new Date())}
          </p>
        </div>
        {switching && (
          <Button type="button" variant="secondary" className="absolute top-0 left-0" onClick={onDone}>
            <ArrowLeft aria-hidden="true" />
            Назад до каси
          </Button>
        )}
        <TillCards tills={tills} value={chosen?.id ?? null} onChange={tills.setPicked} describedBy={lock ? id : undefined} />
        <Button
          type="button"
          disabled={!chosen || tills.busy}
          onClick={() => tills.open(chosen.id, onDone)}
        >
          {tills.busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {switching ? 'Перейти' : 'Почати роботу'}
        </Button>
        {tills.error && (
          <p role="alert" className="text-sm text-destructive">
            {tills.error}
          </p>
        )}
        {/* місце під рядок є завжди: картки й кнопки не стрибають, коли він з’являється */}
        <p id={id} role="status" className="min-h-4 text-center text-xs text-muted-foreground">
          {note}
        </p>
      </div>
    </div>
  )
}

/** «Змінити касу» на телефоні й планшеті: шторка знизу, каса міняється одразу. */
export function TillSheet({ open, onOpenChange, network, storeId }) {
  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title="На якій касі працюєте?" description="Вибір каси">
      <TillSheetBody network={network} storeId={storeId} onClose={() => onOpenChange(false)} />
    </PhoneSheet>
  )
}

function TillSheetBody({ network, storeId, onClose }) {
  const tills = useTills(network, storeId)
  const id = useId()
  return (
    <div className="flex flex-col gap-3">
      <h2 aria-hidden="true" className="px-1 text-base font-semibold">
        На якій касі працюєте?
      </h2>
      <TillCards
        tills={tills}
        value={tills.current?.id ?? null}
        onChange={(id) => tills.open(id, onClose)}
        instant
        describedBy={tills.lock ? id : undefined}
      />
      {tills.error && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {tills.error}
        </p>
      )}
      {tills.lock && (
        <p id={id} className="px-1 text-xs text-muted-foreground">
          {tills.lock}
        </p>
      )}
    </div>
  )
}
