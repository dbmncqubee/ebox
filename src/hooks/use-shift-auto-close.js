import { useEffect } from 'react'
import { getCurrentUser } from '@/lib/auth'
import { getNetworksSnapshot } from '@/lib/networks'
import { autoCloseDeadline } from '@/lib/prro'
import { closeShift, getShiftsSnapshot } from '@/lib/shifts'

const CHECK_EVERY_MS = 30 * 1000

/**
 * Автозакриття змін: поки програма відкрита, раз на 30 секунд перевіряє зміни, відкриті
 * цим користувачем (закрити зміну може лише той, хто її відкрив — він підписує Z-звіт), і
 * закриває ті, де настав час із налаштування «Автозакриття зміни» мережі.
 */
export function useShiftAutoClose() {
  useEffect(() => {
    const closing = new Set()
    const check = () => {
      const userId = getCurrentUser()?.id
      if (!userId) return
      const now = new Date()
      const networks = getNetworksSnapshot()
      for (const shift of Object.values(getShiftsSnapshot())) {
        if (shift.openedBy !== userId || closing.has(shift.registrarId)) continue
        const network = networks.find((n) => n.id === shift.networkId)
        const deadline = autoCloseDeadline(network, shift.storeId, shift.openedAt)
        if (!deadline || now < deadline) continue
        closing.add(shift.registrarId)
        closeShift(shift.registrarId, { auto: true })
          .catch(() => {})
          .finally(() => closing.delete(shift.registrarId))
      }
    }
    check()
    const timer = setInterval(check, CHECK_EVERY_MS)
    return () => clearInterval(timer)
  }, [])
}
