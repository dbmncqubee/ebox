import { useEffect } from 'react'
import { matchPath, useLocation } from 'react-router-dom'

import { useNetworks } from '@/hooks/use-networks'
import { soloOf } from '@/lib/networks'

/*
 * «Де я» — поточне місце (DESIGN.md, «Оболонка»): мережа, магазин чи склад. Один перемикач угорі лівої панелі
 * змінює його і в роботі, і в налаштуваннях. Звідки береться:
 *   сторінка місця (/networks/:id/…)          — з адреси;
 *   налаштування місця (/networks/:id/…/settings) — теж з адреси;
 *   інші сторінки (Головна, Журнал, Архів)     — останнє відкрите місце (ebox.place на цьому пристрої);
 *   ще нічого не відкривали                    — перше місце людини.
 * Мережа з однієї точки — «просто магазин»: її місце — сама точка.
 * Посилання на місце (ref): { n: networkId, k?: 'stores' | 'warehouses', i?: itemId } (без k — мережа).
 */

const KEY = 'ebox.place'
const KINDS = ['stores', 'warehouses']

const readSaved = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch {
    return null
  }
}
const save = (ref) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(ref))
  } catch {
    // немає сховища (приватне вікно) — пам’ятаємо лише на цій сторінці
  }
}

/** Посилання на місце з адреси сторінки (або null). */
export function refFromLocation(pathname, search = '') {
  const point = matchPath('/networks/:n/:k/:i/*', pathname)
  if (point && KINDS.includes(point.params.k)) return { n: point.params.n, k: point.params.k, i: point.params.i }
  const net = matchPath('/networks/:n/*', pathname)
  return net ? { n: net.params.n } : null
}

/** Посилання → місце { network, kind: 'network' | 'stores' | 'warehouses', item, solo, ref } (немає такого — null). */
export function resolvePlace(networks, ref) {
  const network = ref && networks.find((n) => n.id === ref.n)
  if (!network) return null
  const solo = soloOf(network)
  if (ref.k) {
    const item = network[ref.k]?.find((x) => x.id === ref.i)
    if (item) return { network, kind: ref.k, item, solo: Boolean(solo), ref: { n: network.id, k: ref.k, i: item.id } }
  }
  if (solo) return { network, kind: solo.kind, item: solo.item, solo: true, ref: { n: network.id, k: solo.kind, i: solo.item.id } }
  return { network, kind: 'network', item: null, solo: false, ref: { n: network.id } }
}

/** Перше місце людини: перша точка першого бізнесу (мережа без точок — сама мережа). */
function firstPlace(networks) {
  for (const network of networks) {
    const kind = KINDS.find((k) => network[k].length > 0)
    if (kind) return resolvePlace(networks, { n: network.id, k: kind, i: network[kind][0].id })
  }
  return networks[0] ? resolvePlace(networks, { n: networks[0].id }) : null
}

/** Поточне місце («Де я»); fromUrl — чи воно саме з адреси (сторінка місця чи налаштування місця). */
export function useCurrentPlace() {
  const networks = useNetworks()
  const { pathname, search } = useLocation()
  const fromUrl = resolvePlace(networks, refFromLocation(pathname, search))
  const place = fromUrl ?? resolvePlace(networks, readSaved()) ?? firstPlace(networks)
  return { place, fromUrl: Boolean(fromUrl), networks, pathname }
}

/** Запам’ятати місце з адреси (раз на зміну) — щоб на «Головній» і в «Журналі» панель лишалась на ньому. */
export function useRememberPlace() {
  const networks = useNetworks()
  const { pathname, search } = useLocation()
  const ref = resolvePlace(networks, refFromLocation(pathname, search))?.ref
  const key = ref ? `${ref.n}/${ref.k ?? ''}/${ref.i ?? ''}` : ''
  useEffect(() => {
    if (ref) save(ref)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/** Назва місця для людини: «Садова», «Кав’ярні». */
export const placeTitle = (place) => (place?.item ? place.item.name : (place?.network.name ?? ''))

/** Підпис під назвою: «Магазин · мережа «Кав’ярні»», «Мережа · 3 точки», окремий магазин — «Магазин». */
export function placeSubtitle(place) {
  if (!place) return ''
  if (place.kind === 'network') {
    const n = place.network.stores.length + place.network.warehouses.length
    return `Мережа · ${n} ${n === 1 ? 'точка' : n >= 2 && n <= 4 ? 'точки' : 'точок'}`
  }
  const kind = place.kind === 'stores' ? 'Магазин' : 'Склад'
  return place.solo ? kind : `${kind} · мережа «${place.network.name}»`
}

