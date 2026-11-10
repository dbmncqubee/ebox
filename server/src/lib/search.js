// Пошук товарів на сервері:
//  - кожне слово запиту (або його частина) має бути в назві чи артикулі, порядок слів не важливий;
//  - не важливі регістр, дефіси/крапки, злите написання (gy80 = gy-80);
//  - схожі латинські й кириличні літери (с/c, о/o…) і неправильна розкладка (ghjlernb → продукти).
// Каталог мережі — у пам'яті, вже нормалізований (див. index нижче).
import { db } from "../db.js";
import { version as tableVersion } from "./versions.js";

const LOOKALIKE = { а: "a", е: "e", і: "i", о: "o", р: "p", с: "c", у: "y", х: "x", к: "k", м: "m", т: "t" };
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const UK = "йцукенгшщзхїфівапролджєячсмитьбю'";
const map = (from, to) => Object.fromEntries([...from].map((c, i) => [c, to[i]]));
const LAYOUTS = [map(EN, UK), map(UK, EN)];
const swap = (s, m) => [...s].map((c) => m[c] ?? c).join("");

function prep(text) {
  const s = String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[ʼ’`']/g, "");
  return s.replace(/(\p{L})(\d)/gu, "$1 $2").replace(/(\d)(\p{L})/gu, "$1 $2");
}
function norm(text) {
  return prep(text).replace(/[аеіорсухкмт]/g, (c) => LOOKALIKE[c]).replace(/[^\p{L}\d]+/gu, " ").trim();
}
function queries(q) {
  const raw = String(q ?? "").trim().toLowerCase();
  if (!raw) return [];
  const out = [];
  for (const v of [raw, ...LAYOUTS.map((m) => swap(raw, m))]) {
    const tokens = norm(v).split(" ").filter(Boolean);
    if (tokens.length && !out.some((o) => o.join(" ") === tokens.join(" "))) out.push(tokens);
  }
  return out;
}

// Каталог мережі для пошуку: id, назва й артикул, уже нормалізовані (нормалізація — найдорожче; на 25 000 товарів
// разом з нею пошук тривав ~0,3 с, з готовими рядками — кілька мілісекунд). Тримаємо в пам'яті, поки не змінилась
// таблиця products (lib/versions.js); у транзакції читаємо напряму.
const cache = new Map();               // networkId → { version, rows: [{ id, hay, compact, sku }] }
async function index(networkId, trx) {
  const hit = trx === db && cache.get(networkId);
  const v = tableVersion("products");
  if (hit && hit.version === v) return hit.rows;
  const rows = (await trx("products").select("id", "name", "sku", "code").where("network_id", networkId).orderBy("number")).map((r) => {
    const hay = norm(`${r.name} ${r.sku} ${r.code || ""}`);
    return { id: r.id, hay, compact: hay.replace(/ /g, ""), sku: r.sku ? norm(r.sku).replace(/ /g, "") : "", code: r.code ? norm(r.code).replace(/ /g, "") : "" };
  });
  if (trx === db && v === tableVersion("products")) {
    if (cache.size > 50) cache.delete(cache.keys().next().value);
    cache.set(networkId, { version: v, rows });
  }
  return rows;
}

export async function findIds(networkId, q, trx = db) {
  const rows = await index(networkId, trx);
  const qs = queries(q);
  if (!qs.length) return rows.map((r) => r.id);
  const out = [];
  for (const r of rows) {
    if (qs.some((tokens) => tokens.every((t) => r.hay.includes(t) || r.compact.includes(t)))) out.push(r.id);
  }
  return out;
}

// той самий штрихкод: UPC-A (12 цифр) = EAN-13 з нулем попереду — камера чи сканер можуть віддати будь-який із двох
const upcTwin = (v) => (/^\d{12}$/.test(v) ? `0${v}` : /^0\d{12}$/.test(v) ? v.slice(1) : null);

export async function skuMatch(networkId, q, trx = db) {
  const variants = new Set([q, ...LAYOUTS.map((m) => swap(String(q).toLowerCase(), m))]
    .map((v) => norm(v).replace(/ /g, "")).filter(Boolean));
  for (const v of [...variants]) { const twin = upcTwin(v); if (twin) variants.add(twin); }
  if (!variants.size) return null;
  for (const r of await index(networkId, trx)) if (r.sku && variants.has(r.sku)) return r.id;
  // код товару (свій), набраний чи відсканований повністю
  for (const r of await index(networkId, trx)) if (r.code && variants.has(r.code)) return r.id;
  return null;
}
