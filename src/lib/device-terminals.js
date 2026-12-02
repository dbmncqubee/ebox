/**
 * Термінали ЦЬОГО комп’ютера (рішення власника 2026-12-02): термінал під’єднують до комп’ютера («Цей пристрій» →
 * «Термінали»), а до каси прив’язують у налаштуваннях магазину («Магазини» → магазин → «Каса» → «Термінал») — на тому
 * комп’ютері, де він під’єднаний. На касі термінал не вибирають: кнопка з карткою лише показує його стан.
 * Лише програма для Windows; список лежить на цьому комп’ютері й не синхронізується:
 *   ebox.terminals.device — [{ id, name, connection: 'network' | 'usb', host?, port, checkedAt? }] (name — «Каса біля входу»;
 *   не ввели — «Термінал N»).
 * Прив’язка — у касі мережі (kasa.terminal, lib/kasy-core.js): { deviceId, deviceName, terminalId, name, connection, host?, port } —
 * за нею цей комп’ютер платить сам, а телефони й сервер знають, через який комп’ютер платити (lib/terminal-remote.js,
 * server/terminals.js). Один термінал можна прив’язати до кількох кас (термінал на прилавку один, а кас — кілька).
 *
 * Перенесення (один раз на комп’ютері): термінали, які раніше налаштовували в касах ДПС, переходять до цього комп’ютера, лише
 * якщо відповідають саме звідси; вибір термінала на касі (ebox.terminals.choice) стає прив’язкою каси — якщо прав вистачає.
 */
import { thisDevice } from '@/lib/auth'
import { allKasy } from '@/lib/kasy-core'
import { getNetworksSnapshot, subscribe as subscribeNetworks } from '@/lib/networks'
import { patchKasa } from '@/lib/prro'
import { pingTerminal, terminalsHere } from '@/lib/terminal'

const LIST_KEY = 'ebox.terminals.device'
const CHOICE_KEY = 'ebox.terminals.choice' // старий вибір на касі — лише для перенесення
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
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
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
/** Перша вільна назва «Термінал N» (рішення власника 2026-12-02: у термінала своя назва; не ввели — «Термінал 1», «Термінал 2»…). */
function freeName(list) {
  const used = new Set(list.map((t) => String(t.name ?? '').trim()))
  let n = 1
  while (used.has(`Термінал ${n}`)) n += 1
  return `Термінал ${n}`
}

/** Термінали без назви (додані до 2026-12-03) отримують «Термінал N» — один раз, і назва запам’ятовується. */
function withNames(list) {
  if (list.every((t) => String(t.name ?? '').trim())) return list
  const out = []
  for (const t of list) out.push(String(t.name ?? '').trim() ? t : { ...t, name: freeName([...list, ...out]) })
  try {
    write(LIST_KEY, out)
  } catch {
    // немає місця — назви покажемо й так, запишемо наступного разу
  }
  return out
}

/** { list } — для useSyncExternalStore. */
export function getDeviceTerminalsSnapshot() {
  if (!snapshot) {
    const list = read(LIST_KEY, [])
    snapshot = { list: Array.isArray(list) ? withNames(list.filter((t) => t && typeof t === 'object')) : [] }
  }
  return snapshot
}
export function subscribeDeviceTerminals(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === LIST_KEY || event.key === null) emit()
  })
}

/** Та сама адреса — той самий термінал. */
export const sameTerminal = (a, b) =>
  Boolean(a && b) && a.connection === b.connection && (a.connection === 'usb' || (a.host === b.host && Number(a.port) === Number(b.port)))

/** Прив’язка каси до термінала цього комп’ютера (те, що лежить у мережі). */
function bindingOf(terminal) {
  const device = thisDevice()
  return {
    deviceId: device.id,
    deviceName: device.name,
    terminalId: terminal.id,
    name: terminal.name,
    connection: terminal.connection,
    ...(terminal.connection === 'network' ? { host: terminal.host } : {}),
    port: terminal.port,
  }
}

/** Термінал каси під’єднаний саме до цього комп’ютера. */
export const isTerminalHere = (binding) => Boolean(binding?.deviceId) && binding.deviceId === thisDevice().id

/** Термінал цього комп’ютера для прив’язки каси (за id, інакше за адресою) або null. */
function localOf(binding) {
  if (!terminalsHere() || !isTerminalHere(binding)) return null
  const { list } = getDeviceTerminalsSnapshot()
  return list.find((t) => t.id === binding.terminalId) ?? list.find((t) => sameTerminal(t, binding)) ?? null
}

/** Каси всіх мереж, прив’язані до термінала id цього комп’ютера: [{ network, store, kasa }]. */
export function kasyOfTerminal(id, networks = getNetworksSnapshot()) {
  const out = []
  for (const network of networks) {
    for (const kasa of allKasy(network)) {
      if (localOf(kasa.terminal)?.id !== id) continue
      out.push({ network, store: (network.stores ?? []).find((s) => s.id === kasa.storeId), kasa })
    }
  }
  return out
}

/** Прив’язати до каси термінал цього комп’ютера (terminalId) або відв’язати (null). Правило мережі «Каси». */
export function bindKasaTerminal(networkId, storeId, kasaId, terminalId) {
  const terminal = terminalId ? getDeviceTerminalsSnapshot().list.find((t) => t.id === terminalId) : null
  if (terminalId && !terminal) return Promise.reject(new Error('Цього термінала вже немає на комп’ютері.'))
  return patchKasa(networkId, storeId, kasaId, { terminal: terminal ? bindingOf(terminal) : null })
}

/** Оновити прив’язані каси (змінили адресу чи прибрали термінал) — за можливості: без прав каса лишається як була. */
function syncKasy(id, terminal) {
  for (const { network, kasa } of kasyOfTerminal(id)) {
    patchKasa(network.id, kasa.storeId, kasa.id, { terminal: terminal ? bindingOf(terminal) : null }).catch(() => {})
  }
}

/** Додати / змінити термінал цього комп’ютера → його id. */
export function saveDeviceTerminal(terminal, id = null) {
  // термінал під’єднують лише в установленій програмі для Windows (рішення власника 2026-12-02)
  if (!terminalsHere()) throw new Error('Термінал під’єднують лише в програмі EBox для Windows.')
  const { list } = getDeviceTerminalsSnapshot()
  const twin = list.find((t) => t.id !== id && sameTerminal(t, terminal))
  if (twin) throw new Error('Цей термінал уже додано на цьому комп’ютері.')
  const nextId = id ?? crypto.randomUUID()
  const name = String(terminal.name ?? '').trim().slice(0, 60) || freeName(list.filter((t) => t.id !== id))
  const saved = { ...terminal, name, id: nextId }
  if (id) syncKasy(id, saved) // спершу — поки старий запис ще знаходить свої каси
  write(LIST_KEY, id ? list.map((t) => (t.id === id ? saved : t)) : [...list, saved])
  emit()
  return nextId
}

/** Прибрати термінал з цього комп’ютера: каси, до яких його прив’язано, — без термінала. */
export function removeDeviceTerminal(id) {
  syncKasy(id, null)
  write(LIST_KEY, getDeviceTerminalsSnapshot().list.filter((t) => t.id !== id))
  emit()
}

/** Термінал каси для оплати тут (програма для Windows, термінал під’єднаний до цього комп’ютера) або null. */
export function deviceTerminalFor(network, kasaId) {
  if (!terminalsHere() || !kasaId) return null
  return localOf(allKasy(network).find((k) => k.id === kasaId)?.terminal)
}

/** Термінал цього комп’ютера, прив’язаний до каси kasa (з kasyOf / registrarsHere), або null — таку касу каса бере першою (lib/cash.js). */
export const kasaTerminalHere = (kasa) => localOf(kasa?.terminal)

/* ---------- перенесення ---------- */

let moving = false
async function moveOld(networks) {
  if (moving) return
  moving = true
  try {
    // 1) термінали кас ДПС (старі налаштування) — до цього комп’ютера, якщо відповідають звідси
    if (!read(MOVED_KEY, false)) {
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
        const have = getDeviceTerminalsSnapshot().list.find((x) => sameTerminal(x, t))
        const id = have?.id ?? saveDeviceTerminal({ connection: t.connection, ...(t.host ? { host: t.host } : {}), port: t.port })
        const choice = read(CHOICE_KEY, {})
        if (!choice[registrar.id]) write(CHOICE_KEY, { ...choice, [registrar.id]: { networkId, terminalId: id } })
      }
      write(MOVED_KEY, true)
    }
    // 2) вибір на касі → прив’язка каси (каси, у яких термінала ще немає)
    const choice = read(CHOICE_KEY, null)
    if (!choice || typeof choice !== 'object') return
    for (const [kasaId, c] of Object.entries(choice)) {
      const network = networks.find((n) => n.id === c?.networkId)
      const kasa = network ? allKasy(network).find((k) => k.id === kasaId) : null
      const terminal = c?.terminalId ? getDeviceTerminalsSnapshot().list.find((t) => t.id === c.terminalId) : null
      if (!network || !kasa || !terminal || kasa.terminal) continue
      // без прав «Каси» не вийде — тоді прив’яже власник у налаштуваннях магазину
      await bindKasaTerminal(network.id, kasa.storeId, kasa.id, terminal.id).catch(() => {})
    }
    write(CHOICE_KEY, null)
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
    if (read(MOVED_KEY, false) && !localStorage.getItem(CHOICE_KEY)) return
    const networks = getNetworksSnapshot()
    if (networks.length) moveOld(networks)
  }
  subscribeNetworks(tryMove)
  tryMove()
}
