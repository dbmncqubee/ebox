/**
 * Термінали ЦЬОГО комп’ютера: додають і прив’язують до каси лише на касі (власник 2026-12-09: вкладку «Термінали» й рядок
 * «Термінал» у магазині прибрано) — кнопка з карткою: стан і «Змінити термінал…», без термінала — одразу вибір
 * (components/store/terminal-change-dialog.jsx: знайдені в мережі, USB, «Додати вручну»; лише з правилом «Каси»).
 * Лише програма для Windows; список лежить на цьому комп’ютері й не синхронізується:
 *   ebox.terminals.device — [{ id, name, connection: 'network' | 'usb', host?, port, checkedAt?, tid?, pingTid?, hosts? }]
 *   (name — «Каса біля входу»; не ввели — «Термінал N»). tid — номер термінала від банку: за ним, а не за IP, термінал і
 *   впізнаємо (pingTid — називає його на PingDevice, тож перевіряємо ще ДО суми); hosts — останні адреси, де він відповідав
 *   (власник 2026-12-09: у магазині дві мережі Wi-Fi — термінал переходить з однієї на іншу й отримує інший IP).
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
import { showNotice } from '@/lib/notices'
import { findTerminals, movedTerminalIn, otherTid, pingTerminal, setTerminalHooks, terminalsHere } from '@/lib/terminal'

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
    // термінал прибрали з комп’ютера — каса його й не пам’ятає (вибрати вже нема що); сервер тоді відключає й телефони каси
    patchKasa(network.id, kasa.storeId, kasa.id, terminal ? { terminal: bindingOf(terminal) } : { terminal: null, lastTerminal: null }).catch(() => {})
  }
  if (terminal) return
  // каси, які його лише пам’ятають («Без термінала»), — теж забувають (і їхні телефони відключаються)
  for (const network of getNetworksSnapshot()) {
    for (const kasa of allKasy(network)) {
      if (!kasa.terminal && localOf(kasa.lastTerminal)?.id === id) patchKasa(network.id, kasa.storeId, kasa.id, { lastTerminal: null }).catch(() => {})
    }
  }
}

const KNOWN_HOSTS = 4

/**
 * TID і відомі адреси при збереженні. Той самий термінал (та сама адреса чи той самий TID) — зберігаємо, що знали;
 * адресу вручну змінили без перевірки зв’язку — це може бути вже інший термінал: TID програма дізнається знову.
 */
function withIdentity(terminal, old) {
  const { tid: newTid = '', pingTid: newPing = false, hosts: newHosts = [], ...rest } = terminal
  const same = Boolean(old) && old.connection === rest.connection && (old.host === rest.host || (Boolean(newTid) && newTid === old.tid))
  const tid = newTid || (same ? old.tid ?? '' : '')
  const pingTid = newTid ? newPing === true : same && old.pingTid === true
  const hosts =
    rest.connection === 'network'
      ? [rest.host, ...newHosts, ...(same ? [old.host, ...(old.hosts ?? [])] : [])].filter((h, i, all) => h && all.indexOf(h) === i).slice(0, KNOWN_HOSTS)
      : []
  return { ...rest, ...(tid ? { tid } : {}), ...(pingTid ? { pingTid: true } : {}), ...(hosts.length > 1 ? { hosts } : {}) }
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
  const saved = { ...withIdentity(terminal, id ? list.find((t) => t.id === id) : null), name, id: nextId }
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

/** Каса без термінала: останній відв’язаний термінал цього комп’ютера (lastTerminal) — лише щоб телефон перевірив зв’язок, не для оплати. */
export const kasaLastTerminalHere = (kasa) => (kasa?.terminal ? null : localOf(kasa?.lastTerminal))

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

/* ---------- термінал змінив адресу (інший Wi-Fi магазину) ---------- */

const RELOCATE_EVERY_MS = 2 * 60 * 1000 // фонова перевірка шукає не частіше: термінал просто вимкнули — мережу не обходимо щоразу
const KNOWN_PING_MS = 3000
const lastSearch = new Map() // id термінала → коли шукали
const searching = new Map() // id термінала → пошук, що йде

const recordOf = (terminal) => getDeviceTerminalsSnapshot().list.find((t) => t.id === terminal?.id) ?? null

/** Термінал відповів за новою адресою — запам’ятати її (і прив’язки кас) і сказати касиру. */
function moveTo(record, host, tid) {
  if (host === record.host) return tid && !record.tid ? { ...record, tid } : record
  const next = { ...record, host, hosts: [host, record.host, ...(record.hosts ?? [])], ...(tid ? { tid } : {}) }
  try {
    saveDeviceTerminal(next, record.id)
  } catch {
    return null // за цією адресою вже інший термінал цього комп’ютера
  }
  showNotice({ title: 'Термінал знайдено за новою адресою', text: `${record.name}: ${record.host} → ${host}. Далі програма працює з нею сама.` })
  return recordOf(record) ?? { ...next, id: record.id }
}

/**
 * Знайти наш термінал, якого немає за звичною адресою: спершу адреси, де він уже бував (друга мережа Wi-Fi), далі — мережі
 * цього комп’ютера. Наш — той самий TID; якщо TID термінал не називає (чи ще не відомий) — лише коли вільний термінал у
 * мережі один-єдиний: кілька — не вгадуємо (каса скаже «Термінал не відповідає», адресу виберуть у налаштуваннях).
 * force — під час оплати (фонова перевірка шукає не частіше ніж раз на 2 хв). → термінал за новою адресою або null.
 */
function relocate(terminal, { force = false } = {}) {
  const record = recordOf(terminal)
  if (!record || record.connection !== 'network') return Promise.resolve(null)
  if (searching.has(record.id)) return searching.get(record.id)
  if (!force && Date.now() - (lastSearch.get(record.id) ?? 0) < RELOCATE_EVERY_MS) return Promise.resolve(null)
  lastSearch.set(record.id, Date.now())
  const ours = (tid) => !otherTid(record, tid)
  const job = (async () => {
    // інші термінали цього комп’ютера — не чіпаємо (там може йти оплата)
    const taken = new Map(getDeviceTerminalsSnapshot().list.filter((t) => t.id !== record.id && t.connection === 'network').map((t) => [t.host, t.name]))
    for (const host of (record.hosts ?? []).filter((h) => h !== record.host && !taken.has(h))) {
      const reply = await pingTerminal({ connection: 'network', host, port: record.port }, { waitMs: KNOWN_PING_MS }).catch(() => null)
      if (reply && ours(reply.terminalId)) return moveTo(record, host, reply.terminalId)
    }
    const { found } = await findTerminals({ taken, lanOnly: true })
    const pick = movedTerminalIn(record, found)
    return pick ? moveTo(record, pick.terminal.host, pick.terminalId) : null
  })()
    .catch(() => null)
    .finally(() => searching.delete(record.id))
  searching.set(record.id, job)
  return job
}

/** Термінал відповів (перевірка зв’язку чи оплата): запам’ятати TID і адресу. Оплата пройшла на терміналі з іншим TID — сказати. */
function learn(terminal, { tid = '', pingTid = false } = {}) {
  const record = recordOf(terminal)
  if (!record) return
  if (otherTid(record, tid)) {
    showNotice({ title: 'Оплата пройшла на іншому терміналі', text: `Термінал відповів з номером ${tid}, а прив’язано ${record.tid}. Перевірте адресу термінала в налаштуваннях.` })
    return
  }
  const hosts = record.connection === 'network' ? [record.host, ...(record.hosts ?? [])].filter((h, i, all) => h && all.indexOf(h) === i).slice(0, KNOWN_HOSTS) : []
  const next = { ...record, ...(tid ? { tid } : {}), ...(pingTid ? { pingTid: true } : {}), ...(hosts.length > 1 ? { hosts } : {}) }
  if (JSON.stringify(next) === JSON.stringify(record)) return
  write(LIST_KEY, getDeviceTerminalsSnapshot().list.map((t) => (t.id === record.id ? next : t)))
  emit()
}

let started = false
/** Запустити (boot.jsx): лише програма для Windows; переносить старі термінали кас, щойно є дані мереж. */
export function startDeviceTerminals() {
  if (started || !terminalsHere() || typeof window === 'undefined' || !window.ebox?.terminal) return
  started = true
  setTerminalHooks({ relocate, learn })
  const tryMove = () => {
    if (read(MOVED_KEY, false) && !localStorage.getItem(CHOICE_KEY)) return
    const networks = getNetworksSnapshot()
    if (networks.length) moveOld(networks)
  }
  subscribeNetworks(tryMove)
  tryMove()
}
