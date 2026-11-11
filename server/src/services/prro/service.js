// Логіка ПРРО: зміна, ланцюжок локальних номерів, фіскалізація чеків.
// * Документи одного ПРРО йдуть строго по черзі (черга на ПРРО), бо кожен має наступний локальний номер.
// * Кожен документ записується в журнал fiscal_docs ДО відправки. Якщо відповідь не прийшла — статус «unknown»:
//   перед наступною спробою питаємо податкову, чи отримала вона цей номер. Так чек не зареєструється двічі.
// * У тестовому режимі в кожен документ ставиться ознака TESTING — податкова приймає його як нефіскальний.
import { db, insert, nowSql, bool } from "../../db.js";
import iconv from "iconv-lite";
import { D, ZERO, cents } from "../../lib/money.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { kyiv, kyivDate, kyivToday } from "../../lib/time.js";
import { normalizePerms, PERMISSIONS } from "../../../../shared/data.js";
import { receiptFromRow } from "../../lib/receipts.js";
import * as signer from "./signer.js";
import * as xml from "./xmldocs.js";
import { FsClient, FsError } from "./fs.js";
import { PrroError, NeedCertError, keyRow, rowInfo, keyMaterial } from "./keys.js";

// каси ПРРО магазину, що вже працювали в бойовому режимі (prro_settings.live_fns)
export const liveFns = (cfg) => { try { const v = JSON.parse(cfg?.live_fns || "[]"); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };

export { PrroError, NeedCertError };
export const MODES = ["off", "test", "live"];

// --- Налаштування ПРРО магазину (створюються за потреби, режим «вимкнено») ---
export async function settingsRow(storeId, trx = db) {
  let row = await trx("prro_settings").where({ store_id: storeId }).first();
  if (!row) {
    await insert(trx, "prro_settings", { store_id: storeId, mode: "off", next_local_num: 1, shared_key: true, last_check_ok: false, updated_at: nowSql() });
    row = await trx("prro_settings").where({ store_id: storeId }).first();
  }
  return row;
}
// Касири податкової, по одному на людину (РНОКПП): у людини може бути кілька ключів
// list — [{reg_num, id?, name, chief, key_id | key_ids, registrars}]
function groupOperators(list) {
  const people = new Map();
  for (const o of list) {
    const keyIds = (o.key_ids || [o.key_id || ""]).filter(Boolean).map((k) => k.toLowerCase());
    const pid = String(o.reg_num || o.id || keyIds[0] || "");
    if (!pid) continue;
    if (!people.has(pid)) people.set(pid, { id: pid, reg_num: String(o.reg_num || ""), name: "", chief: false, key_ids: [], registrars: [] });
    const p = people.get(pid);
    p.name = p.name || o.name || "";
    p.chief = p.chief || !!o.chief;
    for (const k of keyIds) if (!p.key_ids.includes(k)) p.key_ids.push(k);
    for (const r of o.registrars || []) if (!p.registrars.includes(r)) p.registrars.push(r);
  }
  for (const p of people.values()) p.key_id = p.key_ids[0] || "";
  return [...people.values()];
}
export const operatorsOf = (cfg) => groupOperators(JSON.parse(cfg?.operators_json || "[]"));
// Касир податкової за РНОКПП (id) або за ID будь-якого з його ключів
export function operatorOf(cfg, ref) {
  ref = String(ref || "").toLowerCase();
  if (!ref || ref === "-") return null;
  return operatorsOf(cfg).find((o) => String(o.id).toLowerCase() === ref || o.key_ids.includes(ref)) || null;
}
const testing = (cfg) => cfg.mode === "test";
const enabled = (cfg) => cfg.mode === "test" || cfg.mode === "live";

// Пов'язати учасника магазину з касиром податкової і видати права каси за його роллю
export async function linkMember(trx, member, keyId, cfg) {
  const op = keyId ? operatorOf(cfg, keyId) : null;
  const perms = { ...member.perms };
  if (!op) { perms.shift = false; perms.service_cash = false; }
  else { perms.sell = true; perms.shift = true; perms.service_cash = op.chief || !!perms.service_cash; }
  await trx("store_members").where({ id: member.id }).update({ prro_key_id: op ? op.id : null,
    perms_json: JSON.stringify(normalizePerms(Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, !!perms[k]])))) });
  return op;
}

// Черга документів на ПРРО: один документ за раз
const queues = new Map();
function withLock(name, fn) {
  const prev = queues.get(name) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  queues.set(name, run.catch(() => {}));
  return run;
}
const kyivWhen = () => { const now = new Date(); return { date: kyiv(now, "%d%m%Y"), time: kyiv(now, "%H%M%S") }; };
// Запит до податкової: її помилка (FsError) → повідомлення касиру (PrroError)
async function viaFs(fn) {
  try { return await fn(); }
  catch (e) { if (e instanceof FsError) throw new PrroError(e.message); throw e; }
}
const shiftById = (id) => db("prro_shifts").where({ id }).first();
// Дані офлайн-сесії зі стану ПРРО (TransactionsRegistrarState): ідентифікатор, «секретне число», наступний номер у сесії.
// null — податкова не дозволяє офлайн для цього ПРРО
const offlineState = (st) => (st && "OfflineSessionId" in st ? {
  offline_session_id: st.OfflineSupported && st.OfflineSessionId ? String(st.OfflineSessionId) : null,
  offline_seed: st.OfflineSupported && st.OfflineSeed ? String(st.OfflineSeed) : null,
  offline_next: st.OfflineNextLocalNum ? Number(st.OfflineNextLocalNum) : null,
} : {});
// номер документа в офлайн-сесії — середня частина фіскального номера «сесія.номер.контроль»
const sessionNum = (fn) => Number(String(fn || "").split(".")[1] || 0);
// пакет офлайн-документів — до 200 000 байт разом із підписом команди (запас на підпис і сертифікат — 12 000)
const PACKAGE_BYTES = 188_000, PACKAGE_DOCS = 100;
// документ не прийнято / невідомо: статус і текст помилки в журналі
const docFail = (doc, status, error, extra = {}) => db("fiscal_docs").where({ id: doc.id }).update({ status, error: String(error).slice(0, 500), ...extra });

export class Prro {
  // user — хто працює з касою зараз. Підпис — ключем «підписанта зміни».
  static async load(store, user = null) {
    const p = new Prro();
    p.store = store; p.user = user; p.keyOverride = null;
    p.cfg = await settingsRow(store.id);
    return p;
  }
  async reload() { this.cfg = await db("prro_settings").where({ id: this.cfg.id }).first(); }
  async save(fields) {
    Object.assign(this.cfg, fields);
    await db("prro_settings").where({ id: this.cfg.id }).update({ ...fields, updated_at: nowSql() });
  }
  shift() { return this.cfg.shift_id ? shiftById(this.cfg.shift_id) : null; }
  lockName() { return `prro-${this.cfg.fiscal_num || this.store.id}`; }
  ownerKey() { return keyRow(this.store.owner_id); }
  async ready() {
    const c = this.cfg;
    return !!((await this.ownerKey()) && c.fiscal_num && c.local_num && c.tin && c.org_name && c.point_name && bool(c.last_check_ok));
  }

  // --- Ключ і підпис ---
  // Чий ключ підписує зараз: ключ відкритої зміни → свій → власника магазину
  async signerKey() {
    if (this.keyOverride) return this.keyOverride;
    const sh = await this.shift();
    if (sh?.key_user_id) {
      const pk = await keyRow(sh.key_user_id);
      if (!pk) throw new PrroError("Ключ, яким відкрито зміну, видалено. Завантажте його знову, щоб закрити зміну.");
      return pk;
    }
    const own = this.user ? await keyRow(this.user.id) : null;
    if (own) return own;
    const owner = await this.ownerKey();
    if (owner) return owner;
    throw new PrroError("Ключ КЕП не завантажено (Налаштування → «Ключ КЕП»).");
  }
  // Яким ключем цей користувач відкриє зміну (або помилка з поясненням)
  async keyForOpening(user) {
    const pk = user ? await keyRow(user.id) : null;
    if (pk) {
      if (operatorsOf(this.cfg).length && !operatorOf(this.cfg, rowInfo(pk).key_id)) {
        throw new PrroError("Ваш ключ КЕП не зареєстровано касиром у податковій. Власник має подати форму 5-ПРРО з вашим ключем, "
          + "а потім оновити список касирів у налаштуваннях ПРРО.");
      }
      return pk;
    }
    const owner = await this.ownerKey();
    if (bool(this.cfg.shared_key) && owner) return owner;
    throw new PrroError("Щоб відкрити зміну, завантажте свій ключ КЕП: Налаштування → «Ключ КЕП». Ключ має бути зареєстрований для цієї каси (форма 5-ПРРО).");
  }
  async signerName() {
    const sh = await this.shift();
    if (!this.keyOverride && sh?.signer_name) return sh.signer_name;
    return (rowInfo(await this.signerKey()).name || "").slice(0, 128);
  }
  fs() {
    return new FsClient(async (data) => {
      const { key, password, certs } = keyMaterial(await this.signerKey());
      try { return await signer.sign(data, key, password, certs); }
      catch (e) { if (e instanceof signer.SignerError) throw new PrroError(e.message); throw e; }
    }, (raw) => signer.unwrap(raw));
  }

  // --- Каси, доступні ключу (команда Objects) ---
  async registers() {
    let data;
    try { data = await this.fs().cmd("Objects"); }
    catch (e) {
      if (e instanceof FsError && e.code === "NoContent") {
        throw new PrroError("Податкова не знайшла кас для цього ключа. Зареєструйте ключ касира формою 5-ПРРО в Електронному кабінеті "
          + "(синхронізація може тривати кілька годин).");
      }
      throw e instanceof FsError ? new PrroError(e.message) : e;
    }
    const out = [], seen = new Set();
    for (const obj of data.TaxObjects || []) {
      for (const reg of obj.TransactionsRegistrars || []) {
        const fn = String(reg.NumFiscal || "");
        if (!fn || seen.has(fn)) continue;
        seen.add(fn);
        out.push({ fiscal_num: fn, local_num: reg.NumLocal ?? null, name: reg.Name || "", point_name: obj.Name || "",
          point_addr: obj.Address || "", org_name: obj.OrgName || "", tin: String(obj.Tin || "") });
      }
    }
    if (!out.length) throw new PrroError("Для цього ключа немає зареєстрованих ПРРО. Подайте форму 1-ПРРО в Електронному кабінеті.");
    return out;
  }

  // Касири ФОП з податкової (команда Operators) + автоматичне зв'язування з учасниками магазину
  async operators() {
    const data = await viaFs(() => this.fs().cmd("Operators"));
    const ops = groupOperators((data.Operators || []).map((o) => ({ reg_num: String(o.RegNum || ""), key_id: String(o.SubjectKeyId || ""),
      name: o.Name || o.FullName || o.SubjectName || "", chief: !!o.ChiefCashier,
      registrars: (o.TransactionsRegistrars || []).map((r) => String(typeof r === "object" ? r.NumFiscal : r)) })));
    // Податкова часто не віддає ПІБ — беремо «Прізвище І. П.» із сертифіката ключа в ЦСК
    const missing = ops.filter((p) => !p.name).flatMap((p) => p.key_ids);
    const found = missing.length ? await signer.certNames(missing).catch(() => ({})) : {};
    for (const p of ops) {
      if (p.name) continue;
      const hit = p.key_ids.map((k) => found[k]).find(Boolean);
      if (hit) p.name = hit.short_name || hit.name || "";
    }
    await this.save({ operators_json: JSON.stringify(ops), operators_at: nowSql() });
    // учасник уже завантажив ключ, і він є серед касирів податкової — зв'язуємо сам
    for (const m of this.store.members) {
      const pk = await keyRow(m.user_id);
      if (pk && !m.prro_key_id && operatorOf(this.cfg, rowInfo(pk).key_id)) await linkMember(db, m, rowInfo(pk).key_id, this.cfg);
    }
    return ops;
  }

  // Обрати ПРРО зі списку доступних: реквізити підтягуються з податкової
  async selectRegister(fiscalNum) {
    if (this.cfg.shift_id) throw new PrroError("Спочатку закрийте зміну.");
    const reg = (await this.registers()).find((r) => r.fiscal_num === String(fiscalNum));
    if (!reg) throw new PrroError("Цей ПРРО недоступний для вашого ключа.");
    const upd = {};
    if (reg.fiscal_num !== this.cfg.fiscal_num) {
      upd.fiscal_num = reg.fiscal_num; upd.last_check_ok = false;
      // інша каса — знову через тестовий режим, якщо вона ще не працювала в бойовому (каси магазину по черзі — без цього)
      if (this.cfg.mode === "live" && !liveFns(this.cfg).includes(reg.fiscal_num)) upd.mode = "test";
      // каса, з якої йдемо, працювала в бойовому — запам'ятати (повернутися на неї — без тестового)
      if (this.cfg.mode === "live" && this.cfg.fiscal_num) upd.live_fns = JSON.stringify([...new Set([...liveFns(this.cfg), String(this.cfg.fiscal_num)])]);
    }
    Object.assign(upd, { org_name: reg.org_name || this.cfg.org_name, tin: reg.tin.slice(0, 10) || this.cfg.tin,
      point_name: reg.point_name || this.cfg.point_name, point_addr: reg.point_addr || this.cfg.point_addr });
    if (reg.local_num) upd.local_num = Number(reg.local_num);
    await this.save(upd);
    const info = await this.check();
    try { await this.operators(); } catch (e) { if (!(e instanceof PrroError)) throw e; }
    return info;
  }

  // ServerState + стан ПРРО. Заповнює реквізити з податкової.
  async check() {
    const c = this.cfg;
    if (!c.fiscal_num) throw new PrroError("Вкажіть фіскальний номер ПРРО.");
    const fs = this.fs();
    let st;
    try {
      await fs.serverState();
      st = await fs.registrarState(c.fiscal_num);
    } catch (e) {
      if (!(e instanceof FsError)) throw e;
      await this.save({ last_check_ok: false, last_check_at: nowSql(), last_check_json: JSON.stringify({ error: e.message }) });
      throw new PrroError(e.message);
    }
    const obj = st.TaxObject || {};
    const reg = (obj.TransactionsRegistrars || []).find((r) => String(r.NumFiscal) === String(c.fiscal_num)) || {};
    const upd = {
      tin: String(obj.Tin || c.tin || "").slice(0, 10) || null, ipn: String(obj.Ipn || "").slice(0, 12) || null,
      org_name: obj.OrgName || c.org_name, point_name: obj.Name || c.point_name, point_addr: obj.Address || c.point_addr,
    };
    if (reg.NumLocal) upd.local_num = Number(reg.NumLocal);
    if (st.NextLocalNum && !(await this.offlineDocs()).length) upd.next_local_num = Number(st.NextLocalNum);
    Object.assign(upd, offlineState(st));
    const info = { shift_open: st.ShiftState === 1, shift_by: st.Name || "", shift_key: st.SubjectKeyId || "", z_present: !!st.ZRepPresent,
      chief: !!st.ChiefCashier, offline_supported: !!st.OfflineSupported, registrar_name: reg.Name || "", closed: !!st.Closed };
    const ok = !!(upd.tin && upd.org_name && upd.point_name && (upd.local_num || c.local_num));
    await this.save({ ...upd, last_check_at: nowSql(), last_check_ok: ok, last_check_json: JSON.stringify(info) });
    if (!ok) throw new PrroError("Податкова відповіла, але не повернула реквізити точки продажу. Перевірте реєстрацію ПРРО (форма 1-ПРРО) і господарської одиниці (20-ОПП).");
    return info;
  }

  // --- Ланцюжок документів ---
  async seller() {
    const c = this.cfg;
    if (!(await this.ready())) throw new PrroError("ПРРО не налаштовано: завантажте ключ і пройдіть «Перевірити зв'язок».");
    return { tin: c.tin, org_name: c.org_name, point_name: c.point_name, point_addr: c.point_addr || "", fiscal_num: c.fiscal_num,
      local_num: c.local_num, ipn: c.ipn || "" };
  }
  async markDone(doc, fiscalNum, ticket) {
    await db("fiscal_docs").where({ id: doc.id }).update({ status: "done", fiscal_num: fiscalNum, error: null, ...(ticket ? { ticket } : {}) });
    doc.status = "done"; doc.fiscal_num = fiscalNum;
    if (doc.receipt_id) {
      await db("receipts").where({ id: doc.receipt_id }).update({ fiscal_status: "done", fiscal_number: fiscalNum, fiscal_error: null, fiscal_at: nowSql() });
    }
  }
  async applyError(doc, error) {
    if (!doc.receipt_id) return;
    await db("receipts").where({ id: doc.receipt_id }).whereNot("fiscal_status", "done").update({ fiscal_status: "error", fiscal_error: String(error || "").slice(0, 500) });
  }
  // Документи, на які не прийшла відповідь: з'ясовуємо в податковій, чи їх прийнято
  async resolveUnknown(fs) {
    const unknown = await db("fiscal_docs").where({ store_id: this.store.id, prro_fn: this.cfg.fiscal_num, status: "unknown" }).orderBy("id");
    for (const d of unknown) {
      const info = await fs.docByLocalNum(this.cfg.fiscal_num, d.local_num);
      if (info) {
        await this.markDone(d, String(info.NumFiscal), "");
        await this.save({ next_local_num: Math.max(this.cfg.next_local_num, d.local_num + 1) });
      } else {
        const error = "Податкова не отримала документ (перевірено після обриву зв'язку)";
        await docFail(d, "error", error);
        await this.applyError(d, error);
      }
    }
  }

  // build(head) → XML-елемент. Відправляє з наступним локальним номером.
  async send(kind, build, cashier, receipt = null, amount = null) {
    const seller = await this.seller();
    const fs = this.fs();
    return withLock(this.lockName(), async () => {
      await this.reload();
      await viaFs(() => this.resolveUnknown(fs));
      // чеки, видані касою без зв'язку, — спершу до податкової: їхні номери в ланцюжку раніші
      await viaFs(() => this.flushOffline(fs));
      for (let attempt = 1; attempt <= 2; attempt++) {
        const n = this.cfg.next_local_num;
        const head = { seller, local_doc_num: n, cashier: (await this.signerName()) || cashier, testing: testing(this.cfg), when: kyivWhen(), uid: xml.newUid() };
        let bytes;
        try { bytes = await xml.toBytes(build(head)); }
        catch (e) { if (e instanceof xml.XmlError) throw new PrroError(e.message); throw e; }
        const doc = { store_id: this.store.id, shift_id: this.cfg.shift_id, kind, testing: testing(this.cfg), prro_fn: this.cfg.fiscal_num, uid: head.uid,
          local_num: n, amount: amount !== null ? D(amount).toFixed(2) : null, status: "sent", receipt_id: receipt ? receipt.id : null,
          xml: iconv.decode(bytes, "win1251"), user_name: cashier, created_at: nowSql() };
        doc.id = await insert(db, "fiscal_docs", doc);
        if (receipt) await db("receipts").where({ id: receipt.id }).update({ fiscal_uid: head.uid, prro_fn: this.cfg.fiscal_num, fiscal_testing: testing(this.cfg) });
        let res;
        try { res = await fs.doc(bytes); }
        catch (e) {
          if (!(e instanceof FsError)) {
            if (e instanceof PrroError) { await docFail(doc, "error", e.message); await this.applyError(doc, e.message); }
            throw e;
          }
          if (e.uncertain) {
            // Відповідь не дійшла / не прочиталась — одразу питаємо податкову за номером документа
            let info = null;
            try { info = await fs.docByLocalNum(this.cfg.fiscal_num, n); } catch { info = null; }
            if (info) {
              await this.markDone(doc, String(info.NumFiscal), "");
              await this.save({ next_local_num: n + 1 });
              return doc;
            }
            await docFail(doc, "unknown", e.message);
            throw new PrroError(e.message + " Документ буде перевірено автоматично перед наступним.");
          }
          await docFail(doc, "error", e.message, { ticket: (e.raw || "").slice(0, 4000) });
          if (e.code === "CheckLocalNumberInvalid" && attempt === 1) {
            // номер розійшовся з податковою — беремо правильний і пробуємо ще раз
            const st = await fs.registrarState(this.cfg.fiscal_num);
            await this.save({ next_local_num: Number(st.NextLocalNum || n) });
            continue;
          }
          await this.applyError(doc, e.message);
          throw new PrroError(e.message);
        }
        await this.markDone(doc, res.ticket.fiscal_num, res.text);
        await this.save({ next_local_num: n + 1 });
        return doc;
      }
      throw new PrroError("Не вдалося узгодити номер документа з податковою.");
    });
  }

  // --- Зміна ---
  requireEnabled() { if (!enabled(this.cfg)) throw new PrroError("ПРРО вимкнено в налаштуваннях магазину."); }
  // Зміну відкрито не сьогодні — її треба закрити (Z-звіт — щодня)
  async shiftIsStale() {
    const sh = await this.shift();
    return !!(sh && !sh.closed_at && kyivDate(sh.opened_at) !== kyivToday());
  }

  async openShift(cashier, device = null) {
    this.requireEnabled();
    if (this.cfg.shift_id) throw new PrroError("Зміну вже відкрито.");
    await this.seller();
    const pk = await this.keyForOpening(this.user);
    const ki = rowInfo(pk);
    this.keyOverride = pk;                       // відкриття і вся зміна — цим ключем
    const signerName = (ki.name || cashier).slice(0, 150);
    // зміна в базі; open_doc_num — фіскальний номер документа відкриття
    const newShift = async (openDocNum) => {
      const id = await insert(db, "prro_shifts", { store_id: this.store.id, fiscal_num: this.cfg.fiscal_num, testing: testing(this.cfg),
        opened_at: nowSql(), opened_by: cashier, key_user_id: pk.user_id, signer_name: signerName, open_doc_num: openDocNum,
        device_id: device?.id || null, device_name: device?.name || null });
      await this.save({ shift_id: id });
      return id;
    };
    let doc;
    try {
      await withLock(this.lockName(), () => viaFs(() => this.flushOffline(this.fs())));
      const st = await viaFs(() => this.fs().registrarState(this.cfg.fiscal_num));
      await this.save({ ...(st.NextLocalNum ? { next_local_num: Number(st.NextLocalNum) } : {}), ...offlineState(st) });
      if (st.ShiftState === 1) {
        const myKey = String(ki.key_id || "").toLowerCase();
        // зміну відкрито цим ключем раніше (EBox не дочекався відповіді) — підхоплюємо
        if (myKey && myKey === String(st.SubjectKeyId || "").toLowerCase()) return shiftById(await newShift(String(st.OpenShiftFiscalNum || "")));
        throw new PrroError(`На цьому ПРРО вже відкрито зміну (${st.Name || "інший касир"}). Її має закрити той, хто відкрив, або старший касир.`);
      }
      doc = await this.send("open", (h) => xml.shiftDoc(h, true), cashier);
    } finally { this.keyOverride = null; }
    const id = await newShift(doc.fiscal_num);
    await db("fiscal_docs").where({ id: doc.id }).update({ shift_id: id });
    return shiftById(id);
  }

  // Чи має цей ключ доступ до каси магазину (зареєстровано формою 5-ПРРО)
  async checkAccess(pk) {
    this.keyOverride = pk;
    try { return (await this.registers()).some((r) => r.fiscal_num === String(this.cfg.fiscal_num)); }
    finally { this.keyOverride = null; }
  }
  pendingReceipts() { return db("receipts").where({ store_id: this.store.id }).whereIn("fiscal_status", ["pending", "error"]).orderBy("id"); }

  // Поточні підсумки зміни з податкової (як X-звіт)
  shiftTotals() { return viaFs(() => this.fs().lastShiftTotals(this.cfg.fiscal_num)); }

  async closeShift(cashier) {
    this.requireEnabled();
    const shift = await this.shift();
    if (!shift) throw new PrroError("Зміну не відкрито.");
    if ((await this.pendingReceipts()).length) {
      throw new PrroError("Є чеки, які ще не зареєстровані в податковій. Відправте їх повторно (кнопка «Відправити всі» над таблицею товарів), потім закривайте зміну.");
    }
    const closed = async () => {
      await db("prro_shifts").where({ id: shift.id }).update({ closed_at: nowSql(), closed_by: cashier });
      await this.save({ shift_id: null });
      return shiftById(shift.id);
    };
    // офлайн-чеки зміни мають потрапити в підсумки податкової до Z-звіту
    await withLock(this.lockName(), () => viaFs(() => this.flushOffline(this.fs())));
    const data = await this.shiftTotals();
    if (data.ShiftState === 0) return closed();      // податкова вважає зміну закритою — просто закриваємо у себе
    const totals = data.Totals;
    if (!data.ZRepPresent) {
      const z = await this.send("z", (h) => xml.zreportDoc(h, totals), cashier);
      await db("prro_shifts").where({ id: shift.id }).update({ z_doc_num: z.fiscal_num });
    }
    await db("prro_shifts").where({ id: shift.id }).update({ totals_json: JSON.stringify(totals || {}) });
    await this.send("close", (h) => xml.shiftDoc(h, false), cashier);
    return closed();
  }

  async cash(cashIn, amount, cashier) {
    await this.requireShift();
    if (D(amount).lte(0)) throw new PrroError("Сума має бути більшою за нуль.");
    return this.send(cashIn ? "cash_in" : "cash_out", (h) => xml.cashDoc(h, amount, cashIn), cashier, null, amount);
  }

  async requireShift() {
    this.requireEnabled();
    if (!this.cfg.shift_id) throw new PrroError("Зміну не відкрито. Відкрийте зміну кнопкою над таблицею товарів.");
    if (await this.shiftIsStale()) throw new PrroError("Зміну відкрито не сьогодні. Закрийте її (Z-звіт) і відкрийте нову.");
  }

  // --- Чеки ---
  async checkCanSell() { if (enabled(this.cfg)) await this.requireShift(); }   // без відкритої зміни не продаємо
  async checkCanRefund(sale) {
    if (!enabled(this.cfg)) return;
    await this.requireShift();
    if (sale.fiscal_status === "offline") throw new PrroError("Чек продажу видано без зв'язку, і він ще не дійшов до податкової. Спробуйте повернення за хвилину.");
    if (sale.fiscal_status !== "done" || !(sale.fiscal_number || sale.fiscal_offline)) throw new PrroError("Чек продажу не зареєстровано в податковій — фіскальне повернення за ним неможливе.");
    if (!!sale.fiscal_testing !== testing(this.cfg)) {
      throw new PrroError("Чек продажу видано в іншому режимі ПРРО (тестовий/робочий). Повернення за ним у поточному режимі неможливе.");
    }
  }

  static lines(rc, withDiscounts) {
    return rc.items.map((it) => {
      const qty = D(it.qty);
      const price = withDiscounts ? D(it.original_price || it.price) : D(it.price);
      // знижка = вартість до знижки − фактична сума рядка (точно до копійки)
      const discount = cents(price.times(qty)).minus(D(it.sum));
      return { code: it.sku || String(it.product_id ?? ""), name: it.name, unit: unitLabel(it.unit || "pcs"), qty, price,
        discount: discount.gt(0) ? discount : ZERO, uktzed: it.uktzed || "", excise: it.excise || [], rexcise: !!it.rexcise, vat: it.vat || "" };
    });
  }

  // Реєструє чек продажу або повернення. Чек уже збережено в базі (статус pending).
  async fiscalize(receiptId, cashier) {
    await this.requireShift();
    const rc = receiptFromRow(await db("receipts").where({ id: receiptId }).first());
    const due = D(rc.total).minus(D(rc.bonus_spent));
    const payments = [];
    if (due.gt(0)) {
      // змішана оплата — два рядки оплати: готівка й картка
      if (rc.cash_amount.gt(0)) {
        const p = { code: xml.PAY_CASH, amount: rc.cash_amount };
        if (rc.payment === "cash" && rc.cash_given !== null && rc.cash_given !== undefined && !rc.is_return) {
          p.provided = D(rc.cash_given); p.change = D(rc.change);
        }
        payments.push(p);
      }
      if (rc.card_amount.gt(0)) {
        payments.push({ code: xml.PAY_CARD, amount: rc.card_amount,
          paysys: { bank: rc.card_bank, rrn: rc.card_rrn, tid: rc.card_tid, pan: rc.card_pan, auth: rc.card_auth } });
      }
    }
    const lines = Prro.lines(rc, !rc.is_return);
    let retNum = null;
    if (rc.is_return) {
      const parent = rc.parent_id ? await db("receipts").where({ id: rc.parent_id }).first() : null;
      retNum = parent?.fiscal_number || parent?.fiscal_offline;
      if (!retNum) throw new PrroError("Немає фіскального номера чека продажу для повернення.");
    }
    return this.send(rc.is_return ? "return" : "sale", (h) => xml.receiptDoc(h, lines, payments, D(rc.bonus_spent), retNum), cashier, rc, due);
  }

  // --- Офлайн-режим: каса без зв'язку (програма для ПК) сама формує й підписує документи з офлайн-номерами;
  // коли зв'язок є, віддає їх сюди, а сервер доставляє пакетом (SendOflPackage) разом із «Завершенням офлайн сесії» ---
  offlineDocs() { return db("fiscal_docs").where({ store_id: this.store.id, prro_fn: this.cfg.fiscal_num, status: "offline" }).orderBy("local_num"); }
  deliverOffline() {
    const fs = this.fs();
    return withLock(this.lockName(), () => viaFs(async () => { await this.reload(); await this.flushOffline(fs); }));
  }

  // Що потрібно касі, щоб видавати фіскальні чеки без зв'язку: реквізити, ланцюжок номерів, офлайн-сесія,
  // відкрита зміна й ключ, яким її відкрито. null — офлайн неможливий (ПРРО вимкнено, податкова не дала даних сесії)
  async offlineLease() {
    const c = this.cfg;
    if (!enabled(c) || !c.offline_session_id || !c.offline_seed || !(await this.ready())) return null;
    const pending = await this.offlineDocs();
    const last = pending.at(-1);
    const sh = await this.shift();
    const lease = {
      fiscal_num: c.fiscal_num, testing: testing(c), seller: await this.seller(),
      next_local_num: last ? Math.max(c.next_local_num, last.local_num + 1) : c.next_local_num,
      // документи сесії, які вже тут, але ще не в податковій — каса продовжує ту саму сесію
      session: last ? { id: c.offline_session_id, seed: c.offline_seed, next: sessionNum(last.fiscal_num) + 1, begun: true,
        prev_hash: xml.docHash(iconv.encode(last.xml, "win1251")) }
        : { id: c.offline_session_id, seed: c.offline_seed, next: c.offline_next || 1, begun: false, prev_hash: null },
      shift: null, key: null,
    };
    if (sh && !sh.closed_at) {
      lease.shift = { id: sh.id, day: kyivDate(sh.opened_at), signer_name: sh.signer_name || "" };
      const pk = sh.key_user_id ? await keyRow(sh.key_user_id) : null;
      if (pk) {
        const m = keyMaterial(pk);
        let certs = m.certs.map((x) => Buffer.from(x).toString("utf8"));
        try { certs = await signer.certPems(m.key, m.password, m.certs); } catch { /* лишаємо завантажені */ }
        lease.key = { id: pk.id, key: Buffer.from(m.key).toString("base64"), password: m.password, certs };
      }
    }
    return lease;
  }

  // Документи з каси: [{kind, uid, local_num, fiscal_num, xml (base64 байтів windows-1251), signed (base64), amount?}]
  async acceptOffline(docs, { receiptId = null, cashier = "" } = {}) {
    return withLock(this.lockName(), async () => {
      await this.reload();
      for (const d of docs) {
        if (await db("fiscal_docs").where({ store_id: this.store.id, uid: String(d.uid) }).first("id")) continue;
        const text = iconv.decode(Buffer.from(String(d.xml), "base64"), "win1251");
        if (!text.includes(`<CASHREGISTERNUM>${this.cfg.fiscal_num}</CASHREGISTERNUM>`)) throw new PrroError("Офлайн-документ виписано на інший ПРРО.");
        let status = "offline", error = null;
        try { await xml.validate(text.slice(text.indexOf("<CHECK"))); } catch (e) { status = "error"; error = e.message; }
        await insert(db, "fiscal_docs", { store_id: this.store.id, shift_id: this.cfg.shift_id, kind: String(d.kind).slice(0, 12), testing: testing(this.cfg),
          prro_fn: this.cfg.fiscal_num, uid: String(d.uid), local_num: Number(d.local_num), fiscal_num: String(d.fiscal_num), status, error, offline: true,
          amount: d.amount !== undefined && d.amount !== null ? D(d.amount).toFixed(2) : null, receipt_id: d.receipt ? receiptId : null,
          xml: text, signed: String(d.signed), user_name: cashier, created_at: nowSql() });
        if (d.receipt && receiptId) {
          await db("receipts").where({ id: receiptId }).update({ fiscal_status: status === "offline" ? "offline" : "error", fiscal_offline: String(d.fiscal_num),
            fiscal_uid: String(d.uid), prro_fn: this.cfg.fiscal_num, fiscal_testing: testing(this.cfg), fiscal_error: error });
        }
        if (Number(d.local_num) >= this.cfg.next_local_num) await this.save({ next_local_num: Number(d.local_num) + 1 });
      }
    });
  }

  // Доставити офлайн-документи в податкову (у черзі ПРРО — викликати всередині withLock)
  async flushOffline(fs) {
    let docs = (await this.offlineDocs()).filter((d) => d.signed);
    if (!docs.length) return;
    const c = this.cfg;
    const st = await fs.registrarState(c.fiscal_num);
    const next = Number(st.NextLocalNum || 0);
    if (next && docs[0].local_num < next) {
      // відповідь на попередній пакет не дійшла — чи вже є перший документ у податковій?
      const info = await fs.docByLocalNum(c.fiscal_num, docs[0].local_num);
      if (info && String(info.NumFiscal) === String(docs[0].fiscal_num)) {
        for (const d of docs.filter((x) => x.local_num < next)) await this.offlineDone(d);
        docs = docs.filter((x) => x.local_num >= next);
        if (!docs.length) { await this.save({ next_local_num: next, ...offlineState(st) }); return; }
      } else docs = await this.renumberOffline(docs, next, fs);   // номери зайняли онлайн-документи — переносимо в кінець ланцюжка
    }
    if (docs.at(-1).kind !== "offline_end") docs.push(await this.offlineEnd(docs.at(-1), fs));
    let state = null;
    for (let i = 0; i < docs.length;) {
      const pack = [];
      let size = 0;
      while (i < docs.length && pack.length < PACKAGE_DOCS && (!pack.length || size + docs[i].signed.length + 3 <= PACKAGE_BYTES)) {
        pack.push(docs[i]); size += docs[i].signed.length + 3; i++;
      }
      let res;
      try { res = await fs.offlinePackage(pack.map((d) => d.signed), xml.newUid()); }
      catch (e) {
        if (e instanceof FsError && !e.uncertain) {
          // податкова не прийняла пакет — ланцюжок далі не піде; чеки дошлються звичайно («Відправити всі»)
          for (const d of docs.slice(i - pack.length)) { await docFail(d, "error", e.message, { ticket: (e.raw || "").slice(0, 4000) }); await this.applyError(d, e.message); }
        }
        throw e;
      }
      for (const d of pack) await this.offlineDone(d);
      if (res.state) state = res.state;
    }
    const end = docs.at(-1);
    await this.save({ next_local_num: Math.max(this.cfg.next_local_num, end.local_num + 1),
      ...(state ? { offline_session_id: state.OfflineSessionId, offline_seed: state.OfflineSeed, offline_next: 1 } : {}) });
    if (!state) await this.save(offlineState(await fs.registrarState(c.fiscal_num)));
  }
  async offlineDone(d) {
    await db("fiscal_docs").where({ id: d.id }).update({ status: "done", error: null });
    if (d.receipt_id) await db("receipts").where({ id: d.receipt_id }).update({ fiscal_status: "done", fiscal_error: null, fiscal_at: nowSql() });
  }
  // «Завершення офлайн сесії» — підписує сервер ключем зміни
  async offlineEnd(last, fs) {
    const h = { seller: await this.seller(), local_doc_num: last.local_num + 1, cashier: await this.signerName(), testing: testing(this.cfg), when: kyivWhen(), uid: xml.newUid() };
    const r = xml.offlineSessionDoc(h, false);
    const fn = xml.applyOffline(r, { sessionId: String(last.fiscal_num).split(".")[0], seed: this.cfg.offline_seed, num: sessionNum(last.fiscal_num) + 1,
      prevHash: xml.docHash(iconv.encode(last.xml, "win1251")) });
    const bytes = xml.encode(r);
    const doc = { store_id: this.store.id, shift_id: this.cfg.shift_id, kind: "offline_end", testing: testing(this.cfg), prro_fn: this.cfg.fiscal_num, uid: h.uid,
      local_num: h.local_doc_num, fiscal_num: fn, status: "offline", offline: true, xml: xml.decode(bytes),
      signed: (await fs.sign(bytes)).toString("base64"), user_name: h.cashier, created_at: nowSql() };
    doc.id = await insert(db, "fiscal_docs", doc);
    return doc;
  }
  // Перенумерувати офлайн-документи з номера from (контрольні числа й геші — заново) і підписати ключем зміни
  async renumberOffline(docs, from, fs) {
    const sid = String(docs[0].fiscal_num).split(".")[0];
    let prev = null;
    for (const [i, d] of docs.entries()) {
      const num = sessionNum(d.fiscal_num);
      const r = xml.renumberOffline(d.xml, { orderNum: from + i, sessionId: sid, seed: this.cfg.offline_seed, num, prevHash: prev });
      const bytes = iconv.encode(r.xml, "win1251");
      prev = xml.docHash(bytes);
      Object.assign(d, { local_num: from + i, fiscal_num: r.fiscal_num, xml: r.xml, signed: (await fs.sign(bytes)).toString("base64") });
      await db("fiscal_docs").where({ id: d.id }).update({ local_num: d.local_num, fiscal_num: d.fiscal_num, xml: d.xml, signed: d.signed });
      if (d.receipt_id) await db("receipts").where({ id: d.receipt_id }).update({ fiscal_offline: d.fiscal_num });
    }
    return docs;
  }

  // Повторна відправка чека зі статусом error/pending
  async retry(receiptId, cashier) {
    let rc = await db("receipts").where({ id: receiptId }).first();
    if (rc.fiscal_status === "done") return null;
    const fs = this.fs();
    // офлайн-чек уже має фіскальний номер — лише доставляємо пакет, нового документа не створюємо
    if (rc.fiscal_status === "offline") { await withLock(this.lockName(), () => viaFs(() => this.flushOffline(fs))); return null; }
    await withLock(this.lockName(), () => viaFs(() => this.resolveUnknown(fs)));
    rc = await db("receipts").where({ id: receiptId }).first();
    if (rc.fiscal_status === "done") return null;
    return this.fiscalize(receiptId, cashier);
  }
}

