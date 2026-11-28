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

import { getCurrentUser } from '@/lib/auth'
import { fetchOperators, fetchTaxObjects } from '@/lib/dps'
import { getKepSnapshot } from '@/lib/kep'
import { boundHere, getNetworksSnapshot, NetworkError, updateNetworkWithRule, updateOwnNetwork } from '@/lib/networks'
import { receiptLayoutOf } from '@/lib/receipt-layout'
import { OWNER_CASHIER } from '@/lib/rules'

export const REGISTRAR_MODES = { off: 'Вимкнена', test: 'Тестова', production: 'Робоча' }

/** Дані кас мережі, лише якщо вони справді з ДПС; інакше null. */
export function prroOf(network) {
  return network?.prro?.source === 'dps' ? network.prro : null
}

/* ---------- операції (лише власник) ---------- */

const normalizeAddress = (text = '') =>
  text
    .toLocaleLowerCase('uk')
    .replace(/[«»"'.,]/g, ' ')
    .replace(/\b(м|вул|просп|пр|буд)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Отримати каси й касирів з ДПС за ключем КЕП власника.
 * Прив’язки до магазинів і режими кас зберігаються; нові господарські одиниці
 * прив’язуються самі, якщо їхня адреса збігається з адресою магазину без каси.
 */
export async function syncPrro(network) {
  const key = getKepSnapshot()
  if (!key) {
    throw new NetworkError('Спершу завантажте ключ КЕП у налаштуваннях акаунта', { code: 'NO_KEY' })
  }
  if (!key.taxId) {
    throw new NetworkError('У ключі не знайдено РНОКПП — замініть ключ разом із сертифікатом', {
      code: 'NO_TAX_ID',
    })
  }
  if (network.ownerId !== getCurrentUser()?.id) {
    throw new NetworkError('Це може робити лише власник мережі', { code: 'FORBIDDEN' })
  }

  // запити до фіскального сервера ДПС, підписані ключем КЕП власника
  const [units, cashiers] = await Promise.all([fetchTaxObjects(), fetchOperators()])
  const fresh = { units, cashiers }

  return updateOwnNetwork(network.id, (current) => {
    const old = prroOf(current)
    const previous = new Map((old?.units ?? []).map((u) => [u.id, u]))
    const modes = new Map((old?.units ?? []).flatMap((u) => u.registrars.map((r) => [r.id, r.mode])))
    // термінал каси лишається після оновлення з ДПС
    const terminals = new Map((old?.units ?? []).flatMap((u) => u.registrars.filter((r) => r.terminal).map((r) => [r.id, r.terminal])))
    const runtimes = new Map((old?.units ?? []).flatMap((u) => u.registrars.filter((r) => r.runtime).map((r) => [r.id, r.runtime])))
    // прив’язка кас до пристроїв лишається після оновлення з ДПС
    const devices = new Map(
      (old?.units ?? []).flatMap((u) => u.registrars.filter((r) => r.deviceId).map((r) => [r.id, { deviceId: r.deviceId, deviceName: r.deviceName }]))
    )
    const storeIds = new Set(current.stores.map((s) => s.id))
    const taken = new Set()

    const units = fresh.units.map((unit) => {
      const old = previous.get(unit.id)
      const storeId = old?.storeId && storeIds.has(old.storeId) ? old.storeId : null
      if (storeId) taken.add(storeId)
      return {
        ...unit,
        storeId,
        registrars: unit.registrars.map((r) => ({
          ...r,
          mode: modes.get(r.id) ?? 'test',
          ...(runtimes.get(r.id) ? { runtime: runtimes.get(r.id) } : {}),
          ...(devices.get(r.id) ?? {}),
          ...(terminals.get(r.id) ? { terminal: terminals.get(r.id) } : {}),
        })),
      }
    })
    // автоприв’язка за адресою: лише нові/неприв’язані, лише до магазинів без ГО
    for (const unit of units) {
      if (unit.storeId) continue
      const match = current.stores.find(
        (s) =>
          !taken.has(s.id) && s.address && normalizeAddress(s.address) === normalizeAddress(unit.address)
      )
      if (match) {
        unit.storeId = match.id
        taken.add(match.id)
      }
    }

    return {
      ...current,
      prro: {
        source: 'dps',
        syncedAt: new Date().toISOString(),
        units: units.filter((u) => u.registrars.some((r) => !r.closed) || u.storeId),
        cashiers: fresh.cashiers,
        // суб’єкт господарювання для чеків — з ключа КЕП власника (ПІБ ФОП / назва, РНОКПП)
        subject: { name: key.organization || (key.owner ? `ФОП ${key.owner}` : null), taxId: key.taxId ?? null },
      },
    }
  })
}

/**
 * Власник видалив свій ключ КЕП — каси й касири, отримані з ДПС цим ключем, зникають з усіх його мереж
 * (прив’язки до магазинів, режими, термінали теж). Новий ключ → «Отримати з ДПС» знову.
 * Магазини без кас ДПС продають на «Касі без ПРРО».
 */
export async function forgetPrroOfOwner() {
  const userId = getCurrentUser()?.id
  if (!userId) return
  for (const network of getNetworksSnapshot()) {
    if (network.ownerId !== userId || !network.prro) continue
    await updateOwnNetwork(network.id, (current) => ({ ...current, prro: null }))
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
 */
export function setRegistrarTerminal(networkId, registrarId, terminal) {
  return updateNetworkWithRule(networkId, 'cash', (network) => {
    if (terminal?.connection === 'network') {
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
export function linkCashiers(network, directory) {
  const byTaxId = new Map(
    [network.ownerId, ...(network.memberIds ?? [])]
      .filter((id) => directory[id]?.taxId)
      .map((id) => [directory[id].taxId, id])
  )
  return (prroOf(network)?.cashiers ?? []).map((cashier) => {
    const userId = byTaxId.get(cashier.taxId) ?? null
    // ДПС імен не дає — беремо з ключа КЕП цієї людини (якщо він є в EBox)
    const name = cashier.name ?? (userId ? directory[userId]?.owner : null) ?? null
    return { ...cashier, name, userId, isOwner: userId === network.ownerId }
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
 * Вибір «Продає від імені» для учасника: [{ value, label, detail, own }].
 *   'owner' — КЕП власника (ФОП); далі касири ДПС (касир-власник — це той самий 'owner', не дублюємо);
 *   own — касир, пов’язаний із цим учасником за РНОКПП («свій ключ»).
 */
export function cashierChoices(network, directory, userId) {
  const prro = prroOf(network)
  if (!prro) return []
  const linked = linkCashiers(network, directory)
  const ownerName = prro.subject?.name || linked.find((c) => c.isOwner)?.name || null
  return [
    { value: OWNER_CASHIER, label: 'Власник (ключ ФОП)', detail: ownerName, own: false },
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
 * (автопідстановка), інакше null — «Продає від імені» треба вибрати.
 */
export function cashierFor(network, directory, userId, rules) {
  const chosen = rules?.cashierId
  const choices = cashierChoices(network, directory, userId)
  if (chosen && choices.some((c) => c.value === chosen)) return chosen
  return choices.find((c) => c.own)?.value ?? null
}

/* ---------- автозакриття зміни ---------- */

/** Автозакриття зміни для всіх кас мережі: за замовчуванням вимкнено. time — «ГГ:ХХ». */
const TIME = /^\d{2}:\d{2}$/ // «ГГ:ХХ»

export function autoCloseOf(network) {
  const saved = network?.cashSettings?.autoClose
  return {
    enabled: Boolean(saved?.enabled),
    time: TIME.test(saved?.time ?? '') ? saved.time : '23:00',
  }
}

/** Увімкнути / вимкнути автозакриття і задати час (лише власник). */
export function setAutoClose(networkId, { enabled, time }) {
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    cashSettings: {
      ...(network.cashSettings ?? {}),
      autoClose: {
        enabled: Boolean(enabled),
        time: TIME.test(time ?? '') ? time : '23:00',
      },
    },
  }))
}

/**
 * Коли закрити зміну автоматично: найближчий указаний час після відкриття
 * (відкрили після нього — наступного дня). null — автозакриття вимкнено.
 */
export function autoCloseDeadline(network, openedAt) {
  const { enabled, time } = autoCloseOf(network)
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
