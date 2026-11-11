// Запити до сервера. Зміни даних — з заголовком X-Requested-With (захист від підробки запитів).
// 401 {session_ended} — сеанс завершили з іншого пристрою: одразу на сторінку входу.
// Магазин лише для перегляду (без підписки) — зміни не відправляємо (див. readonly у state.jsx).
import { t } from "./i18n.js";
import { isGatewayDown, reportFail, reportOk } from "./net.js";
import { deviceId, deviceName } from "./device.js";
import { noteBuild } from "./build.js";

const hooks = { onSessionEnded: null, isBlocked: null, onBlocked: null };
export const setApiHooks = (h) => Object.assign(hooks, h);

async function request(method, url, body, opts = {}) {
  if (method !== "GET" && hooks.isBlocked?.(url)) {
    hooks.onBlocked?.(url);
    return { ok: false, error: t("bill.readonly_toast"), billing: true, status: 402 };
  }
  // пристрій — у кожному запиті: сервер знає, на якому пристрої відкрито зміну ПРРО (lib/device.js)
  const headers = { "X-Requested-With": "fetch", "X-EBox-Device": deviceId(), "X-EBox-Device-Name": encodeURIComponent(deviceName()) };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: "same-origin", cache: "no-store", signal: opts.signal });
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    reportFail();
    return { ok: false, error: t("cart.network"), network: true, status: 0 };
  }
  if (isGatewayDown(res.status)) reportFail(); else reportOk();
  let data = {};
  noteBuild(res.headers.get("x-ebox-build"));
  const type = res.headers.get("content-type") || "";
  if (type.includes("json")) data = await res.json().catch(() => ({}));
  else if (opts.raw) return res;
  if (res.status === 401 && data.session_ended) hooks.onSessionEnded?.(data.redirect);
  if (typeof data !== "object" || data === null) data = {};
  if (!("ok" in data)) data.ok = res.ok;
  data.status = res.status;
  // програма для ПК без зв'язку (до 1.0.49) дописувала до кожного «Збережено» «(без зв'язку — …)»: про відсутність зв'язку
  // повідомляє одне повідомлення при втраті (OfflineNotice), а не кожна дія
  if (typeof data.message === "string") data.message = data.message.replace(OFFLINE_NOTE, "");
  return data;
}
const OFFLINE_NOTE = /\s*\(без зв['’]язку — [^)]*\)/;

export const api = {
  get: (url, opts) => request("GET", url, undefined, opts),
  post: (url, body = {}, opts) => request("POST", url, body, opts),
  del: (url) => request("DELETE", url),
  // ?a=1&b=2 з об'єкта (порожні значення пропускаються)
  url(path, params = {}) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, v);
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  },
};
