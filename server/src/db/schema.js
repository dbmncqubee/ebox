// Опис таблиць EBox (knex): назва → колонки. ORDER — порядок створення (зовнішні ключі).
// Нова колонка в наявній таблиці — допишіть її сюди й у ADDED (db/migrate.js): під час запуску додасться сама.
import { config } from "../config.js";

const isMysql = /^mysql/.test(config.DATABASE_URL);
export const T = {};   // назва → функція опису колонок

function dt(t, name) { return t.specificType(name, isMysql ? "DATETIME(3)" : "datetime"); }
function money(t, name, p = 12, s = 2) { return t.decimal(name, p, s); }

T.users = (t) => {
  t.increments("id");
  t.text("first_name").notNullable();
  t.text("last_name").notNullable();
  t.text("middle_name").notNullable();
  t.string("email", 512).notNullable().unique();
  t.string("username", 32).notNullable().unique();
  t.string("password_hash", 255).notNullable();
  t.string("avatar", 64).nullable();
  t.string("theme", 5).notNullable().defaultTo("auto");
  dt(t, "created_at").notNullable();
};
T.user_sessions = (t) => {
  t.increments("id");
  t.integer("user_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.string("token", 64).notNullable().unique();
  t.string("user_agent", 255).notNullable().defaultTo("");
  t.string("ip", 45).notNullable().defaultTo("");
  dt(t, "created_at").notNullable();
  dt(t, "last_seen").notNullable();
  t.index("user_id");
};
T.networks = (t) => {
  t.increments("id");
  t.integer("owner_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.string("name", 120).notNullable();
  dt(t, "created_at").notNullable();
  // справжня мережа (створена користувачем або з кількох магазинів); у окремого магазину мережа прихована
  t.boolean("named").notNullable().defaultTo(false);
  t.boolean("bonus_enabled").notNullable().defaultTo(false);
  t.string("bonus_mode", 8).notNullable().defaultTo("percent");
  money(t, "bonus_value").notNullable().defaultTo(0);
  money(t, "bonus_min_total").notNullable().defaultTo(0);
  money(t, "bonus_max").notNullable().defaultTo(0);
  t.index("owner_id");
};
T.stores = (t) => {
  // продавати товар, якого немає на залишку (прийшов, але ще не оприбуткований): залишок іде в мінус, інвентаризація вирівняє
  t.boolean("sell_negative").notNullable().defaultTo(false);
  t.increments("id");
  t.integer("owner_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("name", 120).notNullable();
  t.string("address", 255).notNullable().defaultTo("");
  dt(t, "created_at").notNullable();
  t.string("usd_rate_mode", 8).notNullable().defaultTo("nbu");
  t.decimal("usd_rate_manual", 10, 4).nullable();
  // вагові штрихкоди: етикетки з вагою (префікс — як у вагах; у штрихкоді лише вага; shared/scale.js)
  t.boolean("scale_on").notNullable().defaultTo(true);
  t.string("scale_prefix", 3).notNullable().defaultTo("22");
  // підакцизні: роздрібний акцизний податок 5% окремим рядком у чеку; години продажу алкоголю (рішення області / громади)
  t.boolean("retail_excise").notNullable().defaultTo(true);
  t.boolean("alc_limit").notNullable().defaultTo(false);
  t.string("alc_from", 5).notNullable().defaultTo("08:00");
  t.string("alc_to", 5).notNullable().defaultTo("22:00");
  // платник ПДВ: ставка й літера в кожному рядку чека, сума ПДВ за ставками (shared/vat.js); vat_rate — ставка товарів без своєї
  t.boolean("vat_payer").notNullable().defaultTo(false);
  t.string("vat_rate", 4).notNullable().defaultTo("20");
  t.boolean("billing_paused").notNullable().defaultTo(false);
  // вигляд таблиці товарів: колонки й порядок, шрифт, розмір, жирний (JSON; shared/productTable.js); null — як за замовчуванням
  t.text("product_cols").nullable();
  t.index("owner_id"); t.index("network_id");
};
T.warehouses = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("name", 120).notNullable();
  t.string("address", 255).notNullable().defaultTo("");
  t.boolean("is_store").notNullable().defaultTo(false);
  dt(t, "created_at").notNullable();
  t.index("network_id");
};
T.store_warehouses = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("warehouse_id").unsigned().notNullable().references("warehouses.id").onDelete("CASCADE");
  t.unique(["store_id", "warehouse_id"]);
};
// Категорії товарів мережі — дерево (parent_id), як групи на Prom: «Автохімія» → «Мастила» → «Моторні». Товар — в одній
// категорії (products.category_id) або без неї. На Prom кожна категорія — своя група (category_links).
T.categories = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("parent_id").unsigned().nullable();                      // null — верхній рівень
  t.string("name", 120).notNullable();
  t.string("source", 10).notNullable().defaultTo("");               // «prom» — прийшла з групи Prom (товари перенесли в неї)
  dt(t, "created_at").notNullable();
  t.index("network_id");
};
T.products = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("number").notNullable();
  t.string("sku", 32).notNullable();
  t.string("code", 64).notNullable().defaultTo("");              // код товару (свій, необов'язковий): у таблицях і на Prom / Rozetka
  t.string("name", 200).notNullable();
  money(t, "purchase_price").notNullable().defaultTo(0);
  t.string("purchase_currency", 3).notNullable().defaultTo("UAH");
  money(t, "sale_price").notNullable().defaultTo(0);
  t.string("sale_currency", 3).notNullable().defaultTo("UAH");
  // додаткова ціна — лише для майданчиків (Prom, Rozetka; яку вивантажувати — у підключенні): null — така сама, як основна
  money(t, "market_price").nullable();
  t.string("market_currency", 3).notNullable().defaultTo("UAH");
  t.string("unit", 8).notNullable().defaultTo("pcs");
  t.string("uktzed", 10).notNullable().defaultTo("");              // код УКТЗЕД (4/6/8/10 цифр) — у чеку ПРРО
  t.boolean("excise").notNullable().defaultTo(false);              // підакцизний: при продажу скануються акцизні марки
  t.string("vat", 4).notNullable().defaultTo("");                  // ставка ПДВ товару (shared/vat.js); "" — як у магазині
  t.integer("plu").nullable();
  t.text("description").nullable();
  t.string("bonus_mode", 8).notNullable().defaultTo("inherit");
  money(t, "bonus_value").notNullable().defaultTo(0);
  t.string("bonus_when", 8).notNullable().defaultTo("always");
  t.string("promo_mode", 8).notNullable().defaultTo("none");
  money(t, "promo_value").notNullable().defaultTo(0);
  t.date("promo_from").nullable();
  t.date("promo_to").nullable();
  // на яку ціну акція: main — основна (магазин), market — додаткова (майданчики), both — обидві (тоді додаткова = основна)
  t.string("promo_scope", 8).notNullable().defaultTo("both");
  t.boolean("is_recipe").notNullable().defaultTo(false);
  t.integer("category_id").unsigned().nullable().references("categories.id").onDelete("SET NULL");
  t.text("params").nullable();                                    // характеристики, як на Prom / Rozetka: JSON [[назва, значення], …]
  dt(t, "created_at").notNullable();
  t.unique(["network_id", "number"]);
  t.unique(["network_id", "sku"]);
};
// Додаткові категорії товару (крім основної products.category_id): товар видно в кожній з них — у фільтрі EBox і на сайті
T.product_categories = (t) => {
  t.increments("id");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.integer("category_id").unsigned().notNullable().references("categories.id").onDelete("CASCADE");
  t.integer("position").notNullable().defaultTo(0);
  t.unique(["product_id", "category_id"]);
  t.index("category_id");
};
// Групи варіантів: одна модель із будь-якими властивостями (колір, розмір, об'єм…). Кожен варіант — звичайний товар
// зі своїм артикулом і залишком. options — JSON [{name, values: [...], photos, price}]: чи залежать від властивості фото й ціна
T.variant_groups = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("name", 200).notNullable();
  t.text("options").notNullable();
  dt(t, "created_at").notNullable();
  t.index("network_id");
};
// Товар у групі: vals — JSON-масив значень у порядку властивостей групи (["Чорний", "M"])
T.product_variants = (t) => {
  t.increments("id");
  t.integer("product_id").unsigned().notNullable().unique().references("products.id").onDelete("CASCADE");
  t.integer("group_id").unsigned().notNullable().references("variant_groups.id").onDelete("CASCADE");
  t.text("vals").notNullable();
  t.index("group_id");
};
T.recipe_items = (t) => {
  t.increments("id");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.integer("component_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.decimal("qty", 14, 4).notNullable().defaultTo(0);
  t.integer("position").notNullable().defaultTo(0);
  t.index("product_id"); t.index("component_id");
};
T.stock = (t) => {
  t.increments("id");
  t.integer("warehouse_id").unsigned().notNullable().references("warehouses.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.decimal("quantity", 12, 3).notNullable().defaultTo(0);
  t.decimal("min_stock", 12, 3).notNullable().defaultTo(1);
  t.unique(["warehouse_id", "product_id"]);
  t.index("product_id");
};
T.product_photos = (t) => {
  t.increments("id");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.string("filename", 255).notNullable();
  t.integer("order").notNullable().defaultTo(0);
  dt(t, "created_at").notNullable();
  t.index("product_id");
};
// Довідник постачальників мережі (як у Checkbox): назва, контакти. Товару можна призначити постачальника (не обов'язково) —
// кошик замовлення ділиться за ними на окремі замовлення.
T.suppliers = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("name", 120).notNullable();
  t.string("phone", 32).notNullable().defaultTo("");
  t.string("email", 120).notNullable().defaultTo("");
  t.string("note", 255).notNullable().defaultTo("");
  dt(t, "created_at").notNullable();
  t.unique(["network_id", "name"]);
};
// Постачальник товару (один на товар)
T.product_supplier_links = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.integer("supplier_id").unsigned().notNullable().references("suppliers.id").onDelete("CASCADE");
  t.unique(["product_id"]);
  t.index("supplier_id");
};
// Документи руху товару: прихід, списання, інвентаризація. Залишок змінюється в момент проведення; документ лише для історії.
T.stock_documents = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("warehouse_id").unsigned().nullable().references("warehouses.id").onDelete("SET NULL");
  t.string("warehouse_name", 120).notNullable().defaultTo("");
  t.string("kind", 12).notNullable();                    // income | transfer | writeoff | inventory
  t.integer("to_warehouse_id").unsigned().nullable();      // переміщення: куди (звідки — warehouse_id)
  t.string("to_warehouse_name", 120).notNullable().defaultTo("");
  // переміщення — у два кроки: requested (запит) → transit (відправлено, у дорозі) → received (прийнято); rejected / canceled.
  // Порожньо — документ проведено одразу (решта видів і давні переміщення)
  t.string("status", 12).notNullable().defaultTo("");
  dt(t, "sent_at").nullable();
  t.string("sent_by", 120).notNullable().defaultTo("");
  dt(t, "received_at").nullable();
  t.string("received_by", 120).notNullable().defaultTo("");
  t.string("reply", 255).notNullable().defaultTo("");      // причина відхилення / скасування
  t.integer("number").unsigned().notNullable();
  t.integer("supplier_id").unsigned().nullable().references("suppliers.id").onDelete("SET NULL");
  t.string("supplier_name", 120).notNullable().defaultTo("");
  t.string("comment", 255).notNullable().defaultTo("");
  t.decimal("total", 14, 2).notNullable().defaultTo(0);   // у гривні: закупівля (прихід), собівартість списаного, різниця інвентаризації
  t.integer("user_id").unsigned().nullable().references("users.id").onDelete("SET NULL");
  t.string("author", 120).notNullable().defaultTo("");
  dt(t, "created_at").notNullable();
  t.index(["store_id", "kind"]);
};
// Незавершені документи «Запасів» — спільні: їх бачать і продовжують усі, кому дозволено цей вид документа.
// state_json — поточний стан (shared/stockDraft.js), version — лічильник змін (основа для злиття роботи без зв'язку).
T.stock_drafts = (t) => {
  t.increments("id");
  t.string("uid", 40).notNullable().unique();
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("kind", 12).notNullable();                    // income | writeoff | inventory
  t.string("status", 10).notNullable();                  // open → posting → posted | dropped
  t.integer("version").unsigned().notNullable().defaultTo(0);
  t.text("state_json", "mediumtext").notNullable();
  t.integer("user_id").unsigned().nullable().references("users.id").onDelete("SET NULL");
  t.string("author", 120).notNullable().defaultTo("");   // хто почав
  t.string("closed_by", 120).notNullable().defaultTo("");
  t.integer("doc_id").unsigned().nullable();
  dt(t, "created_at").notNullable();
  dt(t, "updated_at").notNullable();
  t.index(["store_id", "status"]);
};
// Журнал операцій незавершеного документа: хто, що й коли додав. after_json — рядок товару після операції
// (applied = false — операція чекає вибору в розбіжності). ver — версія документа після операції.
T.stock_draft_ops = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("draft_id").unsigned().notNullable().references("stock_drafts.id").onDelete("CASCADE");
  t.string("uid", 40).notNullable();
  t.string("src", 40).notNullable().defaultTo("");       // пристрій (браузер / програма для ПК)
  t.integer("user_id").unsigned().nullable();
  t.string("author", 120).notNullable().defaultTo("");
  t.string("type", 10).notNullable();
  t.integer("product_id").nullable();
  t.text("data_json").notNullable();
  t.integer("base").unsigned().notNullable().defaultTo(0);
  t.integer("ver").unsigned().notNullable().defaultTo(0);
  t.boolean("offline").notNullable().defaultTo(false);
  t.boolean("applied").notNullable().defaultTo(true);
  t.text("after_json").nullable();
  dt(t, "created_at").notNullable();
  t.unique(["store_id", "uid"]);
  t.index(["draft_id", "product_id"]);
};
T.stock_document_lines = (t) => {
  t.increments("id");
  t.integer("doc_id").unsigned().notNullable().references("stock_documents.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().nullable().references("products.id").onDelete("SET NULL");
  t.string("sku", 64).notNullable().defaultTo("");
  t.string("name", 200).notNullable().defaultTo("");
  t.string("unit", 16).notNullable().defaultTo("pcs");
  t.decimal("qty", 14, 3).notNullable().defaultTo(0);      // прихід — надійшло, списання — списано, інвентаризація — фактично
  t.decimal("before", 14, 3).notNullable().defaultTo(0);
  t.decimal("after", 14, 3).notNullable().defaultTo(0);
  t.decimal("to_before", 14, 3).nullable();                // переміщення: залишок на складі «куди» до й після
  t.decimal("to_after", 14, 3).nullable();
  t.decimal("req_qty", 14, 3).nullable();                 // переміщення за запитом: скільки просили
  t.decimal("got_qty", 14, 3).nullable();                 // скільки прийняли (менше відправленого — нестача)
  t.decimal("buy_price", 14, 2).nullable();
  t.string("buy_currency", 3).nullable();
  t.decimal("sale_price", 14, 2).nullable();
  t.string("sale_currency", 3).nullable();
  t.decimal("cost_uah", 14, 2).nullable();                 // ціна закупівлі одиниці в гривні на момент документа
  t.index("doc_id");
};
T.customers = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("phone", 512).notNullable();
  t.text("last_name").notNullable();
  t.text("first_name").notNullable();
  t.text("middle_name").notNullable();
  money(t, "bonus_balance").notNullable().defaultTo(0);
  t.text("note").notNullable();
  dt(t, "created_at").notNullable();
  t.unique(["network_id", "phone"]);
};
T.workstations = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("name", 60).notNullable();
  t.string("token_hash", 64).nullable();
  t.string("device_name", 80).nullable();
  t.string("app_version", 20).nullable();
  t.string("terminal_info", 160).nullable();
  t.boolean("terminal_ok").notNullable().defaultTo(false);
  dt(t, "bound_at").nullable();
  dt(t, "last_seen").nullable();
  dt(t, "created_at").notNullable();
  // друк з телефонів / ноутбуків через цю касу: принтери, які ПК віддає ({receipt, label} → {name, label}; null — не віддає),
  // зовнішній IP (та сама мережа = той самий IP) і коли ПК востаннє забирав завдання
  t.text("printers").nullable();
  // каса ПРРО (фіскальний номер з податкової), підключена до цієї каси власником; одна каса ПРРО — лише в одній касі
  t.string("fiscal_num", 20).nullable();
  t.string("public_ip", 64).nullable();
  dt(t, "print_seen").nullable();
  t.index("store_id");
};
T.prro_shifts = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("fiscal_num", 20).notNullable();
  t.boolean("testing").notNullable().defaultTo(false);
  dt(t, "opened_at").notNullable();
  t.string("opened_by", 150).nullable();
  t.integer("key_user_id").unsigned().nullable().references("users.id").onDelete("SET NULL");
  t.string("signer_name", 150).nullable();
  t.string("open_doc_num", 40).nullable();
  dt(t, "closed_at").nullable();
  t.string("closed_by", 150).nullable();
  t.string("z_doc_num", 40).nullable();
  t.text("totals_json").nullable();
  // пристрій, на якому відкрито зміну (lib/device.js): продаж з іншого — лише після «Перенести зміну сюди»
  t.string("device_id", 64).nullable();
  t.string("device_name", 120).nullable();
  t.index("store_id");
};
T.receipts = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("number").notNullable();
  t.integer("user_id").unsigned().nullable().references("users.id").onDelete("SET NULL");
  t.string("payment", 8).notNullable();
  money(t, "total").notNullable();
  money(t, "cash_part").nullable();
  t.integer("workstation_id").unsigned().nullable().references("workstations.id").onDelete("SET NULL");
  t.string("workstation_name", 60).nullable();
  t.string("card_rrn", 32).nullable();
  t.string("card_auth", 16).nullable();
  t.string("card_pan", 24).nullable();
  t.string("card_tid", 16).nullable();
  t.string("card_bank", 40).nullable();
  money(t, "cash_given").nullable();
  money(t, "change").nullable();
  t.text("items_json").notNullable();
  t.string("kind", 8).notNullable().defaultTo("sale");
  t.integer("parent_id").unsigned().nullable().references("receipts.id").onDelete("SET NULL");
  t.string("fiscal_number", 20).nullable();
  t.string("fiscal_status", 8).notNullable().defaultTo("none");
  t.boolean("fiscal_testing").notNullable().defaultTo(false);
  t.string("fiscal_error", 500).nullable();
  t.string("fiscal_uid", 40).nullable();
  dt(t, "fiscal_at").nullable();
  t.string("prro_fn", 20).nullable();
  t.string("cashier", 150).nullable();
  t.integer("customer_id").unsigned().nullable().references("customers.id").onDelete("SET NULL");
  t.string("customer_phone", 512).nullable();
  t.text("customer_name").nullable();
  money(t, "bonus_earned").notNullable().defaultTo(0);
  money(t, "bonus_spent").notNullable().defaultTo(0);
  money(t, "bonus_balance_after").nullable();
  dt(t, "created_at").notNullable();
  // продано без зв'язку (програма для ПК): ID операції з каси (повтор синхронізації не створює дубль),
  // номер, надрукований на чеку («О3-17» — каса 3, 17-й офлайн-чек), і фіскальний номер офлайн-документа ДПС
  t.string("offline_uid", 40).nullable();
  t.string("offline_number", 24).nullable();
  t.string("fiscal_offline", 48).nullable();
  t.unique(["store_id", "number"]);
  t.index(["store_id", "created_at"]);
};
T.bonus_entries = (t) => {
  t.increments("id");
  t.integer("customer_id").unsigned().notNullable().references("customers.id").onDelete("CASCADE");
  t.integer("store_id").unsigned().nullable().references("stores.id").onDelete("SET NULL");
  t.integer("receipt_id").unsigned().nullable().references("receipts.id").onDelete("SET NULL");
  t.string("kind", 12).notNullable();
  money(t, "amount").notNullable();
  dt(t, "created_at").notNullable();
  t.index("customer_id");
};
T.store_members = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("user_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.text("perms_json").notNullable();
  dt(t, "created_at").notNullable();
  t.string("prro_key_id", 80).nullable();
  t.unique(["store_id", "user_id"]);
};
T.activity_log = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("user_id").unsigned().nullable().references("users.id").onDelete("SET NULL");
  t.string("user_name", 150).notNullable().defaultTo("");
  t.string("action", 32).notNullable();
  t.text("params_json").notNullable();
  dt(t, "created_at").notNullable();
  t.index(["store_id", "id"]);
};
T.prro_settings = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().unique().references("stores.id").onDelete("CASCADE");
  t.string("mode", 8).notNullable().defaultTo("off");
  t.string("fiscal_num", 20).nullable();
  t.integer("local_num").nullable();
  t.string("tin", 10).nullable();
  t.string("ipn", 12).nullable();
  t.string("org_name", 256).nullable();
  t.string("point_name", 256).nullable();
  t.string("point_addr", 256).nullable();
  t.integer("next_local_num").notNullable().defaultTo(1);
  t.integer("shift_id").unsigned().nullable().references("prro_shifts.id").onDelete("SET NULL");
  dt(t, "last_check_at").nullable();
  t.boolean("last_check_ok").notNullable().defaultTo(false);
  t.text("last_check_json").nullable();
  dt(t, "live_since").nullable();
  t.boolean("shared_key").notNullable().defaultTo(true);
  // каси ПРРО, що вже пройшли тестовий режим і працювали в бойовому: перемикання на них (інша каса магазину) лишає бойовий
  t.text("live_fns").nullable();
  t.boolean("auto_close").notNullable().defaultTo(false);          // автозакриття зміни (Z-звіт) щодня о auto_close_at за Києвом
  t.string("auto_close_at", 5).notNullable().defaultTo("23:50");
  t.text("operators_json").nullable();
  t.string("owner_op", 80).nullable();
  dt(t, "operators_at").nullable();
  dt(t, "updated_at").nullable();
  // офлайн-режим ПРРО: каса (ПК), якій дозволено видавати фіскальні чеки без зв'язку, і дані поточної офлайн-сесії
  // з податкової (ідентифікатор і «секретне число» для фіскальних номерів офлайн-документів)
  t.integer("offline_ws_id").unsigned().nullable();
  t.string("offline_session_id", 32).nullable();
  t.string("offline_seed", 32).nullable();
  t.integer("offline_next").nullable();
};
T.fiscal_docs = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("shift_id").unsigned().nullable().references("prro_shifts.id").onDelete("SET NULL");
  t.integer("receipt_id").unsigned().nullable().references("receipts.id").onDelete("SET NULL");
  t.string("kind", 12).notNullable();
  t.boolean("testing").notNullable().defaultTo(false);
  t.string("prro_fn", 20).nullable();
  t.string("uid", 40).nullable();
  t.integer("local_num").nullable();
  t.string("fiscal_num", 40).nullable();
  money(t, "amount").nullable();
  t.string("status", 8).notNullable().defaultTo("sent");
  t.string("error", 500).nullable();
  t.text("xml", isMysql ? "mediumtext" : undefined).nullable();
  t.text("ticket", isMysql ? "mediumtext" : undefined).nullable();
  t.string("user_name", 150).nullable();
  dt(t, "created_at").notNullable();
  // офлайн-документ: підписаний на касі (base64) — так він і йде в пакеті до податкової
  t.text("signed", isMysql ? "mediumtext" : undefined).nullable();
  t.boolean("offline").notNullable().defaultTo(false);
  t.index("store_id"); t.index("receipt_id");
};
// Операції, що прийшли з каси після роботи без зв'язку: uid — ID з каси (повтор не виконується вдруге),
// ref_id — що створено (чек, товар)
T.offline_ops = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("uid", 40).notNullable();
  t.string("kind", 12).notNullable();
  t.integer("ref_id").nullable();
  dt(t, "created_at").notNullable();
  t.unique(["store_id", "uid"]);
};
// Ключі API магазину (свій інтернет-магазин, 1С тощо читають товари, ціни й залишки). Сам ключ не зберігається —
// лише його SHA-256 (token_hash) і перші знаки (prefix), щоб власник упізнав ключ у списку.
T.api_tokens = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("name", 80).notNullable();
  t.string("prefix", 16).notNullable();
  t.string("token_hash", 64).notNullable().unique();
  t.text("token_enc").nullable();          // сам ключ, зашифрований (lib/crypto enc) — щоб власник міг показати й скопіювати його будь-коли
  t.integer("created_by").unsigned().nullable().references("users.id").onDelete("SET NULL");
  dt(t, "created_at").notNullable();
  dt(t, "last_used_at").nullable();
  t.integer("requests").notNullable().defaultTo(0);
  t.index("store_id");
};
T.prro_keys = (t) => {
  t.increments("id");
  t.integer("user_id").unsigned().notNullable().unique().references("users.id").onDelete("CASCADE");
  t.text("key_enc", isMysql ? "mediumtext" : undefined).notNullable();
  t.text("password_enc").nullable();
  t.text("certs_enc", isMysql ? "mediumtext" : undefined).nullable();
  t.text("info_json").nullable();
  dt(t, "created_at").notNullable();
};
// Шаблони друку магазину: етикетки (кілька, один — основний) і чек (один на магазин). data_json — shared/print.js
T.print_templates = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("kind", 8).notNullable();
  t.string("name", 60).notNullable().defaultTo("");
  t.text("data_json", isMysql ? "mediumtext" : undefined).notNullable();
  t.boolean("is_default").notNullable().defaultTo(false);
  dt(t, "updated_at").notNullable();
  t.index(["store_id", "kind"]);
};
// Основний шаблон етикетки кожного магазину (шаблони етикеток спільні для мережі, а основний у кожного магазину свій)
T.print_defaults = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.string("kind", 8).notNullable();
  t.integer("template_id").unsigned().notNullable().references("print_templates.id").onDelete("CASCADE");
  t.unique(["store_id", "kind"]);
};
T.subscriptions = (t) => {
  t.increments("id");
  t.integer("user_id").unsigned().notNullable().unique().references("users.id").onDelete("CASCADE");
  t.string("plan_id", 20).notNullable().defaultTo("start");
  t.string("status", 12).notNullable().defaultTo("new");
  dt(t, "period_end").nullable();
  t.boolean("auto_renew").notNullable().defaultTo(true);
  t.integer("months").notNullable().defaultTo(1);
  t.integer("stores").nullable();                              // «Бізнес»: скільки магазинів оплачено
  t.boolean("trial_used").notNullable().defaultTo(false);
  t.text("card_token").nullable();
  t.text("card_mask").nullable();
  t.string("card_brand", 16).nullable();
  t.string("card_bank", 40).nullable();
  dt(t, "card_unlinked_at").nullable();
  dt(t, "created_at").notNullable();
};
T.billing_payments = (t) => {
  t.increments("id");
  t.integer("user_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.string("plan_id", 20).notNullable();
  t.string("kind", 10).notNullable().defaultTo("checkout");
  t.integer("months").notNullable().defaultTo(1);
  t.integer("stores").nullable();                              // «Бізнес»: за скільки магазинів платіж
  money(t, "amount").notNullable();
  t.string("reference", 64).notNullable().unique();
  t.string("invoice_id", 64).nullable().unique();
  t.string("status", 12).notNullable().defaultTo("created");
  t.string("failure", 255).nullable();
  dt(t, "created_at").notNullable();
  dt(t, "paid_at").nullable();
  t.index("user_id");
};

// ---------- Продажі онлайн: майданчики (Prom, далі Rozetka…), їхні товари й замовлення ----------
// Підключення майданчика — на мережу (каталог один). Токен — у сховищі секретів (vaultEncrypt).
T.channel_accounts = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.string("kind", 12).notNullable();                      // prom
  t.string("name", 120).notNullable().defaultTo("");
  t.text("token_enc").notNullable();
  t.boolean("enabled").notNullable().defaultTo(true);
  // куди йдуть замовлення: fixed — у магазин store_id; stock — у перший зі store_ids, де є весь товар
  t.string("route_mode", 8).notNullable().defaultTo("fixed");
  t.integer("store_id").unsigned().nullable().references("stores.id").onDelete("SET NULL");
  t.text("store_ids_json").nullable();                     // магазини, що продають онлайн (за пріоритетом); їхні залишки — на майданчик
  // «Керувати товарами з EBox»: ціна й залишок, а товарам, які створив EBox, — ще назва, опис, фото й категорія
  t.boolean("manage").notNullable().defaultTo(true);
  // покупці виконаних замовлень — у базу клієнтів і бонуси їм за правилами бонусної програми мережі (якщо вона ввімкнена)
  t.boolean("bonus").notNullable().defaultTo(false);
  // яку ціну вивантажувати на майданчик: market — додаткова (немає — основна), main — основна
  t.string("price_kind", 8).notNullable().defaultTo("market");
  dt(t, "orders_cursor").nullable();                       // замовлення, змінені після цього часу (UTC), ще не забрані
  dt(t, "products_at").nullable();                         // коли востаннє завантажено товари майданчика
  dt(t, "synced_at").nullable();
  t.string("last_error", 500).nullable();
  dt(t, "error_at").nullable();
  t.integer("fails").notNullable().defaultTo(0);
  dt(t, "next_try_at").nullable();
  dt(t, "created_at").notNullable();
  // Вигрузка товарів EBox на майданчик (поки Prom): файл товарів за секретним посиланням + імпорт через API
  t.string("feed_token", 40).nullable();
  t.string("import_id", 40).nullable();                          // запущений імпорт (поки не завершився)
  t.string("import_status", 16).notNullable().defaultTo("");     // running | done | partial | failed
  dt(t, "import_at").nullable();                                  // коли запущено останній імпорт
  dt(t, "import_done_at").nullable();
  t.text("import_result").nullable();                            // підсумок Prom (JSON: створено, оновлено, помилки)
  t.string("import_error", 500).nullable();
  dt(t, "import_retry_at").nullable();
  t.text("feed_groups").nullable();                              // групи у файлі товарів: {cats, target} (знімок на час імпорту)
  t.index("network_id");
};
// Товари EBox, які вигружаються на майданчик. state: on — продається; off — знято (на майданчику «немає в наявності»).
// sent_hash — зміст (назва, опис, фото…), який майданчик уже отримав; queued_hash — що пішло в імпорт, що ще триває.
T.channel_exports = (t) => {
  t.increments("id");
  t.integer("account_id").unsigned().notNullable().references("channel_accounts.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().notNullable().references("products.id").onDelete("CASCADE");
  t.string("state", 4).notNullable().defaultTo("on");
  t.string("sent_hash", 40).nullable();
  t.string("queued_hash", 40).nullable();
  dt(t, "added_at").notNullable();
  t.unique(["account_id", "product_id"]);
  t.index("product_id");
};
// Категорія EBox ↔ група Prom підключення. file_id — номер групи у файлі товарів (Prom впізнає групу за ним): у групи, що
// прийшла з Prom, — її номер Prom, у категорії, створеної в EBox, — «c<номер>»; prom_id — номер групи на Prom («» — Prom
// її ще не створив: створить з першими товарами цієї категорії).
T.category_links = (t) => {
  t.increments("id");
  t.integer("account_id").unsigned().notNullable().references("channel_accounts.id").onDelete("CASCADE");
  t.integer("category_id").unsigned().notNullable().references("categories.id").onDelete("CASCADE");
  t.string("file_id", 40).notNullable();
  t.string("prom_id", 40).notNullable().defaultTo("");
  t.unique(["account_id", "category_id"]);
};
// Товар майданчика ↔ товар EBox. product_id = null — ще не зіставлено.
T.channel_offers = (t) => {
  t.increments("id");
  t.integer("account_id").unsigned().notNullable().references("channel_accounts.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().nullable().references("products.id").onDelete("SET NULL");
  t.string("remote_id", 40).notNullable();
  t.string("external_id", 64).notNullable().defaultTo("");
  t.string("sku", 64).notNullable().defaultTo("");
  t.string("name", 255).notNullable().defaultTo("");
  t.string("image", 500).notNullable().defaultTo("");
  money(t, "price").nullable();
  t.string("currency", 3).notNullable().defaultTo("UAH");
  t.string("presence", 16).notNullable().defaultTo("");
  t.decimal("quantity", 12, 3).nullable();
  t.string("status", 24).notNullable().defaultTo("");
  t.string("match", 8).notNullable().defaultTo("");        // auto | manual | ""
  t.decimal("pushed_qty", 12, 3).nullable();               // що EBox востаннє відправив на майданчик
  money(t, "pushed_price").nullable();
  t.boolean("gone").notNullable().defaultTo(false);        // товару вже немає на майданчику
  t.boolean("ebox").notNullable().defaultTo(false);        // товар створив EBox (вигрузка): його EBox і видаляє з майданчика
  t.string("group_name", 160).notNullable().defaultTo("");  // група товару на сайті майданчика (Prom)
  t.string("group_id", 40).notNullable().defaultTo("");    // її номер на Prom
  dt(t, "updated_at").notNullable();
  t.unique(["account_id", "remote_id"]);
  t.index("product_id");
};
T.orders = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().references("networks.id").onDelete("CASCADE");
  t.integer("store_id").unsigned().nullable().references("stores.id").onDelete("SET NULL");
  t.integer("account_id").unsigned().nullable().references("channel_accounts.id").onDelete("SET NULL");
  t.string("source", 12).notNullable();                    // prom | rozetka | site (власний сайт через API)
  t.string("remote_id", 40).notNullable();
  // new → accepted → shipped → done; canceled. На майданчику — remote_status / remote_status_name
  t.string("status", 10).notNullable().defaultTo("new");
  t.string("remote_status", 24).notNullable().defaultTo("");
  t.string("remote_status_name", 120).notNullable().defaultTo("");
  // товар: reserved — відкладено на складах магазину; written — списано (документ stock_doc_id); returned — повернуто
  t.string("stock_state", 10).notNullable().defaultTo("none");
  t.integer("stock_doc_id").unsigned().nullable().references("stock_documents.id").onDelete("SET NULL");
  t.boolean("short").notNullable().defaultTo(false);       // у магазині не вистачає товару або є не зіставлені позиції
  t.text("customer_name").nullable();                      // персональні дані — зашифровані (enc)
  t.text("customer_phone").nullable();
  t.text("customer_email").nullable();
  t.text("customer_note").nullable();
  t.string("delivery_name", 160).notNullable().defaultTo("");
  t.string("delivery_provider", 20).notNullable().defaultTo("");
  t.text("delivery_address").nullable();
  t.string("ttn", 40).notNullable().defaultTo("");
  t.string("delivery_status", 60).notNullable().defaultTo("");
  t.string("payment_name", 160).notNullable().defaultTo("");
  t.string("payment_status", 16).notNullable().defaultTo("");
  money(t, "total").notNullable().defaultTo(0);
  money(t, "delivery_cost").notNullable().defaultTo(0);
  t.string("cancel_reason", 255).notNullable().defaultTo("");
  // доставка з майданчика: W2W (відділення) / W2D (адреса)…; відділення одержувача за даними майданчика
  t.string("delivery_type", 8).notNullable().defaultTo("");
  t.string("delivery_wh", 40).notNullable().defaultTo("");
  // Нова пошта: накладна, створена з EBox (np_ref), куди (місто й відділення), стан посилки
  t.string("np_ref", 40).nullable();
  t.string("np_city_ref", 40).nullable();
  t.string("np_city", 160).nullable();
  t.string("np_wh_ref", 40).nullable();
  t.string("np_wh", 255).nullable();
  t.integer("np_status_code").nullable();
  t.string("np_status", 255).nullable();
  t.string("np_eta", 20).nullable();
  // клієнт бази, якому зараховано замовлення (і скільки бонусів нараховано) — щоб не нарахувати двічі й повернути при поверненні
  t.integer("bonus_customer_id").unsigned().nullable();
  money(t, "bonus_earned").notNullable().defaultTo(0);
  // замовлення з власного сайту (API /api/v1/orders): скільки бонусів списано і з кого; після повернення (скасування) клієнта знято
  money(t, "bonus_spent").notNullable().defaultTo(0);
  t.integer("bonus_spent_customer_id").unsigned().nullable();
  money(t, "discount").notNullable().defaultTo(0);         // знижка сайту (промокод) — уже вирахувана з total
  money(t, "np_cost").nullable();
  money(t, "np_cod").nullable();
  t.string("np_error", 500).nullable();                    // чому не вдалося створити ТТН автоматично
  dt(t, "np_checked_at").nullable();
  t.string("received_on", 10).nullable();                  // день, коли покупець отримав товар (РРРР-ММ-ДД): від нього 14 днів на повернення
  dt(t, "remote_created_at").nullable();
  dt(t, "created_at").notNullable();
  dt(t, "updated_at").notNullable();
  t.unique(["account_id", "remote_id"]);
  t.index(["network_id", "status"]);
  t.index(["store_id", "status"]);
};
T.order_lines = (t) => {
  t.increments("id");
  t.integer("order_id").unsigned().notNullable().references("orders.id").onDelete("CASCADE");
  t.integer("product_id").unsigned().nullable().references("products.id").onDelete("SET NULL");
  t.string("remote_product_id", 40).notNullable().defaultTo("");
  t.string("sku", 64).notNullable().defaultTo("");
  t.string("name", 255).notNullable().defaultTo("");
  t.string("image", 500).notNullable().defaultTo("");
  t.string("unit", 24).notNullable().defaultTo("");
  t.decimal("qty", 12, 3).notNullable().defaultTo(0);
  money(t, "price").notNullable().defaultTo(0);
  money(t, "sum").notNullable().defaultTo(0);
  t.index("order_id"); t.index("product_id");
};
// Нова пошта мережі: ключ API (у сховищі секретів), відправник, звідки відправляє кожен магазин, умови й автоматика
T.np_settings = (t) => {
  t.increments("id");
  t.integer("network_id").unsigned().notNullable().unique().references("networks.id").onDelete("CASCADE");
  t.text("key_enc").notNullable();
  t.string("sender_ref", 40).notNullable().defaultTo("");
  t.string("sender_name", 255).notNullable().defaultTo("");
  t.text("senders_json").nullable();                       // {store_id: {contact_ref, contact, phone, city_ref, city, wh_ref, wh}}
  t.string("payer", 10).notNullable().defaultTo("Recipient");  // хто платить за доставку: Recipient | Sender
  t.string("cod", 8).notNullable().defaultTo("money");      // післяплата для неоплачених: none | money (грошовий переказ) | control (контроль оплати)
  t.string("description", 120).notNullable().defaultTo("");
  t.decimal("weight", 8, 3).notNullable().defaultTo(1);
  t.integer("length").notNullable().defaultTo(30);
  t.integer("width").notNullable().defaultTo(20);
  t.integer("height").notNullable().defaultTo(10);
  t.string("auto", 10).notNullable().defaultTo("off");     // ТТН сама: off | new (одразу) | accepted (коли прийнято)
  t.boolean("auto_ship").notNullable().defaultTo(true);    // посилку прийняла НП → замовлення «Відправлене» (товар списується)
  t.boolean("auto_done").notNullable().defaultTo(true);    // посилку отримали → «Виконане» (і на Prom)
  t.string("last_error", 500).nullable();
  dt(t, "created_at").notNullable();
};
// Історія замовлення: надійшло, прийнято, ТТН, скасовано… (і хто це зробив)
T.order_events = (t) => {
  t.increments("id");
  t.integer("order_id").unsigned().notNullable().references("orders.id").onDelete("CASCADE");
  t.string("kind", 24).notNullable();
  t.text("params_json").notNullable();
  t.string("user_name", 150).notNullable().defaultTo("");
  dt(t, "created_at").notNullable();
  t.index("order_id");
};

// Кошик користувача в магазині — спільний для всіх його пристроїв (routes/stores/cartSync.js): усі кошики, версія для зміни без конфліктів
T.user_carts = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("user_id").unsigned().notNullable().references("users.id").onDelete("CASCADE");
  t.text("data").notNullable();
  t.integer("version").notNullable().defaultTo(1);
  dt(t, "updated_at").notNullable();
  t.unique(["store_id", "user_id"]);
};
// Завдання друку з телефона / ноутбука на принтер каси (ПК з програмою EBox у тій самій мережі)
T.print_jobs = (t) => {
  t.increments("id");
  t.integer("store_id").unsigned().notNullable().references("stores.id").onDelete("CASCADE");
  t.integer("workstation_id").unsigned().notNullable().references("workstations.id").onDelete("CASCADE");
  t.integer("user_id").unsigned().nullable();
  t.string("kind", 10).notNullable();                 // receipt | label
  t.string("printer", 200).notNullable();
  t.string("title", 200).notNullable();
  t.text("html", "mediumtext").notNullable();
  t.text("opts").notNullable();                       // {width, height, dir, copies}
  t.string("status", 12).notNullable();               // queued → printing → done | error
  t.string("error", 300).nullable();
  dt(t, "created_at").notNullable();
  dt(t, "done_at").nullable();
  t.index(["workstation_id", "status"]);
};
// Порядок має значення (зовнішні ключі)
export const ORDER = ["users", "user_sessions", "networks", "stores", "warehouses", "store_warehouses", "categories", "products", "product_categories", "variant_groups", "product_variants",
  "recipe_items", "stock", "product_photos", "suppliers", "product_supplier_links", "stock_documents", "stock_document_lines", "stock_drafts", "stock_draft_ops", "customers", "workstations", "prro_shifts", "receipts", "bonus_entries",
  "store_members", "activity_log", "prro_settings", "fiscal_docs", "prro_keys", "print_templates", "print_defaults", "subscriptions", "billing_payments",
  "channel_accounts", "category_links", "channel_offers", "channel_exports", "orders", "order_lines", "order_events", "np_settings", "offline_ops", "api_tokens", "print_jobs", "user_carts"];
