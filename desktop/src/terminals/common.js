// Спільне для драйверів терміналів: сума, підсумок операції, розбір списку мерчантів.
import { TerminalError } from "./transport.js";

// «123,4» / 123.4 → «123.40»; не число або ≤ 0 → TerminalError. Рахуємо в копійках, без помилок округлення.
export function money(value) {
  const s = String(value ?? "").replace(",", ".").trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new TerminalError("Некоректна сума");
  const [int, frac = ""] = s.split(".");
  let kop = BigInt(int.replace("-", "")) * 100n + BigInt((frac + "00").slice(0, 2));
  if (frac.length > 2 && Number(frac[2]) >= 5) kop += 1n;          // ROUND_HALF_UP до копійок
  if (s.startsWith("-") || kop <= 0n) throw new TerminalError("Сума має бути більшою за нуль");
  return `${kop / 100n}.${String(kop % 100n).padStart(2, "0")}`;
}
export const kopecks = (amount) => money(amount).replace(".", "").replace(/^0+(?=\d)/, "");

// Підсумок операції на терміналі (те, що потрапляє в чек і потрібне для повернення)
export const txResult = ({ amount, rrn = "", auth = "", pan = "", tid = "", bank = "" }) => ({ amount, rrn, auth, pan, tid, bank });

export function pick(params, names) {
  for (const n of names) {
    const v = params?.[n];
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return "";
}

// Відповідь GetMerchantList → [{id, name}]. Формат у різних прошивках різний — розбираємо гнучко.
export function parseMerchants(params) {
  const item = (x) => {
    if (x && typeof x === "object" && !Array.isArray(x)) {
      const id = ["merchantId", "merchantID", "id", "merchant", "code", "number"].map((k) => x[k]).find((v) => v !== undefined && v !== null && v !== "");
      const name = ["name", "merchantName", "description", "title", "legalName"].map((k) => x[k]).find(Boolean) || "";
      return id !== undefined ? { id: String(id), name: String(name) } : null;
    }
    if ((typeof x === "string" || typeof x === "number") && String(x).trim()) return { id: String(x).trim(), name: "" };
    return null;
  };
  if (Array.isArray(params)) return params.map(item).filter(Boolean);
  if (!params || typeof params !== "object") return [];
  for (const v of Object.values(params)) {                      // {"merchantList": [...]}
    if (Array.isArray(v)) { const got = parseMerchants(v); if (got.length) return got; }
  }
  for (const v of Object.values(params)) {                      // {"merchants": {"1": "ФОП ...", "2": "..."}}
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length && Object.values(v).every((x) => typeof x === "string" || typeof x === "number")) {
      return Object.entries(v).map(([k, n]) => ({ id: String(k), name: String(n) }));
    }
  }
  const one = item(params);
  return one ? [one] : [];
}
