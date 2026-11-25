/**
 * Що зараз увімкнено в кожному розділі налаштувань — рядок під назвою на сторінці «Усі налаштування» (pages/settings-page):
 * глянув — і видно, не відкриваючи (рішення власника 2026-11-25: має бути зрозуміло будь-кому).
 */
import { bonusProgramOf } from '@/lib/bonus-core'
import { policyOf } from '@/lib/discounts-core'
import { labelTemplatesOf } from '@/lib/label-templates'
import { soloOf } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { roundingOf } from '@/lib/rounding'
import { daysOf, hoursSummary } from '@/lib/work-hours'
import { registrarsOf } from '@/lib/workplace'

const PEOPLE_FORMS = ['працівник', 'працівники', 'працівників']
const CASH_FORMS = ['каса', 'каси', 'кас']
const number = (n) => String(n).replace('.', ',')

const STATUS = {
  general: (n) => [n.name, soloOf(n) ? (soloOf(n).kind === 'stores' ? 'один магазин' : 'один склад') : 'кілька точок'],
  points: (n) => [n.stores.length > 0 && plural(n.stores.length, STORE_FORMS), n.warehouses.length > 0 && plural(n.warehouses.length, WAREHOUSE_FORMS)],
  point: (n) => [soloOf(n)?.item.name, soloOf(n)?.item.address || 'адресу не вказано'],
  people: (n) => [n.memberIds?.length ? plural(n.memberIds.length, PEOPLE_FORMS) : 'Крім вас, нікого'],
  hours: (n) => [daysOf(n.staffHours) ? hoursSummary(daysOf(n.staffHours)) : 'Без обмежень'],
  cash: (n) => {
    const all = n.stores.reduce((sum, s) => sum + registrarsOf(n, s.id).length, 0)
    return [all ? plural(all, CASH_FORMS) : 'Ще не підключено']
  },
  discounts: (n) => {
    const policy = policyOf(n)
    const bonus = bonusProgramOf(n)
    return [
      !policy.enabled ? 'Знижки вимкнено' : policy.maxPercent != null ? `Знижки до ${number(policy.maxPercent)} %` : 'Знижки дозволено',
      !bonus.enabled ? 'бонуси вимкнено' : bonus.type === 'percent' ? `бонуси ${number(bonus.percent)} %` : `бонуси ${number(bonus.amount)} за чек`,
    ]
  },
  currencies: (n) => [['Гривня', ...(n.currencies ?? []).map((c) => c.code)].join(', '), soloOf(n)?.kind !== 'warehouses' && (roundingOf(n).cash ? 'готівка до 10 коп.' : 'готівка без заокруглення')],
  print: (n) => [`Етикеток: ${labelTemplatesOf(n).length}`, 'один вигляд чека'],
}

/** Стан розділу одним рядком або '' (тоді показуємо, що всередині, — hint). */
export const settingsStatus = (network, key) => (STATUS[key] ? STATUS[key](network).filter(Boolean).join(' · ') : '')
