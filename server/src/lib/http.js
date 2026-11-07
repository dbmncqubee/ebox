// Помічники для маршрутів: помилки, доступ до магазину, перевірка підписки.
import express from "express";
import { db } from "../db.js";
import { Store } from "./model.js";
import { t } from "./i18n.js";
import { guard } from "../services/billing/access.js";

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
export const fail = (status, error, extra) => { throw new HttpError(status, error, extra); };
// Відповідь 400 без винятку (усередині транзакцій не відкочує зроблене): помилка рядком або помилки полів форми
export const badRequest = (res, error, extra) => res.status(400).json({ ok: false, ...(error === undefined ? {} : { error }), ...extra });
export const invalid = (res, errors) => res.status(400).json({ ok: false, errors });

// Помилки полів форми: [errors, err(поле, ключ_тексту)] — у полі лише перша помилка
export function formErrors() {
  const errors = {};
  return [errors, (k, key) => { errors[k] = errors[k] || [t(key)]; }];
}
// текст поля: обов'язковий (required) і не довший за max
export function textRule(err, k, v, max, required = true) {
  if (required && !v) err(k, "err.required");
  else if (v.length > max) err(k, "err.too_long");
}
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function requireUser(req) {
  if (!req.user) fail(401, t("flash.login_required"), { login: true });
  return req.user;
}

// Магазин, до якого в користувача є доступ. perm — потрібне право, anyOf — хоча б одне, owner — лише власник.
export async function getStore(req, { perm, owner, anyOf } = {}, trx = db) {
  const user = requireUser(req);
  const id = Number(req.params.storeId);
  const store = Number.isFinite(id) ? await Store.load(id, trx) : null;
  if (!store || !store.hasAccess(user)) fail(404, t("err.bad_request"));
  const allowed = owner ? store.isOwner(user)
    : anyOf ? anyOf.some((p) => store.can(user, p))
      : perm ? store.can(user, perm) : true;
  if (!allowed) fail(403, t("err.forbidden"));
  return store;
}

// Роутер, де кожна дія, що змінює дані, має назву — за нею перевіряється підписка (як endpoint у Flask)
export function namedRouter() {
  const r = express.Router({ mergeParams: true });
  const wrap = (name, fn) => async (req, res, next) => {
    if (req.method !== "GET" && name) {
      const denied = await guard(name, req.user, req.params.storeId ? Number(req.params.storeId) : null);
      if (denied) return res.status(denied.status).json({ ok: false, error: denied.error, billing: true });
    }
    return fn(req, res, next);
  };
  return {
    router: r,
    get: (path, fn) => r.get(path, wrap(null, fn)),
    post: (name, path, ...fns) => r.post(path, ...fns.slice(0, -1), wrap(name, fns.at(-1))),
    del: (name, path, fn) => r.delete(path, wrap(name, fn)),
  };
}

export const ids = (s, max = 200) => {
  const out = String(s || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, max).map(Number);
  if (out.some((x) => !Number.isInteger(x))) fail(400, t("err.bad_request"));
  return out;
};
export function contentDisposition(full, ascii) {
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(full)}`;
}
export const safeName = (s, fallback) => String(s).replace(/[\\/:*?"<>|]/g, "").trim() || fallback;
