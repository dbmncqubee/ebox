/**
 * Живі цифри для головної (власник 2026-12-09: «бери правду чтобы была реал лайв») — GET /api/public/stats (server/public-stats.js):
 * { users, salesPerDay, shiftsPerDay, sales, shifts, days, since, at }. Оновлюються щохвилини, поки сторінку видно.
 */
import { useEffect, useState } from 'react'

import { apiFetch } from '@/lib/api'

const REFRESH_MS = 60_000

export function usePublicStats() {
  const [stats, setStats] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () => {
      if (document.visibilityState === 'hidden') return
      apiFetch('/api/public/stats')
        .then((s) => alive && s && typeof s.users === 'number' && setStats(s))
        .catch(() => {}) // немає зв’язку — лишаються останні цифри (або блок без цифр)
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    document.addEventListener('visibilitychange', load)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [])
  return stats
}

const nf = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 })
/** 1234.5 → «1 234,5»; середні менші за 10 — з однією цифрою після коми, більші — цілі. */
export const formatStat = (n) => nf.format(n >= 10 ? Math.round(n) : n)

/** «за 1 день» / «за 3 дні» / «за 30 днів». */
export function daysLabel(days) {
  const n = Math.abs(days) % 100
  const d = n % 10
  const word = n > 10 && n < 20 ? 'днів' : d === 1 ? 'день' : d >= 2 && d <= 4 ? 'дні' : 'днів'
  return `за ${days} ${word}`
}
