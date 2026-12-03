import { useEffect, useState } from 'react'
import { Laptop, Monitor, Smartphone, Tablet, UsersRound } from 'lucide-react'

import { ListBox, NoteRow } from '@/components/list-box'
import { useShifts } from '@/hooks/use-shifts'
import { fetchWorkingNow, registrarsOf } from '@/lib/workplace'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const DEVICE_ICONS = { phone: Smartphone, mobile: Smartphone, tablet: Tablet, desktop: Laptop }

/**
 * Хто де працює сьогодні (відкрита зміна або робоче місце) — із сервера: одразу, раз на хвилину і коли повернулися до вікна
 * (немає зв’язку — порожньо). Повертає workersOf(storeId): [{ userId, name, device, startedAt, registrar }].
 */
export function useWorkers(network) {
  const networkId = network?.id
  const shifts = useShifts()
  const [people, setPeople] = useState([])
  useEffect(() => {
    if (!networkId) return undefined
    let alive = true
    const load = () =>
      !document.hidden &&
      fetchWorkingNow(networkId).then(
        (list) => alive && setPeople(list),
        () => {}
      )
    load()
    const timer = setInterval(load, 60_000)
    window.addEventListener('focus', load)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [networkId])
  return (storeId) =>
    people
      .filter((p) => p.storeId === storeId)
      .map((p) => {
        const shift = Object.values(shifts ?? {}).find((s) => s?.storeId === storeId && s.openedBy === p.userId)
        return { ...p, registrar: registrarsOf(network, storeId).find((r) => r.id === shift?.registrarId)?.name ?? '' }
      })
}

/** «Сьогодні працюють» магазину: людина, каса, з якого пристрою, з котрої. */
export function PointWorkers({ network, store }) {
  const workers = useWorkers(network)(store.id)
  if (!workers.length)
    return (
      <ListBox>
        <NoteRow icon={UsersRound}>Ще ніхто не почав роботу.</NoteRow>
      </ListBox>
    )
  return (
    <ListBox as="ul">
      {workers.map((w) => {
        const Icon = DEVICE_ICONS[w.device.type] ?? Monitor
        return (
          <li key={`${w.userId}:${w.device.name}:${w.startedAt}`} className="flex min-h-15 items-center gap-3 p-3">
            <Icon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm font-medium">{w.name}</span>
              <span className="text-xs text-muted-foreground">{[w.registrar, w.device.name].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">з {timeFormat.format(new Date(w.startedAt))}</span>
          </li>
        )
      })}
    </ListBox>
  )
}

