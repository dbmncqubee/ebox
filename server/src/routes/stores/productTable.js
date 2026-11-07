// Вигляд товарів магазину: таблиця (колонки й порядок, жирний і курсив колонок, розмір тексту), картки (поля, розмір,
// фото, текст) і спільний шрифт — налаштування магазину → «Таблиці» → «Вигляд товарів».
import { db } from "../../db.js";
import { namedRouter, getStore, requireUser } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { normalizeTable, sameTable } from "../../../../shared/productTable.js";

const { router, get, post } = namedRouter();

get("/product-table", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  res.json({ ok: true, table: normalizeTable(store.product_cols), can_edit: store.isOwner(user) });
});

post("product_table.save", "/product-table", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const next = normalizeTable(req.body);
  if (sameTable(store.product_cols, next)) return res.json({ ok: true, message: t("pcol.saved") });
  await db("stores").where({ id: store.id }).update({ product_cols: JSON.stringify(next) });
  await activity.log(db, store.id, user, "products.columns", {
    // колонки: «Назва (жирний, курсив)»; далі шрифт і розмір
    state: [next.cols.filter(([, on]) => on).map(([k, , b, i]) => t(`pcol.${k}`) + (b || i ? ` (${[b && t("lbd.bold"), i && t("lbd.italic")].filter(Boolean).join(", ").toLowerCase()})` : "")).join(", "),
      t("pcol.log_font", { font: next.font, size: next.size }), t("pcol.log_cards", { width: Math.round(next.cards.width * 16), size: next.cards.size })].join("; "),
  });
  res.json({ ok: true, message: t("pcol.saved") });
});

export default router;
