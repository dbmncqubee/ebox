// Перевірки каси без Electron: драйвер ПриватБанку проти емулятора терміналу, демо-термінал, міст (bridge).
// node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Config } from "../src/config.js";
import { Bridge } from "../src/bridge.js";
import { detect, makeDriver, money } from "../src/terminals/index.js";

// Емулятор терміналу за JSON-протоколом ПриватБанку: \0 в кінці кожного повідомлення
function privatEmulator({ tid = "S1AB0001", decline = false } = {}) {
  const srv = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      let i;
      while ((i = buf.indexOf(0)) >= 0) {
        const req = JSON.parse(buf.subarray(0, i).toString());
        buf = buf.subarray(i + 1);
        const reply = (o) => sock.write(Buffer.concat([Buffer.from(JSON.stringify(o)), Buffer.from([0])]));
        if (req.method === "PingDevice") reply({ method: "PingDevice", step: 0, error: false, params: { model: "PAX A35", terminalId: tid, responseCode: "0000" } });
        else if (req.method === "GetMerchantList") reply({ method: "GetMerchantList", error: false, params: { merchantList: [{ merchantId: "1", name: "ФОП Тест" }] } });
        else if (req.method === "Purchase" || req.method === "Refund") {
          reply({ method: "ServiceMessage", params: { msgType: "Прикладіть картку" } });
          setTimeout(() => reply(decline
            ? { method: req.method, error: true, errorDescription: "Недостатньо коштів", params: { responseCode: "1016" } }
            : { method: req.method, error: false, params: { responseCode: "0000", rrn: "123456789012", approvalCode: "A1B2C3", pan: "414949******1234", terminalId: tid } }), 50);
        }
      }
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv)));
}

test("money: копійки без помилок округлення", () => {
  assert.equal(money("12,5"), "12.50");
  assert.equal(money(0.1 + 0.2), "0.30");
  assert.throws(() => money("0"));
  assert.throws(() => money("abc"));
});

test("ПриватБанк: визначення банку, пінг, оплата, відмова", async () => {
  const srv = await privatEmulator();
  const port = srv.address().port;
  const d = await detect({ link: "net", host: "127.0.0.1", port });
  assert.equal(d.driver, "privat");
  assert.match(d.info, /TID S1AB0001/);
  const drv = makeDriver({ driver: "privat", host: "127.0.0.1", port });
  const tx = await drv.purchase("99.90");
  assert.equal(tx.amount, "99.90");
  assert.equal(tx.rrn, "123456789012");
  assert.deepEqual(await drv.merchants(), [{ id: "1", name: "ФОП Тест" }]);
  srv.close();
  const bad = await privatEmulator({ decline: true });
  await assert.rejects(makeDriver({ driver: "privat", host: "127.0.0.1", port: bad.address().port }).purchase("10"), /Недостатньо коштів/);
  bad.close();
});

test("міст: каса, термінали, оплата демо й справжнім терміналом, недоступний термінал", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-"));
  const b = new Bridge(new Config(dir), "1.0.0", { info() {}, error() {} });
  assert.equal((await b.call("binding", { store_id: 5 })).result, null);
  const bound = await b.call("bind", { store_id: 5, data: { workstation_id: 3, name: "Каса 1", token: "tok" } });
  assert.equal(bound.result.workstation_id, 3);
  // термінал без каси — помилка
  assert.equal((await b.call("terminal_save", { store_id: 9, cfg: { driver: "demo" } })).result.ok, false);
  const demo = (await b.call("terminal_save", { store_id: 5, cfg: { driver: "demo", name: "Демо" } })).result;
  assert.equal(demo.ok, true);
  assert.equal(demo.default, demo.terminal.id);
  const ok = (await b.call("pay", { store_id: 5, amount: "10.00" })).result;
  assert.equal(ok.ok, true);
  assert.equal(ok.tx.amount, "10.00");
  const declined = (await b.call("pay", { store_id: 5, amount: "10.13" })).result;
  assert.equal(declined.ok, false);
  // справжній протокол, банк визначається сам
  const srv = await privatEmulator({ tid: "T777" });
  const saved = (await b.call("terminal_save", { store_id: 5, cfg: { driver: "auto", link: "net", host: "127.0.0.1", port: srv.address().port } })).result;
  assert.equal(saved.ok, true);
  assert.equal(saved.terminal.driver, "privat");
  const st = (await b.call("terminal_status", { store_id: 5 })).result;
  assert.equal(st.items.length, 2);
  assert.ok(st.items.every((x) => x.ok));
  const paid = (await b.call("pay", { store_id: 5, amount: "5", terminal_id: saved.terminal.id })).result;
  assert.equal(paid.ok, true);
  assert.equal(paid.tx.tid, "T777");
  // повернення знаходить термінал за TID з чека
  const ref = (await b.call("refund", { store_id: 5, amount: "5", rrn: paid.tx.rrn, tid: "T777" })).result;
  assert.equal(ref.terminal.id, saved.terminal.id);
  srv.close();
  // термінал вимкнено: unreachable — сайт проведе картку без терміналу
  await new Promise((r) => setTimeout(r, 50));
  const off = (await b.call("pay", { store_id: 5, amount: "5", terminal_id: saved.terminal.id })).result;
  assert.equal(off.ok, false);
  assert.equal(off.unreachable, true);
  // невідома команда
  assert.equal((await b.call("constructor", {})).ok, false);
  const def = (await b.call("terminal_set_default", { store_id: 5, terminal_id: saved.terminal.id })).result;
  assert.equal(def.default, saved.terminal.id);
  const left = (await b.call("terminal_remove", { store_id: 5, terminal_id: saved.terminal.id })).result;
  assert.equal(left.items.length, 1);
  assert.equal((await b.call("unbind", { store_id: 5 })).result, true);
});

const tmpBridge = (data) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-"));
  if (data) fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(data));
  return new Bridge(new Config(dir), "1.0.0", { info() {}, error() {} });
};

test("перенесення старих налаштувань: термінали кас → один список ПК, monobank прибрано", () => {
  const pax = { id: "a1", name: "PAX", driver: "privat", link: "net", host: "192.168.1.50", port: 2000, tid: "S1" };
  const b = tmpBridge({ stores: {
    5: { workstation_id: 1, name: "Каса 1", token: "t1", terminals: [pax, { id: "m1", name: "mono", driver: "ssi", link: "net", host: "192.168.1.51", port: 3000, mono_token: "x" }], default_terminal: "m1" },
    6: { workstation_id: 2, name: "Каса 2", token: "t2", terminals: [{ ...pax, id: "zz", name: "PAX копія" }], default_terminal: "zz" },
  } });
  const d = b.cfg.data;
  assert.equal(d.terminals.length, 1);                        // той самий PAX у двох касах — один пристрій
  assert.deepEqual(d.terminals[0], { id: "a1", name: "PAX", driver: "privat", link: "net", host: "192.168.1.50", port: 2000, tid: "S1" });
  assert.deepEqual([d.stores[5].terminal_ids, d.stores[5].default_terminal], [["a1"], "a1"]);   // основний був monobank — тепер PAX
  assert.deepEqual([d.stores[6].terminal_ids, d.stores[6].default_terminal], [["a1"], "a1"]);
  assert.equal(d.stores[5].terminals, undefined);
  const saved = JSON.parse(fs.readFileSync(b.cfg.path, "utf8"));    // записано на диск
  assert.equal(saved.terminals.length, 1);
  assert.equal(b.terminals({ store_id: 5 }).items[0].default, true);
  // повторний запуск нічого не ламає
  const again = new Bridge(new Config(path.dirname(b.cfg.path)), "1.0.0", { info() {}, error() {} });
  assert.deepEqual(again.cfg.data.stores[6].terminal_ids, ["a1"]);
});

test("термінали ПК: додати в налаштуваннях, каса обирає, автовибір, видалення", async () => {
  const b = tmpBridge();
  assert.deepEqual((await b.call("info", {})).result.features, ["pc_terminals"]);
  // терміналів ще немає, каса прив'язується — вибір порожній
  await b.call("bind", { store_id: 5, data: { workstation_id: 3, name: "Каса 1", token: "tok", store_name: "Форсаж" } });
  assert.deepEqual((await b.call("terminals", { store_id: 5 })).result.items, []);
  // перший термінал ПК — одразу в касі, де терміналу ще немає
  const srv = await privatEmulator({ tid: "T1" });
  const port = srv.address().port;
  const a = (await b.call("pc_terminal_save", { cfg: { driver: "auto", link: "net", host: "127.0.0.1", port, name: "PAX вхід" } })).result;
  assert.equal(a.ok, true);
  assert.equal(a.terminal.driver, "privat");
  assert.deepEqual(a.items[0].used_by, [{ store_id: 5, store_name: "Форсаж", till: "Каса 1", default: true }]);
  // той самий пристрій вдруге — ні
  const dup = (await b.call("pc_terminal_save", { cfg: { driver: "privat", link: "net", host: "127.0.0.1", port } })).result;
  assert.equal(dup.ok, false);
  assert.equal(dup.existing, a.terminal.id);
  // другий термінал — у касі вже є термінал, сам не вмикається
  const demo = (await b.call("pc_terminal_save", { cfg: { driver: "demo", name: "Демо" } })).result;
  let till = (await b.call("till_terminals", { store_id: 5 })).result;
  assert.deepEqual(till.items.map((x) => [x.name, x.on, x.default]), [["PAX вхід", true, true], ["Демо", false, false]]);
  // каса обирає обидва, основний — демо
  till = (await b.call("till_terminals_set", { store_id: 5, ids: [a.terminal.id, demo.terminal.id, "чужий"], default: demo.terminal.id })).result;
  assert.deepEqual(till.items.map((x) => [x.on, x.default]), [[true, false], [true, true]]);
  const paid = (await b.call("pay", { store_id: 5, amount: "10" })).result;         // основний — демо
  assert.equal(paid.terminal.id, demo.terminal.id);
  const pax = (await b.call("pay", { store_id: 5, amount: "10", terminal_id: a.terminal.id })).result;
  assert.equal(pax.tx.tid, "T1");
  assert.equal(b.cfg.data.terminals.find((x) => x.id === a.terminal.id).tid, "T1");   // TID запам'ятовано в терміналі ПК
  const ref = (await b.call("refund", { store_id: 5, amount: "10", rrn: pax.tx.rrn, tid: "T1" })).result;   // повернення — за TID з чека
  assert.equal(ref.terminal.id, a.terminal.id);
  // стан терміналів ПК
  const st = (await b.call("pc_terminal_status", {})).result;
  assert.ok(st.items.every((x) => x.ok));
  // нова каса в іншому магазині на цьому ПК — одразу всі термінали, основний — перший
  await b.call("bind", { store_id: 9, data: { workstation_id: 7, name: "Каса 2", token: "t9", store_name: "Другий" } });
  assert.deepEqual((await b.call("terminals", { store_id: 9 })).result.items.map((x) => [x.id, x.default]), [[a.terminal.id, true], [demo.terminal.id, false]]);
  // змінити термінал (назва) — вибір кас не губиться
  await b.call("pc_terminal_save", { cfg: { id: a.terminal.id, driver: "privat", link: "net", host: "127.0.0.1", port, name: "PAX каса" } });
  assert.equal((await b.call("terminals", { store_id: 5 })).result.items[0].name, "PAX каса");
  // видалити з ПК — зникає з усіх кас, основний переходить на інший
  await b.call("pc_terminal_remove", { terminal_id: demo.terminal.id });
  assert.deepEqual((await b.call("terminals", { store_id: 5 })).result.items.map((x) => [x.id, x.default]), [[a.terminal.id, true]]);
  assert.equal((await b.call("pc_terminals", {})).result.items.length, 1);
  // стара команда сайту «відключити від каси» — термінал лишається на ПК
  await b.call("terminal_remove", { store_id: 9, terminal_id: a.terminal.id });
  assert.equal((await b.call("terminals", { store_id: 9 })).result.items.length, 0);
  assert.equal((await b.call("pc_terminals", {})).result.items[0].used_by.length, 1);
  // стара команда «додати до каси» для того самого пристрою — просто обирає його
  const back = (await b.call("terminal_save", { store_id: 9, cfg: { driver: "privat", link: "net", host: "127.0.0.1", port } })).result;
  assert.equal(back.ok, true);
  assert.equal(back.terminal.id, a.terminal.id);
  assert.equal(b.cfg.data.terminals.length, 1);
  // непідтримуваний банк не зберігається
  assert.equal((await b.call("pc_terminal_save", { cfg: { driver: "ssi", link: "net", host: "127.0.0.1", port: 3000 } })).result.ok, false);
  srv.close();
});
