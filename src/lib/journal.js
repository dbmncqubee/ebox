/**
 * Журнал дій мережі (server/journal.js): записи складає сервер зі змін, які зберігає — хто, коли й що зробив.
 * Лише з інтернетом (журнал живе на сервері). Бачить власник і учасник із правилом мережі «Бачити журнал дій».
 *
 * Лічильник нових ВАЖЛИВИХ записів (не своїх) — на пункті «Журнал» у лівій панелі: що вже бачили —
 * localStorage 'ebox.journalSeen.<userId>' (id останнього запису); відкрили журнал — усе прочитано.
 */
import { useEffect, useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { canNetwork } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { onRemoteChange } from '@/lib/sync'

/** Види записів — «пігулки» над таблицею. */
export const JOURNAL_KINDS = [
  { value: '', label: 'Усе' },
  { value: 'important', label: 'Важливе' },
  { value: 'sale', label: 'Каса' },
  { value: 'prices', label: 'Ціни' },
  { value: 'products', label: 'Товари' },
  { value: 'stock', label: 'Облік' },
  { value: 'customers', label: 'Покупці' },
  { value: 'money', label: 'Гроші' },
  { value: 'settings', label: 'Налаштування' },
]

export const canSeeJournal = (network) => canNetwork(network, 'journal')

function call(path) {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null })
}

/**
 * Сторінка записів: { networkId?, storeId?, kind?, userId?, before? } → { entries, more }.
 * kind 'important' — лише важливі.
 */
export function fetchJournal({ networkId, storeId, kind, userId, before } = {}) {
  const q = new URLSearchParams()
  if (networkId) q.set('networkId', networkId)
  if (storeId) q.set('storeId', storeId)
  if (kind === 'important') q.set('important', '1')
  else if (kind) q.set('kind', kind)
  if (userId) q.set('userId', userId)
  if (before) q.set('before', String(before))
  return call(`/api/journal?${q}`)
}

/* ---------- нові важливі записи ---------- */

const seenKey = (userId) => `ebox.journalSeen.${userId}`

function readSeen(userId) {
  try {
    return Number(localStorage.getItem(seenKey(userId))) || 0
  } catch {
    return 0
  }
}

let state = { userId: null, count: 0, last: 0 }
const listeners = new Set()
const emit = (next) => {
  state = next
  listeners.forEach((l) => l())
}

async function refresh() {
  const user = getCurrentUser()
  if (!user) return
  try {
    const { count, last, latest } = await call(`/api/journal/unread?after=${readSeen(user.id)}`)
    // перший раз (ще нічого не бачили) — не лякати всією історією: нове — з цієї миті
    if (!readSeen(user.id) && last) {
      markJournalSeen(last)
      return
    }
    // з’явилось нове важливе (поки програма відкрита) — спливне повідомлення з переходом у журнал
    const grew = state.userId === user.id && count > state.count
    emit({ userId: user.id, count, last })
    if (grew && latest && !location.hash.startsWith('#/journal')) {
      showNotice({
        title: count > 1 ? `Нове в журналі: ${count}` : 'Нове в журналі',
        text: `${latest.userName}: ${latest.text}`,
        action: { label: 'Журнал', onClick: () => (location.hash = '#/journal') },
      })
    }
  } catch {
    // немає зв’язку — лишаємо, що було
  }
}

/** Відкрили журнал — усе прочитано. */
export function markJournalSeen(last = state.last) {
  const user = getCurrentUser()
  if (!user || !last) return
  try {
    localStorage.setItem(seenKey(user.id), String(Math.max(last, readSeen(user.id))))
  } catch {
    // без сховища лічильник просто не зменшиться
  }
  emit({ userId: user.id, count: 0, last })
}

let timer = null
let users = 0
let remoteOff = null

/**
 * Скільки нових важливих записів: одразу, коли сервер каже «є зміни» («живий» канал, lib/sync onRemoteChange), і запасним
 * опитом раз на хвилину; enabled — людина бачить журнал.
 */
export function useJournalUnread(enabled) {
  const snap = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
  useEffect(() => {
    if (!enabled) return undefined
    users++
    if (users === 1) {
      refresh()
      timer = setInterval(refresh, 60_000)
      remoteOff = onRemoteChange(refresh)
    }
    return () => {
      users--
      if (!users) {
        clearInterval(timer)
        remoteOff?.()
        remoteOff = null
      }
    }
  }, [enabled])
  const user = getCurrentUser()
  return enabled && snap.userId === user?.id ? snap.count : 0
}

/* ---------- значок дії (ліворуч від тексту запису) ---------- */

// за початком тексту запису (тексти складає server/journal.js) → значок lucide; перше збігле правило
const ACTIONS = [
  [/^Повернення/, 'Undo2'],
  [/^Чек/, 'BadgePercent'],
  [/^Знижка покупця/, 'BadgePercent'],
  [/^(Відкрив зміну|Зміну відкрито)/, 'LockOpen'],
  [/^(Закрив зміну|Зміну закрито)/, 'Lock'],
  [/^Службове внесення/, 'ArrowDownToLine'],
  [/^Службова видача/, 'ArrowUpFromLine'],
  [/^Провів прихід/, 'PackagePlus'],
  [/^Списав/, 'PackageMinus'],
  [/^Провів інвентаризацію/, 'ClipboardCheck'],
  [/^(Відправив|Прийняв|Попросив)/, 'Truck'],
  [/^Відхилив/, 'CircleX'],
  [/^(Оплатив постачальнику|Додав борг|Додав витрату|Змінив витрату)/, 'Wallet'],
  [/^(Замовив товар|Замовлення)/, 'Truck'],
  [/^Ціна/, 'Tag'],
  [/^Бонуси/, 'Gift'],
  [/^(Додав учасника|Новий покупець)/, 'UserPlus'],
  [/^Прибрав учасника/, 'UserMinus'],
  [/^Змінив правила/, 'ShieldCheck'],
  [/^Змінив налаштування/, 'Settings'],
  [/^(Додав|Створив)/, 'Plus'],
  [/^(Видалив|Прибрав)/, 'Trash2'],
  [/^(Змінив|Перейменував)/, 'Pencil'],
]

/**
 * Значок і колір дії запису: { icon: назва значка lucide, tone: 'warning' | 'success' | 'danger' | 'default' }.
 * Важливе — жовтим (замість окремого трикутника); створення — зеленим; видалення — червоним
 * (рішення власника 2026-11-23); налаштування, зміни й решта — сірим.
 */
const ADD_ICONS = new Set(['Plus', 'UserPlus', 'PackagePlus'])
const REMOVE_ICONS = new Set(['Trash2', 'UserMinus', 'CircleX'])

export function journalAction(entry) {
  const text = String(entry?.text ?? '')
  const icon = ACTIONS.find(([re]) => re.test(text))?.[1] ?? 'History'
  const tone = entry?.important ? 'warning' : ADD_ICONS.has(icon) ? 'success' : REMOVE_ICONS.has(icon) ? 'danger' : 'default'
  return { icon, tone }
}
