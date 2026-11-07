// Фото товарів: storage/media/images/<товар>/<N>.<розширення>
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { insert, nowSql } from "../db.js";

export const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
export const MAX_PHOTO_SIZE = 10 * 1024 * 1024;
export const photoDir = (productId) => path.join(config.STORAGE_DIR, "media", "images", String(productId));
export const photoUrl = (productId, filename) => `/media/images/${productId}/${filename}`;

// Розширення за «магічними» байтами (картинки з Excel)
// розширення за вмістом файлу; не картинка, яку показує браузер (EMF, WMF…) — null
export function imageExt(buf) {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return ".jpg";
  if (buf.subarray(0, 4).toString("latin1") === "GIF8") return ".gif";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return ".webp";
  return null;
}
export const sniffExt = (buf) => imageExt(buf) || ".png";

export async function savePhoto(trx, productId, buf, ext) {
  if (!ext.startsWith(".")) ext = "." + ext;
  const dir = photoDir(productId);
  fs.mkdirSync(dir, { recursive: true });
  const existing = await trx("product_photos").where({ product_id: productId });
  const used = new Set(existing.map((p) => Number(path.parse(p.filename).name)).filter(Number.isInteger));
  let n = 1;
  while (used.has(n)) n++;
  const order = existing.reduce((m, p) => Math.max(m, p.order || 0), 0);
  const filename = `${n}${ext}`;
  fs.writeFileSync(path.join(dir, filename), buf);
  const id = await insert(trx, "product_photos", { product_id: productId, filename, order, created_at: nowSql() });
  return { id, url: photoUrl(productId, filename) };
}

export function removeProductPhotos(productId) {
  fs.rmSync(photoDir(productId), { recursive: true, force: true });
  fs.rmSync(thumbDir(productId), { recursive: true, force: true });
}

// Зменшена копія для списків (таблиця, картки): оригінали бувають у кілька МБ, і сотня таких гальмує прокрутку.
// Робиться під час першого запиту й лежить поруч; новіший оригінал (номер файлу звільнили й зайняли знову) — робимо заново.
// Не вийшло — файл оригіналу. Немає оригіналу або ім'я не таке — null.
const thumbDir = (productId) => path.join(config.STORAGE_DIR, "media", "thumbs", String(productId));
const THUMB_PX = 480;
export async function photoThumb(productId, filename) {
  if (!/^\d+$/.test(productId) || !/^\d+\.(jpe?g|png|webp|gif)$/i.test(filename)) return null;
  const src = path.join(photoDir(productId), filename);
  if (!fs.existsSync(src)) return null;
  const out = path.join(thumbDir(productId), `${filename}.webp`);
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) return out;
  try {
    const { default: sharp } = await import("sharp");
    fs.mkdirSync(thumbDir(productId), { recursive: true });
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
    await sharp(src).rotate().resize(THUMB_PX, THUMB_PX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toFile(tmp);
    fs.renameSync(tmp, out);
    return out;
  } catch { return src; }
}
