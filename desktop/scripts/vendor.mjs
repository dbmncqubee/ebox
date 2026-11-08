// Код сервера й сайту, який програма для ПК використовує без зв'язку (офлайн-чеки ПРРО, друк чека), —
// копія в desktop/src/vendor/ з тими самими відносними шляхами (server/src/…, shared/…), тож імпорти між файлами
// працюють без змін. Запускається перед start / dist і після npm install. Файли в vendor/ не редагуйте — лише оригінали.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ROOT = path.dirname(DESKTOP);
const OUT = path.join(DESKTOP, "src", "vendor");
const FILES = [
  "server/src/services/prro/xmldocs.js", "server/src/services/prro/signer.js", "server/src/services/prro/patch-jkurwa.js",
  "server/src/lib/money.js",
  "shared/vat.js", "shared/excise.js", "shared/stockDraft.js", "shared/prro-offline.js", "shared/receipt.js", "shared/print.js", "shared/barcode.js", "shared/fonts.js", "shared/data.js", "shared/phones.js",
];

fs.rmSync(OUT, { recursive: true, force: true });
for (const rel of FILES) {
  const to = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), to);
}
fs.writeFileSync(path.join(OUT, "README.txt"), "Копія файлів сервера й сайту (desktop/scripts/vendor.mjs). Не редагуйте — змінюйте оригінали.\n");
console.log(`vendor: ${FILES.length} файлів → src/vendor`);
