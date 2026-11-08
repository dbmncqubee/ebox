// monobank: повернення за карткову оплату на POS-терміналі через API еквайрингу (pos-transaction-cancel + status)
// проти локального HTTP-сервера, що відповідає як api.monobank.ua. node --test test/monobank.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Config } from "../src/config.js";
import { Bridge } from "../src/bridge.js";
import { MonoPosApi, TerminalError, makeDriver } from "../src/terminals/index.js";

const TOKEN = "test-token-123";
// Емулятор api.monobank.ua: routes["METHOD /path"] — функція (req, body, url) → [status, json] або масив таких відповідей по черзі
async function monoServer(routes) {
  const log = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const key = `${req.method} ${url.pathname}`;
      const body = raw ? JSON.parse(raw) : null;
      log.push({ key, headers: req.headers, body, query: Object.fromEntries(url.searchParams) });
      let h = routes[key];
      if (Array.isArray(h) && typeof h[0] !== "number") h = h.length > 1 ? h.shift() : h[0];   // черга відповідей
      if (h === "hang") return;                                   // не відповідає — тайм-аут
      if (req.headers["x-token"] !== TOKEN) { res.writeHead(403, { "Content-Type": "application/json" }); res.end(JSON.stringify({ errCode: "FORBIDDEN", errText: "forbidden" })); return; }
      const [status, json] = h ? (typeof h === "function" ? h(req, body, url) : h) : [404, { errCode: "NOT_FOUND", errText: "not found" }];
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(json === undefined ? "" : JSON.stringify(json));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, log, close: () => { srv.closeAllConnections?.(); srv.close(); }, count: (key) => log.filter((x) => x.key === key).length };
}
const CANCEL = "POST /api/merchant/pos-transaction-cancel", STATUS = "GET /api/merchant/pos-transaction-cancel/status", DETAILS = "GET /api/merchant/details";
const fast = (base) => ({ base, pollEvery: 0.02, pollFor: 1, retryDelay: 0.01, timeout: 2 });
const st = (status, extra = {}) => [200, { amount: 4200, cancelRef: "acq1", createTime: "2026-10-01T10:30:00Z", modifyTime: "2026-10-01T10:30:01Z",
  originalTranId: "acq1", rrn: "060189181768", status, ...extra }];

test("monobank API: повернення — запит за документацією, статус до success", async () => {
  const m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [st("new"), st("processing"), st("success")] });
  const api = new MonoPosApi({ token: TOKEN, ...fast(m.base) });
  let sent = false;
  const tx = await api.refund({ amount: "42", rrn: "060189181768", tid: "M0001", onSent: () => { sent = true; } });
  assert.equal(sent, true);
  const req = m.log.find((x) => x.key === CANCEL);
  assert.equal(req.headers["x-token"], TOKEN);
  assert.equal(req.headers["accept-language"], "uk");
  assert.match(req.headers["content-type"], /application\/json/);
  assert.deepEqual(req.body, { rrn: "060189181768", amount: 4200 });   // сума — ціле число копійок
  assert.equal(typeof req.body.amount, "number");
  const polls = m.log.filter((x) => x.key === STATUS);
  assert.equal(polls.length, 3);
  assert.deepEqual(polls[0].query, { cancelRef: "acq1" });
  assert.equal(polls[0].headers["x-token"], TOKEN);
  assert.deepEqual({ amount: tx.amount, rrn: tx.rrn, tid: tx.tid, bank: tx.bank, via: tx.via, tran_id: tx.tran_id, cancel_ref: tx.cancel_ref, refund_status: tx.refund_status },
    { amount: "42.00", rrn: "060189181768", tid: "M0001", bank: "monobank", via: "mono_api", tran_id: "acq1", cancel_ref: "acq1", refund_status: "success" });
  m.close();
});

test("monobank API: копійки без округлень і cancelRef з відповіді, якщо банк його дає", async () => {
  const m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq9", cancelRef: "ref-77" }], [STATUS]: [st("success", { cancelRef: "ref-77" })] });
  const tx = await new MonoPosApi({ token: TOKEN, ...fast(m.base) }).refund({ amount: "0,1", rrn: "1" });
  assert.equal(m.log[0].body.amount, 10);
  assert.equal(m.log[1].query.cancelRef, "ref-77");
  assert.equal(tx.cancel_ref, "ref-77");
  m.close();
});

test("monobank API: rejected / reversed — відмова", async () => {
  for (const [s, re] of [["rejected", /відхилив/], ["reversed", /сторнував/]]) {
    const m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [st("processing"), st(s)] });
    await assert.rejects(new MonoPosApi({ token: TOKEN, ...fast(m.base) }).refund({ amount: "42", rrn: "060189181768" }), re);
    m.close();
  }
});

test("monobank API: банк ще проводить або статус недоступний — повернення ініційоване, не помилка", async () => {
  let m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [st("processing")] });
  let tx = await new MonoPosApi({ token: TOKEN, ...fast(m.base), pollFor: 0.15 }).refund({ amount: "42", rrn: "060189181768" });
  assert.equal(tx.refund_status, "processing");
  assert.ok(m.count(STATUS) >= 2);
  m.close();
  m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [404, { errCode: "NOT_FOUND", errText: "not found" }] });
  tx = await new MonoPosApi({ token: TOKEN, ...fast(m.base) }).refund({ amount: "42", rrn: "060189181768" });
  assert.equal(tx.refund_status, "processing");
  assert.equal(m.count(STATUS), 1);                                 // 404 — далі не питаємо
  m.close();
  // тимчасова помилка статусу (500) — питаємо ще раз
  m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [[500, { errText: "oops" }], st("success")] });
  tx = await new MonoPosApi({ token: TOKEN, ...fast(m.base) }).refund({ amount: "42", rrn: "060189181768" });
  assert.equal(tx.refund_status, "success");
  m.close();
});

test("monobank API: помилки 400 / 403 / 404 / 500, 429 з повтором, тайм-аут", async () => {
  const m = await monoServer({
    [CANCEL]: (req, body) => {
      if (body.rrn === "bad") return [400, { errCode: "BAD_REQUEST", errText: "amount exceeds remaining balance" }];
      if (body.rrn === "none") return [404, { errCode: "NOT_FOUND", errText: "transaction not found" }];
      if (body.rrn === "boom") return [500, { errCode: "INTERNAL_ERROR", errText: "unexpected" }];
      return [200, { status: "ok", tranId: "acq1" }];
    },
    [STATUS]: [st("success")],
  });
  const api = new MonoPosApi({ token: TOKEN, ...fast(m.base) });
  await assert.rejects(api.refund({ amount: "1", rrn: "bad" }), /не прийняв повернення: amount exceeds remaining balance/);
  await assert.rejects(api.refund({ amount: "1", rrn: "none" }), /не знайшов оплату з RRN none/);
  const boom = await api.refund({ amount: "1", rrn: "boom" }).catch((e) => e);
  assert.ok(boom instanceof TerminalError);
  assert.equal(boom.unsure, true);                                   // 500: могло пройти — не повторюємо, просимо перевірити
  assert.match(boom.message, /web\.monobank\.ua/);
  assert.equal(m.log.filter((x) => x.key === CANCEL && x.body.rrn === "boom").length, 1);
  await assert.rejects(new MonoPosApi({ token: "wrong", ...fast(m.base) }).refund({ amount: "1", rrn: "x" }), /Токен monobank недійсний/);
  await assert.rejects(api.refund({ amount: "1", rrn: "" }), /Немає RRN/);
  await assert.rejects(api.refund({ amount: "0", rrn: "x" }), /більшою за нуль/);
  m.close();

  // 429 — запит не виконано: повторюємо з паузою
  const r = await monoServer({ [CANCEL]: [[429, { errCode: "TMR", errText: "too many requests" }], [429, {}], [200, { status: "ok", tranId: "acq1" }]], [STATUS]: [st("success")] });
  const tx = await new MonoPosApi({ token: TOKEN, ...fast(r.base) }).refund({ amount: "42", rrn: "060189181768" });
  assert.equal(tx.refund_status, "success");
  assert.equal(r.count(CANCEL), 3);
  r.close();
  const always = await monoServer({ [CANCEL]: [[429, {}]] });
  await assert.rejects(new MonoPosApi({ token: TOKEN, ...fast(always.base), retries429: 2 }).refund({ amount: "1", rrn: "x" }), /забагато запитів/);
  assert.equal(always.count(CANCEL), 3);
  always.close();

  // банк не відповів — невідомо, чи пройшло повернення
  const hang = await monoServer({ [CANCEL]: "hang" });
  const e = await new MonoPosApi({ token: TOKEN, ...fast(hang.base), timeout: 0.2 }).refund({ amount: "1", rrn: "x" }).catch((x) => x);
  assert.equal(e.unsure, true);
  assert.match(e.message, /не відповів вчасно/);
  hang.close();
  // немає інтернету
  const off = await new MonoPosApi({ token: TOKEN, ...fast("http://127.0.0.1:1") }).details().catch((x) => x);
  assert.match(off.message, /Немає зв'язку з monobank/);
});

test("monobank API: перевірка токена — дані мерчанта", async () => {
  const m = await monoServer({ [DETAILS]: [200, { merchantId: "12o4Vv7EWy", merchantName: "ФОП Тест", edrpou: "4242424242" }] });
  assert.deepEqual(await new MonoPosApi({ token: TOKEN, base: m.base }).details(), { merchantId: "12o4Vv7EWy", merchantName: "ФОП Тест", edrpou: "4242424242" });
  await assert.rejects(new MonoPosApi({ token: "nope", base: m.base }).details(), /недійсний/);
  assert.throws(() => new MonoPosApi({ token: " " }), /токен/);
  m.close();
});

test("драйвер monobank: повернення з токеном і RRN — через API (термінал вимкнений), без токена — на терміналі", async () => {
  const m = await monoServer({ [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [st("success")] });
  const cfg = { driver: "ssi", link: "net", host: "127.0.0.1", port: 1, tid: "M0001", mono_token: TOKEN };
  const drv = makeDriver(cfg, { mono: fast(m.base) });
  const tx = await drv.refund("42", "060189181768", "A1");
  assert.equal(drv.sent, true);
  assert.equal(tx.via, "mono_api");
  assert.equal(tx.tid, "M0001");
  assert.equal(m.count(CANCEL), 1);
  // без RRN (продаж без терміналу) — API неможливе, іде на термінал (тут недоступний)
  const noRrn = makeDriver(cfg, { mono: fast(m.base) });
  await assert.rejects(noRrn.refund("42", ""), /не відповідає/);
  assert.equal(noRrn.sent, false);
  // без токена — як раніше, Refund на терміналі
  const plain = makeDriver({ ...cfg, mono_token: "" }, { mono: fast(m.base) });
  await assert.rejects(plain.refund("42", "060189181768"), /не відповідає/);
  assert.equal(m.count(CANCEL), 1);
  m.close();
});

test("міст: токен monobank у терміналі — перевірка, не віддається сайту, повернення через API", async () => {
  const m = await monoServer({
    [DETAILS]: [200, { merchantId: "12o4Vv7EWy", merchantName: "ФОП Тест", edrpou: "4242424242" }],
    [CANCEL]: [200, { status: "ok", tranId: "acq1" }], [STATUS]: [st("success")],
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-mono-"));
  const b = new Bridge(new Config(dir), "1.0.0", { info() {}, error() {} }, { mono: fast(m.base) });
  await b.call("bind", { store_id: 7, data: { workstation_id: 1, name: "Каса 1", token: "ws" } });
  const base = { driver: "ssi", link: "net", host: "127.0.0.1", port: 1, name: "mono" };
  // невірний токен — не зберігаємо
  const bad = (await b.call("terminal_save", { store_id: 7, cfg: { ...base, mono_token: "wrong" } })).result;
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Токен monobank/);
  const saved = (await b.call("terminal_save", { store_id: 7, cfg: { ...base, mono_token: TOKEN } })).result;
  assert.equal(saved.ok, true);
  assert.equal(saved.mono.merchantName, "ФОП Тест");
  assert.equal(saved.terminal.mono_token, undefined);                 // сайт токена не бачить
  assert.equal(saved.terminal.mono_token_set, true);
  assert.ok(!JSON.stringify((await b.call("terminals", { store_id: 7 })).result).includes(TOKEN));
  // змінили термінал без нового токена — збережений лишається
  const edited = (await b.call("terminal_save", { store_id: 7, cfg: { ...base, id: saved.terminal.id, name: "каса біля входу" } })).result;
  assert.equal(edited.terminal.mono_token_set, true);
  assert.equal(b.cfg.store(7).terminals[0].mono_token, TOKEN);
  // повернення: термінал вимкнений, але API банку проводить його
  const ref = (await b.call("refund", { store_id: 7, amount: "42", rrn: "060189181768" })).result;
  assert.equal(ref.ok, true);
  assert.equal(ref.tx.via, "mono_api");
  assert.equal(ref.tx.refund_status, "success");
  assert.equal(ref.terminal.id, saved.terminal.id);
  assert.equal(b.status.get(`7:${saved.terminal.id}`), undefined);   // термінал «на зв'язку» не позначаємо
  // помилка банку — ok:false, і не «unreachable» (запит пішов у банк)
  m.log.length = 0;
  const m2 = await monoServer({ [CANCEL]: [404, { errCode: "NOT_FOUND", errText: "transaction not found" }] });
  b.mono = fast(m2.base);
  const nf = (await b.call("refund", { store_id: 7, amount: "42", rrn: "999" })).result;
  assert.equal(nf.ok, false);
  assert.equal(nf.unreachable, false);
  assert.match(nf.error, /не знайшов оплату/);
  m2.close();
  // null — видалити токен
  const cleared = (await b.call("terminal_save", { store_id: 7, cfg: { ...base, id: saved.terminal.id, mono_token: null } })).result;
  assert.equal(cleared.terminal.mono_token_set, false);
  assert.equal(b.cfg.store(7).terminals[0].mono_token, undefined);
  // інший банк — токен monobank не зберігається
  const pv = (await b.call("terminal_save", { store_id: 7, cfg: { driver: "privat", link: "net", host: "127.0.0.1", port: 2, mono_token: TOKEN } })).result;
  assert.equal(pv.ok, true);
  assert.equal(pv.terminal.mono_token_set, undefined);
  assert.equal(b.cfg.store(7).terminals[1].mono_token, undefined);
  m.close();
});
