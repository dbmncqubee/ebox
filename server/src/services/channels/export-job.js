// «Відправити на Prom»: одна дія з кроками, які видно у вікні вигрузки (стан — у пам'яті сервера, вікно опитує його).
// Відправлення не закінчується, поки всі відправлені товари не з'являться на Prom (або Prom не відмовить):
// вікно можна закрити й відкрити знову — кроки йдуть далі на сервері.
// Кроки з'являються по одному й лише потрібні: видалення — save → delete → push; нові товари — save → file → upload → match → push.
//   save    — зберегти вибір (додані / прибрані товари)
//   delete  — видалити з Prom прибрані товари, які створив EBox
//   file    — підготувати файл товарів і фото
//   upload  — Prom завантажує файл (імпорт за посиланням): чекаємо, поки Prom закінчить (поки триває попередній імпорт Prom — чекаємо й пробуємо знову)
//   match   — чекаємо, поки створені товари з'являться на Prom, і зіставляємо їх з товарами EBox
//   push    — відправити ціни й залишки
// Довгі очікування — без блокування обміну з Prom: замовлення й залишки йдуть як завжди.
import crypto from "node:crypto";
import { db, parseSql } from "../../db.js";
import { t } from "../../lib/i18n.js";
import { kyiv } from "../../lib/time.js";
import { ChannelError } from "./prom.js";
import { clientFor, accountFromRow } from "./orders.js";
import { setExport, deleteOnProm, prepareFeed, exportTick, pendingCount, awaitingProm, misplacedCount, LOST } from "./export.js";
import { pullProducts, pushOffers, withAccount } from "./sync.js";
import { syncTree, categoryLinks } from "./prom-groups.js";

const POLL = () => Number(process.env.EXPORT_POLL_MS ?? 5000);                 // як часто питати Prom про імпорт
const BUSY_MAX = () => Number(process.env.EXPORT_BUSY_MAX_MS ?? 3 * 3600 * 1000);   // скільки найдовше чекати чужий імпорт
const MATCH_POLL = () => Number(process.env.EXPORT_MATCH_POLL_MS ?? 20000);    // як часто забирати товари Prom, поки чекаємо нові
const jobs = new Map();                                               // підключення → останнє відправлення
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mins = (ms) => Math.max(0, Math.round(ms / 60000));

export const exportJob = (accId) => jobs.get(accId) || null;
// Вікно закрило картку відправлення — більше її не показуємо (до наступного відправлення)
export const dismissJob = (accId) => { if (jobs.get(accId)?.state !== "running") jobs.delete(accId); };

// Категорії з файлу, яких Prom так і не створив групами (назви)
async function missingGroups(acc, catIds) {
  if (!catIds.length) return [];
  const links = await categoryLinks(acc);
  const lost = catIds.filter((id) => links.has(id) && !links.get(id).prom_id);
  return lost.length ? (await db("categories").whereIn("id", lost).select("name")).map((c) => c.name) : [];
}
export const jobRunning = (accId) => jobs.get(accId)?.state === "running";

// Запустити відправлення (у фоні); повертає стан для вікна або null, якщо вже йде відправлення чи обмін
export function startExportJob(acc, { add = [], remove = [], category }) {
  if (jobRunning(acc.id)) return null;
  // кроки з'являються по одному, коли до них дійшло, і лише ті, що потрібні (видалення — без створення товарів)
  const job = { id: crypto.randomUUID(), state: "running", error: "", started: kyiv(new Date(), "%H:%M:%S"), steps: [] };
  jobs.set(acc.id, job);
  run(acc, job, { add, remove, category }).catch((e) => {
    job.state = "error";
    job.error = e instanceof ChannelError ? e.message : t("ch.err_unknown");
    const cur = job.steps.find((s) => s.state === "running");
    if (cur) { cur.state = "error"; cur.detail = job.error; }
    if (!(e instanceof ChannelError)) console.error(new Date().toISOString(), "відправлення на Prom", acc.id, e);
  });
  return job;
}

async function run(acc0, job, { add, remove, category }) {
  const id = acc0.id;
  const step = (key) => job.steps.find((s) => s.key === key);
  const begin = (key, detail = "") => { job.steps.push({ key, state: "running", detail }); };
  const set = (key, detail) => { const st = step(key); if (st) st.detail = detail; };
  const end = (key, detail = "", state = "done") => Object.assign(step(key), { state, detail });
  const fresh = async () => accountFromRow(await db("channel_accounts").where({ id }).first());
  // дія з підключенням — коли саме не йде обмін щохвилини (чекаємо його, до 2 хвилин)
  const locked = async (fn) => {
    for (let i = 0; i < 240; i++) {
      const r = await withAccount(id, async () => ({ v: await fn(await fresh()) }));
      if (r) return r.v;
      await sleep(500);
    }
    throw new ChannelError(t("ch.exp_job_busy"));
  };

  // 1. вибір, видалення, файл, запуск імпорту
  const first = await locked(async (acc) => {
    const api = clientFor(acc);
    begin("save");
    const ch = await setExport(acc, { add, remove, category });
    end("save", [ch.added && t("ch.exp_d_added", { n: ch.added }), ch.moved && t("ch.exp_d_moved", { n: ch.moved }),
      ch.removed.length && t("ch.exp_d_removed", { n: ch.removed.length })].filter(Boolean).join(", ") || t("ch.exp_d_none"));
    if (ch.removed.length) {
      begin("delete");
      const d = await deleteOnProm(acc, api, ch.removed);
      const parts = [d.deleted && t("ch.exp_d_deleted", { n: d.deleted }), d.hidden && t("ch.exp_d_hidden", { n: d.hidden }), d.kept && t("ch.exp_d_kept", { n: d.kept })].filter(Boolean);
      end("delete", parts.join(", ") || t("ch.exp_d_none"));
    }
    // файл і імпорт — лише коли є що створити чи оновити на Prom (нові товари, змінені назва / опис / фото)
    if (!ch.added && !ch.moved && !(await pendingCount(acc)) && !acc.import_id) return { upload: false };
    begin("file");
    const f = await prepareFeed(acc);
    end("file", t("ch.exp_d_file", { n: f.count, photos: f.photos }));
    return { upload: f.pending || !!acc.import_id };
  });

  // 2. Prom імпортує файл — чекаємо до кінця (і дозволу Prom на новий імпорт, якщо треба)
  let imported = false;
  if (first.upload) {
    begin("upload");
    const started = Date.now();
    for (;;) {
      const r = await locked(async (acc) => {
        const res = await exportTick(acc, clientFor(acc));
        return { res, acc: await fresh() };
      });
      const { res, acc } = r;
      if (res.error) throw new ChannelError(res.error);
      // Prom ще виконує попередній імпорт (запущений раніше — EBox чи в кабінеті): чекаємо й пробуємо знову
      if (res.busy) {
        if (Date.now() - started > BUSY_MAX()) throw new ChannelError(t("ch.exp_err_busy_long"));
        step("upload").state = "wait";
        set("upload", t("ch.exp_d_busy", { at: kyiv(new Date(Date.now() + res.wait), "%H:%M") }));
        await sleep(Math.min(res.wait + 1000, 60000));
        continue;
      }
      if (res.wait) {
        step("upload").state = "wait";
        set("upload", t("ch.exp_d_wait", { at: kyiv(new Date(Date.now() + res.wait), "%H:%M") }));
        await sleep(Math.min(res.wait + 1000, 60000));
        continue;
      }
      if (acc.import_id) {
        step("upload").state = "running";
        const pr = res.progress || {};
        const done = pr.imported ?? ((pr.created ?? 0) + (pr.updated ?? 0) + (pr.not_changed ?? 0));
        set("upload", [res.status && t("ch.exp_d_prom_status", { status: res.status }),
          pr.total ? t("ch.exp_d_progress", { done, total: pr.total }) : "",
          t("ch.exp_d_elapsed", { n: mins(Date.now() - parseSql(acc.import_at)) })].filter(Boolean).join(" · "));
        await sleep(POLL());
        continue;
      }
      // імпорт закінчився (його міг завершити й обмін щохвилини)
      if (acc.import_status === "failed") throw new ChannelError(acc.import_error || t("ch.exp_err_failed"));
      let rs = {};
      try { rs = JSON.parse(acc.import_result || "{}"); } catch { /* порожньо */ }
      if (!acc.import_done_at || parseSql(acc.import_done_at) < started - 1000) {
        // нічого не імпортувалось (немає змін) — далі
        end("upload", t("ch.exp_d_up_to_date"));
        break;
      }
      end("upload", t("ch.exp_d_upload", { created: rs.created ?? 0, updated: rs.updated ?? 0 }), acc.import_status === "partial" ? "warn" : "done");
      imported = true;
      break;
    }
  }

  // 3. чекаємо, поки всі відправлені товари з'являться на Prom (Prom створює їх із затримкою), і зіставляємо
  let fileCats = [];                                                    // категорії, що пішли у файл (номери EBox)
  try { fileCats = Object.keys(JSON.parse((await fresh()).feed_groups || "{}").target || {}).map(Number); } catch { /* немає */ }
  if (imported) {
    begin("match");
    const base = await locked(async () => Number((await db("channel_offers").where({ account_id: id }).whereNotNull("product_id").count({ n: "id" }).first()).n));
    let prom = 0;                                                        // скільки товарів Prom віддає через API (видно в кроці)
    for (;;) {
      const { waiting, matched, acc } = await locked(async (a) => {
        prom = await pullProducts(a, clientFor(a), { full: true });
        const acc = await fresh();
        const n = Number((await db("channel_offers").where({ account_id: id }).whereNotNull("product_id").count({ n: "id" }).first()).n);
        return { waiting: await awaitingProm(acc), matched: Math.max(0, n - base), acc };
      });
      const late = acc.import_done_at && Date.now() - parseSql(acc.import_done_at) > LOST();
      if (!waiting || late) {
        // категорії, які Prom щойно створив групами, отримують свій номер Prom; Prom поклав товари не в ті групи
        // (скажімо, зробив копію групи) чи не створив групу — кажемо одразу
        await locked(async (a) => syncTree(a, clientFor(a), { fresh: true })).catch(() => null);
        const wrong = await misplacedCount(acc);
        const missing = await missingGroups(acc, fileCats);
        end("match", [t("ch.exp_d_match", { n: matched }), missing.length && t("ch.exp_d_group_missing", { name: missing.join("», «") }),
          waiting && t("ch.exp_d_missing", { n: waiting }), wrong && t("ch.exp_d_wrong_group", { n: wrong }), waiting && t("ch.exp_d_prom_total", { n: prom })]
          .filter(Boolean).join(" · "), waiting || wrong || missing.length ? "warn" : "done");
        break;
      }
      set("match", [t("ch.exp_d_match", { n: matched }), t("ch.exp_d_match_wait", { n: waiting }), t("ch.exp_d_prom_total", { n: prom })].join(" · "));
      await sleep(MATCH_POLL());
    }
  }

  // 4. ціни й залишки
  await locked(async (acc) => {
    begin("push");
    const n = await pushOffers(acc, clientFor(acc));
    end("push", n ? t("ch.exp_d_push", { n }) : t("ch.exp_d_up_to_date"));
  });
  job.state = "done";
}
