// Офлайн-режим каси: програма працює й тоді, коли сервер EBox недоступний (немає інтернету, сервер не відповідає).
// Без перезавантаження сторінки: програма перехоплює запити вікна до сайту EBox (protocol.handle). Сервер відповідає —
// запит іде на сервер як є (той самий сеанс, cookie); не відповідає — відповідає каса сама (engine.js) з того, що
// збережено, поки зв'язок був. Зв'язок повернувся — запити знову йдуть на сервер, а черга продажів відправляється.
//
//   Що зберігається в offline/ папки налаштувань (кожні кілька хвилин, поки зв'язок є):
//     * копія сайту (сторінка й збірка, шрифти й значки Google) — app/ (якщо програму відкрили вже без зв'язку);
//     * фото товарів (перше фото кожного — для таблиці й карток) — media/;
//     * для кожного магазину, де людина може продавати: контекст, категорії, шаблони друку, увесь каталог і правила
//       продажу (store-<id>.json, cache.json);
//     * касі з офлайн-режимом ПРРО — ланцюжок номерів, офлайн-сесію ДПС і ключ зміни (ключ — зашифровано системою,
//       safeStorage, лише поки відкрита зміна).
//   Черга операцій без зв'язку — queue-<id>.json; сервер сам віднімає продане всіма касами.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { safeStorage } from "electron";
import { Disk } from "./disk.js";
import { request, reachable, BYPASS } from "./http.js";
import { OfflineEngine } from "./engine.js";
import { chainFrom } from "./fiscal.js";

const BATCH = 50, MAX_TRIES = 5, PHOTOS_PER_REFRESH = 400;
const REFRESH_MS = 5 * 60000, STATE_MS = 60000, TICK_MS = 5000, ONLINE_PROBE_MS = 15000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif",
  ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".ttf": "font/ttf" };
// помилки, за яких запит точно не дійшов до сервера: продаж (POST) можна провести без зв'язку, дубля не буде
const NOT_SENT = /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|CONNECTION_REFUSED|ADDRESS_UNREACHABLE|NETWORK_ACCESS_DENIED|PROXY_CONNECTION_FAILED|NETWORK_CHANGED|CONNECTION_FAILED)/;

// Журнал «що зроблено без зв'язку» (вікно зі значка в лівій панелі): операція → що й коли, коротко
const PAY = { cash: "готівка", card: "картка", mixed: "змішана" };
const STOCK_KIND = { income: "Прихід", writeoff: "Списання", inventory: "Інвентаризація" };
function describeOp(op) {
  const base = { uid: op.uid, at: op.at, kind: op.kind };
  if (op.kind === "sale") return { ...base, title: `Продаж ${op.offline_number || ""}`.trim(), detail: `${op.total} ₴ · ${PAY[op.payment] || op.payment || ""} · позицій: ${(op.lines || []).length}` };
  if (op.kind === "product") return { ...base, title: `Новий товар «${op.body?.name || "—"}»`, detail: op.body?.sale_price ? `ціна ${op.body.sale_price} ₴` : "" };
  if (op.kind === "edit") return { ...base, title: `Зміна товару «${op.body?.name || op.product_id}»`, detail: op.qty_delta ? `кількість ${op.qty_delta > 0 ? "+" : ""}${op.qty_delta}` : "" };
  if (op.kind === "delete") return { ...base, title: `Видалено товар «${op.name || op.product_id}»`, detail: "" };
  if (op.kind === "customer") return { ...base, title: op.action === "create" ? `Новий клієнт «${op.body?.name || op.body?.phone || "—"}»`
    : op.action === "delete" ? `Видалено клієнта «${op.name || op.customer_id}»` : `Зміна клієнта «${op.body?.name || op.body?.phone || op.customer_id}»`, detail: op.body?.phone || "" };
  if (op.kind === "category") return { ...base, title: op.action === "create" ? `Нова категорія «${op.body?.name}»` : `Зміна категорії «${op.body?.name}»`, detail: "" };
  if (op.kind === "supplier") return { ...base, title: `Новий постачальник «${op.body?.name}»`, detail: op.body?.phone || "" };
  if (op.kind === "return") return { ...base, title: `Повернення за чеком ${op.number || ""}`.trim(), detail: `${op.total} ₴ · позицій: ${(op.items || []).length}` };
  if (op.kind === "stock") return { ...base, title: STOCK_KIND[op.body?.kind] || "Документ запасів", detail: `позицій: ${(op.body?.lines || []).length}${op.doc?.row?.total ? ` · ${op.doc.row.total}` : ""}` };
  if (op.kind === "draft") return { ...base, title: `${STOCK_KIND[op.dkind] || "Документ запасів"} (спільний)${op.post ? " — провести" : op.drop ? " — видалити" : ""}`,
    detail: [`дій: ${(op.ops || []).length}`, op.note || ""].filter(Boolean).join(" · ") };
  return { ...base, title: op.kind, detail: "" };
}
const JOURNAL_MAX = 200;
const emptyQueue = () => ({ ops: [], failed: [], seq: 0, chain: null, temps: {}, pc: 9000 + crypto.randomInt(1000) });

export class OfflineManager {
  // origin() — адреса сервера; isSite(url) — чи це сайт EBox; binding(id) — прив'язка цього ПК як каси магазину (або null);
  // onStatus(status, event?) — сповістити вікно
  constructor({ dir, origin, isSite, binding, log, onStatus, unavailable }) {
    this.disk = new Disk(dir);
    this.origin = origin; this.isSite = isSite; this.binding = binding; this.log = log; this.onStatus = onStatus || (() => {});
    this.unavailable = unavailable;
    this.engine = new OfflineEngine(this);
    this.cache = this.disk.read("cache.json", {});
    this.snaps = new Map(); this.queues = new Map(); this.recents = new Map(); this.drafts = new Map();
    this.online = true; this.syncing = false; this.lastError = ""; this.lastSync = null;
    this.ses = null; this.timer = null; this.refreshedAt = 0; this.stateAt = 0; this.probedAt = 0;
  }

  // магазини, з якими працюємо без зв'язку: усі, де людина може продавати (зі збереженого списку), і каси цього ПК
  storeIds() {
    const ids = new Set((this.cache["/api/stores"]?.stores || []).map((s) => Number(s.id)));
    for (const k of [...this.queuesOnDisk()].sort((a, b) => a - b)) ids.add(Number(k));
    return [...ids].filter(Boolean);
  }
  // магазини з чергою на диску (queue-<id>.json). Ці файли пише лише saveQueue, тож папку читаємо один раз, далі — список у пам'яті
  queuesOnDisk() {
    if (!this.onDisk) {
      this.onDisk = new Set();
      try { for (const f of fs.readdirSync(this.disk.dir)) { const m = /^queue-(\d+)\.json$/.exec(f); if (m) this.onDisk.add(m[1]); } } catch { /* немає */ }
    }
    return this.onDisk;
  }

  // --- дані для engine.js ---
  global() { return { me: this.cache["/api/me"] || null }; }
  cached(key) { return this.cache[key] ?? null; }
  snap(id) {
    if (!this.snaps.has(id)) this.snaps.set(id, this.disk.read(`store-${id}.json`, null));
    return this.snaps.get(id);
  }
  queue(id) {
    if (!this.queues.has(id)) {
      const q = { ...emptyQueue(), ...this.disk.read(`queue-${id}.json`, {}) };
      this.queues.set(id, q);
    }
    return this.queues.get(id);
  }
  saveQueue(id, q) { this.queues.set(id, q); this.disk.write(`queue-${id}.json`, q); this.queuesOnDisk().add(String(id)); }
  // що зроблено без зв'язку по всіх магазинах ПК: ще в черзі, не прийняті сервером і вже відправлені (останні JOURNAL_MAX)
  journal() {
    const names = new Map((this.cache["/api/stores"]?.stores || []).map((s) => [Number(s.id), s.name]));
    return this.storeIds().map((id) => {
      const q = this.queue(id);
      const items = [
        ...q.ops.map((o) => ({ ...describeOp(o), status: "pending", error: o.error || "" })),
        ...q.failed.map((o) => ({ ...describeOp(o), status: "failed", error: o.error || "" })),
        ...this.disk.read(`journal-${id}.json`, []),
      ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
      return { store_id: id, store: names.get(id) || `#${id}`, items };
    }).filter((s) => s.items.length);
  }
  logSent(id, op) {
    const list = this.disk.read(`journal-${id}.json`, []);
    list.unshift({ ...describeOp(op), status: "sent", sent_at: new Date().toISOString() });
    this.disk.write(`journal-${id}.json`, list.slice(0, JOURNAL_MAX));
  }
  // останній відомий стан спільних незавершених документів «Запасів» (drafts.js)
  draftCache(id) {
    if (!this.drafts.has(id)) this.drafts.set(id, this.disk.read(`drafts-${id}.json`, { drafts: [] }));
    return this.drafts.get(id);
  }
  setDrafts(id, list) { const c = { at: new Date().toISOString(), drafts: list }; this.drafts.set(id, c); this.disk.write(`drafts-${id}.json`, c); }
  // один документ зі свіжої відповіді сервера: відкритий — оновити, проведений чи видалений — прибрати
  keepDraft(id, d) {
    if (!d?.uid) return;
    const rest = this.draftCache(id).drafts.filter((x) => x.uid !== d.uid);
    this.setDrafts(id, d.status === "open" ? [d, ...rest] : rest);
  }
  // сайт прочитав чи змінив незавершений документ, поки зв'язок є, — зберігаємо, що відповів сервер
  async captureDraft(u, res) {
    const m = /^\/api\/stores\/(\d+)\/stock\/drafts(?:\/[\w-]+(?:\/(?:ops|post|drop))?)?$/.exec(u.pathname);
    if (!m || res.status !== 200) return;
    const data = await res.clone().json().catch(() => null);
    if (!data?.ok) return;
    const id = Number(m[1]);
    if (Array.isArray(data.drafts) && !u.searchParams.get("kind")) this.setDrafts(id, data.drafts);
    else if (Array.isArray(data.drafts)) {
      const kind = u.searchParams.get("kind");
      this.setDrafts(id, [...data.drafts, ...this.draftCache(id).drafts.filter((x) => x.kind !== kind)]);
    } else if (data.draft) this.keepDraft(id, data.draft);
  }
  recent(id, uid) { return (this.recents.get(id) || []).find((o) => o.uid === uid) || null; }
  key(id) {
    const buf = this.disk.readBuf(`key-${id}.bin`);
    if (!buf) return null;
    try { return JSON.parse(safeStorage.decryptString(buf)); } catch { return null; }
  }
  status() {
    let queue = 0, failed = 0;
    for (const id of this.storeIds()) { const q = this.queue(id); queue += q.ops.length; failed += q.failed.length; }
    return { online: this.online, ready: this.ready(), queue, failed, syncing: this.syncing, error: this.lastError, last_sync: this.lastSync };
  }
  changed(event = null) { this.onStatus(this.status(), event); if (this.online) this.soon(); }
  // є з чим працювати без зв'язку: копія сайту і людина, що входила
  ready() { return this.disk.exists("app/index.html") && !!this.cache["/api/me"]?.user; }

  // --- перехоплення запитів вікна до сайту ---
  install(ses) {
    this.ses = ses;
    for (const scheme of ["https", "http"]) {
      ses.protocol.handle(scheme, (req) => this.route(req).catch((e) => {
        if (e?.passThrough) throw e.error;                   // мережева помилка — так і віддаємо сторінці
        this.log.error("офлайн: запит", req.url, e);
        return json({ ok: false, error: String(e?.message || e) }, 500);
      }));
    }
  }
  async route(req) {
    if (!this.isSite(req.url)) return this.ses.fetch(req, BYPASS);
    const u = new URL(req.url);
    if (this.online || !this.ready()) {
      const safe = req.method === "GET" || req.method === "HEAD";
      // довгі запити сторінок (нові замовлення, спільний документ складу) сервер тримає до ~25 с — їм більше часу
      const ms = /-changes$/.test(u.pathname) ? 60000 : 30000;
      try {
        const res = await this.ses.fetch(req.clone(), { ...BYPASS, signal: AbortSignal.timeout(ms) });
        if (!(res.status >= 502 && res.status <= 504) || !this.ready()) {
          if (u.pathname.includes("/stock/drafts")) await this.captureDraft(u, res).catch(() => {});
          return res;
        }
        // 502–504 від проксі хостингу (перезапуск сервера під час оновлення сайту — кілька секунд): «без зв'язку» лише якщо
        // і окрема перевірка не проходить; інакше віддаємо цю відповідь як є — сторінка спробує ще раз
        if (await this.probe()) return res;
        this.wentOffline();
      } catch (error) {
        if (!this.ready()) throw { passThrough: true, error };
        // Один невдалий запит — ще не обрив: сторінка сама скасувала (перейшли далі), довгий запит, мить перемикання мережі.
        // Раніше будь-яка така помилка одразу перемикала програму в «без зв'язку» (у журналі — сотні перемикань туди й назад).
        // сторінка скасувала сама (AbortError; таймаут — TimeoutError) — не обрив
        if (req.signal?.aborted || error?.name === "AbortError") throw { passThrough: true, error };
        if (await this.probe()) {
          // сервер на зв'язку — збій лише цього запиту: читання пробуємо ще раз, зміни не повторюємо (могли дійти)
          if (safe) {
            try { return await this.ses.fetch(req.clone(), { ...BYPASS, signal: AbortSignal.timeout(ms) }); }
            catch (e2) { throw { passThrough: true, error: e2 }; }
          }
          throw { passThrough: true, error };
        }
        this.wentOffline();
        // продаж тощо: якщо невідомо, чи дійшов запит (обрив посеред відповіді, таймаут), — не дублюємо, каса спробує ще раз
        if (!safe && !NOT_SENT.test(String(error?.message || error))) throw { passThrough: true, error };
      }
    }
    return this.serveOffline(req, u);
  }
  async serveOffline(req, u) {
    if (u.pathname.startsWith("/api/")) {
      let body;
      if (req.method !== "GET" && req.method !== "HEAD") { try { body = JSON.parse(await req.text()); } catch { body = {}; } }
      const r = await this.engine.handle(req.method, req.url, body);
      return json(r.json, r.status);
    }
    const rel = path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, "");
    if (rel.startsWith("media" + path.sep) || rel.startsWith("media/")) return this.file(path.join(this.disk.file("media"), rel.slice(6)), this.disk.file("media"));
    const base = this.disk.file("app");
    const file = path.join(base, rel);
    if (rel && file.startsWith(base) && fs.existsSync(file) && fs.statSync(file).isFile()) return this.file(file, base);
    if (path.extname(rel) && !rel.endsWith(".html")) return new Response("", { status: 404 });
    return this.file(path.join(base, "index.html"), base);  // сторінка застосунку (маршрути сайту)
  }
  async file(file, base) {
    if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response("", { status: 404 });
    return new Response(await fs.promises.readFile(file), { headers: { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" } });
  }
  wentOffline() { this.probedAt = Date.now(); this.setOnline(false); }

  // --- зв'язок і цикл ---
  start() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick().catch((e) => this.log.error("офлайн: цикл", e)), TICK_MS);
    this.tick().catch((e) => this.log.error("офлайн: цикл", e));
  }
  soon() { clearTimeout(this.soonTimer); this.soonTimer = setTimeout(() => { this.probedAt = 0; this.tick().catch(() => {}); }, 1500); }
  async probe() {
    try {
      const r = await this.ses.fetch(this.origin() + "/api/auth/ping", { ...BYPASS, signal: AbortSignal.timeout(5000), cache: "no-store" });
      return !(r.status >= 502 && r.status <= 504);
    } catch { return false; }
  }
  setOnline(v) { if (this.online !== v) { this.online = v; this.log.info(v ? "офлайн: сервер знову на зв'язку" : "офлайн: сервер недоступний — каса працює без зв'язку"); this.changed(); } }
  async tick() {
    if (this.busy || !this.ses) return;
    // на зв'язку — перевіряємо рідше; без зв'язку — кожні 5 с, щоб повернутись одразу
    if (this.online && Date.now() - this.probedAt < ONLINE_PROBE_MS && this.refreshedAt) return;
    this.busy = true;
    try {
      this.probedAt = Date.now();
      this.setOnline(await this.probe());
      if (!this.online) return;
      await this.sync();
      const now = Date.now();
      if (now - this.refreshedAt > REFRESH_MS) await this.refresh();
      else if (now - this.stateAt > STATE_MS) await this.refreshStates();
    } finally { this.busy = false; }
  }

  // --- збереження даних, поки зв'язок є ---
  get(pathname, timeout) { return request(this.ses, "GET", this.origin() + pathname, undefined, timeout); }
  async keep(pathname) {
    const r = await this.get(pathname);
    if (r.status === 200 && r.json?.ok !== false) { this.cache[pathname] = r.json; return r.json; }
    return null;
  }
  async refresh() {
    const me = await this.keep("/api/me");
    if (!me?.user) { this.disk.write("cache.json", this.cache); this.refreshedAt = Date.now(); return; }   // ніхто не увійшов
    await this.keepApp().catch((e) => this.log.error("офлайн: копія сайту", e));
    await Promise.all(["/api/site", "/api/stores", "/api/warehouses"].map((p) => this.keep(p)));
    const photos = new Set();
    for (const id of this.storeIds()) {
      const ctx = await this.keep(`/api/stores/${id}/ctx`);
      if (!ctx?.can?.sell) continue;                         // тут людина не продає — без зв'язку цей магазин не потрібен
      await Promise.all(["categories", "print", "workstations"].map((k) => this.keep(`/api/stores/${id}/${k}`)));
      // «Запаси»: журнали документів і постачальники — щоб і без зв'язку було видно, що вже проведено
      if (ctx.can.stock_docs) await Promise.all(["income", "transfer", "writeoff", "inventory"].map((k) => this.keep(`/api/stores/${id}/stock?kind=${k}`)));
      if (ctx.can.product_add || ctx.can.product_edit) await this.keep(`/api/stores/${id}/suppliers`);
      // клієнти, чеки за 15 днів (повернення без зв'язку) і звіт за сьогодні — щоб і ці сторінки працювали без зв'язку
      if (ctx.can.customers) await this.keep(`/api/stores/${id}/customers`);
      if (ctx.can.returns) await this.keep(`/api/stores/${id}/offline/receipts`);
      if (ctx.can.reports || ctx.can.returns) await this.keep(`/api/stores/${id}/reports`);
      const rows = await this.get(`/api/stores/${id}/products/rows?all=1&meta=1`, 120000);
      if (rows.status === 200 && rows.json?.ok) {
        const all = [...rows.json.rows];
        for (let next = rows.json.next; next;) {               // каталог більший за одну порцію
          const more = await this.get(`/api/stores/${id}/products/rows?all=1&offset=${next}`, 120000);
          if (!(more.status === 200 && more.json?.ok)) break;
          all.push(...more.json.rows); next = more.json.next;
        }
        for (const r of all) if (r.photo) photos.add(r.photo);
        const s = { ...(this.snap(id) || {}), at: new Date().toISOString(), rows: all,
          meta: { next_sku: rows.json.next_sku, next_plu: rows.json.next_plu, wh: rows.json.wh } };
        this.snaps.set(id, s);
        this.disk.write(`store-${id}.json`, s);
      }
    }
    this.disk.write("cache.json", this.cache);
    await this.refreshStates();
    await this.keepPhotos(photos).catch((e) => this.log.error("офлайн: фото", e));
    this.refreshedAt = Date.now();
  }
  // правила продажу й ПРРО (частіше: ланцюжок номерів і зміна мають бути свіжими на мить, коли зникне зв'язок)
  async refreshStates() {
    for (const id of this.storeIds()) {
      const sctx = this.cache[`/api/stores/${id}/ctx`];
      if (!sctx?.can?.sell) continue;
      // спільні незавершені документи «Запасів» — останній відомий стан на випадок, коли зв'язок зникне
      if (sctx.can.stock_docs) {
        const dr = await this.get(`/api/stores/${id}/stock/drafts`);
        if (dr.status === 200 && dr.json?.ok) this.setDrafts(id, dr.json.drafts || []);
      }
      const b = this.binding(id);
      const r = await this.get(`/api/stores/${id}/offline/state${b?.token ? `?ws=${b.workstation_id}&token=${encodeURIComponent(b.token)}` : ""}`, 60000);
      if (!(r.status === 200 && r.json?.ok)) continue;
      const st = r.json, lease = st.prro.lease;
      // ключ зміни — окремо, зашифровано системою; зміни немає — ключа на ПК теж немає
      if (lease?.key && safeStorage.isEncryptionAvailable()) this.disk.writeBuf(`key-${id}.bin`, safeStorage.encryptString(JSON.stringify(lease.key)));
      else if (!lease?.key) this.disk.remove(`key-${id}.bin`);
      if (lease) delete lease.key;
      const q = this.queue(id);
      // ланцюжок номерів — від сервера, лише коли на касі немає своїх ще не відправлених документів
      if (!q.ops.some((o) => o.fiscal)) { q.chain = lease ? chainFrom(lease) : null; this.saveQueue(id, q); }
      const s = { ...(this.snap(id) || {}), state: st };
      this.snaps.set(id, s);
      this.disk.write(`store-${id}.json`, s);
    }
    this.stateAt = Date.now();
  }
  // Фото товарів (перше фото — у таблиці й картках): лише ті, яких ще немає (назва файлу змінюється разом із фото)
  async keepPhotos(urls) {
    let n = 0;
    for (const url of urls) {
      if (n >= PHOTOS_PER_REFRESH) break;
      const rel = decodeURIComponent(new URL(url, this.origin()).pathname).replace(/^\/media\//, "");
      if (!rel || rel.includes("..") || this.disk.exists(path.join("media", rel))) continue;
      try {
        const res = await this.ses.fetch(new URL(url, this.origin()).href, { ...BYPASS, credentials: "include", signal: AbortSignal.timeout(30000) });
        if (res.ok) { this.disk.writeBuf(path.join("media", rel), Buffer.from(await res.arrayBuffer())); n++; }
      } catch { /* наступного разу */ }
    }
    if (n) this.log.info(`офлайн: збережено фото товарів — ${n}`);
  }
  // Копія сайту: файли збірки за списком сервера; шрифти Google (Inter і значки) — теж у копію, щоб і без інтернету
  // значки не перетворились на слова
  async keepApp() {
    const r = await this.get("/api/site/app");
    if (!(r.status === 200 && r.json?.ok)) return;
    const have = this.disk.read("app.json", {});
    if (have.version === r.json.version && this.disk.exists("app/index.html")) return;
    const fetchBuf = async (url, ms = 60000) => {
      const res = await this.ses.fetch(url, { ...BYPASS, signal: AbortSignal.timeout(ms) });
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    };
    const tmp = "app-new";
    this.disk.remove(tmp);
    for (const f of r.json.files) this.disk.writeBuf(path.join(tmp, f), await fetchBuf(this.origin() + f));
    let html = this.disk.readBuf(path.join(tmp, "index.html")).toString("utf8");
    let n = 0;
    for (const m of [...html.matchAll(/<link rel="stylesheet" href="(https:\/\/fonts\.googleapis\.com\/[^"]+)">/g)]) {
      let css = (await fetchBuf(m[1].replace(/&amp;/g, "&"), 30000)).toString("utf8");
      for (const fm of [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)]) {
        const name = `gfonts/f${n++}${path.extname(new URL(fm[1]).pathname) || ".woff2"}`;
        this.disk.writeBuf(path.join(tmp, name), await fetchBuf(fm[1]));
        css = css.replace(fm[1], "/" + name);
      }
      const cssName = `gfonts/s${n++}.css`;
      this.disk.writeBuf(path.join(tmp, cssName), Buffer.from(css));
      html = html.replace(m[0], `<link rel="stylesheet" href="/${cssName}">`);
    }
    html = html.replace(/<link rel="preconnect"[^>]*>\s*/g, "");
    this.disk.writeBuf(path.join(tmp, "index.html"), Buffer.from(html));
    // попередня збірка лишається поруч: сторінка, відкрита до оновлення сайту, без зв'язку ще дотягне свої файли
    const old = this.disk.file("app"), next = this.disk.file(tmp);
    if (fs.existsSync(old)) {
      for (const f of fs.readdirSync(path.join(old, "assets"), { withFileTypes: true }).filter((e) => e.isFile())) {
        const to = path.join(next, "assets", f.name);
        if (!fs.existsSync(to)) fs.copyFileSync(path.join(old, "assets", f.name), to);
      }
    }
    this.disk.remove("app");
    fs.renameSync(next, old);
    this.disk.write("app.json", { version: r.json.version, at: new Date().toISOString() });
    this.log.info("офлайн: збережено копію сайту", r.json.version, `${r.json.files.length} файлів`);
  }

  // --- синхронізація черги ---
  async sync() {
    const ids = this.storeIds().filter((id) => this.queue(id).ops.length);
    if (!ids.length || this.syncing) return;
    this.syncing = true; this.changed();
    let sent = 0;
    const oversold = [];
    try {
      for (const id of ids) {
        const b = this.binding(id);
        for (;;) {
          const q = this.queue(id);
          if (!q.ops.length) break;
          const ops = q.ops.slice(0, BATCH);
          const r = await request(this.ses, "POST", `${this.origin()}/api/stores/${id}/offline/sync`,
            { workstation: b?.token ? { id: b.workstation_id, token: b.token } : null, ops }, 120000);
          if (!reachable(r)) { this.setOnline(false); return; }
          if (r.status !== 200 || !r.json?.ok) {
            this.lastError = r.json?.error || `HTTP ${r.status}`;
            this.log.error("офлайн: синхронізація", id, this.lastError);
            return;
          }
          const map = r.json.ids || {};
          let stop = false;
          for (const res of r.json.results || []) {
            const i = q.ops.findIndex((o) => o.uid === res.uid);
            if (i < 0) continue;
            const op = q.ops[i];
            if (res.ok) {
              q.ops.splice(i, 1); sent++;
              this.logSent(id, op);
              if (op.kind === "product") delete q.temps[op.temp_id];
              if (op.kind === "sale" || op.kind === "stock") this.recents.set(id, [op, ...(this.recents.get(id) || [])].slice(0, 50));
              // спільний документ: свіжий стан із сервера (після злиття); не провівся / не видалився — причина в журналі
              if (op.kind === "draft") {
                if (res.note) { op.note = res.note; this.log.info("офлайн: спільний документ", op.draft, res.note); }
                if (res.draft) this.keepDraft(id, res.draft);
                if (res.moved || res.draft?.status !== "open") this.keepDraft(id, { uid: op.draft, status: "closed" });
              }
              for (const o of res.oversold || []) oversold.push(o.name);
            } else {
              op.tries = (op.tries || 0) + 1; op.error = res.error;
              this.lastError = res.error;
              this.log.error("офлайн: операцію не прийнято", op.kind, op.uid, res.error);
              // не проходить уже кілька разів — відкладаємо, щоб не тримала решту черги (видно в статусі)
              if (op.tries >= MAX_TRIES && !op.fiscal) { q.ops.splice(i, 1); q.failed.push(op); }
              stop = true;
            }
          }
          // тимчасові id товарів → справжні (у ще не відправлених продажах, змінах, видаленнях, документах запасів)
          const real = (v) => map[String(v)] ?? v;
          // категорії, постачальники, клієнти, створені без зв'язку, — теж на справжні id
          const cm = r.json.cat_ids || {}, sm = r.json.sup_ids || {}, um = r.json.cust_ids || {};
          const rr = (m, v) => (v === undefined || v === null || v === "" ? v : m[String(v)] ?? v);
          for (const o of q.ops) {
            if (o.body) {
              if ("category_id" in o.body) o.body.category_id = rr(cm, o.body.category_id);
              if (Array.isArray(o.body.extra_categories)) o.body.extra_categories = o.body.extra_categories.map((x) => rr(cm, x));
              if ("supplier_id" in o.body) o.body.supplier_id = rr(sm, o.body.supplier_id);
              if (o.kind === "category" && o.body.parent_id) o.body.parent_id = rr(cm, o.body.parent_id);
            }
            if (o.kind === "category" && o.category_id !== undefined) o.category_id = rr(cm, o.category_id);
            if (o.kind === "customer" && o.customer_id !== undefined) o.customer_id = rr(um, o.customer_id);
          }
          for (const o of q.ops) {
            for (const ln of o.lines || []) ln.product_id = real(ln.product_id);
            if (o.product_id !== undefined) o.product_id = real(o.product_id);
            for (const l of o.body?.lines || []) l.id = real(l.id);
            for (const l of o.doc?.lines || []) l.id = real(l.id);
            if (o.kind === "draft") for (const x of o.ops || []) if (x && x.id !== undefined) x.id = real(x.id);
          }
          this.saveQueue(id, q);
          if (stop) return;
        }
      }
      this.lastError = "";
    } finally {
      this.syncing = false;
      if (sent) {
        this.lastSync = new Date().toISOString();
        this.refreshedAt = 0;                       // залишки й номери — свіжі з сервера
        this.log.info(`офлайн: відправлено операцій — ${sent}`);
      }
      this.changed(sent ? { kind: "synced", n: sent, oversold } : null);
    }
  }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
