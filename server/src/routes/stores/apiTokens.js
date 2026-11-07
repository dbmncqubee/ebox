// Налаштування магазину → «API»: ключі, з якими свій інтернет-магазин (чи інша програма) читає товари, ціни, залишки,
// фото й характеристики через /api/v1 (routes/publicApi.js). Лише власник. Перевіряємо ключ за SHA-256, а сам ключ
// зберігаємо зашифрованим — власник може показати й скопіювати його будь-коли.
import crypto from "node:crypto";
import { db, insert, nowSql } from "../../db.js";
import { enc, dec } from "../../lib/crypto.js";
import { namedRouter, getStore, requireUser, fail, invalid } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { kyiv } from "../../lib/time.js";
import { config } from "../../config.js";
import * as activity from "../../lib/activity.js";

const { router, get, post } = namedRouter();
const MAX_TOKENS = 20;
export const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

const tokenJson = (r) => ({ id: r.id, name: r.name, prefix: r.prefix, created: kyiv(r.created_at, "%d.%m.%Y %H:%M"),
  used: r.last_used_at ? kyiv(r.last_used_at, "%d.%m.%Y %H:%M") : null, requests: Number(r.requests) || 0, stored: !!r.token_enc });

get("/api-tokens", async (req, res) => {
  const store = await getStore(req, { owner: true });
  const rows = await db("api_tokens").where({ store_id: store.id }).orderBy("id", "desc");
  res.json({ ok: true, tokens: rows.map(tokenJson), base: config.PUBLIC_URL.replace(/\/+$/, "") + "/api/v1" });
});

post("api.token_add", "/api-tokens", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const name = String(req.body?.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) return invalid(res, { name: [t("err.required")] });
  const n = Number((await db("api_tokens").where({ store_id: store.id }).count({ n: "id" }).first()).n);
  if (n >= MAX_TOKENS) return invalid(res, { name: [t("api.err_limit", { n: MAX_TOKENS })] });
  // ebox_ + 40 шістнадцяткових знаків (160 біт випадковості)
  const token = "ebox_" + crypto.randomBytes(20).toString("hex");
  const id = await insert(db, "api_tokens", { store_id: store.id, name, prefix: token.slice(0, 12), token_hash: hashToken(token),
    token_enc: enc(token), created_by: user.id, created_at: nowSql(), requests: 0 });
  await activity.log(db, store.id, user, "api.token_add", { name });
  res.json({ ok: true, token, item: tokenJson(await db("api_tokens").where({ id }).first()), message: t("api.created") });
});

// сам ключ — для «Показати» / «Скопіювати» (ключі, створені до шифрування, не відновити)
get("/api-tokens/:tokenId/reveal", async (req, res) => {
  const store = await getStore(req, { owner: true });
  const row = await db("api_tokens").where({ id: Number(req.params.tokenId), store_id: store.id }).first();
  const token = row?.token_enc ? dec(row.token_enc) : "";
  if (!token) fail(404, t("api.err_lost"));
  res.json({ ok: true, token });
});

post("api.token_delete", "/api-tokens/:tokenId/delete", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const row = await db("api_tokens").where({ id: Number(req.params.tokenId), store_id: store.id }).first();
  if (!row) fail(404, t("err.bad_request"));
  await db("api_tokens").where({ id: row.id }).del();
  await activity.log(db, store.id, user, "api.token_delete", { name: row.name });
  res.json({ ok: true, message: t("api.deleted") });
});

export default router;
