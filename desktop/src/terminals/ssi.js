// Термінал за протоколом «SSI JSON» (процесинг SSI — термінали monobank, Verifone X990 тощо).
//
// Підключення: мережа — TCP, порт за замовчуванням 3000; USB — віртуальний COM-порт.
// Кадр: STX 0x02, 0x66 (протокол), 0x01 (версія), довжина JSON (2 байти, старший перший), JSON у UTF-8,
// LRC (XOR усіх байтів JSON). Між відповіддю і наступним запитом — пауза щонайменше 0,25 с.
// Фінансові операції асинхронні: Purchase / Refund одразу відповідають «прийнято», далі GetStatus, доки
// термінал не повернеться в S00, і підсумок — GetLastResult.
// Повернення на картку monobank (є токен і RRN продажу) — не через термінал, а через API банку (monoapi.js),
// як велить документація monobank; без токена — як раніше, Refund на терміналі.
import { TcpConn, SerialConn, TerminalError, TimeoutError, sleep } from "./transport.js";
import { money, kopecks, pick, txResult, parseMerchants } from "./common.js";
import { MonoPosApi } from "./monoapi.js";

const DEFAULT_PORT = 3000;
const BANK = "monobank";                 // хто зазвичай стоїть за терміналом SSI; уточнюється з bankName
const STX = Buffer.from([0x02, 0x66, 0x01]);
const GAP = 250;
const PING = "PingDevice", PURCHASE = "Purchase", REFUND = "Refund", STATUS = "GetStatus", LAST = "GetLastResult", INTERRUPT = "Interrupt";
const MERCHANTS = "GetMerchantList", MERCHANTS_DETAILED = "GetMerchantListDetailed";
const IDLE = "S00";
const APPROVED = new Set(["APPROVED", "APPROVED_ONLINE", "APPROVED-ONLINE", "APPROVED_OFFLINE", "APPROVED-OFFLINE"]);
const FIELD_RRN = ["rrn", "RRN"], FIELD_AUTH = ["authCode", "approvalCode"], FIELD_PAN = ["pan", "cardMask"];
const FIELD_TID = ["terminalId", "terminalID"], FIELD_BANK = ["bankName"], FIELD_SYSTEM = ["binName", "paymentSystem"];
const PAY_TIMEOUT = 150, PING_TIMEOUT = 5, CANCEL_GRACE = 20;

export function frame(obj) {
  const data = Buffer.from(JSON.stringify(obj), "utf8");
  let lrc = 0;
  for (const b of data) lrc ^= b;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(data.length);
  return Buffer.concat([STX, len, data, Buffer.from([lrc])]);
}
// [повідомлення | null, решта буфера]. Сміття до STX пропускаємо; кадр з поганою LRC — помилка.
export function unframe(buf) {
  const i = buf.indexOf(STX);
  if (i < 0) return [null, buf.subarray(Math.max(0, buf.length - 2))];
  buf = buf.subarray(i);
  if (buf.length < 5) return [null, buf];
  const n = buf.readUInt16BE(3);
  if (buf.length < 5 + n + 1) return [null, buf];
  const data = buf.subarray(5, 5 + n), lrc = buf[5 + n], rest = buf.subarray(6 + n);
  let x = 0;
  for (const b of data) x ^= b;
  if (x !== lrc) throw new TerminalError("Термінал надіслав пошкоджену відповідь (LRC)");
  try { return [JSON.parse(data.toString("utf8")), rest]; } catch { throw new TerminalError("Термінал надіслав незрозумілу відповідь"); }
}

export class SsiJsonTerminal {
  kind = "ssi";
  constructor({ host = "", port = DEFAULT_PORT, connectTimeout = 4, com = "", baud = 115200, merchant = "", tid = "", monoToken = "", mono = {} } = {}) {
    Object.assign(this, { host, port: Number(port) || DEFAULT_PORT, connectTimeout, com, baud: Number(baud) || 115200 });
    this.merchant = String(merchant || "").trim();
    this.tid = String(tid || "");
    this.monoToken = String(monoToken || "").trim();
    this.mono = mono || {};                                 // налаштування клієнта API (адреса, fetch — для тестів)
    this.conn = null; this.buf = Buffer.alloc(0); this.last = 0;
    this.sent = false; this.cancelled = false;
  }
  get where() { return this.com ? `USB ${this.com}` : `${this.host}:${this.port}`; }
  open() {
    return (this.com ? new SerialConn(this.com, this.baud, this.connectTimeout)
      : new TcpConn(this.host, this.port, this.connectTimeout, "і на ньому увімкнено інтеграцію з касою (SSI JSON)")).open();
  }
  async request(conn, req, timeout) {
    const wait = GAP - (Date.now() - this.last);
    if (wait > 0) await sleep(wait);
    conn.setTimeout(timeout);
    conn.send(frame(req));
    try {
      for (;;) {
        let msg;
        [msg, this.buf] = unframe(this.buf);
        if (msg) {
          if ([req.method, undefined, null, "Unknown"].includes(msg.method)) return msg;
          continue;                                         // запізніла відповідь на інший запит
        }
        const chunk = await conn.recv();
        if (!chunk) throw new TerminalError("Термінал розірвав з'єднання");
        this.buf = Buffer.concat([this.buf, chunk]);
      }
    } finally { this.last = Date.now(); }
  }
  async session(fn) {
    const conn = await this.open();
    this.sent = true;
    this.conn = conn; this.buf = Buffer.alloc(0); this.cancelled = false;
    try { return await fn(conn); } catch (e) {
      if (e instanceof TimeoutError) {
        if (this.cancelled) throw new TerminalError("Оплату скасовано на касі. Перевірте екран терміналу: якщо там «Схвалено» — зробіть повернення.");
        throw new TerminalError("Термінал не відповів вчасно. Перевірте, що на ньому увімкнено інтеграцію з касою, і результат на екрані терміналу.");
      }
      throw e;
    } finally { this.conn = null; conn.close(); }
  }
  static err(msg, def = "операцію відхилено") {
    let text = msg.errorDescription || msg.params?.errorDescription || "";
    const code = msg.errorCode || "";
    if (code === "E06") text = text || "термінал зайнятий іншою операцією";
    return new TerminalError(text || (code ? `${def} (код ${code})` : def));
  }
  ping() {
    return this.session(async (conn) => {
      const msg = await this.request(conn, { method: PING }, PING_TIMEOUT);
      if (msg.error) throw SsiJsonTerminal.err(msg, "термінал не відповів на перевірку");
      let tid = "";
      try {                                                 // TID — зі списку мерчантів (не всі прошивки дають)
        const det = await this.request(conn, { method: MERCHANTS_DETAILED }, PING_TIMEOUT);
        const items = det.params?.merchantList || [];
        const own = items.find((m) => m && typeof m === "object" && (!this.merchant || String(m.merchantId) === this.merchant));
        tid = pick(own || {}, FIELD_TID);
      } catch (e) { if (!(e instanceof TerminalError) && !(e instanceof TimeoutError)) throw e; }
      return [BANK, this.where, tid ? `TID ${tid}` : ""].filter(Boolean).join(" · ");
    });
  }
  merchants() {
    return this.session(async (conn) => {
      let msg = await this.request(conn, { method: MERCHANTS_DETAILED }, PING_TIMEOUT);
      if (msg.error) msg = await this.request(conn, { method: MERCHANTS }, PING_TIMEOUT);
      if (msg.error) throw SsiJsonTerminal.err(msg, "термінал не дав список мерчантів");
      return parseMerchants(msg.params);
    });
  }
  // «Скасувати оплату»: Interrupt (термінал приймає його, поки чекає картку / PIN)
  cancel() {
    const conn = this.conn;
    if (!conn) return false;
    this.cancelled = true;
    try { conn.send(frame({ method: INTERRUPT })); return true; } catch { return false; }
  }
  tx(method, amount, extra) {
    amount = money(amount);
    const params = { transAmount: kopecks(amount), transCurrency: "980", ...(extra || {}) };
    if (this.merchant) params.merchantId = this.merchant;
    const req = { method, params };
    if (method === PURCHASE) req.step = "1";
    return this.session(async (conn) => {
      const ack = await this.request(conn, req, PING_TIMEOUT * 3);
      if (ack.error) throw SsiJsonTerminal.err(ack);
      let res = ack.params || {};
      if (!pick(res, ["transactionResult"])) {               // звичайний шлях: чекаємо, доки термінал закінчить
        const end = Date.now() + PAY_TIMEOUT * 1000;
        let cancelUntil = null;
        for (;;) {
          if (Date.now() > end || (cancelUntil && Date.now() > cancelUntil)) throw new TimeoutError();
          const st = await this.request(conn, { method: STATUS }, PING_TIMEOUT * 2);
          const status = st.status || st.params?.status || "";
          if (status === IDLE) break;
          if (this.cancelled && cancelUntil === null) cancelUntil = Date.now() + CANCEL_GRACE * 1000;
          await sleep(300);
        }
        const last = await this.request(conn, { method: LAST }, PING_TIMEOUT * 2);
        if (last.error && !last.params) throw SsiJsonTerminal.err(last);
        res = last.params || {};
        if (res.originalTrnName && res.originalTrnName !== method) throw new TerminalError("Термінал не повернув результат цієї операції — перевірте екран терміналу");
      }
      const result = String(res.transactionResult || "").toUpperCase();
      if (!APPROVED.has(result)) {
        if (this.cancelled) throw new TerminalError("Оплату скасовано");
        const text = res.errorDescription || res.errorDetails || "";
        throw new TerminalError(text || `операцію відхилено (${result || res.responseCode || "—"})`);
      }
      const bank = pick(res, FIELD_BANK) || BANK, system = pick(res, FIELD_SYSTEM);
      return txResult({ amount, rrn: pick(res, FIELD_RRN), auth: pick(res, FIELD_AUTH), pan: pick(res, FIELD_PAN), tid: pick(res, FIELD_TID),
        bank: [bank, system].filter(Boolean).join(" · ").slice(0, 40) });
    });
  }
  purchase(amount) { return this.tx(PURCHASE, amount); }
  async refund(amount, rrn = "", auth = "") {
    if (this.monoToken && rrn) {
      // через API monobank: термінал не потрібен; sent — запит міг дійти до банку, повторювати на іншій адресі не можна
      return new MonoPosApi({ ...this.mono, token: this.monoToken }).refund({ amount, rrn, tid: this.tid, onSent: () => { this.sent = true; } });
    }
    const extra = {};
    if (rrn) extra.rrn = rrn;
    if (auth) extra.authCode = auth;
    try { return await this.tx(REFUND, amount, extra); } catch (e) {
      if (e instanceof TerminalError && this.sent && !this.monoToken && !this.cancelled) {
        e.message += ". Повернення на картку monobank проводить через свій API: додайте токен з web.monobank.ua у налаштуваннях терміналу.";
      }
      throw e;
    }
  }
}
