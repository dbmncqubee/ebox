// Тексти інтерфейсу (українською). Ключі ті самі, що й на сайті (shared/i18n.uk.json).
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config.js";

const UK = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "shared", "i18n.uk.json"), "utf8"));

export function t(key, params) {
  let text = UK[key] ?? key;
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
  }
  return text;
}
export const unitLabel = (u) => t("unit." + u);
