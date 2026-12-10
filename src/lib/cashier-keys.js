/**
 * Ключ касира працівника (власник 2026-12-10; сервер — server/cashier-keys.js). Власник лише ПРОСИТЬ («Запросити ключ касира»
 * у «Працівниках»), касир завантажує сам: за посиланням із листа (без входу, pages/cashier-key-page.jsx) чи у своїх
 * «Налаштуваннях» → «Ключ касира» (поки запит чекає — червона крапка на «Налаштуваннях», навіть коли сповіщення сховали).
 */
import { useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { KepError, prepareKepKey } from '@/lib/kep'

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

const asKepError = (error) => (error instanceof KepError ? error : new KepError(error?.offline ? 'Немає інтернету — ключ додають, коли є зв’язок' : error?.message || 'Не вдалося зберегти ключ', { code: error?.code ?? 'SAVE_FAILED', field: error?.field }))

/* ---------- власник ---------- */

/** Ключі касирів і запити, що чекають: { people: [{ userId, taxId, owner, validTo, issuer }], requests: { [userId]: { createdAt, expiresAt } } }. */
export const loadCashierKeys = (networkId) => call(`/api/kep/people?networkId=${encodeURIComponent(networkId)}`)
export const requestCashierKey = (networkId, userId) => call('/api/kep/request', { networkId, userId })
export const cancelCashierKey = (networkId, userId) => call('/api/kep/request/cancel', { networkId, userId })
/** «Відкрити тут» — посилання на годину для цього пристрою → шлях сторінки. */
export async function cashierKeyHere(networkId, userId) {
  const { token } = await call('/api/kep/request/here', { networkId, userId })
  return `/cashier-key?token=${encodeURIComponent(token)}`
}
export const deleteCashierKey = (networkId, userId, taxId) => call('/api/kep/delete', { networkId, forUserId: userId, taxId })

/* ---------- касир: за посиланням (без входу) ---------- */

// токен — у тілі запиту, не в адресі (адреси пишуться в журнали серверів)
export const cashierKeyLinkInfo = (token) => apiFetch('/api/kep/link/info', { body: { token } })

export async function uploadByLink(token, form) {
  const body = await prepareKepKey(form)
  try {
    return await apiFetch('/api/kep/link', { body: { token, ...body } })
  } catch (error) {
    throw asKepError(error)
  }
}

/* ---------- касир: свої запити й ключ (вкладка «Ключ касира», крапка на «Налаштуваннях») ---------- */

let mine = { userId: null, requests: [], key: null, loaded: false }
const listeners = new Set()
let timer = null
let authOff = null
const emit = () => listeners.forEach((l) => l())

export async function refreshMyCashierKey() {
  const user = getCurrentUser()
  // у власника бізнесу запитів немає — ключ касира лише в акаунта працівника
  if (!user?.staffOf) {
    if (mine.userId !== (user?.id ?? null) || mine.requests.length || mine.key) {
      mine = { userId: user?.id ?? null, requests: [], key: null, loaded: true }
      emit()
    }
    return
  }
  try {
    const data = await call('/api/kep/mine')
    mine = { userId: user.id, requests: data.requests ?? [], key: data.key ?? null, loaded: true }
    emit()
  } catch {
    // немає зв’язку — лишаємо, що було
  }
}

function subscribe(listener) {
  listeners.add(listener)
  if (listeners.size === 1) {
    refreshMyCashierKey()
    timer = setInterval(refreshMyCashierKey, 60_000)
    window.addEventListener('focus', refreshMyCashierKey)
    authOff = subscribeAuth(() => refreshMyCashierKey())
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      clearInterval(timer)
      window.removeEventListener('focus', refreshMyCashierKey)
      authOff?.()
      authOff = null
    }
  }
}
const getMine = () => mine

/** { requests: [{ networkId, name, network, owner, createdAt, expiresAt }], key: { taxId, owner, validTo } | null, loaded }. */
export function useMyCashierKey() {
  const state = useSyncExternalStore(subscribe, getMine)
  const id = getCurrentUser()?.id ?? null
  return state.userId === id ? state : { requests: [], key: null, loaded: false }
}

export async function uploadMine(networkId, form) {
  const body = await prepareKepKey(form)
  try {
    const result = await call('/api/kep/mine', { networkId, ...body })
    await refreshMyCashierKey()
    return result
  } catch (error) {
    throw asKepError(error)
  }
}

/** «••••••4821» — РНОКПП не показуємо повністю. */
export const maskedTaxId = (taxId) => (taxId ? `••••••${String(taxId).slice(-4)}` : '')
