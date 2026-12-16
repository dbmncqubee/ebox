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
 *
 * НОВИЙ кошик — НОВИЙ чек, навіть з тим самим вмістом (аудит 2026-12-13): раніше ключ був лише вмістом кошика, і «1 кава» наступного
 * покупця за 15 хв отримувала id минулого чека, що дійшов до сервера без відповіді, — сервер віддавав старий чек як «успіх» (ні
 * чека в ДПС, ні списання), а схвалена картка за добу дозволяла не списати гроші з наступного покупця. Тепер у ключі — мітка
 * самого кошика (lib/carts nonce: з’являється з першим товаром, зникає, коли кошик оплатили чи очистили), у службових операціях —
 * мітка відкритого вікна. Тож той самий id — лише повтор того самого кошика, і живе він, поки живе кошик (до доби).
 * info: null — касир провів суму на терміналі вручну.
 */
import { newPublicId } from '@/lib/ereceipt'
import { newId } from '@/lib/utils'

const KEY = 'ebox.payAttempts'
// у ключі — мітка кошика (вікна), тож довгий строк не зводить різні покупки в один чек: повтор після довгого обриву — той самий чек
const ID_TTL = 24 * 60 * 60 * 1000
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
  // старе прибираємо: після доби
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
 * Ключ кошика: ЯКИЙ кошик (мітка кошика / вікна) і що саме продаємо (мережа, магазин, позиції з цінами й знижками, покупець,
 * часткова сплата). Спосіб оплати — НЕ в ключі; сервер звіряє суму й оплату з уже проведеним чеком (server/cash.js sameReceipt):
 * інші — відмова, а не чужий чек за «успіх».
 */
export function attemptKey(parts) {
  return JSON.stringify(parts)
}

/** id і publicId для чека з цим ключем: той самий, поки спроба жива (повтор того самого кошика); інакше — нові. */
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

/**
 * Схвалена банком оплата без чека для кошика з цією міткою (lib/carts nonce) — будь-яким складом кошика → { amount, info } | null.
 * Такий кошик не очищаємо: інакше той самий набір наступного разу буде новим кошиком і картку спишуть удруге.
 */
export function cardOfCart(nonce) {
  if (!nonce) return null
  const now = Date.now()
  for (const [key, saved] of Object.entries(readAll())) {
    if (!saved?.card || now - (saved.card.at ?? 0) >= CARD_TTL) continue
    if (nonceOf(key) === nonce) return { amount: saved.card.amount, info: saved.card.info ?? null }
  }
  return null
}

const nonceOf = (key) => {
  try {
    return JSON.parse(key)?.k ?? null
  } catch {
    return null
  }
}

/** Гроші повернули на картку (чек не проводимо) — картку кошика забуваємо (яким би складом він не був), id лишається. */
export function forgetCard(key) {
  const nonce = nonceOf(key)
  writeAll(
    Object.fromEntries(
      Object.entries(readAll()).map(([k, a]) => {
        if (!a?.card || (k !== key && (!nonce || nonceOf(k) !== nonce))) return [k, a]
        const { card: _card, ...rest } = a
        return [k, rest]
      })
    )
  )
}

/** Чек кошика пройшов — усі його спроби закрито (склад могли міняти між спробами). */
export function finishCart(nonce, key) {
  writeAll(Object.fromEntries(Object.entries(readAll()).filter(([k]) => k !== key && (!nonce || nonceOf(k) !== nonce))))
}

/** Чек пройшов — спробу закрито: наступна покупка з тим самим кошиком — новий чек. */
export function finishAttempt(key) {
  const all = readAll()
  if (!(key in all)) return
  delete all[key]
  writeAll(all)
}

/**
 * Кошик очистили, не оплативши: спробу забуваємо. Схвалену банком картку без чека мовчки НЕ забуваємо (гроші вже списано): така
 * спроба лишається до кінця строку — у ключі мітка того кошика, тож інший кошик її однаково не підхопить.
 */
export function dropAttempt(key) {
  const all = readAll()
  const saved = all[key]
  if (!saved || (saved.card && Date.now() - (saved.card.at ?? 0) < CARD_TTL)) return
  delete all[key]
  writeAll(all)
}
