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
import { boundHere, getNetworksSnapshot, NetworkError, updateNetworkWithRule, updateOwnNetwork } from '@/lib/networks'
import { receiptLayoutOf } from '@/lib/receipt-layout'
import { OWNER_CASHIER } from '@/lib/rules'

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

/**
 * Банківський термінал каси (terminal = null — відключити). Один термінал — одна каса: та сама адреса
 * в мережі на іншій касі — помилка. USB (драйвер банку на своєму комп’ютері) — без перевірки.
 * shared — вибір термінала на касі (lib/device-terminals.js, рішення власника 2026-12-02): термінал комп’ютера
 * можна вибрати на кількох касах, тож без перевірки.
 */
export function setRegistrarTerminal(networkId, registrarId, terminal, { shared = false } = {}) {
  return updateNetworkWithRule(networkId, 'cash', (network) => {
    if (terminal?.connection === 'network' && !shared) {
      const twin = network.prro.units
        .flatMap((u) => u.registrars)
        .find((r) => r.id !== registrarId && !r.closed && r.terminal?.connection === 'network' && r.terminal.host === terminal.host && Number(r.terminal.port) === Number(terminal.port))
      if (twin) throw new NetworkError(`Цей термінал уже під’єднано до «${twin.name}». Спершу відключіть його там.`, { code: 'TERMINAL_TAKEN' })
    }
    return {
      ...network,
      prro: {
        ...network.prro,
        units: network.prro.units.map((unit) => ({
          ...unit,
          registrars: unit.registrars.map((r) => {
            if (r.id !== registrarId) return r
            if (!terminal) {
              const rest = { ...r }
              delete rest.terminal
              return rest
            }
            return { ...r, terminal }
          }),
        })),
      },
    }
  })
}

/** Термінал каси або null. */
export function terminalOf(network, registrarId) {
  for (const unit of prroOf(network)?.units ?? []) {
    const registrar = unit.registrars.find((r) => r.id === registrarId)
    if (registrar) return registrar.terminal ?? null
  }
  return null
}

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
  const registrars = (unitOfStore(network, storeId)?.registrars ?? []).filter((r) => !r.closed)
  if (registrars.length === 0) return 'none'
  return registrars.some((r) => r.mode === 'production') ? 'ok' : registrars.every((r) => r.mode === 'off') ? 'off' : 'test'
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

/** Каси магазину для ЦЬОГО пристрою: усі відкриті; комп’ютер прив’язано до однієї («Точки») — лише вона. */
export function registrarsHere(network, storeId, cash = null) {
  // сервер сказав: продаєте без ключа КЕП (немає касира чи ключа) — лише «Каса без ПРРО»
  if (cash?.cashier?.cashierId === 'local') return [localRegistrarOf(storeId)]
  const list = openRegistrarsOf(network, storeId)
  // немає жодної каси з ДПС — «Каса без ПРРО»: продаж без ключа КЕП, чеки нефіскальні (server/cash.js LOCAL_REGISTRAR)
  if (!list.length && network?.stores?.some((s) => s.id === storeId)) return [localRegistrarOf(storeId)]
  const bound = boundHere(network)
  const own = bound?.storeId === storeId && bound.registrarId ? list.filter((r) => r.id === bound.registrarId) : []
  return own.length ? own : list
}

/** «Каса без ПРРО» магазину (рішення власника 2026-11-28): режим «Вимкнена», без ДПС і ключа КЕП. */
export const LOCAL_REGISTRAR = 'local:'
export const localRegistrarOf = (storeId) => ({ id: LOCAL_REGISTRAR + storeId, name: 'Каса без ПРРО', mode: 'off', local: true })
export const isLocalRegistrar = (registrarId) => String(registrarId ?? '').startsWith(LOCAL_REGISTRAR)

/** Відкриті каси магазину (є хоч одна — у правах учасника потрібне «Продає від імені»). */
export function openRegistrarsOf(network, storeId) {
  return (unitOfStore(network, storeId)?.registrars ?? []).filter((r) => !r.closed)
}

/**
 * Вибір «Продає від імені» для учасника в магазині storeId: [{ value, label, detail, own }].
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

/**
 * Касир учасника в магазині: вибраний у правах (cashierId), інакше касир ДПС з його РНОКПП
 * (автопідстановка), інакше — від імені ФОП власника; магазин без ГО — null.
 */
export function cashierFor(network, directory, userId, rules, storeId) {
  const chosen = rules?.cashierId
  const choices = cashierChoices(network, directory, userId, storeId)
  if (chosen && choices.some((c) => c.value === chosen)) return chosen
  // свій ключ (старий акаунт) — свій касир; інакше — від імені ФОП власника (як server/cash.js cashierOf)
  return choices.find((c) => c.own)?.value ?? (choices.length ? OWNER_CASHIER : null)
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
export function receiptPlace(network, storeId, registrarId) {
  const prro = prroOf(network)
  const unit = unitOfStore(network, storeId)
  const registrar = unit?.registrars.find((r) => r.id === registrarId)
  const store = network?.stores.find((s) => s.id === storeId)
  const taxId = unit?.tin ?? prro?.subject?.taxId ?? null
  return {
    subject: unit?.orgName ?? prro?.subject?.name ?? null,
    unitName: unit?.name ?? store?.name ?? null,
    address: unit?.address || store?.address || '',
    taxLine: unit?.ipn ? `ПН ${unit.ipn}` : taxId ? `ІД ${taxId}` : null,
    vatPayer: Boolean(unit?.ipn),
    fiscalNumber: registrar?.fiscalNumber ?? null,
    registrarName: registrar?.name ?? null,
    storeName: store?.name ?? null,
    // вигляд чека мережі (конструктор чека): логотип, тексти, шрифт…
    layout: receiptLayoutOf(network),
  }
}
