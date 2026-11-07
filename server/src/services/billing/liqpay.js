// Клієнт LiqPay (ПриватБанк), https://www.liqpay.ua/uk/doc
// Кожен запит — data + signature: data = base64(json), signature = base64(sha3-256(private + data + private)) (v7)
// або sha1 (v3). Віджет Checkout вбудовується в НАШЕ вікно (mode: embed): дані картки до нас не потрапляють.
import crypto from "node:crypto";
import { config } from "../../config.js";

export const SUCCESS = new Set(["success", "sandbox"]);
export const FAILURE = new Set(["failure", "error", "reversed"]);
export const REFUNDED = new Set(["reversed"]);

export class LiqPayError extends Error {}

const realKey = (v) => {
  v = String(v || "").trim();
  return !!v && /^[\x20-\x7e]+$/.test(v) && !["СЮДА", "YOUR", "PUBLIC_KEY", "PRIVATE_KEY"].some((w) => v.toUpperCase().includes(w));
};
export const ready = () => realKey(config.LIQPAY_PUBLIC_KEY) && realKey(config.LIQPAY_PRIVATE_KEY);

const signature = (data, version = config.LIQPAY_VERSION) =>
  crypto.createHash(version >= 7 ? "sha3-256" : "sha1").update(config.LIQPAY_PRIVATE_KEY + data + config.LIQPAY_PRIVATE_KEY).digest("base64");
export function encode(params) {
  if (!ready()) throw new LiqPayError("Оплату ще не налаштовано (немає ключів LiqPay).");
  const full = { version: config.LIQPAY_VERSION, public_key: config.LIQPAY_PUBLIC_KEY, currency: "UAH", language: "uk", ...params };
  if (config.LIQPAY_SANDBOX) full.sandbox = "1";
  const data = Buffer.from(JSON.stringify(full)).toString("base64");
  return [data, signature(data)];
}
export function decode(data) {
  try { return JSON.parse(Buffer.from(String(data), "base64").toString()); }
  catch { throw new LiqPayError("Пошкоджені дані від LiqPay."); }
}
export function verify(data, sign) {
  if (!data || !sign || !ready()) return false;
  return [7, 3].some((v) => {
    const a = Buffer.from(signature(data, v)), b = Buffer.from(String(sign));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}
export async function request(params) {
  const [data, sign] = encode(params);
  let res;
  try {
    const r = await fetch(config.LIQPAY_API_URL, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data, signature: sign }), signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) throw new LiqPayError(`LiqPay: HTTP ${r.status}`);
    res = JSON.parse((await r.text()) || "{}");
  } catch (e) {
    if (e instanceof LiqPayError) throw e;
    throw new LiqPayError("Немає зв'язку з LiqPay. Спробуйте ще раз.");
  }
  if (res.result === "error" && !FAILURE.has(res.status)) {
    throw new LiqPayError("LiqPay: " + String(res.err_description || res.err_code || "помилка"));
  }
  return res;
}
export const status = (orderId) => request({ action: "status", order_id: orderId });
export const refund = (orderId, amount) => request({ action: "refund", order_id: orderId, amount: Number(amount).toFixed(2) });
export function payToken(cardToken, amount, orderId, description, serverUrl, ip) {
  const params = { action: "paytoken", amount: Number(amount).toFixed(2), order_id: orderId, description, card_token: cardToken, server_url: serverUrl };
  if (ip) params.ip = ip;
  return request(params);
}
