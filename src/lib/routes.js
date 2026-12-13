/** Адреса страниц торговых сетей — в одном месте. */
/** Головна: мережі, магазини й склади (відкривається при запуску). */
export const networksPath = () => '/'
/** Архів магазинів і складів. */
/** «Архів»: у налаштуваннях мережі; без мережі («Усі мережі») — спільний. */
export const archivePath = (networkId) => (networkId ? `/networks/${networkId}/settings/archive` : '/archive')
export const networkPath = (networkId) => `/networks/${networkId}`
/** «Журнал» — хто, коли й що зробив (server/journal.js). */
export const journalPath = (networkId) => (networkId ? `/networks/${networkId}/settings/journal` : '/journal')
/** «Покупці» мережі чи окремого магазину (база покупців — своя в кожного бізнесу). */
export const customersPath = (networkId) => `/networks/${networkId}/customers`
/** «Постачальники» мережі чи окремої точки: картки, борги, оплати. */
export const suppliersPath = (networkId) => `/networks/${networkId}/suppliers`
/** «Звіти» мережі чи окремого магазину: виручка, прибуток, товари-лідери. */
/** «Графік» (власник 2026-12-13): свій графік; власнику — …/people/:userId, …/places[/network | /:kind/:itemId]. */
export const schedulePath = (networkId, ...rest) => [`/networks/${networkId}/schedule`, ...rest.filter(Boolean)].join('/')

export const reportsPath = (networkId) => `/networks/${networkId}/reports`
/** «Каса» мережі: робоче місце людини (або вибір — «Де ви сьогодні працюєте?»). */
export const networkSalePath = (networkId) => `/networks/${networkId}/sale`
const atQuery = (at) => (at ? `?at=${encodeURIComponent(at)}` : '')
/** «Чеки» мережі: усі магазини або один (at = 'stores:<id>'). */
export const networkReceiptsPath = (networkId, at) => `/networks/${networkId}/receipts${atQuery(at)}`
/** «Облік» мережі: усі точки або одна (at = 'stores:<id>' | 'warehouses:<id>'). */
export const networkStockPath = (networkId, at) => `/networks/${networkId}/stock${atQuery(at)}`
/** «Працівники» мережі чи окремої точки: хто де працює, що бачить і може (who — відкрита людина). */
export const peoplePath = (networkId, who) => `/networks/${networkId}/settings/people${who ? `?who=${encodeURIComponent(who)}` : ''}`
/** Налаштування мережі: розділ (немає — список; ПК — перший). */
export const settingsPath = (networkId, section) => `/networks/${networkId}/settings${section ? `/${section}` : ''}`
/** Налаштування магазину ('stores') / складу ('warehouses') мережі. */
export const pointSettingsPath = (networkId, kind, itemId) => `/networks/${networkId}/settings/${kind}/${itemId}`
/** «Магазини й склади» мережі: хто де працює (at — відкрита точка). */
export const pointsPath = (networkId) => `/networks/${networkId}/settings/points`
/** «Мережі» — усі мережі людини (з переключача мережі вгорі панелі); networkId — відкрита зараз мережа. */
export const networksListPath = (networkId) => `/networks/${networkId}/settings/networks`
/** Сторінка мережі targetId у «Мережах»: назва, робочий час, назви товарів, видалення (part: hours — підсторінка графіка). */
export const networkSettingsPath = (networkId, targetId = networkId, part) => `${networksListPath(networkId)}/${targetId}${part ? `/${part}` : ''}`
/** Підсторінка магазину чи складу (part: cash | people | hours | supply) — зі зведення на сторінці точки. */
export const pointPartPath = (networkId, kind, itemId, part) => `${pointSettingsPath(networkId, kind, itemId)}/${part}`
export const storePath = (networkId, storeId) => `/networks/${networkId}/stores/${storeId}`
/** Сторінка «Каса» магазину (кошик, зміна, оплата). */
export const salePath = (networkId, storeId) => `${storePath(networkId, storeId)}/sale`
/** Сторінка «Товари» магазину (таблиця товарів і панель подробиць). */
export const productsPath = (networkId, storeId) => `${storePath(networkId, storeId)}/products`
/**
 * «Товари» мережі (рішення власника 2026-11-20): товар один на всю мережу, тож сторінка — у мережі, а не в кожному
 * магазині; залишок — у вибраній точці (at = 'stores:<id>' | 'warehouses:<id>'). Окремий магазин — свої «Товари» в точці.
 */
export const networkProductsPath = (networkId, at) => `/networks/${networkId}/products${at ? `?at=${encodeURIComponent(at)}` : ''}`
/** Сторінка «Чеки» магазину (чеки, відкриття й закриття змін, повернення). */
export const receiptsPath = (networkId, storeId) => `${storePath(networkId, storeId)}/receipts`

/*
 * Точка мережі будь-якого виду (kind: 'stores' — магазин, 'warehouses' — склад):
 * її сторінка-папки, «Товари» й «Облік» мають однакову будову адрес.
 */
export const locationPath = (networkId, kind, id) => `/networks/${networkId}/${kind}/${id}`
export const locationProductsPath = (networkId, kind, id) => `${locationPath(networkId, kind, id)}/products`
export const locationStockPath = (networkId, kind, id, docId) =>
  `${locationPath(networkId, kind, id)}/stock${docId ? `/${docId}` : ''}`
