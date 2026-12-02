/**
 * Термінали ЦЬОГО комп’ютера (рішення власника 2026-12-02): термінал під’єднують до комп’ютера («Цей пристрій» →
 * «Термінали»), а котрим платити — вибирають на самій касі (кнопка з карткою вгорі кошика, components/store/shift-bar.jsx).
 * Лише програма для Windows; список і вибір лежать на цьому комп’ютері й не синхронізуються:
 *   ebox.terminals.device — [{ id, connection: 'network' | 'usb', host?, port, checkedAt? }];
 *   ebox.terminals.choice — { [registrarId]: { networkId, terminalId | null } } — null: «Без термінала».
 * Один термінал можна вибрати на кількох касах (одна каса — один ФОП, а термінал на прилавку один).
 *
 * Вибраний термінал записується й у касу (registrar.terminal, lib/prro.js) — за ним телефони й сервер знають, що в каси є
 * термінал і через який комп’ютер платити (lib/terminal-remote.js, server/terminals.js). Запис — за можливості: касир без
 * правила «Каса» вибирає для себе, а каса в мережі лишається як була.
 *
 * Перенесення (один раз на комп’ютері): термінали, які раніше налаштовували в касах, переходять до цього комп’ютера, лише
 * якщо відповідають саме звідси, — і одразу вибираються для своїх кас.
 */
import { getNetworksSnapshot, subscribe as subscribeNetworks } from '@/lib/networks'
import { isLocalRegistrar, setRegistrarTerminal } from '@/lib/prro'
import { pingTerminal, terminalsHere } from '@/lib/terminal'

const LIST_KEY = 'ebox.terminals.device'
const CHOICE_KEY = 'ebox.terminals.choice'
const MOVED_KEY = 'ebox.terminals.moved'

const read = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    return value ?? fallback
  } catch {
    return fallback
  }
}
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    throw new Error('Не вдалося зберегти на цьому комп’ютері. Перевірте вільне місце на диску.')
  }
}

const listeners = new Set()
let snapshot = null
const emit = () => {
  snapshot = null
  listeners.forEach((l) => l())
}
/** { list, choice } — для useSyncExternalStore. */
export function getDeviceTerminalsSnapshot() {
  if (!snapshot) {
    const list = read(LIST_KEY, [])
    const choice = read(CHOICE_KEY, {})
    snapshot = { list: Array.isArray(list) ? list : [], choice: choice && typeof choice === 'object' ? choice : {} }
  }
  return snapshot
}
export function subscribeDeviceTerminals(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === LIST_KEY || event.key === CHOICE_KEY || event.key === null) emit()
  })
}

/** Та сама адреса — той самий термінал. */
export const sameTerminal = (a, b) =>
  Boolean(a && b) && a.connection === b.connection && (a.connection === 'usb' || (a.host === b.host && Number(a.port) === Number(b.port)))

const config = (t) => {
  const { id: _id, ...rest } = t
  return rest
}

/** Записати в касу (для телефонів і сервера) — за можливості. */
function syncRegistrar(networkId, registrarId, terminal) {
  // «Каса без ПРРО» (магазин без кас ДПС) — у мережі її немає, записувати нікуди
  if (!networkId || isLocalRegistrar(registrarId)) return
  setRegistrarTerminal(networkId, registrarId, terminal ? config(terminal) : null, { shared: true }).catch(() => {})
}

/** Додати / змінити термінал цього комп’ютера → його id. */
export function saveDeviceTerminal(terminal, id = null) {
  // термінал під’єднують лише в установленій програмі для Windows (рішення власника 2026-12-02)
  if (!terminalsHere()) throw new Error('Термінал під’єднують лише в програмі EBox для Windows.')
  const { list, choice } = getDeviceTerminalsSnapshot()
  const twin = list.find((t) => t.id !== id && sameTerminal(t, terminal))
  if (twin) throw new Error('Цей термінал уже додано на цьому комп’ютері.')
  const nextId = id ?? crypto.randomUUID()
  const saved = { ...terminal, id: nextId }
  write(LIST_KEY, id ? list.map((t) => (t.id === id ? saved : t)) : [...list, saved])
  emit()
  // змінили адресу — каси, де він вибраний, теж
  if (id) for (const [registrarId, c] of Object.entries(choice)) if (c?.terminalId === id) syncRegistrar(c.networkId, registrarId, saved)
  return nextId
}

/** Прибрати термінал з цього комп’ютера: каси, де його вибрано, — «Без термінала». */
export function removeDeviceTerminal(id) {
  const { list, choice } = getDeviceTerminalsSnapshot()
  const next = { ...choice }
  for (const [registrarId, c] of Object.entries(choice)) {
    if (c?.terminalId !== id) continue
    next[registrarId] = { networkId: c.networkId, terminalId: null }
    syncRegistrar(c.networkId, registrarId, null)
  }
  write(CHOICE_KEY, next)
  write(LIST_KEY, list.filter((t) => t.id !== id))
  emit()
}

/** Вибір на касі: terminalId або null («Без термінала»). */
export function chooseTerminal(networkId, registrarId, terminalId) {
  const { list, choice } = getDeviceTerminalsSnapshot()
  write(CHOICE_KEY, { ...choice, [registrarId]: { networkId, terminalId } })
  emit()
  syncRegistrar(networkId, registrarId, list.find((t) => t.id === terminalId) ?? null)
}

/** Що вибрано на цьому комп’ютері для каси: { terminal, chosen } (chosen — вибрали самі; ні — підставлено). */
export function deviceTerminalChoice(network, registrarId) {
  if (!terminalsHere() || !registrarId) return { terminal: null, chosen: false }
  const { list, choice } = getDeviceTerminalsSnapshot()
  const c = choice[registrarId]
  if (c) return { terminal: list.find((t) => t.id === c.terminalId) ?? null, chosen: true }
  // ще не вибирали: термінал каси (з мережі), якщо він є на цьому комп’ютері, або єдиний термінал комп’ютера
  const registrar = (network?.prro?.units ?? []).flatMap((u) => u.registrars ?? []).find((r) => r.id === registrarId)
  const own = registrar?.terminal ? list.find((t) => sameTerminal(t, registrar.terminal)) : null
  return { terminal: own ?? (list.length === 1 ? list[0] : null), chosen: false }
}

/** Термінал для оплати на цій касі тут (програма для Windows) або null. */
export const deviceTerminalFor = (network, registrarId) => deviceTerminalChoice(network, registrarId).terminal

/** Каси, де на цьому комп’ютері вибрано термінал: Set(registrarId) — вільну таку касу каса бере першою (lib/cash.js). */
export function registrarsWithTerminalHere() {
  if (!terminalsHere()) return new Set()
  const { list, choice } = getDeviceTerminalsSnapshot()
  const ids = new Set(list.map((t) => t.id))
  return new Set(Object.entries(choice).filter(([, c]) => c?.terminalId && ids.has(c.terminalId)).map(([id]) => id))
}

/** Де вибрано термінал: [{ networkId, registrarId }] (вкладка «Термінали» — «каса «…»»). */
export function registrarsOfTerminal(id) {
  const { choice } = getDeviceTerminalsSnapshot()
  return Object.entries(choice)
    .filter(([, c]) => c?.terminalId === id)
    .map(([registrarId, c]) => ({ networkId: c.networkId, registrarId }))
}

/* ---------- перенесення терміналів, налаштованих у касах ---------- */

let moving = false
async function moveOld(networks) {
  if (moving || read(MOVED_KEY, false)) return
  moving = true
  try {
    const regs = networks.flatMap((n) =>
      (n.prro?.units ?? []).flatMap((u) => (u.registrars ?? []).filter((r) => r.terminal && !r.closed).map((r) => ({ networkId: n.id, registrar: r })))
    )
    const answers = new Map() // адреса → відповідає звідси?
    for (const { networkId, registrar } of regs) {
      const t = registrar.terminal
      const key = t.connection === 'usb' ? 'usb' : `${t.host}:${t.port}`
      if (!answers.has(key)) {
        answers.set(
          key,
          await pingTerminal(t, { waitMs: 4000 }).then(
            () => true,
            (err) => Boolean(err?.busy) // зайнятий оплатою — значить, відповідає
          )
        )
      }
      if (!answers.get(key)) continue
      const { list, choice } = getDeviceTerminalsSnapshot()
      const have = list.find((x) => sameTerminal(x, t))
      const id = have?.id ?? saveDeviceTerminal({ ...t })
      if (!choice[registrar.id]) {
        write(CHOICE_KEY, { ...getDeviceTerminalsSnapshot().choice, [registrar.id]: { networkId, terminalId: id } })
        emit()
      }
    }
    write(MOVED_KEY, true)
  } catch {
    // не вийшло (немає місця, програма без моста) — спробуємо під час наступного запуску
  } finally {
    moving = false
  }
}

let started = false
/** Запустити (boot.jsx): лише програма для Windows; переносить старі термінали кас, щойно є дані мереж. */
export function startDeviceTerminals() {
  if (started || !terminalsHere() || typeof window === 'undefined' || !window.ebox?.terminal) return
  started = true
  const tryMove = () => {
    if (read(MOVED_KEY, false)) return
    const networks = getNetworksSnapshot()
    if (networks.length) moveOld(networks)
  }
  subscribeNetworks(tryMove)
  tryMove()
}
