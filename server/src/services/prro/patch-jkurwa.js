// Виправлення помилки в jkurwa 1.22.x: у функції invert() змінна i не оголошена, тож у суворому режимі (ESM)
// ключі з двома ключами всередині (ПриватБанк .jks, Key-6.dat) падають з помилкою «i is not defined».
// Запускається після npm install і перед першим підписом.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const BAD = "let cr, ret = [];";
const GOOD = "let cr, ret = [], i;";

export function patchJkurwa() {
  let dir;
  try {
    dir = path.dirname(path.dirname(createRequire(import.meta.url).resolve("jkurwa")));
  } catch {
    return 0;
  }
  let patched = 0;
  for (const name of ["index.mjs", "index.cjs"]) {
    const file = path.join(dir, "dist", name);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    if (src.includes(BAD)) {
      fs.writeFileSync(file, src.replace(BAD, GOOD));
      patched++;
    }
  }
  return patched;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`jkurwa: виправлено файлів — ${patchJkurwa()}`);
}
