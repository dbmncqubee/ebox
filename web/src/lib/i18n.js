// Тексти інтерфейсу (українською): t("ключ", {параметр}) — так само, як на сервері.
import UK from "@shared/i18n.uk.json";

export function t(key, params) {
  let s = UK[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, v ?? "");
  return s;
}
export const unitLabel = (u) => t("unit." + u);
