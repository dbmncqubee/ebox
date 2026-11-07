// Публікація зібраної версії на сайт EBox з dist/ → сервер:
//   інсталятор EBox-Setup-<версія>.exe, .blockmap і latest.yml
//   npm run upload      (спершу npm run dist:win)
//   npm run release     зібрати й одразу опублікувати
// Потрібні змінні оточення:
//   EBOX_UPLOAD_TOKEN   той самий, що DESKTOP_UPLOAD_TOKEN на сервері
//   EBOX_SITE           адреса сайту (за замовчуванням — з package.json → ebox.site)
// Після публікації кнопка «Завантажити для Windows» віддає нову версію, а встановлені програми оновлюються самі.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const SITE = (process.env.EBOX_SITE || pkg.ebox.upload || pkg.ebox.site).replace(/\/+$/, "");
const TOKEN = process.env.EBOX_UPLOAD_TOKEN;
const DIST = path.join(ROOT, "dist");
const CHUNK = 16 * 1024 * 1024;

if (!TOKEN) { console.error("Задайте EBOX_UPLOAD_TOKEN (той самий, що DESKTOP_UPLOAD_TOKEN на сервері)."); process.exit(1); }
const FEED = "latest.yml";
if (!fs.existsSync(path.join(DIST, FEED))) { console.error(`Немає dist/${FEED} — спершу npm run dist:win`); process.exit(1); }
const yml = fs.readFileSync(path.join(DIST, FEED), "utf8");
const exe = /^path:\s*(.+)$/m.exec(yml)?.[1]?.trim();
const version = /^version:\s*(.+)$/m.exec(yml)?.[1]?.trim();
const files = [exe, `${exe}.blockmap`, FEED];
for (const f of files) if (!fs.existsSync(path.join(DIST, f))) { console.error(`Немає dist/${f} — спершу npm run dist:win`); process.exit(1); }

const call = async (method, url, body, extra = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(SITE + url, { method, body, headers: { Authorization: `Bearer ${TOKEN}`, ...extra }, signal: AbortSignal.timeout(180000) });
      const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
      j.status = r.status;
      if (!j.ok && r.status >= 500 && attempt < 4) throw new Error(j.error);
      return j;
    } catch (e) {
      // fetch failed — причина в e.cause: сайт ще не на цьому сервері, сертифікат не той, немає інтернету
      const why = e.cause?.code || e.cause?.message || "";
      if (attempt >= 4) return { ok: false, error: `${e.message}${why ? ` (${why})` : ""} — перевірте, що ${SITE} відкривається в браузері і це вже новий сервер. Інша адреса: $env:EBOX_SITE="https://….up.railway.app"` };
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
};
const must = (j) => { if (!j.ok) { console.error("Помилка:", j.error); process.exit(1); } return j; };

console.log(`EBox ${version} (Windows) → ${SITE}`);
const started = must(await call("POST", "/download/desktop/publish/start"));
if (started.freed_mb) console.log(`  на сервері звільнено ${started.freed_mb} МБ (старі версії)`);
for (const f of files) {
  const buf = fs.readFileSync(path.join(DIST, f));
  let off = 0, resumes = 0;
  do {
    const part = buf.subarray(off, off + CHUNK);
    const j = await call("PUT", `/download/desktop/publish/file/${encodeURIComponent(f)}?offset=${off}`, part, { "Content-Type": "application/octet-stream" });
    // зв'язок обірвався посеред частини: сервер уже записав її шматок (або всю) і каже, скільки має (size), —
    // продовжуємо саме звідти, а не з початку частини
    if (!j.ok && j.status === 409 && Number.isInteger(j.size) && j.size >= 0 && j.size <= buf.length && resumes < 20) {
      resumes++;
      process.stdout.write(`\n  зв'язок переривався — продовжуємо з ${(j.size / 1048576).toFixed(1)} МБ\n`);
      off = j.size;
      continue;
    }
    must(j);
    off += part.length;
    process.stdout.write(`\r  ${f}: ${buf.length ? Math.min(100, Math.round((off / buf.length) * 100)) : 100}%   `);
  } while (off < buf.length);
  process.stdout.write("\n");
}
const done = must(await call("POST", "/download/desktop/publish/finish"));
console.log(`Готово: опубліковано ${done.file} (версія ${done.version}).`);
