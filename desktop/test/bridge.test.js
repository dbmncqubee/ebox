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
import { frame, unframe } from "../src/terminals/ssi.js";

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

test("SSI: кадр і назад", () => {
  const obj = { method: "Ping", params: { a: "б" } };
  const [msg, rest] = unframe(Buffer.concat([frame(obj), Buffer.from([1, 2])]));
  assert.deepEqual(msg, obj);
  assert.equal(rest.length, 2);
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
