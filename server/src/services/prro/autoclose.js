// Автозакриття зміни ПРРО: щодня в обраний час (за Києвом) EBox сам відправляє нефіскалізовані чеки,
// формує Z-звіт і закриває зміну — ключем, яким її відкрито. Вмикає власник: налаштування магазину → «ПРРО».
// Працює в цьому ж процесі сервера (окремий cron не потрібен); вимкнути: AUTO_CLOSE_IN_PROCESS=0.
import { db, parseSql } from "../../db.js";
import { Store } from "../../lib/model.js";
import { kyiv, kyivToUtc, addDays, TIME_RE } from "../../lib/time.js";
import * as activity from "../../lib/activity.js";
import { Prro, PrroError } from "./service.js";

const RETRY_MS = 10 * 60 * 1000;           // не вдалося — наступна спроба через 10 хвилин
const tried = new Map();                     // store_id → час останньої спроби
const AUTHOR = { id: null, short_name: "EBox" };   // у журналі дій — «EBox», а не людина

// Чи настав час закрити зміну: є момент «HH:MM за Києвом» (сьогодні або вчора), що вже минув,
// а зміну відкрито раніше за нього. Вчорашній — якщо сервер не працював у той час.
export function isDue(at, openedAt, now = new Date()) {
  if (!TIME_RE.test(at || "")) return false;
  const opened = openedAt instanceof Date ? openedAt : parseSql(openedAt);
  if (!opened || isNaN(opened)) return false;
  const today = kyiv(now, "%Y-%m-%d");
  return [today, addDays(today, -1)].some((day) => {
    const m = kyivToUtc(day, at);
    return m && m <= now && opened < m;
  });
}

async function closeOne(cfg, shift) {
  const store = await Store.load(cfg.store_id);
  if (!store) return;
  const prro = await Prro.load(store, null);
  const cashier = shift.signer_name || shift.opened_by || "EBox";
  try {
    // спершу — чеки, що ще не дійшли до податкової (інакше Z-звіт не сформувати)
    for (const rc of await prro.pendingReceipts()) await prro.retry(rc.id, cashier);
    const sh = await prro.closeShift(cashier);
    await db("prro_shifts").where({ id: sh.id }).update({ closed_by: "Автозакриття" });
    await activity.log(db, store.id, AUTHOR, "prro.shift_close_auto", { z: sh.z_doc_num || "—", time: cfg.auto_close_at });
    tried.delete(cfg.store_id);
  } catch (e) {
    const msg = e instanceof PrroError ? e.message : "помилка сервера";
    if (!(e instanceof PrroError)) console.error(new Date().toISOString(), "автозакриття зміни, магазин", cfg.store_id, e);
    await activity.log(db, store.id, AUTHOR, "prro.shift_close_auto_failed", { error: msg.slice(0, 300) });
  }
}

async function autoCloseTick(now = new Date()) {
  const rows = await db("prro_settings").where({ auto_close: true }).whereNotNull("shift_id").whereIn("mode", ["test", "live"]);
  for (const cfg of rows) {
    const shift = await db("prro_shifts").where({ id: cfg.shift_id }).first();
    if (!shift || shift.closed_at || !isDue(cfg.auto_close_at, shift.opened_at, now)) continue;
    const last = tried.get(cfg.store_id);
    if (last && now - last < RETRY_MS) continue;
    tried.set(cfg.store_id, +now);
    await closeOne(cfg, shift);
  }
}

export function startAutoClose() {
  if (process.env.AUTO_CLOSE_IN_PROCESS === "0") return;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await autoCloseTick(); } catch (e) { console.error(new Date().toISOString(), "автозакриття зміни:", e); }
    finally { busy = false; }
  }, 60 * 1000).unref();
}
