// monobank: API еквайрингу для POS-терміналів — повернення коштів за карткову оплату на терміналі.
// Документація: https://monobank.ua/api-docs/acquiring/methods/pos
//
// Продаж іде на самому терміналі (касовий протокол SSI, див. ssi.js) — у API monobank методу продажу немає.
// Повернення — через API банку, термінал для цього не потрібен (навіть вимкнений):
//   POST https://api.monobank.ua/api/merchant/pos-transaction-cancel
//        заголовки X-Token (токен з web.monobank.ua), Accept-Language: uk
//        тіло {"rrn": "<RRN продажу>", "amount": <копійки>} → 200 {"status": "ok", "tranId": "..."}
//        400 — невірні дані / чужа транзакція / сума більша за залишок / мало коштів на балансі мерчанта,
//        403 — невірний токен, 404 — оплату з таким RRN не знайдено, 429 — забагато запитів, 500 — помилка банку
//   GET  https://api.monobank.ua/api/merchant/pos-transaction-cancel/status?cancelRef=...
//        → {amount, cancelRef, createTime, modifyTime, originalTranId, rrn, status: new|processing|success|rejected|reversed}
// Повернення асинхронне: 200 означає «банк прийняв і перевірив запит». Далі кілька секунд дивимося статус:
// success — готово; rejected / reversed — відмова; new / processing — банк ще проводить (чек повернення робимо,
// гроші прийдуть на картку пізніше). Помилки API — {"errCode": "...", "errText": "..."}.
// Токен перевіряємо GET /api/merchant/details → {merchantId, merchantName, edrpou}.
import { TerminalError } from "./transport.js";
import { money, kopecks, txResult } from "./common.js";

export const MONO_API = "https://api.monobank.ua";
const CANCEL = "/api/merchant/pos-transaction-cancel", STATUS = "/api/merchant/pos-transaction-cancel/status", DETAILS = "/api/merchant/details";
const DONE = "success", FAILED = { rejected: "monobank відхилив повернення", reversed: "monobank скасував (сторнував) повернення" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UNSURE = "Перевірте в кабінеті web.monobank.ua, чи створено повернення, перш ніж повторювати — інакше гроші можуть повернутися двічі.";

export class MonoPosApi {
  // timeout — с на один запит; pollEvery / pollFor — с між перевірками статусу і скільки всього чекати
  constructor({ token, base = MONO_API, fetch = globalThis.fetch, lang = "uk", timeout = 20, pollEvery = 2, pollFor = 30, retries429 = 3, retryDelay = 1 } = {}) {
    this.token = String(token || "").trim();
    if (!this.token) throw new TerminalError("Не вказано токен monobank");
    Object.assign(this, { base: base.replace(/\/+$/, ""), fetch, lang, timeout, pollEvery, pollFor, retries429, retryDelay });
  }

  // → {status, data}; мережа / тайм-аут → TerminalError з net: true
  async raw(method, path, { query, body } = {}) {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const headers = { "X-Token": this.token, "Accept-Language": this.lang, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeout * 1000);
    let res, text;
    try {
      res = await this.fetch(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
      text = await res.text();
    } catch (e) {
      const err = new TerminalError(ctrl.signal.aborted ? "monobank не відповів вчасно" : "Немає зв'язку з monobank — перевірте інтернет");
      err.net = true; err.cause = e;
      throw err;
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: res.status, data };
  }
  // 429 — банк просить зачекати: повторюємо з паузою (запит не виконано, повтор безпечний)
  async call(method, path, opts) {
    for (let i = 0; ; i++) {
      const r = await this.raw(method, path, opts);
      if (r.status !== 429 || i >= this.retries429) return r;
      await sleep(this.retryDelay * 1000 * 2 ** i);
    }
  }
  static text(data) { return String(data?.errText || data?.errorDescription || data?.message || "").trim(); }
  static fail(r, what) {
    const text = MonoPosApi.text(r.data);
    const code = r.data?.errCode ? ` (${r.data.errCode})` : "";
    if (r.status === 403) return new TerminalError("Токен monobank недійсний — вставте чинний токен з web.monobank.ua у налаштуваннях терміналу");
    if (r.status === 429) return new TerminalError("monobank: забагато запитів, спробуйте за хвилину");
    return new TerminalError(`${what}: ${text || `помилка ${r.status}`}${text ? code : ""}`);
  }

  // перевірка токена → {merchantId, merchantName, edrpou}
  async details() {
    const r = await this.call("GET", DETAILS);
    if (r.status !== 200) throw MonoPosApi.fail(r, "monobank");
    return { merchantId: String(r.data?.merchantId || ""), merchantName: String(r.data?.merchantName || ""), edrpou: String(r.data?.edrpou || "") };
  }

  // Скасування POS-транзакції → {status, tranId}. Помилка після того, як запит міг дійти до банку, — з unsure: true.
  async cancel(rrn, amountKop) {
    let r;
    try { r = await this.call("POST", CANCEL, { body: { rrn, amount: amountKop } }); } catch (e) {
      if (e.net) { const err = new TerminalError(`${e.message}. ${UNSURE}`); err.unsure = true; throw err; }
      throw e;
    }
    if (r.status === 200) return { status: String(r.data?.status || ""), tranId: String(r.data?.tranId || ""), cancelRef: String(r.data?.cancelRef || "") };
    if (r.status === 404) throw new TerminalError(`monobank не знайшов оплату з RRN ${rrn}${MonoPosApi.text(r.data) ? ": " + MonoPosApi.text(r.data) : ""}`);
    if (r.status === 400) {
      const text = MonoPosApi.text(r.data);
      throw new TerminalError(`monobank не прийняв повернення: ${text || "невірні дані, оплата іншого мерчанта, сума більша за залишок або недостатньо коштів на балансі"}`);
    }
    const err = MonoPosApi.fail(r, "monobank не провів повернення");
    if (r.status >= 500) { err.message += `. ${UNSURE}`; err.unsure = true; }
    throw err;
  }
  // Статус скасування → дані повернення; null — банк такого cancelRef не знає (404)
  async cancelStatus(cancelRef) {
    const r = await this.call("GET", STATUS, { query: { cancelRef } });
    if (r.status === 200) return r.data || {};
    if (r.status === 404) return null;
    throw MonoPosApi.fail(r, "monobank: статус повернення");
  }

  // Повне повернення за документованим сценарієм: скасування → статус, доки не фінальний (або не мине pollFor).
  // → txResult + {via: "mono_api", tran_id, cancel_ref, refund_status}
  async refund({ amount, rrn, tid = "", onSent } = {}) {
    amount = money(amount);
    rrn = String(rrn || "").trim();
    if (!rrn) throw new TerminalError("Немає RRN оплати — повернення через monobank неможливе");
    const amountKop = Number(kopecks(amount));
    onSent?.();
    // 200 — повернення ініційовано (status зазвичай «ok»); навіть з іншим status не кажемо «не вийшло»,
    // бо касир повторить і гроші повернуться двічі — фінал покаже статус нижче
    const res = await this.cancel(rrn, amountKop);
    const ref = res.cancelRef || res.tranId;
    let state = "processing";
    if (ref) {
      const end = Date.now() + this.pollFor * 1000;
      for (;;) {
        let st;
        try { st = await this.cancelStatus(ref); } catch (e) {
          if (!(e instanceof TerminalError)) throw e;
          st = undefined;                                  // тимчасова помилка — спробуємо ще
        }
        if (st === null) break;                            // статус за цим ідентифікатором недоступний — повернення ініційовано
        const s = String(st?.status || "").toLowerCase();
        if (s) state = s;
        if (s === DONE) break;
        if (FAILED[s]) throw new TerminalError(FAILED[s]);
        if (Date.now() + this.pollEvery * 1000 > end) break;
        await sleep(this.pollEvery * 1000);
      }
    }
    return { ...txResult({ amount, rrn, tid, bank: "monobank" }), via: "mono_api", tran_id: res.tranId, cancel_ref: ref || "", refund_status: state };
  }
}
