import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { PhoneSheet } from '@/components/app/phone-sheet'
import { ChoiceCards } from '@/components/choice-cards'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useSidebar } from '@/components/ui/sidebar'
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
 * «Каса» в меню — і вибір каси, коли в магазині їх кілька (власник 2026-12-16: «на кнопке касса тоже при нажатие тоже будет
 * выбор»): пункт меню несе state.askTill (lib/menu.js), як і вибір магазину в меню мережі. asks — початок роботи: там уже питає
 * TillPicker; ready — відкрито касу робочого місця (інакше спершу магазин, питання чекає). → [відкрито, setOpen]
 */
export function useTillClick(network, storeId, { asks, ready }) {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const clicked = Boolean(location.state?.askTill)
  const several = Boolean(network) && kasyOf(network, storeId).length > 1
  useEffect(() => {
    if (!clicked || !ready) return
    setOpen(several && !asks)
    // натиснули раз — питаємо раз: оновлення сторінки й «Назад» вікна не відкривають
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })
  }, [clicked, ready, several, asks, navigate, location.pathname, location.search])
  // вікно було відкрите, а робота почалась наново (новий день, зміну закрили) — питає вже сторінка, вдруге не питаємо
  useEffect(() => {
    if (asks) setOpen(false)
  }, [asks])
  return [open, setOpen]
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

/** Сторінка «Каса» на початку роботи: каси магазину картками, як «Де ви сьогодні працюєте?» → «Почати роботу». */
export function TillPicker({ network, storeId }) {
  const { currentUser } = useAuth()
  const tills = useTills(network, storeId)
  const id = useId()
  useEffect(() => {
    document.title = 'Каса — EBox'
  }, [])
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 py-8">
      <div className="flex flex-col items-center gap-1 pb-3 text-center">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">На якій касі працюєте?</h1>
        <p className="text-sm text-muted-foreground">
          {currentUser ? `${formatShortName(currentUser)} · ` : ''}
          {dayFormat.format(new Date())}
        </p>
      </div>
      <TillCards tills={tills} value={tills.chosen?.id ?? null} onChange={tills.setPicked} describedBy={tills.lock ? id : undefined} />
      {tills.lock && (
        <p id={id} className="text-xs text-muted-foreground">
          {tills.lock}
        </p>
      )}
      <Button type="button" disabled={!tills.chosen} onClick={() => chooseTill(storeId, tills.chosen.id)}>
        Почати роботу
      </Button>
    </div>
  )
}

/**
 * Натиснули «Каса» в меню: ПК — вікно з «Перейти», телефон — шторка, де каса міняється одразу (власник 2026-12-16). Зміна на
 * попередній касі лишається відкритою.
 */
export function TillDialog({ open, onOpenChange, network, storeId }) {
  const { isMobile } = useSidebar()
  const close = () => onOpenChange(false)
  if (isMobile)
    return (
      <PhoneSheet open={open} onOpenChange={onOpenChange} title="На якій касі працюєте?" description="Каси цього магазину">
        <TillSheetBody network={network} storeId={storeId} onClose={close} />
      </PhoneSheet>
    )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>На якій касі працюєте?</DialogTitle>
        </DialogHeader>
        <TillDialogBody network={network} storeId={storeId} onClose={close} />
      </DialogContent>
    </Dialog>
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

function TillDialogBody({ network, storeId, onClose }) {
  const tills = useTills(network, storeId)
  const { chosen, lock } = tills
  const id = useId()
  // каса, з якої йдемо, — щоб вікно, поки закривається, не стрибало
  const [from] = useState(tills.current)
  const note = lock ?? (from && chosen?.id !== from.id && tills.shifts[from.id] ? `Зміна на касі «${from.name}» лишиться відкритою` : null)
  return (
    <>
      <TillCards tills={tills} value={chosen?.id ?? null} onChange={tills.setPicked} describedBy={lock ? id : undefined} />
      {/* порожній рядок лишається (читач екрана почує появу), а відступ за ним — ні */}
      <p id={id} role="status" className="text-xs text-muted-foreground empty:-mt-3">
        {note}
      </p>
      <DialogFooter>
        <Button
          type="button"
          disabled={!chosen}
          onClick={() => {
            chooseTill(storeId, chosen.id)
            onClose()
          }}
        >
          Перейти
        </Button>
      </DialogFooter>
    </>
  )
}
