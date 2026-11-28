/** Адреса страниц торговых сетей — в одном месте. */
/** Головна: мережі, магазини й склади (відкривається при запуску). */
export const networksPath = () => '/'
/** Архів магазинів і складів. */
/** «Архів»: у налаштуваннях мережі; без мережі («Усі мережі») — спільний. */
export const archivePath = (networkId) => (networkId ? `/networks/${networkId}/settings/archive` : '/archive')
export const networkPath = (networkId) => `/networks/${networkId}`
/** «Звіти» — на головній: усі бізнеси людини, декларація ФОП, історія звітів. */
export const reportsPagePath = () => '/reports'
/** «Журнал» — хто, коли й що зробив (server/journal.js). */
export const journalPath = (networkId) => (networkId ? `/networks/${networkId}/settings/journal` : '/journal')
/** «Покупці» мережі чи окремого магазину (база покупців — своя в кожного бізнесу). */
export const customersPath = (networkId) => `/networks/${networkId}/customers`
/** Замовлення з сайту (pages/orders-page.jsx). */
export const ordersPath = (networkId) => `/networks/${networkId}/orders`
/** «Постачальники» мережі чи окремої точки: картки, борги, оплати. */
export const suppliersPath = (networkId) => `/networks/${networkId}/suppliers`
/** «Фінанси»: витрати й чистий прибуток. */
export const financePath = (networkId) => `/networks/${networkId}/finance`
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
/** «Магазини й склади» мережі: хто де працює, прив’язані комп’ютери (at — відкрита точка). */
export const pointsPath = (networkId) => `/networks/${networkId}/settings/points`
export const storePath = (networkId, storeId) => `/networks/${networkId}/stores/${storeId}`
export const warehousePath = (networkId, warehouseId) =>
  `/networks/${networkId}/warehouses/${warehouseId}`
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
/** Сторінка «Облік» магазину (прихід, списання, інвентаризація); docId — документ (чернетка). */
export const stockPath = (networkId, storeId, docId) =>
  `${storePath(networkId, storeId)}/stock${docId ? `/${docId}` : ''}`

/*
 * Точка мережі будь-якого виду (kind: 'stores' — магазин, 'warehouses' — склад):
 * її сторінка-папки, «Товари» й «Облік» мають однакову будову адрес.
 */
export const locationPath = (networkId, kind, id) => `/networks/${networkId}/${kind}/${id}`
export const locationProductsPath = (networkId, kind, id) => `${locationPath(networkId, kind, id)}/products`
/** Товар окремою сторінкою (вкладкою) — Obsidian, етап 3. */
export const productRecordPath = (networkId, kind, id, productId) => `${locationProductsPath(networkId, kind, id)}/${productId}`
export const locationStockPath = (networkId, kind, id, docId) =>
  `${locationPath(networkId, kind, id)}/stock${docId ? `/${docId}` : ''}`
