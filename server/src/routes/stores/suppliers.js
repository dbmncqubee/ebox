// Постачальники (спільні для мережі): список для поля «Постачальник» у картці товару й створення нового.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, invalid, formErrors, EMAIL_RE } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { supplierName, listSuppliers } from "../../lib/suppliers.js";
import { normalizePhone } from "../../../../shared/phones.js";

const { router, get, post } = namedRouter();
const CARD = ["product_add", "product_edit"];

const supplierJson = (s) => ({ id: s.id, name: s.name, phone: s.phone || "", email: s.email || "", note: s.note || "" });

get("/suppliers", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { anyOf: CARD });
  res.json({ ok: true, rows: (await listSuppliers(store.network_id)).map(supplierJson) });
});

post("stores.supplier_create", "/suppliers", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: CARD });
  const body = req.body || {};
  // телефон — як скрізь в EBox: українські 10 цифр (0671234567), «+38» показує поле
  const rawPhone = String(body.phone || "").trim();
  const f = { name: supplierName(body.name), phone: rawPhone ? normalizePhone(rawPhone) || "" : "",
    email: String(body.email || "").trim().slice(0, 120), note: String(body.note || "").trim().slice(0, 255) };
  const [errors, err] = formErrors();
  if (!f.name) err("name", "err.required");
  if (rawPhone && !f.phone) err("phone", "err.phone");
  if (f.email && !EMAIL_RE.test(f.email)) err("email", "err.email");
  if (!errors.name && (await listSuppliers(store.network_id)).some((s) => s.name.toLowerCase() === f.name.toLowerCase())) err("name", "sup.err_taken");
  if (Object.keys(errors).length) return invalid(res, errors);
  let id;
  await db.transaction(async (trx) => {
    id = await insert(trx, "suppliers", { network_id: store.network_id, ...f, created_at: nowSql() });
    await activity.log(trx, store.id, user, "supplier.created", { name: f.name });
  });
  res.json({ ok: true, supplier: supplierJson({ id, ...f }), message: t("sup.created", { name: f.name }) });
});

export default router;
