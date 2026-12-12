/**
 * Спроба оплати (чи повернення) — один і той самий чек, поки він не пройде (власник 2026-12-12: «да делай все»).
 *
 * Біда, яку це закриває: сервер провів чек у ДПС, а відповідь загубилась (обрив Wi-Fi, 502 під час викладки). Касир натискає
 * «Оплатити» ще раз — раніше це був НОВИЙ чек (новий id): другий фіскальний чек, товар списано двічі, Z-звіт подвоєний.
 * Тепер id і publicId чека — від вмісту кошика: той самий кошик → той самий id, і сервер віддає вже проведений чек
 * (server/cash.js sameReceipt), а не проводить другий.
 *
 * Тут же — оплата карткою, схвалена банком, але ще без чека (paidCard): раніше жила лише в пам’яті панелі й губилась, коли
 * перемикали стіл чи перезапускали програму, — і картку списували вдруге.
 *
 * Те саме — для повернення на картку (src/components/store/return-dialog.jsx): термінал уже повернув гроші, а видаткового чека
 * ще немає — позначка лежить на пристрої (а не в пам’яті вікна), і повтор після закриття вікна чи перезапуску вдруге на термінал
 * не йде (власник 2026-12-12: «возврат на карту может зависнуть исправь»). І для службового внесення / видачі (lib/shifts serviceCash).
 *
 * На пристрої (localStorage 'ebox.payAttempts'): { [ключ кошика]: { id, publicId, at, card?: { amount, info, at } } }.
 * id живе 15 хв (повтор після обриву — це хвилини; пізніше той самий кошик — уже нова покупка), схвалена картка — добу; поки
 * картка пам’ятається, id той самий (гроші вже пройшли — чек за ними той самий). info: null — касир провів суму на терміналі вручну.
 */
import { newPublicId } from '@/lib/ereceipt'
import { newId } from '@/lib/utils'

const KEY = 'ebox.payAttempts'
const ID_TTL = 15 * 60 * 1000
const CARD_TTL = 24 * 60 * 60 * 1000

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function writeAll(all) {
  const now = Date.now()
  // старе прибираємо: без картки — після 15 хв, з карткою — після доби
  const fresh = Object.fromEntries(
    Object.entries(all).filter(([, a]) => a && (now - (a.at ?? 0) < ID_TTL || (a.card && now - (a.card.at ?? 0) < CARD_TTL)))
  )
  try {
    localStorage.setItem(KEY, JSON.stringify(fresh))
  } catch {
    // не вдалося зберегти — повтор буде новим чеком, як і раніше
  }
}

/**
 * Ключ кошика: що саме продаємо (мережа, магазин, каса, позиції з цінами й знижками, покупець, часткова сплата).
 * Спосіб оплати — НЕ в ключі: відповідь загубилась, касир перемкнув «Карткою» на «Готівкою» — це той самий чек.
 */
export function attemptKey(parts) {
  return JSON.stringify(parts)
}

/** id і publicId для чека з цим ключем: той самий, якщо минула спроба була недавно; інакше — нові. */
export function attemptFor(key) {
  const all = readAll()
  const now = Date.now()
  const saved = all[key]
  const cardAlive = saved?.card && now - (saved.card.at ?? 0) < CARD_TTL
  if (saved?.id && (now - (saved.at ?? 0) < ID_TTL || cardAlive)) return { id: saved.id, publicId: saved.publicId }
  const next = { ...(saved ?? {}), id: newId(), publicId: newPublicId(), at: now }
  writeAll({ ...all, [key]: next })
  return { id: next.id, publicId: next.publicId }
}

/** Банк схвалив оплату (чи повернення) карткою, чека ще немає — запам’ятати (вдруге не списуємо й не повертаємо). */
export function rememberCard(key, card) {
  const all = readAll()
  const saved = all[key] ?? {}
  writeAll({ ...all, [key]: { ...saved, at: saved.at ?? Date.now(), card: { amount: card.amount, info: card.info ?? null, at: Date.now() } } })
}

/** Схвалена, але ще не проведена чеком оплата карткою для цього кошика → { amount, info } | null. */
export function cardFor(key) {
  const card = readAll()[key]?.card
  return card && Date.now() - (card.at ?? 0) < CARD_TTL ? { amount: card.amount, info: card.info } : null
}

/** Гроші повернули на картку (чек не проводимо) — картку забуваємо, id лишається. */
export function forgetCard(key) {
  const all = readAll()
  if (!all[key]?.card) return
  const { card: _card, ...rest } = all[key]
  writeAll({ ...all, [key]: rest })
}

/** Чек пройшов — спробу закрито: наступна покупка з тим самим кошиком — новий чек. */
export function finishAttempt(key) {
  const all = readAll()
  if (!(key in all)) return
  delete all[key]
  writeAll(all)
}
