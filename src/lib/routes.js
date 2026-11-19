/** Адреса страниц торговых сетей — в одном месте. */
/** Головна: мережі, магазини й склади (відкривається при запуску). */
export const networksPath = () => '/'
/** Архів магазинів і складів. */
export const archivePath = () => '/archive'
export const networkPath = (networkId) => `/networks/${networkId}`
/** «Звіти» — на головній: усі бізнеси людини, декларація ФОП, історія звітів. */
export const reportsPagePath = () => '/reports'
/** «Журнал» — хто, коли й що зробив (server/journal.js). */
export const journalPath = () => '/journal'
/** «Покупці» мережі чи окремого магазину (база покупців — своя в кожного бізнесу). */
export const customersPath = (networkId) => `/networks/${networkId}/customers`
export const storePath = (networkId, storeId) => `/networks/${networkId}/stores/${storeId}`
export const warehousePath = (networkId, warehouseId) =>
  `/networks/${networkId}/warehouses/${warehouseId}`
/** Сторінка «Каса» магазину (кошик, зміна, оплата). */
export const salePath = (networkId, storeId) => `${storePath(networkId, storeId)}/sale`
/** Сторінка «Товари» магазину (таблиця товарів і панель подробиць). */
export const productsPath = (networkId, storeId) => `${storePath(networkId, storeId)}/products`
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
export const locationStockPath = (networkId, kind, id, docId) =>
  `${locationPath(networkId, kind, id)}/stock${docId ? `/${docId}` : ''}`

/* ---------- налаштування: у кожного обʼєкта свої (дизайн 2026-11-19) ---------- */
/** Налаштування мережі (спільне для всіх її точок): /networks/:id/settings/:tab? */
export const networkSettingsPath = (networkId, tab) => `/networks/${networkId}/settings${tab ? `/${tab}` : ''}`
/** Налаштування магазину / складу (лише ця точка; окремий магазин — усе його): …/settings/:tab? */
export const locationSettingsPath = (networkId, kind, id, tab) => `${locationPath(networkId, kind, id)}/settings${tab ? `/${tab}` : ''}`
/** Мій акаунт: профіль, безпека, ключ КЕП. */
export const accountPath = (tab) => `/account${tab ? `/${tab}` : ''}`
/** Цей пристрій: вигляд, звук, принтери, система, про програму. */
export const devicePath = (tab) => `/device${tab ? `/${tab}` : ''}`
/** «Ще» на телефоні: решта розділів і налаштування. */
export const morePath = () => '/more'
