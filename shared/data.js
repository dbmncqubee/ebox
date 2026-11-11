// Спільні для сервера й сайту довідники: права, одиниці виміру, тарифи.

// --- Права учасників магазину. Власнику доступно все. ---
// Групи дій у порядку, в якому вони показані у вікні учасника: [ключ групи, дії]
// Права учасника — за сторінками EBox: сторінка (головний перемикач) і дії на ній. Вимкнули сторінку — вона зникає в учасника,
// а всі її дії вимикаються. [група, значок, право сторінки (null — дії без окремої сторінки), [дії]]
export const PERM_TREE = [
  ["sales", "point_of_sale", "sell", ["sell_discount", "bonus_spend", "fiscal_choice", "returns"]],
  ["shift", "lock_open", "shift", ["service_cash"]],
  ["products", "inventory_2", "products", ["product_add", "product_edit", "product_delete", "see_cost", "product_export", "product_import"]],
  ["orders", "shopping_cart_checkout", "orders", []],
  ["stock", "inventory", "stock_docs", ["stock_income", "stock_transfer", "stock_writeoff", "stock_inventory"]],
  ["customers", "group", "customers", ["customer_add", "customer_edit", "customer_delete", "bonus_balance", "bonuses"]],
  ["reports", "receipt_long", "reports", []],
  ["warehouses", "warehouse", "warehouses", ["warehouse_manage"]],
  // каси (комп'ютер — каса, керування касами) і друк з телефона на принтерах кас — без окремої сторінки
  ["tills", "print", null, ["till_bind", "tills_manage", "print_remote"]],
];
export const PERM_GROUPS = PERM_TREE.map(([group, , page, keys]) => [group, page ? [page, ...keys] : keys]);

// ключ → увімкнено для нового учасника
export const PERMISSIONS = Object.fromEntries(
  PERM_GROUPS.flatMap(([, keys]) => keys).map((k) => [k, ["sell", "bonus_spend", "till_bind", "products"].includes(k)]));

// Дія має сенс лише разом зі своєю сторінкою
export const PERM_DEPENDS = Object.fromEntries(PERM_TREE.flatMap(([, , page, keys]) => (page ? keys.map((k) => [k, page]) : [])));

// Готові шаблони: [ключ, іконка, дії]
export const PERM_PRESETS = [
  ["cashier", "point_of_sale", ["sell", "bonus_spend", "shift", "products", "till_bind", "print_remote"]],
  ["senior_cashier", "badge", ["sell", "sell_discount", "bonus_spend", "returns", "reports", "shift", "service_cash", "products",
    "customers", "customer_add", "customer_edit", "till_bind", "print_remote"]],
  ["merchandiser", "inventory", ["print_remote", "products", "product_add", "product_edit", "product_delete", "see_cost", "product_export", "product_import", "warehouses",
    "stock_docs", "stock_income", "stock_transfer", "stock_writeoff", "stock_inventory"]],
  ["accountant", "calculate", ["products", "see_cost", "product_export", "reports", "customers", "warehouses", "stock_docs"]],
  ["online", "local_shipping", ["orders", "sell", "returns", "products", "stock_docs", "stock_writeoff"]],
  ["manager", "manage_accounts", Object.keys(PERMISSIONS)],
];

// Лише відомі ключі; дія без своєї сторінки вимикається. Збережене до появи права «Товари й послуги» (сторінку тоді бачили всі) —
// сторінка лишається ввімкненою
export function normalizePerms(perms = {}) {
  const src = perms && !("products" in perms) ? { ...perms, products: true } : perms;
  const out = Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, !!src[k]]));
  for (const [key, parent] of Object.entries(PERM_DEPENDS)) if (!out[parent]) out[key] = false;
  return out;
}

// --- Одиниці виміру (набір і порядок як у ПРРО Приват24). Підпис — i18n «unit.<ключ>». ---
export const UNITS = ["pcs", "kg", "pack", "pair", "bottle", "jar", "portion", "service", "uah", "item", "g", "l", "ml",
  "m", "mm", "m2", "m3", "run_m", "box", "crate", "roll", "set", "kit", "block", "pallet", "packing", "t", "hour", "unit"];
// У цих одиницях кількість може бути лише цілою
export const WHOLE_UNITS = new Set(["pcs", "pack", "pair", "bottle", "jar", "portion", "service", "item", "box", "crate",
  "roll", "set", "kit", "block", "pallet", "packing", "unit"]);
export const DEFAULT_UNIT = "pcs";

// --- Тарифи (оплата — LiqPay) ---
// Період оплати → знижка, %: чим довше, тим дешевше
export const PERIODS = { 1: 0, 3: 5, 6: 10, 12: 15 };
export const MAX_PREPAID_MONTHS = 13;
// можливості понад базові: кілька складів, клієнти й бонуси, продажі онлайн (Prom, Rozetka, Нова пошта)
const FEATURES = ["warehouses", "customers", "online"];
// Безкоштовно — лише «Старт» на TRIAL_DAYS днів (один раз): з лімітами «Старту», без продажів онлайн, складів і бонусів
export const TRIAL_PLAN = "start";
// без лімітів: безстроковий доступ і сервер без оплати (BILLING_ENABLED=0)
export const FULL_LIMITS = { stores: null, members: null, features: FEATURES };
export const LIFETIME_LIMITS = FULL_LIMITS;
// «Бізнес» налаштовується: кількість магазинів (від min до max) × ціна за магазин; працівників — members у кожному
export const BUSINESS = { min: 4, max: 50, per_store: 129, members: 25 };
export const PLANS = [
  { id: "start", price: 249, icon: "storefront", limits: { stores: 1, members: 2, features: [] },
    name: "Старт", desc: "Один магазин і каса",
    features: ["1 магазин", "До 2 продавців", "Каса, ПРРО без абонплати", "Товари, запаси, звіти й Excel"],
    without: ["Prom, Rozetka й Нова пошта", "Кілька складів, клієнти й бонуси"] },
  { id: "pro", price: 449, icon: "store", popular: true, limits: { stores: 3, members: 10, features: FEATURES },
    name: "Про", desc: "Мережа до 3 магазинів і продажі онлайн",
    features: ["До 3 магазинів", "До 10 працівників у магазині", "Prom, Rozetka й Нова пошта", "Кілька складів, клієнти й бонуси"] },
  { id: "business", price: BUSINESS.per_store * BUSINESS.min, icon: "domain", custom: BUSINESS, limits: { stores: BUSINESS.min, members: BUSINESS.members, features: FEATURES },
    name: "Бізнес", desc: "Скільки потрібно магазинів",
    features: [`Від ${BUSINESS.min} до ${BUSINESS.max} магазинів`, `До ${BUSINESS.members} працівників у магазині`, "Усе з тарифу «Про»", `${BUSINESS.per_store} ₴ за магазин на місяць`] },
];
// Округлення як у Python (до парного на .5)
function pyRound(x) {
  const f = Math.floor(x), diff = x - f;
  if (Math.abs(diff - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}
// Магазинів у «Бізнесі»: у межах min…max (інші тарифи — фіксовані)
export const businessStores = (n) => Math.min(BUSINESS.max, Math.max(BUSINESS.min, Math.round(Number(n) || BUSINESS.min)));
// Ціна тарифу за місяць: «Бізнес» — за кількість магазинів
export const monthlyPrice = (plan, stores) => (plan.custom ? plan.custom.per_store * businessStores(stores) : plan.price);
// Сума до сплати, грн (ціла): ціна × місяці − знижка за період
export const totalPrice = (plan, months, stores) => pyRound(monthlyPrice(plan, stores) * months * (100 - PERIODS[months]) / 100);
export function priceTable(plan, stores) {
  if (!plan.price) return {};
  return Object.fromEntries(Object.entries(PERIODS).map(([m, d]) => {
    const total = totalPrice(plan, Number(m), stores);
    return [m, { total, per_month: pyRound(total / Number(m)), discount: d }];
  }));
}
export const plansWithPrices = () => PLANS.map((p) => ({ ...p, prices: priceTable(p) }));
