/**
 * Підакцизні товари й податок товару (власник 2026-12-09: «нужны все функции для работы любого бизнеса… выбор податковой
 * ставки давать выбирать только из допустимых… чтобы пользователь не натворил себе ничего»).
 *
 * Код УКТЗЕД — 10 цифр з накладної постачальника («2203 00 01 00»). У чеку ДПС обов’язковий для підакцизних товарів (лише група
 * — порушення); для звичайних — не потрібен. Готового відкритого довідника з повними кодами немає (ні в ДПС, ні на data.gov.ua),
 * тож код вписують, а EBox за першими 4 цифрами впізнає товарну позицію й чи вона підакцизна.
 *
 * Позиції (ПКУ ст. 215: алкоголь, пиво, тютюн, рідини для е-сигарет):
 *   retail5 — роздрібний акциз 5 % від ціни платить магазин (окремим податком у чеку);
 *   stamps  — на кожній одиниці марка акцизного податку (номер — у чек). Пиво — без марок.
 * ПЕРЕВІРИТИ перед чеками з акцизом: тютюн і рідини — за Фактами ICTV (2026-02-23) роздрібний 5 % з 2026 р. платить виробник чи
 * імпортер, а не магазин (ПКУ ст. 212); сидр і перрі без спирту — без марок (тут — з марками, власник може вимкнути).
 * Без залежностей від решти програми — перевіряється в Node.
 */

export const EXCISE_HEADINGS = {
  2203: { name: 'Пиво солодове', kind: 'alcohol', retail5: true, stamps: false },
  2204: { name: 'Вина виноградні натуральні', kind: 'alcohol', retail5: true, stamps: true },
  2205: { name: 'Вермути й інші ароматизовані вина', kind: 'alcohol', retail5: true, stamps: true },
  2206: { name: 'Інші зброджені напої (сидр, перрі, медовуха)', kind: 'alcohol', retail5: true, stamps: true },
  2207: { name: 'Спирт етиловий', kind: 'alcohol', retail5: true, stamps: true },
  2208: { name: 'Горілка, лікери й інші міцні напої', kind: 'alcohol', retail5: true, stamps: true },
  2402: { name: 'Сигари, сигарили й сигарети', kind: 'tobacco', retail5: false, stamps: true },
  2403: { name: 'Інший тютюн', kind: 'tobacco', retail5: false, stamps: true },
  2404: { name: 'Тютюн для нагрівання, рідини для е-сигарет', kind: 'tobacco', retail5: false, stamps: true },
}

/** Лише цифри коду (пробіли, крапки, дефіси з накладної — геть). */
export const uktzedDigits = (raw) => String(raw ?? '').replace(/\D/g, '')

/** Повний код — рівно 10 цифр. */
export const isUktzed = (raw) => /^\d{10}$/.test(uktzedDigits(raw))

/** «2203000100» → «2203 00 01 00» (так, як у накладних і в УКТЗЕД); неповний — групами, скільки вписано. */
export function formatUktzed(raw) {
  const d = uktzedDigits(raw).slice(0, 10)
  return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean).join(' ')
}

/** Підакцизна позиція коду (за першими 4 цифрами) або null. */
export function exciseHeading(raw) {
  const d = uktzedDigits(raw)
  return d.length >= 4 ? (EXCISE_HEADINGS[d.slice(0, 4)] ?? null) : null
}

/**
 * Акциз товару: null — не підакцизний; інакше { name, kind, retail5, stamps, perUnit }.
 * stamps — марка на кожну одиницю: за позицією, власник може змінити (product.exciseStamps true / false).
 * perUnit — марок на одиницю товару (набір із 3 пляшок — 3).
 */
export function exciseOf(product) {
  const heading = exciseHeading(product?.uktzed)
  if (!heading) return null
  const stamps = typeof product.exciseStamps === 'boolean' ? product.exciseStamps : heading.stamps
  return { ...heading, stamps, perUnit: stamps ? Math.max(1, Math.trunc(Number(product.stampsPerUnit) || 1)) : 0 }
}

/**
 * Що можна в ставці ПДВ товару — лише з даних податкової (ключ КЕП → каси з ДПС):
 *   'nokey'   — кас з ДПС ще немає (не додали ключ чи не отримали каси) — ставку не вибрати;
 *   'nokasa'  — каси з ДПС є, але жодної не вибрано в магазині — ставку не вибрати;
 *   'payer'   — платник ПДВ (господарська одиниця з ІПН) — лише ставки ПДВ;
 *   'free'    — не платник — «Без ПДВ», вибору немає.
 * prro — network.prro з ДПС (lib/prro prroOf) або null; hasKasa — хоч одна каса мережі з ПРРО.
 */
export function vatChoice({ prro, hasKasa }) {
  if (!prro) return 'nokey'
  if (!hasKasa) return 'nokasa'
  return prro.units?.some((u) => u.ipn) ? 'payer' : 'free'
}
