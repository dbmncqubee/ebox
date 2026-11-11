// Магазини: список, створення, налаштування, видалення і «контекст» магазину для кожної його сторінки.
import { db, insert, nowSql, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, invalid, formErrors, textRule } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { Store, userStores } from "../../lib/model.js";
import { D, ZERO, num } from "../../lib/money.js";
import { nbuRate } from "../../lib/currency.js";
import { kyiv, kyivDate, kyivToday } from "../../lib/time.js";
import { buildPng } from "../../lib/barcode.js";
import * as activity from "../../lib/activity.js";
import { storeState } from "../../services/billing/access.js";
import products from "./products.js";
import variants from "./variants.js";
import sales from "./sales.js";
import suppliers from "./suppliers.js";
import categories from "./categories.js";
import stock, { transfersWaiting } from "./stock.js";
import stockDrafts from "./stockDrafts.js";
import customers, { bonusSettings } from "./customers.js";
import warehouses from "./warehouses.js";
import members from "./members.js";
import tables from "./tables.js";
import migrate from "./migrate.js";
import workstations from "./workstations.js";
import remotePrint from "./remoteprint.js";
import cartSync from "./cartSync.js";
import print from "./print.js";
import scales from "./scales.js";
import excise from "./excise.js";
import productTable from "./productTable.js";
import orders from "./orders.js";
import channels from "./channels.js";
import delivery from "./delivery.js";
import offline from "./offline.js";
import apiTokens from "./apiTokens.js";
import { scaleCfg } from "../../../../shared/scale.js";
import { normalizeTable } from "../../../../shared/productTable.js";
import { moveNetwork, skuConflicts } from "../../lib/networkMove.js";

const { router, get, post } = namedRouter();

// Свої магазини + магазини, де користувач учасник
get("/", async (req, res) => {
  const user = requireUser(req);
  const out = [];
  // магазини — разом (кожен — кілька запитів), порядок той самий
  for (const st of await Promise.all((await userStores(user)).map((s) => Store.load(s.id)))) {
    out.push({
      id: st.id, name: st.name, address: st.address, created: kyiv(st.created_at, "%d.%m.%Y"),
      is_owner: st.isOwner(user), owner_short: st.owner.short_name, network_name: st.network.name, is_chain: st.isChain || bool(st.network.named),
      network_id: st.network_id, net_stores: st.netStores.length, last_store: st.netStores.length === 1, usd_rate_mode: st.usd_rate_mode,
      sell_negative: bool(st.sell_negative),
      usd_rate_manual: st.usd_rate_manual ? num(st.usd_rate_manual) : "",
    });
  }
  res.json({ ok: true, stores: out, networks: await networkChoices(user), nbu_rate: nbuRate().toFixed(4) });
});

// Мережі для вибору при створенні магазину: справжні мережі власника (і ще порожні) та окремі магазини —
// до окремого магазину можна приєднати новий, і тоді вони стають мережею
async function networkChoices(user) {
  const nets = await db("networks").where({ owner_id: user.id }).orderBy("created_at");
  const out = [];
  for (const n of nets) {
    const stores = await db("stores").where({ network_id: n.id }).orderBy("created_at").select("name");
    if (bool(n.named)) out.push({ id: n.id, name: n.name, stores: stores.length });
    else if (stores.length === 1) out.push({ id: n.id, name: stores[0].name, standalone: true });
  }
  return out;
}

// мережу можна обрати: справжня мережа або окремий магазин (до нього приєднуються)
const usableNetwork = async (n) => !!n && (bool(n.named) || !!(await db("stores").where({ network_id: n.id }).first("id")));
const whJson = (w) => ({ id: w.id, name: w.name, address: w.address, is_store: w.is_store });

// Нова мережа магазинів (поки без магазинів) — далі її можна обрати, створюючи магазин
post("stores.network_create", "/networks", async (req, res) => {
  const user = requireUser(req);
  const name = String(req.body?.name || "").trim();
  const [errors, err] = formErrors();
  textRule(err, "name", name, 120);
  if (!errors.name && await db("networks").where({ owner_id: user.id, name, named: true }).first()) err("name", "store.network_taken");
  if (errors.name) return invalid(res, errors);
  const id = await insert(db, "networks", { owner_id: user.id, name, named: true, created_at: nowSql() });
  res.json({ ok: true, id, name, message: t("store.network_created", { name }) });
});

post("stores.create", "/", async (req, res) => {
  const user = requireUser(req);
  const name = String(req.body?.name || "").trim(), address = String(req.body?.address || "").trim();
  const [errors, err] = formErrors();
  textRule(err, "name", name, 120);
  textRule(err, "address", address, 255, false);
  // мережа — не обов'язково: без неї магазин окремий (своя прихована мережа)
  const choice = String(req.body?.network_id || "");
  let network = null;
  if (choice && choice !== "new") {
    network = await db("networks").where({ id: Number(choice), owner_id: user.id }).first();
    if (!(await usableNetwork(network))) err("network_id", "err.bad_request");
  }
  if (Object.keys(errors).length) return invalid(res, errors);
  await db.transaction(async (trx) => {
    if (!network) network = { id: await insert(trx, "networks", { owner_id: user.id, name, created_at: nowSql() }), name };
    const storeId = await insert(trx, "stores", { owner_id: user.id, network_id: network.id, name, address, created_at: nowSql() });
    // у кожного магазину одразу є своє місце зберігання
    const whId = await insert(trx, "warehouses", { network_id: network.id, name, address, is_store: true, created_at: nowSql() });
    await insert(trx, "store_warehouses", { store_id: storeId, warehouse_id: whId });
    await activity.log(trx, storeId, user, "store.create", { name });
    const n = Number((await trx("stores").where({ network_id: network.id }).count({ n: "id" }).first()).n);
    // до окремого магазину приєднали ще один — тепер це мережа
    if (n > 1 && !bool(network.named)) await trx("networks").where({ id: network.id }).update({ named: true });
    if (n > 1) await activity.log(trx, storeId, user, "store.joined", { network: network.name });
  });
  res.json({ ok: true, message: t("flash.store_created") });
});

post("stores.edit", "/:storeId/edit", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const b = req.body || {};
  const f = { name: String(b.name || "").trim(), address: String(b.address || "").trim(), network_name: String(b.network_name || "").trim(),
    usd_rate_mode: b.usd_rate_mode === "manual" ? "manual" : "nbu", usd_rate_manual: String(b.usd_rate_manual ?? "").replace(",", ".").trim() };
  const [errors, err] = formErrors();
  textRule(err, "name", f.name, 120);
  textRule(err, "address", f.address, 255, false);
  textRule(err, "network_name", f.network_name, 120, false);
  let manual = null;
  if (f.usd_rate_manual) {
    manual = D(f.usd_rate_manual);
    if (manual.isNaN()) err("usd_rate_manual", "err.number");
    else if (manual.lt("0.0001") || manual.gt(10000)) err("usd_rate_manual", "err.rate_range");
  } else if (f.usd_rate_mode === "manual") err("usd_rate_manual", "err.rate_required");
  // мережа: "" — без мережі (окремий магазин), id — перейти в мережу (або приєднатися до окремого магазину)
  const named = bool(store.network.named), alone = store.netStores.length === 1;
  let target = null, leave = false;
  if ("network_id" in b) {
    const choice = String(b.network_id ?? "");
    if (!choice) leave = named;
    else if (Number(choice) !== store.network_id) {
      target = await db("networks").where({ id: Number(choice), owner_id: store.owner_id }).first();
      if (!(await usableNetwork(target))) err("network_id", "err.bad_request");
      else if (!alone) err("network_id", "store.network_move_chain");
      else {
        const clash = await skuConflicts(db, store.network_id, target.id);
        if (clash.length) errors.network_id = [t("store.network_sku_clash", { n: clash.length, list: clash.slice(0, 5).join(", ") + (clash.length > 5 ? "…" : "") })];
      }
    }
    if (leave && !alone) err("network_id", "store.network_leave_chain");
  }
  if (Object.keys(errors).length) return invalid(res, errors);
  const before = activity.storeSnapshot(store, store.network.name);
  const upd = { name: f.name, address: f.address, usd_rate_mode: f.usd_rate_mode };
  if ("sell_negative" in b) upd.sell_negative = b.sell_negative === true || b.sell_negative === "1" || b.sell_negative === 1;
  if (manual) upd.usd_rate_manual = manual.toFixed(4);
  let moved = null;
  await db.transaction(async (trx) => {
    await trx("stores").where({ id: store.id }).update(upd);
    let netName = store.network.name;
    if (target) {
      moved = await moveNetwork(trx, store.network_id, target.id);
      // до окремого магазину приєдналися — мережа бере назву того магазину, поки її не перейменують
      netName = target.name;
      await activity.log(trx, store.id, user, "store.joined", { network: netName });
    } else if (leave) {
      await trx("networks").where({ id: store.network_id }).update({ named: false });
      await activity.log(trx, store.id, user, "store.left", { network: netName });
    } else if (f.network_name && named) {
      await trx("networks").where({ id: store.network_id }).update({ name: f.network_name });
      netName = f.network_name;
    }
    const after = activity.storeSnapshot({ ...store, ...upd }, netName);
    const changes = activity.diff(before, after);
    if (changes.length) await activity.log(trx, store.id, user, "store.edit", { changes });
  });
  const message = target ? t("store.network_joined", { name: target.name }) + (moved?.sku_changed ? " " + t("store.network_sku_changed", { n: moved.sku_changed }) : "")
      + (moved?.plu_changed ? " " + t("store.network_plu_changed", { n: moved.plu_changed }) : "")
    : leave ? t("store.network_left") : t("flash.store_saved");
  res.json({ ok: true, message });
});

// Останній магазин мережі забирає з собою каталог і клієнтів
post("stores.store_delete", "/:storeId/delete", async (req, res) => {
  const store = await getStore(req, { owner: true });
  await db.transaction(async (trx) => {
    await trx("stores").where({ id: store.id }).del();
    if (!(await trx("stores").where({ network_id: store.network_id }).first("id"))) await trx("networks").where({ id: store.network_id }).del();
  });
  res.json({ ok: true, message: t("flash.store_deleted", { name: store.name }), redirect: "/stores" });
});

// Усе, що потрібно кожній сторінці магазину: права, меню, каса, підписка
get("/:storeId/ctx", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const can = store.canMap(user);
  const prro = await db("prro_settings").where({ store_id: store.id }).first();
  let prroInfo = { mode: prro?.mode || "off" };
  // готівка в касі за зміну: службові внесення − видачі + продажі готівкою (змішана — її готівкова частина) − повернення готівкою
  const drawerCash = async (sh) => {
    let cash = ZERO;
    for (const d of await db("fiscal_docs").where({ shift_id: sh.id }).whereIn("kind", ["cash_in", "cash_out"]).whereNot("status", "error").select("kind", "amount")) {
      cash = d.kind === "cash_in" ? cash.plus(D(d.amount || 0)) : cash.minus(D(d.amount || 0));
    }
    for (const r of await db("receipts").where({ store_id: store.id }).where("created_at", ">=", sh.opened_at).whereIn("payment", ["cash", "mixed"]).select("kind", "payment", "total", "cash_part")) {
      const part = D(r.payment === "cash" ? r.total : r.cash_part || 0);
      cash = r.kind === "return" ? cash.minus(part) : cash.plus(part);
    }
    return num(cash);
  };
  if (prro && prro.mode !== "off") {
    const sh = prro.shift_id ? await db("prro_shifts").where({ id: prro.shift_id }).first() : null;
    const unfiscal = Number((await db("receipts").where({ store_id: store.id }).whereIn("fiscal_status", ["pending", "error"]).count({ n: "id" }).first()).n);
    prroInfo = { mode: prro.mode, testing: prro.mode === "test", unfiscal, fiscal_num: prro.fiscal_num || "", point_name: prro.point_name || "",
      shift: sh && { opened: kyiv(sh.opened_at, "%H:%M"), opened_by: sh.opened_by, signer_name: sh.signer_name,
        device_id: sh.device_id || null, device_name: sh.device_name || null,
        stale: kyivDate(sh.opened_at) !== kyivToday(), cash: await drawerCash(sh) } };
  }
  // замовлення з майданчиків, що чекають на магазин (лічильник у меню)
  const ordersNew = can.orders ? Number((await db("orders").where({ store_id: store.id, status: "new" }).count({ n: "id" }).first()).n) : 0;
  // переміщення, що чекають на людину (прийняти / відправити за запитом) — лічильник біля «Запаси»
  const stockWaiting = can.stock_docs ? await transfersWaiting(store, user) : 0;
  res.json({
    ok: true, orders_new: ordersNew, stock_waiting: stockWaiting,
    store: { id: store.id, name: store.name, address: store.address, owner_id: store.owner_id, rate: store.rate.toFixed(4),
      usd_rate_mode: store.usd_rate_mode, usd_rate_manual: store.usd_rate_manual ? num(store.usd_rate_manual) : "", scale_on: bool(store.scale_on), scale: scaleCfg(store),
      sell_negative: bool(store.sell_negative),
      alc: bool(store.alc_limit) ? { from: store.alc_from, to: store.alc_to } : null,
      // платник ПДВ: ставка магазину (у вікні товару — «Як у магазині (ПДВ 20%)»); не платник — null
      vat: bool(store.vat_payer) ? store.vat_rate : null, table: normalizeTable(store.product_cols),
      // чи є в каталозі хоч один товар зі своїм кодом — тоді в таблиці колонка «Код товару» (не стрибає з пошуком)
      has_codes: !!(await db("products").where({ network_id: store.network_id }).whereNot("code", "").first("id")) },
    network: { id: store.network.id, name: store.network.name, is_chain: store.isChain, bonus: bonusSettings(store.network) },
    is_owner: store.isOwner(user), can,
    warehouses: store.warehouses.map(whJson), net_warehouses: store.netWarehouses.map(whJson),
    prro: prroInfo, billing: await storeState(store, user),
  });
});

// Смуги штрихкоду картинкою: ширина модуля постійна, браузер її не тягне
get("/:storeId/barcode/:sku.png", async (req, res) => {
  await getStore(req);
  const png = buildPng(req.params.sku, req.query.v === "1");
  if (!png) fail(404, "");
  res.set({ "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" }).send(png);
});

router.use("/:storeId", products, variants, sales, stockDrafts, stock, suppliers, categories, customers, warehouses, members, tables, migrate, workstations, remotePrint, cartSync, print, scales, excise, productTable, orders, channels, delivery, offline, apiTokens);
export default router;
