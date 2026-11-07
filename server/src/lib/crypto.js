// Шифрування в базі.
//  enc / dec      — ПІБ, примітки, ключі КЕП: AES-256-GCM з випадковим IV (однакові значення в базі різні).
//  lookup / unlookup — email, телефон: детерміноване шифрування (синтетичний IV = HMAC від значення),
//                   тож пошук «where email = …» і унікальність працюють.
// Ключ — з PRRO_SECRET (або SECRET_KEY). ЯКЩО КЛЮЧ ЗМІНИТИ АБО ЗАГУБИТИ — ДАНІ НЕ ПРОЧИТАТИ.
import crypto from "node:crypto";
import { secret } from "../config.js";

const PREFIX = "enc:";
let _keys = null;
function keys() {
  if (!_keys) {
    const s = secret(), key = (label) => crypto.createHash("sha256").update(`${label}:${s}`).digest();
    _keys = { data: key("data"), lookup: key("lookup"), lookupMac: key("lookup-mac"), vault: key("vault") };
  }
  return _keys;
}

function gcmEncrypt(key, iv, buf) {
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const out = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), out]);
}
function gcmDecrypt(key, raw) {
  const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), body = raw.subarray(28);
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
}

// значення → «enc:…» (null / undefined — як є); iv — випадковий або похідний від значення (для пошуку)
function seal(key, value, ivOf) {
  if (value === null || value === undefined) return value;
  const buf = Buffer.from(String(value));
  return PREFIX + gcmEncrypt(key, ivOf(buf), buf).toString("base64url");
}
// «enc:…» → значення; не зашифроване — як є; не розшифровується — ""
function open(key, value) {
  if (value === null || value === undefined || !String(value).startsWith(PREFIX)) return value ?? null;
  try { return gcmDecrypt(key, Buffer.from(String(value).slice(PREFIX.length), "base64url")).toString(); }
  catch { return ""; }
}
const randomIv = () => crypto.randomBytes(12);
export const enc = (value) => seal(keys().data, value, randomIv);
export const dec = (value) => open(keys().data, value);
export const lookup = (value) => seal(keys().lookup, value, (buf) => crypto.createHmac("sha256", keys().lookupMac).update(buf).digest().subarray(0, 12));
export const unlookup = (value) => open(keys().lookup, value);

// Сховище секретів (файл ключа КЕП, пароль, токен картки): Buffer ↔ рядок
export function vaultEncrypt(buf) {
  return gcmEncrypt(keys().vault, randomIv(), Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf))).toString("base64url");
}
export class VaultError extends Error {}
export function vaultDecrypt(str) {
  try { return gcmDecrypt(keys().vault, Buffer.from(String(str), "base64url")); }
  catch {
    throw new VaultError("Не вдалося розшифрувати ключ КЕП: змінився PRRO_SECRET або SECRET_KEY. Завантажте ключ заново.");
  }
}

// Паролі: scrypt із сіллю
const SCRYPT = { N: 16384, r: 8, p: 1 };
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function checkPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || "").split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(String(pw ?? ""), Buffer.from(salt, "base64"), want.length, SCRYPT);
  return crypto.timingSafeEqual(want, got);
}

export const token = (n = 32) => crypto.randomBytes(n).toString("base64url");
export const sha256hex = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
