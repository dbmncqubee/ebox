// Логотип для заставки інсталятора (assets/setup.nsi): BMP 24 біти під кожен масштаб екрана Windows і обидві теми.
//   node scripts/splash-assets.mjs        (потрібен sharp — є в server/node_modules)
// Результат: assets/splash/logo-<розмір>-<light|dark>.bmp. Перегенеровувати треба, якщо змінився логотип або кольори:
// BG і TRACK мають збігатися з кольорами в assets/setup.nsi, інакше за логотипом і кінцями смужки видно прямокутники.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(path.join(ROOT, "..", "server", "package.json"))("sharp");
const OUT = path.join(ROOT, "assets", "splash");
const BG = { light: [255, 255, 255], dark: [24, 24, 27] };       // фон вікна заставки (як --card у setup.html)
const svg = (s) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="9" fill="#7ab72b"/><path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>`);

function bmp(w, h, rgb) {                     // 24 біти, рядки знизу вгору, вирівнювання до 4 байт
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write("BM"); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 3, d = 54 + (h - 1 - y) * row + x * 3;
    b[d] = rgb[s + 2]; b[d + 1] = rgb[s + 1]; b[d + 2] = rgb[s];
  }
  return b;
}
// Смужка прогресу: кінці — згладжені півкола (регіони Windows не згладжуються — край виходив «пиксельним»).
// Висота смужки = логотип / 6 (8 px при 100 %); на кожен кінець — півкола доріжки й заповнення на своєму тлі.
const TRACK = { light: "#e4e4e7", dark: "#27272a" }, FILL = "#7ab72b";
const hex = (c) => `rgb(${c.join(",")})`;
async function cap(h, side, color, under) {   // side: l — ліве півколо, r — праве; under — що під ним (тло вікна чи доріжка)
  const w = h / 2, k = 8;
  const s = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="${under}"/><circle cx="${side === "l" ? w : 0}" cy="${h / 2}" r="${h / 2}" fill="${color}"/></svg>`);
  const { data } = await sharp(s).resize(w, h).flatten().raw().toBuffer({ resolveWithObject: true });
  return bmp(w, h, data);
}
fs.mkdirSync(OUT, { recursive: true });
for (const size of [48, 60, 72, 84, 96, 108, 120]) for (const [theme, bg] of Object.entries(BG)) {
  const { data } = await sharp(svg(size * 4)).resize(size, size).flatten({ background: { r: bg[0], g: bg[1], b: bg[2] } }).raw().toBuffer({ resolveWithObject: true });
  fs.writeFileSync(path.join(OUT, `logo-${size}-${theme}.bmp`), bmp(size, size, data));
  const h = size / 6, pre = path.join(OUT, `cap-${h}-${theme}`);
  fs.writeFileSync(`${pre}-tl.bmp`, await cap(h, "l", TRACK[theme], hex(bg)));     // доріжка: лівий і правий кінці
  fs.writeFileSync(`${pre}-tr.bmp`, await cap(h, "r", TRACK[theme], hex(bg)));
  fs.writeFileSync(`${pre}-fl.bmp`, await cap(h, "l", FILL, hex(bg)));             // заповнення: лівий кінець — на тлі вікна,
  fs.writeFileSync(`${pre}-fr.bmp`, await cap(h, "r", FILL, TRACK[theme]));        // правий — на доріжці
}
console.log("готово:", fs.readdirSync(OUT).length, "файлів");
