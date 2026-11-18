/**
 * Хто платник і яку декларацію подає — САМЕ, з облікової картки Електронного кабінету ДПС (ключ КЕП власника):
 *   ФОП 1 або 2 групи  → F0103407, раз на рік (60 днів після року): ЄП і військовий збір — фіксовані на місяць;
 *   ФОП 3 групи        → F0103309, наростаючим підсумком щокварталу (40 днів після кварталу), 5 % або 3 % з ПДВ;
 *   юрособа 3 групи    → декларація ЄП юридичної особи (J-форма), щокварталу (40 днів), 5 % або 3 % з ПДВ;
 *   загальна система   → EBox декларацію не формує (ПДФО / податок на прибуток, ПДВ — бухгалтер), лише дані.
 * РНОКПП (10 цифр) — ФОП, код ЄДРПОУ (8 цифр) — юрособа. Групу кабінет не віддав — як досі: ФОП 3 групи.
 * Останній відомий тип — на пристрої (ebox.taxRegime.<мережа>), щоб плитки строків були й без інтернету.
 */
import { DECLARATION_PERIODS } from '@/lib/declaration'

const QUARTERS = DECLARATION_PERIODS.map((p) => ({ ...p, dueDays: 40 }))
const YEAR_ONLY = [{ ...DECLARATION_PERIODS[3], dueDays: 60 }]

export const REGIMES = {
  fop12: { key: 'fop12', title: 'ФОП 1–2 групи', form: 'F0103407', periods: YEAR_ONLY, builds: true },
  fop3: { key: 'fop3', title: 'ФОП 3 групи', form: 'F0103309', periods: QUARTERS, builds: true },
  company3: { key: 'company3', title: 'Юридична особа, 3 група', form: null, periods: QUARTERS, builds: false },
  general: { key: 'general', title: 'Загальна система оподаткування', form: null, periods: [], builds: false },
}

/** card — облікова картка з кабінету ({ tin, group, vatPayer, singleTax }) → тип платника { ...REGIMES[x], group, vat }. */
export function regimeOf(card) {
  const tin = String(card?.tin ?? '').trim()
  const company = /^\d{8}$/.test(tin)
  const group = String(card?.group ?? '').replace(/\D/g, '')
  const vat = Boolean(card?.vatPayer)
  let key
  if (group === '1' || group === '2') key = company ? 'general' : 'fop12' // юрособи в 1–2 групі не буває
  else if (group === '3') key = company ? 'company3' : 'fop3'
  else if (card?.singleTax === false) key = 'general' // кабінет прямо каже: не платник єдиного податку
  else key = company ? 'company3' : 'fop3' // групу не знайшли — як досі
  return { ...REGIMES[key], group: group || null, vat, company }
}

const storeKey = (networkId) => `ebox.taxRegime.${networkId}`

export function savedRegime(networkId) {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(networkId)) ?? 'null')
    return raw?.key && REGIMES[raw.key] ? { ...REGIMES[raw.key], group: raw.group ?? null, vat: Boolean(raw.vat), company: Boolean(raw.company) } : null
  } catch {
    return null
  }
}

export function saveRegime(networkId, regime) {
  try {
    localStorage.setItem(storeKey(networkId), JSON.stringify({ key: regime.key, group: regime.group, vat: regime.vat, company: regime.company }))
  } catch {
    // сховище недоступне — візьмемо з кабінету наступного разу
  }
}
