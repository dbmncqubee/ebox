// Шаблони друку: етикетки — спільні для всієї мережі (створили в одному магазині — є в усіх), а основний шаблон
// кожен магазин обирає свій (print_defaults); чек — свій у кожного магазину. Бачать усі учасники (щоб друкувати),
// змінює лише власник. Дані перевіряються тими самими normalize*(), що й у конструкторі (shared/print.js).
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { normalizeLabel, normalizeReceipt } from "../../../../shared/print.js";

const { router, get, post } = namedRouter();
const MAX_LABELS = 60;                       // на мережу, кожного виду

const labelRow = (r, store, def) => ({ id: r.id, is_default: r.id === def, own: r.store_id === store.id,
  store_name: store.netStores.find((x) => x.id === r.store_id)?.name || "", ...normalizeLabel(JSON.parse(r.data_json || "{}")) });
const netIds = (store) => store.netStores.map((x) => x.id);
// шаблони етикеток мережі одного виду й основний для цього магазину (не обрано — перший свій; своїх немає — null:
// магазин і далі друкує стандартною етикеткою, а шаблони інших магазинів мережі просто є у виборі)
async function labelsOf(trx, store, kind) {
  const rows = await trx("print_templates").whereIn("store_id", netIds(store)).where({ kind }).orderBy("id");
  const pick = await trx("print_defaults").where({ store_id: store.id, kind }).first("template_id");
  const def = rows.find((r) => r.id === pick?.template_id)?.id ?? rows.find((r) => r.store_id === store.id)?.id ?? null;
  return { rows, def };
}
const receiptRow = (r) => (r ? normalizeReceipt(JSON.parse(r.data_json || "{}")) : null);

// Шаблон чека магазину (або null — стандартний)
export async function receiptTemplate(storeId, trx = db) {
  return receiptRow(await trx("print_templates").where({ store_id: storeId, kind: "receipt" }).first());
}

get("/print", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const out = {};
  for (const [kind, key] of [["label", "labels"], ["weight", "weight_labels"]]) {
    const { rows, def } = await labelsOf(db, store, kind);
    out[key] = rows.map((r) => labelRow(r, store, def));
  }
  const receipt = await db("print_templates").where({ store_id: store.id, kind: "receipt" }).first();
  res.json({ ok: true, can_edit: store.isOwner(user), is_chain: store.isChain, ...out, receipt: receiptRow(receipt) });
});

// Етикетки двох видів: label — цінники, weight — вагові етикетки (вага, ціна за кг, сума, штрихкод з вагою),
// у кожного виду свій основний шаблон
const LABEL_KINDS = ["label", "weight"];
const labelOf = (trx, store, id) => trx("print_templates").where({ id }).whereIn("store_id", netIds(store)).whereIn("kind", LABEL_KINDS).first();
// шаблон етикетки з адреси (/print/labels/:id/…) — з цієї мережі, інакше 404
async function labelParam(req) {
  const store = await getStore(req, { owner: true });
  const id = Number(req.params.id);
  const cur = await labelOf(db, store, id);
  if (!cur) fail(404, t("err.bad_request"));
  return { store, id, cur };
}
// основний шаблон свого виду для ЦЬОГО магазину — один
async function makeDefault(trx, store, kind, id) {
  await trx("print_defaults").where({ store_id: store.id, kind }).del();
  await trx("print_defaults").insert({ store_id: store.id, kind, template_id: id });
}

// Етикетка: створити (без id; weighed — вагова) або зберегти
post("print.label_save", "/print/labels", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const tpl = normalizeLabel(req.body?.data);
  const id = Number(req.body?.id) || null;
  let saved;
  await db.transaction(async (trx) => {
    const row = { name: tpl.name, data_json: JSON.stringify(tpl), updated_at: nowSql() };
    const old = id ? await labelOf(trx, store, id) : null;
    const kind = old ? old.kind : req.body?.weighed ? "weight" : "label";
    const count = Number((await trx("print_templates").whereIn("store_id", netIds(store)).where({ kind }).count({ n: "id" }).first()).n);
    if (id) {
      if (!old) fail(404, t("err.bad_request"));
      await trx("print_templates").where({ id }).update(row);
      saved = id;
    } else {
      if (count >= MAX_LABELS) fail(400, t("print.too_many", { n: MAX_LABELS }));
      saved = await insert(trx, "print_templates", { ...row, store_id: store.id, kind, is_default: false });
    }
    // перший шаблон цього виду в магазині (свого основного ще немає) — одразу основний для нього
    const hasDef = await trx("print_defaults").where({ store_id: store.id, kind }).first("id");
    if (req.body?.is_default || (!id && !hasDef && count === 0)) await makeDefault(trx, store, kind, saved);
    await activity.log(trx, store.id, user, "print.template", { name: tpl.name });
  });
  res.json({ ok: true, id: saved, message: t("print.saved") });
});

post("print.label_default", "/print/labels/:id/default", async (req, res) => {
  const { store, id, cur } = await labelParam(req);
  await db.transaction((trx) => makeDefault(trx, store, cur.kind, id));
  res.json({ ok: true });
});

post("print.label_delete", "/print/labels/:id/delete", async (req, res) => {
  const { id } = await labelParam(req);
  // шаблон спільний для мережі — зникне в усіх магазинах; хто мав його основним, повернеться до свого першого або стандартного
  // (рядок у print_defaults видаляється каскадом)
  await db("print_templates").where({ id }).del();
  res.json({ ok: true, message: t("print.deleted") });
});

// Чек: зберегти шаблон (null — повернути стандартний)
post("print.receipt_save", "/print/receipt", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  await db.transaction(async (trx) => {
    await trx("print_templates").where({ store_id: store.id, kind: "receipt" }).del();
    if (req.body?.data) {
      const tpl = normalizeReceipt(req.body.data);
      await insert(trx, "print_templates", { store_id: store.id, kind: "receipt", name: "", data_json: JSON.stringify(tpl), is_default: true, updated_at: nowSql() });
    }
    await activity.log(trx, store.id, user, "print.receipt", {});
  });
  res.json({ ok: true, message: t("print.saved") });
});

export default router;
