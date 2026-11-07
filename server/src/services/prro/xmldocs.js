// XML-документи ПРРО за форматом ДПС (check01.xsd / zrep01.xsd). Порядок елементів задає XSD (xs:sequence).
// Кожен документ перед відправкою перевіряється за схемою — помилку формату видно одразу, а не з відповіді податкової.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import iconv from "iconv-lite";
import { D, ZERO, Decimal } from "../../lib/money.js";
import { receiptTaxes, lineLetters } from "../../../../shared/vat.js";
import { offlineNumber } from "../../../../shared/prro-offline.js";

// Цей файл бере й програма для ПК (офлайн-чеки, desktop/scripts/vendor.mjs): там схем XSD і xmllint немає —
// перевірку за схемою вантажимо лише тоді, коли вона потрібна (toBytes на сервері)
const XSD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "xsd");
const XSI = "http://www.w3.org/2001/XMLSchema-instance";
const schemas = {};
const schema = (name) => (schemas[name] ??= fs.readFileSync(path.join(XSD_DIR, name), "utf8"));

const DOC_SALE = 0, DOC_OPEN_SHIFT = 100, DOC_CLOSE_SHIFT = 101, DOC_OFFLINE_BEGIN = 102, DOC_OFFLINE_END = 103;
const SUB_SALE = 0, SUB_RETURN = 1, SUB_CASH_IN = 2, SUB_CASH_OUT = 4;
export const PAY_CASH = 0, PAY_CARD = 1;
const PAY_NAMES = { [PAY_CASH]: "ГОТІВКА", [PAY_CARD]: "БАНКІВСЬКА КАРТКА" };

export class XmlError extends Error {}

export const money = (v) => D(String(v)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const qty3 = (v) => D(String(v)).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
export const newUid = () => crypto.randomUUID().toUpperCase();
const lineCost = (ln) => D(ln.price).times(D(ln.qty)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

// --- мінімальний XML-будівник ---
const escText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
class El {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.kids = []; this.text = null; }
  sub(tag, text = null, attrs = {}) {
    const el = new El(tag, attrs);
    if (text !== null && text !== undefined) el.text = String(text);
    this.kids.push(el);
    return el;
  }
  toString() {
    const attrs = Object.entries(this.attrs).map(([k, v]) => ` ${k}="${escText(v).replace(/"/g, "&quot;")}"`).join("");
    if (this.text === null && !this.kids.length) return `<${this.tag}${attrs}/>`;
    return `<${this.tag}${attrs}>${this.text !== null ? escText(this.text) : ""}${this.kids.map(String).join("")}</${this.tag}>`;
  }
}
const root = (tag, xsd) => new El(tag, { "xmlns:xsi": XSI, "xsi:noNamespaceSchemaLocation": xsd });

// Реквізити заголовка — однакові в чеку (CHECKHEAD) і Z-звіті (ZREPHEAD), порядок — за XSD.
// h.when — {date: "ddmmyyyy", time: "hhmmss"} за Києвом
function headFields(head, h, retNum = null) {
  const s = h.seller;
  head.sub("UID", h.uid);
  head.sub("TIN", s.tin);
  if (s.ipn) head.sub("IPN", s.ipn);
  head.sub("ORGNM", s.org_name);
  head.sub("POINTNM", s.point_name);
  if (s.point_addr) head.sub("POINTADDR", s.point_addr);
  head.sub("ORDERDATE", h.when.date);
  head.sub("ORDERTIME", h.when.time);
  head.sub("ORDERNUM", h.local_doc_num);
  head.sub("CASHDESKNUM", s.local_num);
  head.sub("CASHREGISTERNUM", s.fiscal_num);
  if (retNum) head.sub("ORDERRETNUM", retNum);
  if (h.cashier) head.sub("CASHIER", h.cashier.slice(0, 128));
  head.sub("VER", 1);
  // офлайн-документ: ORDERTAXNUM, OFFLINE, PREVDOCHASH ставить applyOffline — саме тут, за XSD (між VER і TESTING)
  if (h.testing) head.sub("TESTING", "true");     // ознака тестового нефіскального документа
  return head;
}
function checkHead(r, h, doctype, subtype = null, retNum = null) {
  const head = r.sub("CHECKHEAD");
  head.sub("DOCTYPE", doctype);
  if (subtype !== null) head.sub("DOCSUBTYPE", subtype);
  return headFields(head, h, retNum);
}

export function shiftDoc(h, opening) {
  const r = root("CHECK", "check01.xsd");
  checkHead(r, h, opening ? DOC_OPEN_SHIFT : DOC_CLOSE_SHIFT);
  return r;
}

// «Початок офлайн сесії» (102) / «Завершення офлайн сесії» (103) — лише заголовок
export function offlineSessionDoc(h, begin) {
  const r = root("CHECK", "check01.xsd");
  checkHead(r, h, begin ? DOC_OFFLINE_BEGIN : DOC_OFFLINE_END);
  return r;
}

// Робить документ офлайновим: рахує фіскальний номер (контрольне число — з полів заголовка й суми, як їх записано)
// і ставить ORDERTAXNUM, OFFLINE і (з 3-го документа сесії) PREVDOCHASH одразу після VER.
// o — {sessionId, seed, num: номер у сесії, prevHash}. → фіскальний номер документа
export function applyOffline(r, o) {
  const head = r.kids.find((k) => k.tag === "CHECKHEAD" || k.tag === "ZREPHEAD");
  const val = (tag) => head.kids.find((k) => k.tag === tag)?.text ?? "";
  const sum = r.kids.find((k) => k.tag === "CHECKTOTAL")?.kids.find((k) => k.tag === "SUM")?.text || null;
  const num = offlineNumber({ seed: o.seed, sessionId: o.sessionId, num: o.num, prevHash: o.prevHash, date: val("ORDERDATE"), time: val("ORDERTIME"),
    orderNum: val("ORDERNUM"), registerNum: val("CASHREGISTERNUM"), deskNum: val("CASHDESKNUM"), sum });
  const at = head.kids.findIndex((k) => k.tag === "VER") + 1;
  const add = [new El("ORDERTAXNUM"), new El("OFFLINE")];
  add[0].text = num; add[1].text = "true";
  if (Number(o.num) > 2) { const p = new El("PREVDOCHASH"); p.text = String(o.prevHash); add.push(p); }
  head.kids.splice(at, 0, ...add);
  return num;
}

// SHA-256 (hex) документа у windows-1251 — PREVDOCHASH наступного офлайн-документа
export const docHash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

// Перенумерувати вже готовий офлайн-документ (текст XML): інший ORDERNUM, номер у сесії, попередній геш.
// Дата, час, тіло лишаються; фіскальний номер рахується заново. → {xml, fiscal_num}
export function renumberOffline(xml, o) {
  const get = (t) => (new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml) || [])[1] || "";
  let out = xml.replace(/<ORDERNUM>[^<]*<\/ORDERNUM>/, `<ORDERNUM>${o.orderNum}</ORDERNUM>`);
  for (const t of ["ORDERTAXNUM", "OFFLINE", "PREVDOCHASH"]) out = out.replace(new RegExp(`<${t}>[^<]*</${t}>`), "");
  const sum = /<CHECKTOTAL>\s*<SUM>([^<]*)<\/SUM>/.exec(out)?.[1] || null;
  const num = offlineNumber({ seed: o.seed, sessionId: o.sessionId, num: o.num, prevHash: o.prevHash, date: get("ORDERDATE"), time: get("ORDERTIME"),
    orderNum: o.orderNum, registerNum: get("CASHREGISTERNUM"), deskNum: get("CASHDESKNUM"), sum });
  const extra = `<ORDERTAXNUM>${num}</ORDERTAXNUM><OFFLINE>true</OFFLINE>${Number(o.num) > 2 ? `<PREVDOCHASH>${o.prevHash}</PREVDOCHASH>` : ""}`;
  out = out.replace("</VER>", "</VER>" + extra);
  return { xml: out, fiscal_num: num };
}

// Службове внесення / видача готівки
export function cashDoc(h, amount, cashIn) {
  const r = root("CHECK", "check01.xsd");
  checkHead(r, h, DOC_SALE, cashIn ? SUB_CASH_IN : SUB_CASH_OUT);
  r.sub("CHECKTOTAL").sub("SUM", money(amount));
  return r;
}

// Чек продажу (retNum=null) або видатковий чек повернення (retNum — ФН чека продажу).
// lines: [{code, name, unit, qty, price, discount, uktzed?, excise?:[марки], vat?: код ставки ПДВ, rexcise?}], payments: [{code, amount, provided?, change?, paysys?}]
// checkDiscount — знижка на весь чек (оплата бонусами). Сума чека = Σ(COST − знижка рядка) − checkDiscount = сумі оплат.
export function receiptDoc(h, lines, payments, checkDiscount = ZERO, retNum = null) {
  if (!lines.length) throw new XmlError("У чеку немає товарів");
  const linesSum = lines.reduce((a, ln) => a.plus(lineCost(ln)).minus(D(ln.discount)), ZERO);
  const totalSum = linesSum.minus(D(checkDiscount));
  const paid = payments.reduce((a, p) => a.plus(D(p.amount)), ZERO);
  if (totalSum.lt(0)) throw new XmlError("Знижка більша за суму чека");
  if (!paid.eq(totalSum)) throw new XmlError(`Сума оплат ${money(paid)} не дорівнює сумі чека ${money(totalSum)}`);
  const discountTotal = lines.reduce((a, ln) => a.plus(D(ln.discount)), ZERO).plus(D(checkDiscount));

  const r = root("CHECK", "check01.xsd");
  checkHead(r, h, DOC_SALE, retNum ? SUB_RETURN : SUB_SALE, retNum);
  const total = r.sub("CHECKTOTAL");
  total.sub("SUM", money(totalSum));
  if (discountTotal.gt(0)) total.sub("DISCOUNTSUM", money(discountTotal));
  if (payments.length) {
    const pay = r.sub("CHECKPAY");
    payments.forEach((p, i) => {
      const row = pay.sub("ROW", null, { ROWNUM: String(i + 1) });
      row.sub("PAYFORMCD", p.code);
      row.sub("PAYFORMNM", PAY_NAMES[p.code] || "ІНШЕ");
      row.sub("SUM", money(p.amount));
      if (p.provided !== null && p.provided !== undefined) row.sub("PROVIDED", money(p.provided));
      if (p.change && !D(p.change).isZero()) row.sub("REMAINS", money(p.change));
      const ps = Object.fromEntries(Object.entries(p.paysys || {}).map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v));
      if (Object.keys(ps).length) {
        // реквізити платіжної транзакції (еквайр, RRN, ID терміналу, маска картки, код авторизації)
        const srow = row.sub("PAYSYS").sub("ROW", null, { ROWNUM: "1" });
        for (const [tag, key, n] of [["ACQUIRENM", "bank", 128], ["ACQUIRETRANSID", "rrn", 128], ["DEVICEID", "tid", 128], ["EPZDETAILS", "pan", 128], ["AUTHCD", "auth", 64]]) {
          if (ps[key]) srow.sub(tag, ps[key].slice(0, n));
        }
        srow.sub("SUM", money(p.amount));
      }
    });
  }
  // податки: ПДВ за ставками (платник ПДВ) і роздрібний акциз 5% — окремими рядками; літери — і в рядках товарів
  const taxes = receiptTaxes(lines.map((ln) => ({ amount: lineCost(ln).minus(D(ln.discount)).toFixed(2), vat: ln.vat || "", rexcise: ln.rexcise })), D(checkDiscount).toFixed(2));
  if (taxes.length) {
    const tax = r.sub("CHECKTAX");
    taxes.forEach((x, i) => {
      const tx = tax.sub("ROW", null, { ROWNUM: String(i + 1) });
      tx.sub("TYPE", x.type);
      tx.sub("NAME", x.name);
      tx.sub("LETTER", x.letter);
      tx.sub("PRC", money(x.prc));
      tx.sub("TURNOVER", money(x.turnover));
      tx.sub("SUM", money(x.sum));
    });
  }
  const body = r.sub("CHECKBODY");
  lines.forEach((ln, i) => {
    const row = body.sub("ROW", null, { ROWNUM: String(i + 1) });
    row.sub("CODE", String(ln.code).slice(0, 64));
    if (ln.uktzed) row.sub("UKTZED", ln.uktzed);              // код УКТЗЕД — обов'язковий для підакцизних
    row.sub("NAME", ln.name.slice(0, 128));
    if (ln.unit) row.sub("UNITNM", ln.unit.slice(0, 64));
    row.sub("AMOUNT", qty3(ln.qty));
    row.sub("PRICE", money(ln.price));
    if (lineLetters(ln)) row.sub("LETTERS", lineLetters(ln));
    row.sub("COST", money(lineCost(ln)));
    if (D(ln.discount).gt(0)) {
      row.sub("DISCOUNTTYPE", 0);                  // 0 — знижка сумою
      row.sub("DISCOUNTSUM", money(ln.discount));
    }
    if (ln.excise?.length) {
      // акцизні марки — по одній на одиницю (серія й номер), останнім елементом рядка за XSD
      const ex = row.sub("EXCISELABELS");
      ln.excise.forEach((s, k) => ex.sub("ROW", null, { ROWNUM: String(k + 1) }).sub("EXCISELABEL", String(s).slice(0, 64)));
    }
  });
  return r;
}

function zpay(r, tag, part) {
  const z = r.sub(tag);
  z.sub("SUM", money(part.Sum || 0));
  z.sub("ORDERSCNT", Math.trunc(Number(part.OrdersCount || 0)));
  const forms = part.PayForm || [];
  if (forms.length) {
    const pf = z.sub("PAYFORMS");
    forms.forEach((f, i) => {
      const row = pf.sub("ROW", null, { ROWNUM: String(i + 1) });
      const code = Math.trunc(Number(f.PayFormCode || 0));
      row.sub("PAYFORMCD", code);
      row.sub("PAYFORMNM", f.PayFormName || PAY_NAMES[code] || "ІНШЕ");
      row.sub("SUM", money(f.Sum || 0));
    });
  }
  const taxes = part.Tax || [];
  if (taxes.length) {
    const tx = z.sub("TAXES");
    taxes.forEach((t, i) => {
      const row = tx.sub("ROW", null, { ROWNUM: String(i + 1) });
      row.sub("TYPE", Math.trunc(Number(t.Type || 0)));
      row.sub("NAME", t.Name || "");
      if (t.Letter) row.sub("LETTER", t.Letter);
      row.sub("PRC", money(t.Prc || 0));
      if ("Sign" in t) row.sub("SIGN", String(!!t.Sign));
      row.sub("TURNOVER", money(t.Turnover || 0));
      if (t.SourceSum !== null && t.SourceSum !== undefined) row.sub("SOURCESUM", money(t.SourceSum));
      row.sub("SUM", money(t.Sum || 0));
    });
  }
}

// Z-звіт. totals — «Totals» з команди LastShiftTotals: так звіт гарантовано збігається з даними податкової.
export function zreportDoc(h, totals) {
  const r = root("ZREP", "zrep01.xsd");
  headFields(r.sub("ZREPHEAD"), h);
  totals = totals || {};
  if (totals.Real) zpay(r, "ZREPREALIZ", totals.Real);
  if (totals.Ret) zpay(r, "ZREPRETURN", totals.Ret);
  const body = r.sub("ZREPBODY");
  body.sub("SERVICEINPUT", money(totals.ServiceInput || 0));
  body.sub("SERVICEOUTPUT", money(totals.ServiceOutput || 0));
  return r;
}

// XML у windows-1251 (як вимагає податкова), без перевірки за схемою
export const encode = (r) => iconv.encode(`<?xml version='1.0' encoding='windows-1251'?>\n${String(r)}`, "win1251");
export const decode = (bytes) => iconv.decode(bytes, "win1251");

// Перевіряє за XSD і повертає XML у windows-1251
export async function toBytes(r) {
  const xsd = r.tag === "ZREP" ? "zrep01.xsd" : "check01.xsd";
  await validate(String(r), xsd);
  return encode(r);
}
// Готовий текст документа (без заголовка <?xml…?>) — за схемою
export async function validate(body, xsd = /^<ZREP[\s>]/.test(body) ? "zrep01.xsd" : "check01.xsd") {
  const { validateXML } = await import("xmllint-wasm");
  const result = await validateXML({ xml: [{ fileName: "doc.xml", contents: `<?xml version="1.0" encoding="UTF-8"?>${body}` }],
    schema: [{ fileName: xsd, contents: schema(xsd) }] });
  if (!result.valid) {
    const err = result.errors?.at(-1);
    throw new XmlError(`Документ не відповідає формату ДПС: ${err?.message || err?.rawMessage || "невідома помилка"}`);
  }
}

// Квитанція податкової (TICKET) → об'єкт
export function parseTicket(buf) {
  const head = buf.subarray(0, 200).toString("latin1");
  const text = /encoding=["']utf-?8["']/i.test(head) ? buf.toString("utf8") : iconv.decode(buf, "win1251");
  const val = (tag) => {
    const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
    const v = m ? m[1].trim() : "";
    return v ? v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&") : null;
  };
  return { uid: val("UID"), local_num: val("ORDERNUM") ? Number(val("ORDERNUM")) : null, fiscal_num: val("ORDERTAXNUM"),
    date: val("ORDERDATE"), time: val("ORDERTIME"), error_code: Number(val("ERRORCODE") || 0), error_text: val("ERRORTEXT") || "" };
}
