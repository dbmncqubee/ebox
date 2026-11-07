// Підакцизні товари: код УКТЗЕД і акцизні марки.
// УКТЗЕД — у картці товару, потрапляє в кожен чек ПРРО (обов'язковий для підакцизних).
// Марки — по одній на кожну одиницю, скануються в кошику; продана й не повернута марка вдруге не приймається.
import fs from "node:fs";
import { db, bool } from "../db.js";

// довідник підакцизних товарів (той самий файл, що й підказки на сторінці)
export const UKTZED_DICT = JSON.parse(fs.readFileSync(new URL("../../../shared/uktzed.json", import.meta.url), "utf8"));

// Формат ДПС (check01.xsd, DGUKTZED): 10, 8, 6 або 4 цифри, або «00» + 3 цифри
const UKTZED_RE = /^(\d{10}|\d{8}|\d{6}|\d{4}|00\d{3})$/;
export const normUktzed = (v) => String(v ?? "").replace(/[\s.\-]/g, "");
export const validUktzed = (v) => UKTZED_RE.test(v) && !/^0+$/.test(v);

// Марка: серія й номер (або вміст QR / DataMatrix з неї). Без пробілів, великими літерами; до 64 символів (як у XML ПРРО).
export const normStamp = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase();
export const validStamp = (s) => s.length >= 4 && s.length <= 64 && /^[\p{L}\p{N}\-/.:]+$/u.test(s);

// Які з марок уже продано й не повернуто в мережі. → Map(марка → номер чека продажу)
export async function stampsInUse(store, stamps, trx = db) {
  const out = new Map();
  if (!stamps.length) return out;
  const storeIds = store.netStores.map((s) => s.id);
  const rows = await trx("receipts").whereIn("store_id", storeIds)
    .where((q) => { for (const s of stamps) q.orWhere("items_json", "like", `%"${s.replace(/[%_\\"]/g, "")}"%`); })
    .select("kind", "number", "fiscal_status", "fiscal_number", "items_json").orderBy("id");
  const balance = new Map();
  for (const r of rows) {
    let items;
    try { items = JSON.parse(r.items_json); } catch { continue; }
    for (const it of items) for (const s of it.excise || []) {
      if (!stamps.includes(s)) continue;
      const b = balance.get(s) || { n: 0, number: null };
      // номер чека для людей: фіскальний номер ДПС, якщо чек зареєстровано
      if (r.kind === "return") b.n -= 1; else { b.n += 1; b.number = r.fiscal_status === "done" && r.fiscal_number ? r.fiscal_number : r.number; }
      balance.set(s, b);
    }
  }
  for (const [s, b] of balance) if (b.n > 0) out.set(s, b.number);
  return out;
}

// ---------- Роздрібний акциз і групи товарів (спільні з сайтом), години продажу алкоголю ----------
export { RETAIL_EXCISE, retailExcise, isAlcohol, needsStamps, exciseLookup } from "../../../shared/excise.js";
// чи можна продавати алкоголь о hh:mm (Київ); вікно може переходити через північ (з 08:00 до 02:00)
export function alcoholAllowed(store, hhmm) {
  if (!bool(store.alc_limit)) return true;
  const from = store.alc_from || "08:00", to = store.alc_to || "22:00";
  if (from === to) return true;
  return from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}
