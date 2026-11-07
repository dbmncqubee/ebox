// Податки магазину: платник ПДВ і ставка за замовчуванням; роздрібний акцизний податок у чеку
// й години продажу алкоголю (рішення області / громади).
import { db, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, invalid } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { TIME_RE } from "../../lib/time.js";
import { VAT_RATES, DEFAULT_VAT } from "../../../../shared/vat.js";

const { router, get, post } = namedRouter();
const cfgOf = (s) => ({ vat_payer: bool(s.vat_payer), vat_rate: VAT_RATES[s.vat_rate] ? s.vat_rate : DEFAULT_VAT,
  retail_excise: bool(s.retail_excise), alc_limit: bool(s.alc_limit), alc_from: s.alc_from || "08:00", alc_to: s.alc_to || "22:00" });

get("/excise", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  // ІПН з податкової (є в реєстрації ПРРО) — ознака платника ПДВ: підказуємо увімкнути
  const fp = await db("prro_settings").where({ store_id: store.id }).first("ipn").catch(() => null);
  res.json({ ok: true, cfg: cfgOf(store), ipn: fp?.ipn || "", can_edit: store.isOwner(user) });
});

post("excise.save", "/excise", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const b = req.body || {};
  const next = { vat_payer: bool(b.vat_payer), vat_rate: VAT_RATES[b.vat_rate] ? String(b.vat_rate) : DEFAULT_VAT,
    retail_excise: bool(b.retail_excise), alc_limit: bool(b.alc_limit),
    alc_from: String(b.alc_from || "").trim(), alc_to: String(b.alc_to || "").trim() };
  const errors = Object.fromEntries(["alc_from", "alc_to"].filter((k) => !TIME_RE.test(next[k])).map((k) => [k, [t("prro.auto_close_bad_time")]]));
  if (Object.keys(errors).length) return invalid(res, errors);
  const before = cfgOf(store);
  if (JSON.stringify(before) === JSON.stringify(next)) return res.json({ ok: true, message: t("excise.saved") });
  await db("stores").where({ id: store.id }).update(next);
  await activity.log(db, store.id, user, "excise.settings", {
    state: [next.vat_payer ? t("vat.log_on", { rate: VAT_RATES[next.vat_rate].name }) : t("vat.log_off"), t(next.retail_excise ? "excise.log_tax_on" : "excise.log_tax_off"),
      next.alc_limit ? t("excise.log_hours", { from: next.alc_from, to: next.alc_to }) : t("excise.log_hours_off")].join("; ") });
  res.json({ ok: true, message: t("excise.saved") });
});

export default router;
