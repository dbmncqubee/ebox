// Налаштування магазину → «Знижки»: межа за замовчуванням, «не дешевше закупівлі» й категорії (спільні для мережі),
// а також хто з учасників магазину має свою межу (сама межа — у правах учасника, routes/stores/members.js).
import { db } from "../../db.js";
import { namedRouter, getStore, requireUser } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { categoryTree } from "../../services/categories.js";
import { netDiscount, memberDiscount, discountSummary, isCustom } from "../../lib/discount.js";

const { router, get, post } = namedRouter();

get("/discounts", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const tree = await categoryTree(store.network_id);
  const names = new Map(tree.map((c) => [c.id, c.name]));
  const net = netDiscount(store.network);
  const members = (await db("store_members").where({ store_id: store.id }).select("id", "user_id", "discount_json"))
    .map((r) => ({ r, m: store.members.find((x) => x.id === r.id) })).filter(({ m }) => m?.user)
    .map(({ r, m }) => {
      const d = memberDiscount(r.discount_json);
      return { id: m.id, name: m.user.full_name, handle: m.user.handle, initials: m.user.initials, avatar: m.user.avatar_url,
        can: !!m.perms.sell_discount, custom: isCustom(d), discount: d, summary: discountSummary(d, net, names) };
    });
  res.json({ ok: true, settings: net, tree: tree.map((c) => ({ id: c.id, name: c.name, path: c.path, depth: c.depth, n: c.n })),
    members, is_chain: store.isChain, owner_id: user.id });
});

post("discount.save", "/discounts", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const b = req.body || {};
  const ids = new Set((await db("categories").where({ network_id: store.network_id }).select("id")).map((c) => c.id));
  const cats = Object.fromEntries(Object.entries(b.cats || {}).filter(([id]) => ids.has(Number(id))));
  const next = netDiscount({ discount_json: JSON.stringify({ pct: b.pct, check: b.check, floor: b.floor, cats }) });
  const before = netDiscount(store.network);
  if (JSON.stringify(before) === JSON.stringify(next)) return res.json({ ok: true, message: t("disc.saved") });
  await db("networks").where({ id: store.network_id }).update({ discount_json: JSON.stringify(next) });
  const state = [next.pct === null ? t("disc.log_no_pct") : t("disc.log_pct", { n: next.pct }),
    next.check === null ? "" : t("disc.log_check", { n: next.check }), next.floor ? t("disc.log_floor") : "",
    Object.keys(next.cats).length ? t("disc.log_cats", { n: Object.keys(next.cats).length }) : ""].filter(Boolean).join("; ");
  await activity.log(db, store.id, user, "discount.settings", { state });
  res.json({ ok: true, message: t("disc.saved") });
});

export default router;
