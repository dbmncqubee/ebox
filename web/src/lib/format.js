// Числа й гроші так, як їх показує сервер: «4 200,00 ₴», «1,5».
import { formatPhone, fullPhone, normalizePhone } from "@shared/phones.js";
const nf = new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qf = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 3 });
export const money = (v) => nf.format(Number(v) || 0) + " ₴";
export const qty = (v) => qf.format(Number(v) || 0);
export const round2 = (v) => Math.round(v * 100) / 100;
export const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
// пошук без урахування регістру й виду апострофа
export const norm = (s) => String(s || "").toLocaleLowerCase("uk").replace(/[’ʼ`]/g, "'").replace(/ё/g, "е");
export const fill = (tpl, vars) => Object.entries(vars || {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v ?? ""), tpl || "");
// телефон під час введення: лише цифри (до 10) → «067 123 45 67»
export const phoneDigits = (v) => String(v || "").replace(/\D+/g, "").slice(0, 10);
export const phoneText = (d) => formatPhone(phoneDigits(d));
// телефон покупця для показу: «+38 067 123 45 67» (з майданчиків приходить у різному вигляді); не український номер — як є
export const phoneIntl = (v) => { const p = normalizePhone(v); return p ? fullPhone(p) : String(v || ""); };
