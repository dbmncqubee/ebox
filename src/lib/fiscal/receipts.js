/**
 * Документи ДПС із даних EBox: реквізити каси (ctx) і XML чеків, Z-звіту, службових документів.
 *
 * Тестова каса — документи з <TESTING>true</TESTING> (нефіскальні); бойова — справжні фіскальні чеки.
 * Бойові ввімкнено 2026-11-14 з явної згоди власника після перевірки тестовою касою з його КЕП на
 * справжній ДПС (зміна відкрилась: підпис із позначкою часу прийнято) — FISCAL_PRODUCTION.
 */

import { getNetworksSnapshot } from '@/lib/networks'
import { prroOf } from '@/lib/prro'

import { buildHead, isFiscalMode } from './docs.js'
import { rememberContext } from './engine.js'

export { isFiscalMode } from './docs.js'

/**
 * Реквізити каси для документів ДПС або null (каса не фіскалізується).
 * mode — режим зміни (тестова / бойова): у межах зміни документи однакові.
 */
export function fiscalContext({ networkId, storeId, registrarId, mode, cashierName }) {
  if (!isFiscalMode(mode)) return null
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  const prro = prroOf(network)
  const unit = prro?.units.find((u) => u.storeId === storeId)
  const registrar = unit?.registrars.find((r) => r.id === registrarId)
  if (!unit || !registrar) return null
  const head = buildHead(prro, unit, registrar, mode, cashierName)
  const ctx = { registrarId, fiscal: head.registrarFiscal, head }
  rememberContext(ctx)
  return ctx
}

export { checkDocument, serviceCashDocument, serviceDocument, zReportDocument } from './docs.js'
