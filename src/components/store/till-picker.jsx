import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'

import { PhoneSheet } from '@/components/app/phone-sheet'
import { ChoiceCards } from '@/components/choice-cards'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useCartDesks } from '@/hooks/use-cart'
import { useShifts } from '@/hooks/use-shifts'
import { deskIdsOf, getCartSnapshot } from '@/lib/carts'
import { pickRegistrar, useCashStatus } from '@/lib/cash'
import { kasyOf, noDpsParts } from '@/lib/kasy-core'
import { cardOfCart } from '@/lib/pay-attempts'
import { registrarsHere } from '@/lib/prro'
import { pendingPayment } from '@/lib/terminal-remote'
import { chooseTill, getTillChoiceSnapshot, subscribeTillChoice, tillDay } from '@/lib/till-choice'
import { formatShortName } from '@/lib/user-name'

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

/**
 * Каси цього магазину (магазин вибирають у меню мережі; власник 2026-12-16: «для выбора кассы только кассы без подписи точки»):
 * current — де зараз (нічого не вибрали — та, на якій тут працювали востаннє), lock — чому іншу не вибрати.
 */
function useTills(network, storeId) {
  const shifts = useShifts()
  const cash = useCashStatus(network.id, storeId, shifts)
  const registrars = registrarsHere(network, storeId, cash)
  const [picked, setPicked] = useState(null)
  const current = pickRegistrar(registrars, shifts)
  const lock = registrars.length > 1 && cardHeld(network, storeId) ? 'Спершу проведіть чек або поверніть гроші на картку — тоді можна змінити касу' : null
  const chosen = (!lock && registrars.find((r) => r.id === picked)) || current
  return { registrars, shifts, current, chosen, lock, setPicked }
}

/** Каси картками: назва і що з її зміною. instant — телефон: каса міняється одразу, натиснути можна й поточну. */
function TillCards({ tills, value, onChange, instant = false, describedBy }) {
  return (
    <ChoiceCards
      label="Каса"
      options={tills.registrars.map((r) => ({
        value: r.id,
        label: <span className="block break-words">{r.name}</span>,
        description: tillNote(r, tills.shifts),
        disabled: Boolean(tills.lock) && r.id !== tills.current?.id,
      }))}
      value={value}
      onChange={onChange}
      instant={instant}
      describedBy={describedBy}
    />
  )
}

/**
 * Вибір каси на всю сторінку, картками, як «Де ви сьогодні працюєте?»: початок роботи → «Почати роботу»; «Змінити касу» на ПК
 * (onDone) → «Перейти» (без «Скасувати»: поточна каса вже вибрана). Зміна на попередній касі лишається відкритою.
 */
export function TillPicker({ network, storeId, onDone }) {
  const { currentUser } = useAuth()
  const tills = useTills(network, storeId)
  const { chosen, current, lock } = tills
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
  const note = lock ?? (switching && current && chosen?.id !== current.id && tills.shifts[current.id] ? `Зміна на касі «${current.name}» лишиться відкритою` : null)
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 py-8">
      <div className="flex flex-col items-center gap-1 pb-3 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-2xl leading-tight font-semibold tracking-tight outline-none">На якій касі працюєте?</h1>
        <p className="text-sm text-muted-foreground">
          {currentUser ? `${formatShortName(currentUser)} · ` : ''}
          {dayFormat.format(new Date())}
        </p>
      </div>
      <TillCards tills={tills} value={chosen?.id ?? null} onChange={tills.setPicked} describedBy={lock ? id : undefined} />
      <Button
        type="button"
        disabled={!chosen}
        onClick={() => {
          chooseTill(storeId, chosen.id)
          onDone?.()
        }}
      >
        {switching ? 'Перейти' : 'Почати роботу'}
      </Button>
      {/* місце під рядок є завжди: картки й кнопки не стрибають, коли він з’являється */}
      <p id={id} role="status" className="min-h-4 text-center text-xs text-muted-foreground">
        {note}
      </p>
    </div>
  )
}

/** «Змінити касу» на телефоні й планшеті: шторка знизу, каса міняється одразу. */
export function TillSheet({ open, onOpenChange, network, storeId }) {
  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title="На якій касі працюєте?" description="Каси цього магазину">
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
        onChange={(id) => {
          chooseTill(storeId, id)
          onClose()
        }}
        instant
        describedBy={tills.lock ? id : undefined}
      />
      {tills.lock && (
        <p id={id} className="px-1 text-xs text-muted-foreground">
          {tills.lock}
        </p>
      )}
    </div>
  )
}
