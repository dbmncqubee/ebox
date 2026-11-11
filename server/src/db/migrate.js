// Під час запуску: створити відсутні таблиці, додати нові колонки (ADDED), прибрати старі таблиці (REMOVED)
// і разово перенести дані після змін (кожне перенесення — лише коли щойно з'явилась його колонка).
import { config } from "../config.js";
import { db, insert, nowSql } from "../db.js";
import { T, ORDER } from "./schema.js";

const isMysql = /^mysql/.test(config.DATABASE_URL);

export async function migrate() {
  for (const name of ORDER) {
    if (!(await db.schema.hasTable(name))) {
      await db.schema.createTable(name, (t) => {
        T[name](t);
        if (isMysql) { t.charset("utf8mb4"); t.collate("utf8mb4_unicode_ci"); }
      });
    }
  }
  const added = await addColumns();
  await dropRemoved();
  // «Керувати залишком» / «Керувати ціною» → один перемикач «Керувати товарами з EBox»
  if (added.has("channel_accounts.manage") && await db.schema.hasColumn("channel_accounts", "push_stock")) {
    await db("channel_accounts").where({ push_stock: false, push_price: false }).update({ manage: false });
  }
  // «Замовлення з Prom і Rozetka» в бонусній програмі (одна позначка на мережу) → позначка в кожному підключенні
  if (added.has("channel_accounts.bonus") && await db.schema.hasColumn("networks", "bonus_orders")) {
    const ids = (await db("networks").where({ bonus_orders: true }).select("id")).map((r) => r.id);
    if (ids.length) await db("channel_accounts").whereIn("network_id", ids).update({ bonus: true });
  }
  await migrateGroups();
  if (added.has("categories.source")) await dropImportedGroups();
  // основні шаблони етикеток (раніше — позначка is_default у шаблоні свого магазину) → print_defaults
  for (const r of await db("print_templates").whereIn("kind", ["label", "weight"]).where({ is_default: true }).select("id", "store_id", "kind")) {
    if (!(await db("print_defaults").where({ store_id: r.store_id, kind: r.kind }).first("id"))) await db("print_defaults").insert({ store_id: r.store_id, kind: r.kind, template_id: r.id });
  }
  await db("print_templates").whereIn("kind", ["label", "weight"]).where({ is_default: true }).update({ is_default: false });
  // тарифи: колишній «Бізнес» (3 магазини, 10 працівників) — тепер «Про»; новий «Бізнес» — з кількістю магазинів (stores)
  await db("subscriptions").where({ plan_id: "business" }).whereNull("stores").update({ plan_id: "pro" });
  await assignPlu();
  // мережі з кількох магазинів — справжні мережі (з тих часів, коли окремої ознаки ще не було)
  const chains = (await db("stores").select("network_id").count({ n: "id" }).groupBy("network_id")).filter((r) => Number(r.n) > 1).map((r) => r.network_id);
  if (chains.length) await db("networks").whereIn("id", chains).where("named", false).update({ named: true });
}

// Групи Prom, створені в EBox (channel_groups, попередня версія), → категорії EBox зі зв'язком з Prom;
// група вигрузки товару (channel_exports.group_ref = «e:…») → категорія товару. «p:<номер Prom>» переносить prom-categories.js.
async function migrateGroups() {
  if (!(await db.schema.hasTable("channel_groups"))) return;
  const rows = await db("channel_groups").orderBy("id");
  const accs = new Map((await db("channel_accounts").select("id", "network_id")).map((a) => [a.id, a.network_id]));
  const catOf = new Map();                                            // «e:<ext>» → id категорії
  const left = [...rows];
  for (let pass = 0; left.length && pass < 12; pass++) {
    for (const g of [...left]) {
      const pr = g.parent_ref || "";
      if (pr.startsWith("e:") && !catOf.has(pr)) continue;               // спершу батько
      const net = accs.get(g.account_id);
      left.splice(left.indexOf(g), 1);
      if (!net) continue;
      const id = await insert(db, "categories", { network_id: net, parent_id: pr.startsWith("e:") ? catOf.get(pr) : null, name: g.name, created_at: nowSql() });
      catOf.set(`e:${g.ext_id}`, id);
      await db("category_links").insert({ account_id: g.account_id, category_id: id, file_id: g.ext_id, prom_id: g.prom_id || "" });
    }
  }
  if (await db.schema.hasColumn("channel_exports", "group_ref")) {
    for (const r of await db("channel_exports").where("group_ref", "like", "e:%").select("product_id", "group_ref")) {
      if (catOf.has(r.group_ref)) await db("products").where({ id: r.product_id }).whereNull("category_id").update({ category_id: catOf.get(r.group_ref) });
    }
    await db("channel_exports").where("group_ref", "like", "e:%").update({ group_ref: "" });
  }
  await db.schema.dropTable("channel_groups");
}

// Раніше всі групи Prom (і коренева) самі ставали категоріями EBox. Тепер у EBox — лише ваші категорії: такі
// «прийшлі» без товарів (і без ваших підкатегорій) прибираємо, а ті, де є товари, лишаються — ними вже користуються.
async function dropImportedGroups() {
  const ids = (await db("category_links").whereRaw("file_id = prom_id").whereNot("file_id", "like", "c%").select("category_id")).map((r) => r.category_id);
  if (!ids.length) return;
  for (let i = 0; i < ids.length; i += 500) await db("categories").whereIn("id", ids.slice(i, i + 500)).update({ source: "prom" });
  for (let pass = 0; pass < 20; pass++) {
    const empty = await db("categories as c").where("c.source", "prom")
      .whereNotExists(db("products").whereRaw("products.category_id = c.id").select(db.raw("1")))
      .whereNotExists(db("categories as k").whereRaw("k.parent_id = c.id").select(db.raw("1")))
      .pluck("c.id");
    if (!empty.length) break;
    await db("category_links").whereIn("category_id", empty).del();
    await db("categories").whereIn("id", empty).del();
  }
}

// Вагові товари (кг, г) без коду ваг — отримують найменший вільний код у своїй мережі (для етикеток з вагою)
async function assignPlu() {
  const rows = await db("products").whereIn("unit", ["kg", "g"]).whereNull("plu").where("is_recipe", false).select("id", "network_id").orderBy("id");
  if (!rows.length) return;
  const taken = new Map();
  for (const r of await db("products").whereNotNull("plu").select("network_id", "plu")) {
    if (!taken.has(r.network_id)) taken.set(r.network_id, new Set());
    taken.get(r.network_id).add(Number(r.plu));
  }
  for (const r of rows) {
    const set = taken.get(r.network_id) || new Set();
    taken.set(r.network_id, set);
    let n = 1;
    while (set.has(n)) n++;
    set.add(n);
    await db("products").where({ id: r.id }).update({ plu: n });
  }
}

// Колонки, додані після створення таблиці: на вже робочій базі їх додаємо (createTable їх не додасть).
// Означення колонки береться з опису таблиці T — виконуємо його, пропускаючи все, крім цієї колонки.
const ADDED = {
  categories: ["source"],
  workstations: ["printers", "public_ip", "print_seen", "fiscal_num"],
  api_tokens: ["token_enc"],
  products: ["uktzed", "excise", "plu", "category_id", "params", "code", "market_price", "market_currency", "promo_scope", "vat"],
  networks: ["named"],
  stores: ["sell_negative", "retail_excise", "alc_limit", "alc_from", "alc_to", "scale_on", "scale_prefix", "product_cols", "vat_payer", "vat_rate"],
  prro_shifts: ["device_id", "device_name"],
  stock_documents: ["to_warehouse_id", "to_warehouse_name", "status", "sent_at", "sent_by", "received_at", "received_by", "reply"],
  stock_document_lines: ["to_before", "to_after", "req_qty", "got_qty"],
  prro_settings: ["live_fns", "auto_close", "auto_close_at", "offline_ws_id", "offline_session_id", "offline_seed", "offline_next"],
  receipts: ["offline_uid", "offline_number", "fiscal_offline"],
  fiscal_docs: ["signed", "offline"],
  channel_offers: ["ebox", "group_name", "group_id"],
  subscriptions: ["stores"],
  billing_payments: ["stores"],
  channel_accounts: ["manage", "bonus", "price_kind", "feed_token", "import_id", "import_status", "import_at", "import_done_at", "import_result", "import_error", "import_retry_at", "feed_groups"],
  orders: ["delivery_type", "delivery_wh", "np_ref", "np_city_ref", "np_city", "np_wh_ref", "np_wh", "np_status_code", "np_status", "np_eta", "np_cost", "np_cod", "np_error", "np_checked_at", "bonus_customer_id", "bonus_earned", "bonus_spent", "bonus_spent_customer_id", "discount", "received_on"],
};
const SKIP = new Proxy({}, { get: () => () => SKIP });     // «порожній» ланцюжок: .notNullable().defaultTo(…) нічого не роблять
const onlyColumn = (t, column) => new Proxy(t, { get: (b, m) => (...args) => (args[0] === column ? b[m](...args) : SKIP) });
// Повертає щойно додані колонки («таблиця.колонка») — для разових перенесень даних
async function addColumns() {
  const added = new Set();
  for (const [table, columns] of Object.entries(ADDED)) for (const column of columns) {
    if (!(await db.schema.hasColumn(table, column))) { await db.schema.alterTable(table, (t) => T[table](onlyColumn(t, column))); added.add(`${table}.${column}`); }
  }
  return added;
}

// Старий модуль «Запаси» (документи руху, переміщення, замовлення, коди з накладних) прибрано — його таблиці й записи журналу видаляємо.
const REMOVED = ["stock_doc_lines", "stock_docs", "purchase_order_lines", "purchase_orders", "transfer_lines", "transfers", "product_codes", "product_suppliers"];
async function dropRemoved() {
  const left = [];
  for (const name of REMOVED) if (await db.schema.hasTable(name)) left.push(name);
  if (!left.length) return;
  if (isMysql) await db.raw("SET FOREIGN_KEY_CHECKS = 0");
  try { for (const name of left) await db.schema.dropTable(name); }
  finally { if (isMysql) await db.raw("SET FOREIGN_KEY_CHECKS = 1"); }
  await db("activity_log").where("action", "like", "transfer.%").orWhere("action", "like", "order.%")
    .orWhereIn("action", ["stock_doc", "supplier.export", "supplier.edited", "supplier.deleted", "supplier.assigned"]).del();
}
