// Офлайн-документи ПРРО з каси → податкова (Prro.acceptOffline / flushOffline) з підставним фіскальним сервером:
// звичайна доставка пакетом із «Завершенням офлайн сесії», номери зайняті онлайн-документами (перенумерування),
// пакет не прийнято. Без справжнього ключа КЕП: підпис підставний, формат документів перевіряє схема ДПС.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-offline-"));
Object.assign(process.env, { STORAGE_DIR: tmp, DATABASE_URL: "", SECRET_KEY: "test-secret", PRRO_SECRET: "test-prro-secret" });
let db, insert, nowSql, Prro, xml, iconv, storeId;
const seller = { tin: "3809007252", org_name: "ФОП Тест", point_name: "Магазин", point_addr: "Київ", fiscal_num: "4000000001", local_num: 1, ipn: "" };
const SESSION = { id: "77001", seed: "5550123" };

before(async () => {
  ({ db, insert, nowSql } = await import("../src/db.js"));
  await (await import("../src/db/migrate.js")).migrate();
  ({ Prro } = await import("../src/services/prro/service.js"));
  xml = await import("../src/services/prro/xmldocs.js");
  iconv = (await import("iconv-lite")).default;
  const uid = await insert(db, "users", { first_name: "Т", last_name: "Т", middle_name: "", email: "t@e.com", username: "t", password_hash: "x", created_at: nowSql() });
  const net = await insert(db, "networks", { owner_id: uid, name: "Т", created_at: nowSql() });
  storeId = await insert(db, "stores", { owner_id: uid, network_id: net, name: "Т", created_at: nowSql() });
});
after(async () => { await db?.destroy(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ПРРО магазину з офлайн-сесією; firstNum — номер першого документа каси
async function setup(firstNum) {
  await db("fiscal_docs").del(); await db("receipts").del(); await db("prro_settings").del();
  await insert(db, "prro_settings", { store_id: storeId, mode: "live", fiscal_num: "4000000001", local_num: 1, tin: seller.tin, org_name: seller.org_name,
    point_name: seller.point_name, next_local_num: firstNum, shared_key: true, last_check_ok: true, offline_session_id: SESSION.id, offline_seed: SESSION.seed,
    offline_next: 1, updated_at: nowSql() });
  const p = await Prro.load({ id: storeId, owner_id: 1 });
  p.seller = async () => seller;            // без ключа КЕП у базі
  p.signerName = async () => "Петренко І.";
  return p;
}
// документи, які зробила б каса: «Початок офлайн сесії» і два чеки (з чеками в базі)
async function deskDocs(firstNum) {
  const docs = [];
  let prev = null;
  const when = { date: "01112026", time: "101500" };
  const make = (n, num, r, receipt) => {
    xml.applyOffline(r, { sessionId: SESSION.id, seed: SESSION.seed, num, prevHash: prev });
    const bytes = xml.encode(r);
    prev = xml.docHash(bytes);
    const fn = /<ORDERTAXNUM>([^<]+)</.exec(iconv.decode(bytes, "win1251"))[1];
    docs.push({ kind: receipt ? "sale" : "offline_begin", uid: crypto.randomUUID().toUpperCase(), local_num: n, fiscal_num: fn, xml: bytes.toString("base64"),
      signed: Buffer.concat([Buffer.from("S:"), bytes]).toString("base64"), receipt, amount: receipt ? "50.00" : null });
  };
  const h = (n) => ({ seller, local_doc_num: n, cashier: "Петренко І.", testing: false, when, uid: crypto.randomUUID().toUpperCase() });
  make(firstNum, 1, xml.offlineSessionDoc(h(firstNum), true), false);
  for (const k of [1, 2]) make(firstNum + k, k + 1, xml.receiptDoc(h(firstNum + k), [{ code: "1", name: "Кава", unit: "шт", qty: "1", price: "50.00", discount: "0" }], [{ code: 0, amount: "50.00" }]), true);
  return docs;
}
async function accept(p, docs) {
  const ids = [];
  for (const [i, d] of docs.entries()) {
    const rid = d.receipt ? await insert(db, "receipts", { store_id: storeId, number: i + 1, payment: "cash", total: "50.00", items_json: "[]", created_at: nowSql() }) : null;
    await p.acceptOffline([d], { receiptId: rid, cashier: "Петренко І." });
    if (rid) ids.push(rid);
  }
  return ids;
}
// підставний фіскальний сервер
function fakeFs({ next, taken = null, reject = false }) {
  const sent = [];
  return { sent, sign: async (b) => Buffer.concat([Buffer.from("S:"), b]),
    registrarState: async () => ({ NextLocalNum: next, OfflineSessionId: SESSION.id, OfflineSeed: SESSION.seed, OfflineSupported: true }),
    docByLocalNum: async (_fn, n) => (taken && n < next ? { NumFiscal: taken } : null),
    offlinePackage: async (docs) => {
      if (reject) { const { FsError } = await import("../src/services/prro/fs.js"); throw new FsError("Пакет не прийнято (код 9)", "PKG9"); }
      sent.push(...docs);
      const end = docs.some((d) => iconv.decode(Buffer.from(d, "base64").subarray(2), "win1251").includes("<DOCTYPE>103</DOCTYPE>"));
      return { accepted: true, state: end ? { OfflineSessionId: "88002", OfflineSeed: "999" } : null };
    } };
}
const decoded = (signed) => iconv.decode(Buffer.from(signed, "base64").subarray(2), "win1251");

test("офлайн-документи каси: прийом, доставка пакетом із «Завершенням офлайн сесії», нова сесія", async () => {
  const p = await setup(41);
  const rids = await accept(p, await deskDocs(41));
  assert.equal((await db("receipts").where({ id: rids[0] }).first()).fiscal_status, "offline");
  assert.equal((await db("prro_settings").first()).next_local_num, 44);
  const lease = await p.offlineLease();
  assert.equal(lease, null);                       // без ключа власника ПРРО «не готовий» — каса чеків не отримує
  const f = fakeFs({ next: 41 });
  await p.flushOffline(f);
  assert.equal(f.sent.length, 4);
  const end = decoded(f.sent[3]);
  assert.match(end, /<DOCTYPE>103<\/DOCTYPE>/);
  assert.match(end, /<ORDERNUM>44<\/ORDERNUM>/);
  assert.match(end, /<ORDERTAXNUM>77001\.4\.\d+<\/ORDERTAXNUM>/);
  // геш у «Завершенні» — від останнього чека каси
  const last = await db("fiscal_docs").where({ local_num: 43 }).first();
  assert.match(end, new RegExp(`<PREVDOCHASH>${xml.docHash(iconv.encode(last.xml, "win1251"))}</PREVDOCHASH>`));
  await xml.validate(end.slice(end.indexOf("<CHECK")));
  assert.equal(await db("fiscal_docs").where({ status: "done" }).count({ n: "id" }).first().then((r) => Number(r.n)), 4);
  for (const id of rids) assert.equal((await db("receipts").where({ id }).first()).fiscal_status, "done");
  const cfg = await db("prro_settings").first();
  assert.deepEqual([cfg.next_local_num, cfg.offline_session_id, cfg.offline_seed, cfg.offline_next], [45, "88002", "999", 1]);
  await p.flushOffline(f);                         // нічого не лишилось — нічого не відправляємо
  assert.equal(f.sent.length, 4);
});

test("номери зайняли онлайн-документи: документи каси переносяться далі в ланцюжок і підписуються заново", async () => {
  const p = await setup(41);
  const rids = await accept(p, await deskDocs(41));
  const before = (await db("receipts").where({ id: rids[0] }).first()).fiscal_offline;
  const f = fakeFs({ next: 45, taken: "999999" });
  await p.flushOffline(f);
  assert.equal(f.sent.length, 4);
  const nums = f.sent.map((s) => Number(/<ORDERNUM>(\d+)</.exec(decoded(s))[1]));
  assert.deepEqual(nums, [45, 46, 47, 48]);
  let prev = null;
  for (const [i, s] of f.sent.entries()) {
    const x = decoded(s);
    if (i >= 2) assert.match(x, new RegExp(`<PREVDOCHASH>${prev}</PREVDOCHASH>`));
    prev = crypto.createHash("sha256").update(Buffer.from(s, "base64").subarray(2)).digest("hex");
    await xml.validate(x.slice(x.indexOf("<CHECK")));
  }
  const after = (await db("receipts").where({ id: rids[0] }).first()).fiscal_offline;
  assert.notEqual(after, before);
  assert.match(after, /^77001\.2\.\d+$/);
});

test("податкова не прийняла пакет: документи й чеки — з помилкою, далі чеки дошлються звичайно", async () => {
  const p = await setup(41);
  const rids = await accept(p, await deskDocs(41));
  await assert.rejects(p.flushOffline(fakeFs({ next: 41, reject: true })));
  assert.equal(await db("fiscal_docs").where({ status: "offline" }).count({ n: "id" }).first().then((r) => Number(r.n)), 0);
  for (const id of rids) assert.equal((await db("receipts").where({ id }).first()).fiscal_status, "error");
});
