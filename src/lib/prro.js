/**
 * Каси (ПРРО) і касири мережі — дані фіскального сервера ДПС за ключем КЕП власника
 * (поки 1 ФОП = 1 мережа). Вигаданих даних немає: усе приходить із ДПС (lib/dps.js).
 *
 * Як це влаштовано в ДПС:
 *   - кожна каса (ПРРО) зареєстрована на конкретну господарську одиницю (ГО, форма 20-ОПП)
 *     з адресою; одна каса не може працювати у двох ГО;
 *   - касир — людина з власним ключем КЕП, зареєстрована формою 5-ПРРО.
 * Тому в EBox магазин = господарська одиниця: її прив’язують до магазину один раз, а каси
 * приходять разом із нею. Кожна каса має режим: тестовий (чеки не фіскальні) або бойовий.
 *
 * Зберігається в мережі: network.prro = {
 *   source: 'dps', syncedAt,
 *   units: [{ id, name, address, tin, ipn, orgName, storeId, registrars: [{ id, fiscalNumber, localNumber, name, closed, mode, terminal? }] }],
 *   cashiers: [{ id, name, taxId, senior }],
 *   subject: { name, taxId },   // суб’єкт господарювання (ФОП) — для реквізитів чека
 * }
 * Старі тестові дані (без source: 'dps') не показуються ніде — див. prroOf().
 * terminal — банківський термінал каси (lib/terminal.js): { connection: 'network' | 'usb', host?, port, checkedAt? }.
 */

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { fopLabel, fopsOf, orgOfItem, orgOfStore, stripFop } from '@/lib/fop-core'
import { getKepSnapshot } from '@/lib/kep'
import { syncNow } from '@/lib/sync'
import { getNetworksSnapshot, NetworkError, updateNetworkWithRule, updateOwnNetwork } from '@/lib/networks'
import { OWNER_CASHIER } from '@/lib/rules'
import { isLocalKasa, kasaMode, kasaOf, kasyOf, kasyProblem, LOCAL_KASA } from '@/lib/kasy-core'

export const REGISTRAR_MODES = { off: 'Вимкнена', test: 'Тестова', production: 'Робоча' }

/** Дані кас мережі, лише якщо вони справді з ДПС; інакше null. */
export function prroOf(network) {
  return network?.prro?.source === 'dps' ? network.prro : null
}

/* ---------- операції (лише власник) ---------- */

/**
 * Отримати каси й касирів з ДПС — усіх організацій власника, кожної її ключем (server/fops.js sync; рішення власника
 * 2026-12-01: один ключ КЕП = одна організація). Прив’язки до магазинів і режими кас зберігаються; нові господарські одиниці
 * прив’язуються самі, якщо їхня адреса збігається з адресою магазину без каси. Організацію видалили — її каси з мережі геть.
 * → { orgs: [{ taxId, name, units, error }] }
 */
export async function syncPrro(network) {
  if (!getKepSnapshot()) {
    throw new NetworkError('Спершу додайте організацію (ключ КЕП) у «Налаштування акаунта → Організації»', { code: 'NO_KEY' })
  }
  const user = getCurrentUser()
  if (network.ownerId !== user?.id) {
    throw new NetworkError('Це може робити лише власник мережі', { code: 'FORBIDDEN' })
  }
  const result = await apiFetch('/api/fops', { token: getAccountToken(user.id), body: { action: 'sync', networkId: network.id } })
  await syncNow().catch(() => {})
  return result
}

/**
 * Власник видалив організацію — її каси й касири зникають з усіх його мереж (прив’язки до магазинів, режими, термінали
 * теж). Магазини без кас ДПС продають на «Касі без ПРРО».
 */
export async function forgetPrroOfOwner(taxId) {
  const userId = getCurrentUser()?.id
  if (!userId || !taxId) return
  for (const network of getNetworksSnapshot()) {
    if (network.ownerId !== userId || !network.prro) continue
    await updateOwnNetwork(network.id, (current) => ({ ...current, prro: stripFop(current.prro, taxId) }))
  }
}

/** Прив’язати господарську одиницю до магазину (storeId = null — відв’язати). Магазин = 1 ГО. */
export function bindUnit(networkId, unitId, storeId) {
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    prro: {
      ...network.prro,
      units: network.prro.units.map((unit) => {
        if (unit.id === unitId) return { ...unit, storeId: storeId ?? null }
        // у магазину лише одна ГО: попередню звільняємо
        if (storeId && unit.storeId === storeId) return { ...unit, storeId: null }
        return unit
      }),
    },
  }))
}

/** Режим каси: 'off' | 'test' | 'production' (lib/fiscal/docs). registrarIds — одна або кілька кас. */
export function setRegistrarsMode(networkId, registrarIds, mode) {
  const ids = new Set(registrarIds)
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    prro: {
      ...network.prro,
      units: network.prro.units.map((unit) => ({
        ...unit,
        registrars: unit.registrars.map((r) => (ids.has(r.id) ? { ...r, mode } : r)),
      })),
    },
  }))
}

/* ---------- каси магазину (lib/kasy-core.js; рішення власника 2026-12-02) ---------- */

/**
 * Змінити каси магазину: updater(список кас магазину) → новий список. Записується весь список магазину (і той, що був
 * «за замовчуванням»). Касир чи ПРРО вже на іншій касі — помилка. Правило мережі «Каси».
 */
export function updateKasy(networkId, storeId, updater) {
  return updateNetworkWithRule(networkId, 'cash', (network) => {
    const next = updater(kasyOf(network, storeId)).map((k) => ({
      id: k.id,
      storeId,
      name: String(k.name ?? '').trim().slice(0, 60) || 'Каса',
      cashierId: k.cashierId ?? null,
      prroId: k.prroId ?? null,
      ...(k.terminal ? { terminal: k.terminal } : {}),
      ...(k.lastTerminal ? { lastTerminal: k.lastTerminal } : {}),
    }))
    if (!next.length) throw new NetworkError('У магазині має лишитися хоча б одна каса', { code: 'LAST_KASA' })
    const updated = { ...network, cashRegisters: [...(network.cashRegisters ?? []).filter((k) => k?.storeId !== storeId), ...next] }
    const problem = kasyProblem(updated)
    if (problem) throw new NetworkError(problem, { code: 'KASA_TAKEN' })
    return updated
  })
}

/** «Додати касу»: «Каса N», без касира, ПРРО й термінала. → id нової каси. */
export async function addKasa(networkId, storeId) {
  const id = crypto.randomUUID()
  await updateKasy(networkId, storeId, (list) => {
    const names = new Set(list.map((k) => k.name))
    let n = list.length + 1
    while (names.has(`Каса ${n}`)) n += 1
    return [...list, { id, name: `Каса ${n}`, cashierId: null, prroId: null }]
  })
  return id
}

/**
 * Змінити касу: patch — { name?, cashierId?, prroId?, terminal?, lastTerminal? } (null — прибрати). Термінал відв’язали
 * («Без термінала») — каса його пам’ятає (lastTerminal), щоб з телефона можна було вибрати знову.
 */
export const patchKasa = (networkId, storeId, kasaId, patch) =>
  updateKasy(networkId, storeId, (list) =>
    list.map((k) => {
      if (k.id !== kasaId) return k
      const remember = 'terminal' in patch && !patch.terminal && k.terminal && !('lastTerminal' in patch)
      return { ...k, ...patch, ...(remember ? { lastTerminal: k.terminal } : {}) }
    })
  )

/** Видалити касу (крім останньої). */
export const removeKasa = (networkId, storeId, kasaId) => updateKasy(networkId, storeId, (list) => list.filter((k) => k.id !== kasaId))

/* ---------- для інтерфейсу ---------- */

/**
 * Мережа — платник ПДВ (хоч одна господарська одиниця з ІПН у ДПС): у товарах потрібна ставка ПДВ,
 * у чеках — літери й податок (lib/vat.js).
 */
export function isVatPayerNetwork(network) {
  return Boolean(prroOf(network)?.units.some((u) => u.ipn))
}

/** Господарська одиниця магазину або undefined. */
export function unitOfStore(network, storeId) {
  return prroOf(network)?.units.find((u) => u.storeId === storeId)
}

/**
 * Стан кас магазину для попереджень:
 *   'unknown' — каси ще не отримані з ДПС; 'none' — немає каси (продаж заборонено);
 *   'off' — каси лише вимкнені (продаж без ДПС); 'test' — лише тестові (й вимкнені); 'ok' — є робоча каса.
 */
export function storeCashState(network, storeId) {
  if (!prroOf(network)) return 'unknown'
  // каси магазину (lib/kasy-core.js): режим чеків кожної — без касира чи ПРРО «Вимкнена»
  const modes = kasyOf(network, storeId).map((k) => kasaMode(network, k))
  if (modes.length === 0) return 'none'
  return modes.includes('production') ? 'ok' : modes.every((m) => m === 'off') ? 'off' : 'test'
}

/**
 * Касири ДПС, пов’язані з людьми мережі за РНОКПП із їхніх ключів КЕП:
 * [{ ...cashier, userId | null, isOwner }].
 */
export function linkCashiers(network, directory, orgTax = null) {
  const byTaxId = new Map(
    [network.ownerId, ...(network.memberIds ?? [])].flatMap((id) => (directory[id]?.taxIds ?? (directory[id]?.taxId ? [directory[id].taxId] : [])).map((tin) => [String(tin), id]))
  )
  const prro = prroOf(network)
  return (prro?.cashiers ?? []).filter((c) => !orgTax || orgOfItem(prro, c) === orgTax).map((cashier) => {
    const userId = byTaxId.get(String(cashier.taxId)) ?? null
    // ДПС імен не дає — беремо з ключа КЕП цієї людини (якщо він є в EBox)
    const name = cashier.name ?? (userId ? directory[userId]?.owner : null) ?? null
    // isOwner — сам ФОП (його ключ — це й так owner, не дублюємо)
    return { ...cashier, name, userId, isOwner: Boolean(userId) && userId === network.ownerId }
  })
}

/**
 * Каси магазину (lib/kasy-core.js): [{ id, name, mode, cashierId, prroId, terminal }].
 * mode — як каже сервер (cash.registers: без касира, ПРРО чи ключа — 'off').
 */
export function registrarsHere(network, storeId, cash = null) {
  return kasyOf(network, storeId).map((k) => {
    const seen = cash?.registers?.find((r) => r.registrarId === k.id)
    // noDps — каса без ДПС (з сервера): зміна не відкриється, продавати не можна (власник 2026-12-12)
    return { ...k, mode: seen?.mode ?? kasaMode(network, k), noDps: seen?.noDps ?? null }
  })
}

/** «Каса 1» магазину без кас ДПС (колишня «Каса без ПРРО»): id «local:<магазин>» (lib/kasy-core.js). */
export const LOCAL_REGISTRAR = LOCAL_KASA
export const isLocalRegistrar = (registrarId) => isLocalKasa(registrarId)

/**
 * Касири ДПС для каси магазину storeId (налаштування магазину → «Каса»; колишній «Продає від імені»): [{ value, label, detail, own }].
 *   owner — ключ організації магазину («сам ФОП», рішення власника 2026-12-01: один ключ = одна організація); далі її касири ДПС
 *   (касир — сам ФОП — це той самий owner, не дублюємо); own — касир, пов’язаний із цим учасником за РНОКПП («свій ключ»).
 * Магазин без ГО — порожньо («Каса без ПРРО»).
 */
export function cashierChoices(network, directory, userId, storeId) {
  const prro = prroOf(network)
  if (!prro || !unitOfStore(network, storeId)) return []
  // організація магазину (чию ГО до нього прив’язано): «сам ФОП» — її ключем, далі її касири ДПС
  const orgTax = orgOfStore(network, storeId)
  const org = fopsOf(network).find((o) => o.taxId === orgTax)
  const linked = linkCashiers(network, directory, orgTax)
  return [
    { value: OWNER_CASHIER, label: `${fopLabel(org)} (ключ)`, detail: org?.taxId ? `РНОКПП / ЄДРПОУ ${org.taxId}` : null, own: false },
    ...linked
      .filter((c) => !c.isOwner)
      .map((c) => ({
        value: c.id,
        label: c.name || 'Касир без імені',
        detail: [c.taxId && `РНОКПП ${c.taxId}`, c.userId === userId && 'свій ключ'].filter(Boolean).join(' · '),
        own: Boolean(userId) && c.userId === userId,
      })),
  ]
}

/* ---------- автозакриття зміни ---------- */

/** Автозакриття зміни для всіх кас мережі: за замовчуванням вимкнено. time — «ГГ:ХХ». */
const TIME = /^\d{2}:\d{2}$/ // «ГГ:ХХ»

/*
 * Автозакриття — у кожного магазину своє (рішення власника 2026-12-01: каси — на сторінці магазину; час роботи магазинів
 * різний): cashSettings.autoCloseStores[storeId]; не задано — старе спільне cashSettings.autoClose.
 */
export function autoCloseOf(network, storeId) {
  const saved = network?.cashSettings?.autoCloseStores?.[storeId] ?? network?.cashSettings?.autoClose
  return {
    enabled: Boolean(saved?.enabled),
    time: TIME.test(saved?.time ?? '') ? saved.time : '23:00',
  }
}

/** Увімкнути / вимкнути автозакриття і задати час (лише власник). */
export function setAutoClose(networkId, storeId, { enabled, time }) {
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    cashSettings: {
      ...(network.cashSettings ?? {}),
      autoCloseStores: {
        ...(network.cashSettings?.autoCloseStores ?? {}),
        [storeId]: { enabled: Boolean(enabled), time: TIME.test(time ?? '') ? time : '23:00' },
      },
    },
  }))
}

/**
 * Коли закрити зміну автоматично: найближчий указаний час після відкриття
 * (відкрили після нього — наступного дня). null — автозакриття вимкнено.
 */
export function autoCloseDeadline(network, storeId, openedAt) {
  const { enabled, time } = autoCloseOf(network, storeId)
  if (!enabled) return null
  const [hours, minutes] = time.split(':').map(Number)
  const opened = new Date(openedAt)
  const deadline = new Date(opened)
  deadline.setHours(hours, minutes, 0, 0)
  if (deadline <= opened) deadline.setDate(deadline.getDate() + 1)
  return deadline
}

/**
 * Реквізити продавця для чека й Z-звіту (Положення № 13 Мінфіну, Вимоги до ПРРО):
 *   subject — найменування суб’єкта господарювання (ДПС OrgName, інакше з ключа власника);
 *   unitName, address — назва й адреса господарської одиниці;
 *   taxLine — «ПН <ІПН>» для платника ПДВ або «ІД <РНОКПП / ЄДРПОУ>» для неплатника;
 *   fiscalNumber — ФН ПРРО; registrarName — назва каси; storeName — магазин EBox.
 * Порожнє — даних ще немає (оновіть каси з ДПС у налаштуваннях мережі).
 */
export function receiptPlace(network, storeId, registrarId, prroId = null) {
  const prro = prroOf(network)
  const unit = unitOfStore(network, storeId)
  // registrarId — каса EBox (lib/kasy-core.js); ПРРО — зміни (prroId) або каси зараз; стара зміна — id каси = id ПРРО
  const kasa = kasaOf(network, storeId, registrarId)
  const registrar = unit?.registrars.find((r) => r.id === (prroId ?? kasa?.prroId ?? registrarId))
  const store = network?.stores.find((s) => s.id === storeId)
  const taxId = unit?.tin ?? prro?.subject?.taxId ?? null
  return {
    subject: unit?.orgName ?? prro?.subject?.name ?? null,
    unitName: unit?.name ?? store?.name ?? null,
    // адреса з ДПС (та сама, що в документах, POINTADDR); у ДПС немає — адреса магазину (у налаштуваннях каси — підказка оновити)
    address: String(unit?.address ?? '').trim() || store?.address || '',
    taxLine: unit?.ipn ? `ПН ${unit.ipn}` : taxId ? `ІД ${taxId}` : null,
    vatPayer: Boolean(unit?.ipn),
    fiscalNumber: registrar?.fiscalNumber ?? null,
    // назва ПРРО з ДПС, від якого чек (зміни, не каси зараз); та сама, що в налаштуваннях каси (lib/kasy-core.js)
    registrarName: (registrar ? String(registrar.name ?? '').trim() || `ФН ${registrar.fiscalNumber}` : null) ?? kasa?.name ?? null,
    storeName: store?.name ?? null,
  }
}
