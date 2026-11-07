// Значки програми для ПК з логотипу сайту: desktop/assets/icon.png (512), tray.png (32), icon.ico (16…256).
// node tools/icons.mjs   (sharp — з server/node_modules)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const sharp = createRequire(path.join(root, "server/package.json"))("sharp");
const svg = fs.readFileSync(path.join(root, "web/public/img/favicon.svg"));
const out = path.join(root, "desktop/assets");
fs.mkdirSync(out, { recursive: true });
const png = (size) => sharp(svg, { density: Math.max(72, size * 9) }).resize(size, size).png().toBuffer();
fs.writeFileSync(path.join(out, "icon.png"), await png(512));
fs.writeFileSync(path.join(out, "tray.png"), await png(32));
// ICO з PNG-записами (Windows Vista+)
const sizes = [16, 24, 32, 48, 64, 128, 256];
const imgs = await Promise.all(sizes.map(png));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(s >= 256 ? 0 : s, e); head.writeUInt8(s >= 256 ? 0 : s, e + 1);
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(imgs[i].length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += imgs[i].length;
});
fs.writeFileSync(path.join(out, "icon.ico"), Buffer.concat([head, ...imgs]));
console.log("icons →", out);
