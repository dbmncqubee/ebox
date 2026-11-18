/**
 * Зміни груп товарів і правил знижок мережі (правило мережі «Групи товарів і знижки» — productGroups;
 * власник — завжди). Модель і розрахунки — lib/discounts.js.
 */
import { ensureGroupPath, groupsOf, normalizeRule, policyOf, withDescendants } from '@/lib/discounts'
import { canNetwork, getNetworksSnapshot, updateNetworkWithRule } from '@/lib/networks'
import { moveProductsToGroup } from '@/lib/products'
import { newId } from '@/lib/utils'

export class GroupError extends Error {
  constructor(message, field) {
    super(message)
    this.name = 'GroupError'
    this.field = field
  }
}

/**
 * Створити (без id) або змінити групу: { id?, name, parentId, discount }.
 * Назва — непорожня, без повторів серед сусідів; батько — не сама група і не її підгрупа.
 */
export async function saveGroup(networkId, data) {
  const name = String(data.name ?? '').trim().replace(/\s+/g, ' ')
  if (!name) throw new GroupError('Введіть назву групи', 'name')
  if (name.length > 100) throw new GroupError('Не більше 100 символів', 'name')
  let saved = null
  await updateNetworkWithRule(networkId, 'productGroups', (network) => {
    const groups = groupsOf(network)
    const parentId = data.parentId && groups.some((g) => g.id === data.parentId) ? data.parentId : null
    if (data.id && parentId && withDescendants(groups, data.id).has(parentId)) {
      throw new GroupError('Групу не можна вкласти саму в себе', 'parentId')
    }
    const lower = name.toLocaleLowerCase('uk')
    if (groups.some((g) => g.id !== data.id && (g.parentId ?? null) === parentId && g.name.toLocaleLowerCase('uk') === lower)) {
      throw new GroupError('Тут уже є група з такою назвою', 'name')
    }
    saved = { id: data.id ?? newId(), name, parentId, discount: normalizeRule(data.discount) }
    const exists = groups.some((g) => g.id === saved.id)
    return { ...network, productGroups: exists ? groups.map((g) => (g.id === saved.id ? saved : g)) : [...groups, saved] }
  })
  return saved
}

/**
 * Видалити групу: її підгрупи й товари переходять на рівень вище (у батьківську групу або без групи).
 */
export async function deleteGroup(networkId, groupId) {
  let parentId = null
  await updateNetworkWithRule(networkId, 'productGroups', (network) => {
    const groups = groupsOf(network)
    const group = groups.find((g) => g.id === groupId)
    if (!group) return network
    parentId = group.parentId
    return {
      ...network,
      productGroups: groups.filter((g) => g.id !== groupId).map((g) => (g.parentId === groupId ? { ...g, parentId } : g)),
    }
  })
  moveProductsToGroup(networkId, [groupId], parentId)
}

/**
 * Групи за шляхами з Excel («Напої / Пиво»): існуючі знаходить, яких немає — створює одним записом
 * (потрібне правило «Групи товарів і знижки»). → Map(шлях → id групи)
 */
export async function ensureGroups(networkId, paths) {
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  let groups = groupsOf(network)
  const ids = new Map()
  let created = 0
  for (const path of paths) {
    const result = ensureGroupPath(groups, path)
    groups = result.groups
    created += result.created
    ids.set(path, result.id)
  }
  if (created > 0 && canNetwork(network, 'productGroups')) {
    await updateNetworkWithRule(networkId, 'productGroups', (current) => ({ ...current, productGroups: groups }))
  } else if (created > 0) {
    for (const [path, id] of ids) if (!groupsOf(network).some((g) => g.id === id)) ids.set(path, '')
  }
  return ids
}

/** Знижки мережі: { enabled, maxPercent: number | null, notBelowCost }. */
export async function savePolicy(networkId, policy) {
  const clean = policyOf({ discountPolicy: policy })
  await updateNetworkWithRule(networkId, 'productGroups', (network) => ({ ...network, discountPolicy: clean }))
  return clean
}
