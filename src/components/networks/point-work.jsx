import { useEffect, useState } from 'react'

import { useShifts } from '@/hooks/use-shifts'
import { fetchWorkingNow, registrarsOf } from '@/lib/workplace'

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
