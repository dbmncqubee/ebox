// Термінал за «JSON-протоколом ПриватБанку» (універсальний касовий протокол банку).
//
// Підключення: мережа (Wi-Fi / кабель) — TCP, порт за замовчуванням 2000; USB — віртуальний COM-порт (115200, буває 9600).
// В обох випадках однаково: JSON, кожне повідомлення закінчується нульовим байтом 0x00.
// Термінал відповідає, лише коли на ньому відкрито «Касове суміщення». Проміжні повідомлення
// (method = "ServiceMessage": «Прикладіть картку», «Введіть PIN») пропускаємо, доки не прийде відповідь
// з тим самим method, що й запит.
//   запит:     {"method": "Purchase", "step": 0, "params": {"amount": "12.50", "discount": "", "merchantId": "0"}}
//   відповідь: {"method": "Purchase", "step": 0, "error": false, "errorDescription": "",
//               "params": {"responseCode": "0000", "approvalCode": "...", "rrn": "...", "pan": "...", "terminalId": "..."}}
// Назви полів зібрано вгорі (FIELD_*) — якщо в чинному описі протоколу вони інші, змініть лише їх.
import { TcpConn, SerialConn, TerminalError, TimeoutError } from "./transport.js";
import { money, pick, txResult, parseMerchants } from "./common.js";

const DELIM = 0;
const PING = "PingDevice", PURCHASE = "Purchase", REFUND = "Refund", SERVICE = "ServiceMessage", MERCHANTS = "GetMerchantList", INTERRUPT = "Interrupt";
const CANCEL_GRACE = 20;                 // с: стільки чекаємо відповіді терміналу після скасування
const APPROVED = new Set(["0000", "000", "00"]);
const FIELD_RRN = ["rrn", "RRN"], FIELD_AUTH = ["approvalCode", "authCode"], FIELD_PAN = ["pan", "cardNumber"];
const FIELD_TID = ["terminalId", "terminalID"], FIELD_BANK = ["bankAcquirer", "issuerName", "paymentSystem"], FIELD_CODE = ["responseCode"];
const PAY_TIMEOUT = 150, PING_TIMEOUT = 5;
const enc = (obj) => Buffer.concat([Buffer.from(JSON.stringify(obj), "utf8"), Buffer.from([DELIM])]);

export class PrivatJsonTerminal {
  kind = "privat";
  constructor({ host = "", port = 2000, connectTimeout = 4, com = "", baud = 115200, merchant = "" } = {}) {
    Object.assign(this, { host, port: Number(port) || 2000, connectTimeout, com, baud: Number(baud) || 115200 });
    this.merchant = String(merchant || "").trim() || "0";
    this.active = null;                  // з'єднання поточної операції (щоб її можна було перервати)
    this.sent = false;                   // з'єднання вже було — запит міг дійти до терміналу (повторювати не можна)
    this.cancelled = false;
  }
  get where() { return this.com ? `USB ${this.com}` : `${this.host}:${this.port}`; }
  open() { return (this.com ? new SerialConn(this.com, this.baud, this.connectTimeout) : new TcpConn(this.host, this.port, this.connectTimeout)).open(); }

  async exchange(request, timeout) {
    const conn = await this.open();
    this.sent = true;
    this.active = conn; this.cancelled = false;
    let buf = Buffer.alloc(0);
    try {
      conn.setTimeout(timeout);
      conn.send(enc(request));
      for (;;) {
        let i;
        while ((i = buf.indexOf(DELIM)) < 0) {
          const chunk = await conn.recv();
          if (!chunk) throw new TerminalError("Термінал розірвав з'єднання");
          buf = Buffer.concat([buf, chunk]);
        }
        const raw = buf.subarray(0, i).toString("utf8");
        buf = buf.subarray(i + 1);
        if (!raw.trim()) continue;
        let msg;
        try { msg = JSON.parse(raw); } catch { throw new TerminalError("Термінал надіслав незрозумілу відповідь"); }
        if (msg.method === SERVICE && request.method !== SERVICE) continue;     // проміжне повідомлення — чекаємо далі
        if (msg.method === request.method || msg.method === undefined || msg.method === null) return msg;
      }
    } catch (e) {
      if (e instanceof TimeoutError) {
        if (this.cancelled) throw new TerminalError("Оплату скасовано на касі. Перевірте екран терміналу: якщо там «Схвалено» — зробіть повернення.");
        throw new TerminalError("Термінал не відповів вчасно. Перевірте, що на ньому відкрито «Касове суміщення», і результат на екрані терміналу.");
      }
      throw e;
    } finally {
      this.active = null;
      conn.close();
    }
  }

  // «Скасувати оплату»: Interrupt у те саме з'єднання; термінал відповідає на Purchase/Refund помилкою — чек не створюється
  cancel() {
    const conn = this.active;
    if (!conn) return false;
    this.cancelled = true;
    try { conn.setTimeout(CANCEL_GRACE); conn.send(enc({ method: INTERRUPT, step: 0 })); return true; } catch { return false; }
  }

  static check(msg) {
    const params = msg.params || {};
    const code = pick(params, FIELD_CODE);
    if (msg.error || (code && !APPROVED.has(code))) {
      let reason = msg.errorDescription || params.responseDescription || "";
      if (msg.method === INTERRUPT) reason = reason || "операцію перервано";
      throw new TerminalError(reason || `операцію відхилено (код ${code || "—"})`);
    }
    return params;
  }

  // Опис терміналу для інтерфейсу: «PAX A35 · 192.168.1.50:2000 · TID S1AB0001»
  async ping() {
    const params = PrivatJsonTerminal.check(await this.exchange({ method: PING, step: 0 }, PING_TIMEOUT));
    const model = params.model || params.deviceModel || "ПриватБанк";
    const tid = pick(params, FIELD_TID);
    return [model, this.where, tid ? `TID ${tid}` : ""].filter(Boolean).join(" · ");
  }
  async merchants() {
    const msg = await this.exchange({ method: MERCHANTS, step: 0 }, PING_TIMEOUT * 2);
    if (msg.error) throw new TerminalError(msg.errorDescription || "Термінал не дав список мерчантів");
    return parseMerchants(msg.params);
  }
  async tx(method, amount, extra) {
    amount = money(amount);
    const req = { method, step: 0, params: { amount, discount: "", merchantId: this.merchant, ...(extra || {}) } };
    const params = PrivatJsonTerminal.check(await this.exchange(req, PAY_TIMEOUT));
    return txResult({ amount, rrn: pick(params, FIELD_RRN), auth: pick(params, FIELD_AUTH), pan: pick(params, FIELD_PAN),
      tid: pick(params, FIELD_TID), bank: pick(params, FIELD_BANK) });
  }
  purchase(amount) { return this.tx(PURCHASE, amount); }
  refund(amount, rrn = "") { return this.tx(REFUND, amount, rrn ? { rrn } : null); }
}
