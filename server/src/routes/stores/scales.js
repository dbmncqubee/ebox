// Ваги магазину: розпізнавання етикеток з вагою (префікс — як у вагах; у штрихкоді лише вага).
import { db, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, invalid } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { scaleCfg, PREFIX_RE, WEIGHT_UNITS } from "../../../../shared/scale.js";

const { router, get, post } = namedRouter();

// вагові товари мережі з кодом ваг (щоб попередити, якщо код не вміщається у формат)
async function pluProducts(store) {
  // лише код ваг, одиниця й «виріб» — без повного завантаження каталогу
  const list = (await db("products").where({ network_id: store.network_id }).select("plu", "unit", "is_recipe"))
    .map((r) => ({ plu: r.plu ? Number(r.plu) : null, unit: r.unit, is_recipe: bool(r.is_recipe) }));
  return list.filter((p) => p.plu && WEIGHT_UNITS.has(p.unit) && !p.is_recipe).sort((a, b) => a.plu - b.plu);
}

get("/scales", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const cfg = scaleCfg(store);
  const products = await pluProducts(store);
  res.json({ ok: true, cfg, can_edit: store.isOwner(user), plu_count: products.length, plus: products.map((p) => p.plu) });
});

post("scales.save", "/scales", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const b = req.body || {};
  const prefix = String(b.prefix ?? "").trim();
  if (!PREFIX_RE.test(prefix)) return invalid(res, { prefix: [t("scale.err_prefix")] });
  const next = { scale_on: bool(b.on), scale_prefix: prefix };
  const before = scaleCfg(store), after = scaleCfg(next);
  if (JSON.stringify(before) === JSON.stringify(after)) return res.json({ ok: true, message: t("scale.saved") });
  await db("stores").where({ id: store.id }).update(next);
  await activity.log(db, store.id, user, "scale.settings", {
    state: after.on ? t("scale.log_on", { prefix: after.prefix, len: after.plu_len }) : t("scale.log_off") });
  res.json({ ok: true, message: t("scale.saved") });
});

export default router;
