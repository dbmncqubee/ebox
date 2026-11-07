// Телефон клієнта (сервер і сайт): зберігаємо 10 цифр у форматі 0XXXXXXXXX (без +38).
export function normalizePhone(raw) {
  let d = String(raw ?? "").replace(/\D+/g, "");
  if (d.length === 12 && d.startsWith("380")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("80")) d = d.slice(1);
  else if (d.length === 9) d = "0" + d;
  return d.length === 10 && d.startsWith("0") ? d : null;
}
// 0671234567 → 067 123 45 67 (і неповний номер під час введення: 0671 → 067 1); не цифри — як є
export function formatPhone(p) {
  p = String(p ?? "");
  return /^\d{1,10}$/.test(p) ? [p.slice(0, 3), p.slice(3, 6), p.slice(6, 8), p.slice(8)].filter(Boolean).join(" ") : p;
}
export const fullPhone = (p) => (p ? ("+38 " + formatPhone(p)).trim() : "");
