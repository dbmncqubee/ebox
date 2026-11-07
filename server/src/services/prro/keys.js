// Особисті ключі КЕП: збереження (зашифровано), матеріал для підпису, швидке розпізнавання файлу без пароля.
import { db, insert, nowSql } from "../../db.js";
import { vaultEncrypt, vaultDecrypt, VaultError } from "../../lib/crypto.js";
import * as signer from "./signer.js";

export class PrroError extends Error {}
// Ключ відкрився, але сертифіката немає і в ЦСК його не знайшли — потрібен файл сертифіката
export class NeedCertError extends PrroError {}

// Видавці сертифікатів → зрозуміла назва (підрядок у назві видавця, без регістру)
const PROVIDERS = [
  ["ПРИВАТБАНК", "ПриватБанк"], ["PRIVATBANK", "ПриватБанк"], ["ДІЯ", "Дія"], ["DIIA", "Дія"],
  ["ДПС", "Податкова (КНЕДП ДПС)"], ["ІДД", "Податкова (КНЕДП ДПС)"], ["ACSKIDD", "Податкова (КНЕДП ДПС)"],
  ["УНІВЕРСАЛ", "monobank"], ["MONOBANK", "monobank"], ["ОЩАД", "Ощадбанк"], ["ПУМБ", "ПУМБ"], ["PUMB", "ПУМБ"],
  ["MASTERKEY", "Masterkey"], ["МАСТЕРКЛЮЧ", "Masterkey"], ["УКРАЇНА", "ЦСК «Україна» (uakey)"], ["UAKEY", "ЦСК «Україна» (uakey)"],
  ["DEPOSITSIGN", "DepositSign"], ["ДЕПОЗИТ", "DepositSign"], ["ВЧАСНО", "Вчасно"], ["VCHASNO", "Вчасно"],
  ["ЮСТИЦ", "ЦСК Мін'юсту"], ["JUSTICE", "ЦСК Мін'юсту"],
];
function providerName(issuer) {
  const up = String(issuer || "").toUpperCase();
  return PROVIDERS.find(([needle]) => up.includes(needle))?.[1] || issuer || "";
}

export const keyRow = (userId, trx = db) => trx("prro_keys").where({ user_id: userId }).first();
export const rowInfo = (row) => (row ? JSON.parse(row.info_json || "{}") : {});

// Для профілю: що за ключ завантажено (без секретів)
export async function keyInfo(userId) {
  const row = await keyRow(userId);
  if (!row) return null;
  const ki = rowInfo(row);
  return { name: ki.name || "", provider: ki.issuer ? providerName(ki.issuer) : "", drfo: ki.drfo || ki.edrpou || "",
    valid_to: ki.valid_to ? ki.valid_to.slice(0, 10) : "", key_id: ki.key_id || "" };
}

// Відкриває ключ і повертає дані сертифіката для підпису. Нічого не зберігає.
export async function inspectKey(key, password, certs = []) {
  let keys;
  try { keys = await signer.inspect(key, password, certs); }
  catch (e) { if (e instanceof signer.SignerError) throw new PrroError(e.message); throw e; }
  const signing = keys.filter((k) => k.cert?.can_sign).map((k) => k.cert);
  if (!signing.length) {
    if (keys.length && !keys.some((k) => k.cert)) {
      throw new NeedCertError("Ключ відкрито, але сертифіката в ньому немає, і в ЦСК його знайти не вдалося. Додайте файл сертифіката (.cer) — "
        + "його видає ваш ЦСК разом із ключем (наприклад, у КНЕДП ДПС сертифікат завантажується окремо).");
    }
    throw new PrroError("У файлі немає ключа для підпису (можливо, це ключ лише для шифрування).");
  }
  const info = signing[0];
  if (info.valid_to && info.valid_to < new Date().toISOString()) throw new PrroError(`Строк дії сертифіката минув ${info.valid_to.slice(0, 10)}. Отримайте новий КЕП.`);
  return info;
}

// Перевіряє особистий ключ і зберігає його (зашифрованим) за користувачем
export async function saveUserKey(userId, key, password, certs = [], trx = db) {
  const info = await inspectKey(key, password, certs);
  const row = { key_enc: vaultEncrypt(key), password_enc: vaultEncrypt(Buffer.from(password || "")),
    certs_enc: JSON.stringify(certs.map((c) => vaultEncrypt(c))), info_json: JSON.stringify(info) };
  const old = await keyRow(userId, trx);
  if (old) await trx("prro_keys").where({ id: old.id }).update(row);
  else await insert(trx, "prro_keys", { user_id: userId, created_at: nowSql(), ...row });
  return info;
}

export function keyMaterial(row) {
  try {
    return { key: vaultDecrypt(row.key_enc), password: row.password_enc ? vaultDecrypt(row.password_enc).toString() : "",
      certs: JSON.parse(row.certs_enc || "[]").map((c) => vaultDecrypt(c)) };
  } catch (e) {
    if (e instanceof VaultError) throw new PrroError(e.message);
    throw e;
  }
}

// --- Що за файл ключа — без пароля: формат, хто видав, чи є всередині сертифікат ---
let jkModels = null;
async function issuerOf(der) {
  try {
    jkModels ??= (await import("jkurwa")).default.models;
    const cert = new jkModels.Certificate(der);
    return cert.issuer.organizationName || cert.issuer.commonName || "";
  } catch { return ""; }
}
// Сертифікати з JKS (вони не зашифровані)
function jksCerts(data) {
  let pos = 12;
  const count = data.readUInt32BE(8);
  const out = [];
  const utf = (p) => p + 2 + data.readUInt16BE(p);
  for (let n = 0; n < Math.min(count, 32); n++) {
    const tag = data.readUInt32BE(pos);
    pos = utf(pos + 4) + 8;                              // alias + timestamp
    if (tag === 1) {                                     // приватний ключ + ланцюжок сертифікатів
      pos += 4 + data.readUInt32BE(pos);
      const chain = data.readUInt32BE(pos); pos += 4;
      for (let i = 0; i < chain; i++) {
        pos = utf(pos);
        const len = data.readUInt32BE(pos);
        out.push(data.subarray(pos + 4, pos + 4 + len)); pos += 4 + len;
      }
    } else if (tag === 2) {                              // довірений сертифікат
      pos = utf(pos);
      const len = data.readUInt32BE(pos);
      out.push(data.subarray(pos + 4, pos + 4 + len)); pos += 4 + len;
    } else break;
  }
  return out;
}
export async function probe(data, filename = "") {
  const name = String(filename || "").toLowerCase();
  if (data.subarray(0, 4).equals(Buffer.from([0xfe, 0xed, 0xfe, 0xed]))) {
    let certs = [];
    try { certs = jksCerts(data); } catch { certs = []; }
    const issuers = (await Promise.all(certs.map(issuerOf))).filter(Boolean);
    return { format: "JKS", provider: issuers.length ? providerName(issuers[0]) : "", has_certs: certs.length > 0 };
  }
  if (name.endsWith(".pfx") || name.endsWith(".p12")) return { format: "PKCS#12", provider: "", has_certs: null };
  if (name.endsWith(".dat") || name.startsWith("key-6")) return { format: "Key-6.dat (ІІТ)", provider: "", has_certs: false };
  if (name.endsWith(".zs2")) return { format: "ZS2", provider: "", has_certs: null };
  return { format: "", provider: "", has_certs: null };
}
