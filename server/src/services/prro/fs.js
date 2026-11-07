// Обмін із фіскальним сервером ДПС. Обидва види запитів підписуються КЕП:
//   cmd — JSON-команди (стан ПРРО, підсумки зміни, пошук документа), відповідь — JSON;
//   doc — XML-документи (чеки, службові, Z-звіт), відповідь — підписана квитанція (XML).
// Формат запиту (стиснення + заголовки) — як у робочій відкритій реалізації OpenPRRO.
import zlib from "node:zlib";
import iconv from "iconv-lite";
import { config } from "../../config.js";
import { parseTicket } from "./xmldocs.js";

const ERRORS = {
  TransactionsRegistrarAbsent: "ПРРО з таким фіскальним номером не зареєстровано. Перевірте номер у налаштуваннях.",
  OperatorAccessToTransactionsRegistrarNotGranted: "Цей ключ КЕП не має доступу до ПРРО. Зареєструйте ключ касира формою 5-ПРРО в Електронному кабінеті.",
  InvalidTin: "РНОКПП/ЄДРПОУ в документі не збігається з даними господарської одиниці.",
  ShiftAlreadyOpened: "Зміну на цьому ПРРО вже відкрито.",
  ShiftNotOpened: "Зміну на ПРРО не відкрито.",
  LastDocumentMustBeZRep: "Перед закриттям зміни потрібно зареєструвати Z-звіт.",
  CheckLocalNumberInvalid: "Номер документа не збігся з податковою.",
  ZRepAlreadyRegistered: "Z-звіт для цієї зміни вже зареєстровано.",
  DocumentValidationError: "Податкова не прийняла документ: помилка в даних.",
  PackageValidationError: "Податкова не прийняла пакет офлайн-документів.",
  InvalidQueryParameter: "Некоректний запит до податкової.",
  CryptographyError: "Податкова не змогла перевірити підпис КЕП.",
};

export class FsError extends Error {
  // uncertain — відповіді немає: невідомо, чи прийняла податкова документ
  constructor(message, code = "ERROR", uncertain = false, raw = "") { super(message); this.code = code; this.uncertain = uncertain; this.raw = raw; }
}

export class FsClient {
  constructor(signFn, unwrapFn) {
    this.sign = signFn; this.unwrap = unwrapFn;
    this.base = config.PRRO_FS_URL.replace(/\/+$/, "") + "/";
    this.timeout = config.PRRO_TIMEOUT * 1000;
  }

  async post(endpoint, payload, uncertainOnNetwork) {
    const body = zlib.deflateSync(await this.sign(payload));
    let res;
    try {
      res = await fetch(this.base + endpoint, { method: "POST", body, signal: AbortSignal.timeout(this.timeout),
        headers: { "Content-Type": "application/octet-stream", "Content-Encoding": "gzip" } });
    } catch {
      throw new FsError("Немає зв'язку з податковою. Перевірте інтернет і спробуйте ще раз.", "NETWORK", uncertainOnNetwork);
    }
    if (res.status === 204) {
      throw new FsError("Податкова не знайшла об'єктів для цього ключа. Перевірте в Електронному кабінеті (Програмні РРО → Касири), "
        + "що ключ зареєстровано формою 5-ПРРО. Після подачі форми дані синхронізуються не одразу.", "NoContent");
    }
    const raw = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      const text = raw.toString("utf8");
      const code = Object.keys(ERRORS).find((k) => text.includes(k)) || `HTTP${res.status}`;
      const human = ERRORS[code] || `Податкова повернула помилку ${res.status}`;
      const detail = text.trim() ? text.trim().split(/\r?\n/).at(-1).slice(0, 300) : "";
      throw new FsError(`${human} ${detail}`.trim(), code, false, text);
    }
    return raw;
  }

  async cmd(command, params = {}) {
    const raw = await this.post("cmd", Buffer.from(JSON.stringify({ Command: command, ...params }), "utf8"), false);
    const text = raw.toString("utf8");
    let data;
    try { data = JSON.parse(text); }
    catch { throw new FsError("Незрозуміла відповідь податкової на команду " + command, "BAD_RESPONSE", false, raw.subarray(0, 300).toString("utf8")); }
    // ідентифікатори офлайн-сесії — довгі числа: беремо як записано, а не через число з плаваючою комою
    for (const k of ["OfflineSessionId", "OfflineSeed"]) {
      const m = new RegExp(`"${k}"\\s*:\\s*"?(\\d+)"?`).exec(text);
      if (m && data && typeof data === "object") data[k] = m[1];
    }
    return data;
  }
  serverState() { return this.cmd("ServerState"); }
  registrarState(fiscalNum) { return this.cmd("TransactionsRegistrarState", { NumFiscal: fiscalNum, IncludeTaxObject: true }); }
  lastShiftTotals(fiscalNum) { return this.cmd("LastShiftTotals", { NumFiscal: fiscalNum }); }
  // Чи отримала податкова документ із цим локальним номером (відновлення після обриву)
  async docByLocalNum(fiscalNum, localNum) {
    let data;
    try { data = await this.cmd("DocumentInfoByLocalNum", { NumFiscal: fiscalNum, NumLocal: localNum }); }
    catch (e) {
      if (e instanceof FsError && ["InvalidQueryParameter", "HTTP400", "HTTP404"].includes(e.code)) return null;
      throw e;
    }
    return data && data.NumFiscal ? data : null;
  }

  // Пакет офлайн-документів (команда SendOflPackage): docs — підписані документи (base64), UID повертається у відповіді.
  // → {accepted, state}: «OK» — звичайний пакет прийнято; пакет із «Завершенням офлайн сесії» — state з даними
  // наступної сесії {OfflineSessionId, OfflineSeed}
  async offlinePackage(docs, uid) {
    const raw = await this.post("cmd", Buffer.from(JSON.stringify({ Command: "SendOflPackage", Documents: docs, UID: uid }), "utf8"), true);
    let text = raw.toString("utf8").trim();
    if (!/OK|ErrorCode|OfflineSessionId/.test(text)) { try { text = Buffer.from(text, "base64").toString("utf8"); } catch { /* як є */ } }
    const code = /"ErrorCode"\s*:\s*(\d+)/.exec(text)?.[1];
    if (code && Number(code) !== 0) {
      const msg = /"ErrorMessage"\s*:\s*"([^"]*)"/.exec(text)?.[1] || /"ErrorText"\s*:\s*"([^"]*)"/.exec(text)?.[1] || "";
      throw new FsError(`${ERRORS.PackageValidationError} (код ${code}) ${msg}`.trim(), Object.keys(ERRORS).find((k) => text.includes(k)) || `PKG${code}`, false, text);
    }
    const ruid = /"UID"\s*:\s*"([^"]+)"/.exec(text)?.[1];
    if (ruid && ruid !== uid) throw new FsError("Податкова відповіла на інший пакет офлайн-документів", "BAD_RESPONSE", true, text);
    if (text.replace(/^"|"$/g, "") === "OK") return { accepted: true, state: null };
    const sid = /"OfflineSessionId"\s*:\s*"?(\d+)"?/.exec(text)?.[1], seed = /"OfflineSeed"\s*:\s*"?(\d+)"?/.exec(text)?.[1];
    return { accepted: true, state: sid && seed ? { OfflineSessionId: sid, OfflineSeed: seed } : null };
  }

  // Відправляє документ. → {ticket, text}
  async doc(xml) {
    const raw = await this.post("doc", xml, true);
    let content;
    try { content = await this.unwrap(raw); }
    catch (e) { throw new FsError("Не вдалося перевірити квитанцію податкової: " + e.message, "BAD_TICKET", true); }
    const ticket = parseTicket(content);
    const text = iconv.decode(content, "win1251");
    if (ticket.error_code) throw new FsError(`Податкова відхилила документ (код ${ticket.error_code}): ${ticket.error_text}`, `TICKET_${ticket.error_code}`, false, text);
    if (!ticket.fiscal_num) throw new FsError("У квитанції податкової немає фіскального номера", "BAD_TICKET", true, text);
    return { ticket, text };
  }
}
