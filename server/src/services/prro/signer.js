// Підпис КЕП для ПРРО прямо в процесі сервера (без окремої служби): відкриття ключа, підпис, читання квитанцій.
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import gost89 from "gost89";
import { patchJkurwa } from "./patch-jkurwa.js";

patchJkurwa();                                   // до завантаження jkurwa
const jk = await import("jkurwa");
const Box = jk.default;

const KEY_TTL_MS = Number(process.env.KEY_TTL_MIN || 60) * 60 * 1000;
// Лише для автотестів із простроченими тестовими сертифікатами. У роботі НЕ вмикати.
const ALLOW_EXPIRED = process.env.SIGNER_ALLOW_EXPIRED === "1";
const FIXED_TIME = ALLOW_EXPIRED && process.env.SIGNER_FIXED_TIME ? Number(process.env.SIGNER_FIXED_TIME) : undefined;

// Адреси CMP, звідки можна дозавантажити сертифікати до ключа Key-6.dat
const CMP_URLS = [
  "http://ca.tax.gov.ua/services/cmp/", "http://acskidd.gov.ua/services/cmp/", "http://acsk.privatbank.ua/services/cmp/",
  "http://uakey.com.ua/services/cmp/", "http://masterkey.ua/services/cmp/", "http://ca.informjust.ua/services/cmp/",
];

export class SignerError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// HTTP-клієнт для jkurwa (CMP/TSP запити)
function query(method, toUrl, headers, payload, cb, timeoutMs = 15000) {
  const u = new URL(toUrl);
  const mod = u.protocol === "https:" ? https : http;
  const req = mod.request({ host: u.hostname, port: u.port || undefined, path: u.pathname + u.search, headers, method, timeout: timeoutMs }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => cb(Buffer.concat(chunks), res.statusCode));
  });
  req.on("timeout", () => req.destroy());
  req.on("error", () => cb(null, 599));
  if (payload) req.write(payload);
  req.end();
}

// Кеш розпакованих ключів (розпаковка — секунди, підпис — мілісекунди)
const boxes = new Map();
const fingerprint = (key, password, certs) => {
  const h = crypto.createHash("sha256");
  h.update(key); h.update("\0" + (password || "") + "\0");
  for (const c of certs) h.update(c);
  return h.digest("hex");
};
setInterval(() => { const now = Date.now(); for (const [fp, it] of boxes) if (it.expires < now) boxes.delete(fp); }, 60000).unref();

async function openBox(key, password, certs = [], fetchCerts = true) {
  if (!key?.length) throw new SignerError("NO_KEY", "Не передано файл ключа");
  const fp = fingerprint(key, password, certs);
  const cached = boxes.get(fp);
  if (cached && cached.expires > Date.now()) return cached.box;
  const box = new Box({ algo: gost89.compat.algos(), query });
  try {
    box.load({ keyBuffers: [key], password });
  } catch (e) {
    const msg = String(e?.message || e);
    if (/password/i.test(msg)) throw new SignerError("BAD_PASSWORD", "Невірний пароль до ключа. Перевірте розкладку клавіатури і Caps Lock.");
    throw new SignerError("BAD_KEY", "Не вдалося відкрити ключ: невірний пароль, або це не файл особистого ключа "
      + "(потрібен Key-6.dat, .jks від ПриватБанку або .zs2, а не сертифікат .cer). Технічно: " + msg);
  }
  if (!box.keys.length) throw new SignerError("BAD_PASSWORD", "У файлі не знайдено приватного ключа — ймовірно, невірний пароль.");
  for (const c of certs) {
    try { box.load({ certPem: c }); } catch { throw new SignerError("BAD_CERT", "Не вдалося прочитати файл сертифіката"); }
  }
  if (fetchCerts && box.keys.some((k) => !k.cert)) {
    await box.findCertsCmp([CMP_URLS]).catch(() => 0);
    if (box.keys.some((k) => !k.cert)) await box.findCertsCmp().catch(() => 0);
  }
  boxes.set(fp, { box, expires: Date.now() + KEY_TTL_MS });
  return box;
}

// Новіші сертифікати кладуть РНОКПП у serialNumber суб'єкта: «TINUA-3809007252»
const drfoFromSubject = (s) => (/(\d{10})/.exec(String(s.serialNumber || "")) || [])[1] || "";
function shortName(subject) {
  let surname = subject.surname || "", given = subject.givenName || "";
  if (!surname) {
    const parts = String(subject.commonName || "").trim().split(/\s+/);
    surname = parts[0] || ""; given = parts.slice(1).join(" ");
  }
  const initials = given.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase() + ".").join(" ");
  const pretty = (w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : "");
  return [pretty(surname), initials].filter(Boolean).join(" ");
}
function certInfo(cert) {
  if (!cert) return null;
  const ipn = cert.extension.ipn || {};
  const ski = cert.extension.subjectKeyIdentifier;
  return {
    name: cert.subject.commonName || cert.subject.organizationName || "", org: cert.subject.organizationName || "",
    drfo: ipn.DRFO || drfoFromSubject(cert.subject), short_name: shortName(cert.subject), edrpou: ipn.EDRPOU || "",
    issuer: cert.issuer.commonName || cert.issuer.organizationName || "", serial: cert.serial ? cert.serial.toString(16) : "",
    key_id: ski ? Buffer.from(ski).toString("hex") : "",
    valid_from: new Date(cert.valid.from).toISOString(), valid_to: new Date(cert.valid.to).toISOString(),
    can_sign: cert.canUseFor("sign"), can_encrypt: cert.canUseFor("encrypt"),
  };
}

// Що всередині ключа: [{has_cert, cert}]
export async function inspect(key, password, certs = []) {
  const box = await openBox(key, password, certs);
  return box.keys.map((k) => ({ has_cert: Boolean(k.cert), cert: certInfo(k.cert) }));
}

// Сертифікати ключа (PEM), разом зі знайденими в ЦСК: програма для ПК підписує офлайн-документи без інтернету
export async function certPems(key, password, certs = []) {
  const box = await openBox(key, password, certs);
  return box.keys.filter((k) => k.cert).map((k) => k.cert.as_pem());
}

// Підпис CAdES із вкладеними даними (без транспортного заголовка податкової)
export async function sign(data, key, password, certs = []) {
  const box = await openBox(key, password, certs);
  const signing = box.keys.filter((k) => k.cert && k.cert.canUseFor("sign"));
  if (!signing.length) throw new SignerError("NO_CERT", "Не знайдено сертифіката для підпису. Додайте файл сертифіката (.cer) до ключа.");
  if (!ALLOW_EXPIRED && signing.every((k) => Date.now() >= k.cert.valid.to)) {
    throw new SignerError("EXPIRED", "Строк дії сертифіката ключа минув. Отримайте новий КЕП.");
  }
  const signed = await box.pipe(data, [{ op: "sign", tax: false, detached: false, tsp: false, time: ALLOW_EXPIRED ? FIXED_TIME : undefined }], {});
  return Buffer.from(signed);
}

// Вміст підписаного документа (квитанції податкової). lenient — якщо бібліотека не підтвердила підпис квитанції,
// просто читаємо вміст (як інші ПРРО); результат однаково звіряється з податковою за номером документа.
export async function unwrap(raw, lenient = true) {
  const box = new Box({ algo: gost89.compat.algos(), query });
  const info = await box.unwrap(raw);
  const errors = (info.pipe || []).filter((s) => s.error).map((s) => s.error);
  const signedStep = (info.pipe || []).find((s) => s.signed === true);
  if (signedStep && !errors.length) return Buffer.from(info.content);
  if (lenient) {
    let msg = null;
    try { msg = new jk.models.Message(raw); } catch { msg = null; }
    const content = msg && msg.type === "signedData" && msg.info.contentInfo.content;
    if (content) return Buffer.from(content);
  }
  throw new SignerError("BAD_SIGNATURE", "Підпис документа не пройшов перевірку" + (errors.length ? ` (${errors.join(", ")})` : ""));
}

// Сертифікат за ID ключа (SubjectKeyId) через CMP ЦСК
function cmpPayload(keyid) {
  const ct = Buffer.alloc(120);
  keyid.copy(ct, 12); keyid.copy(ct, 44);
  ct[108] = 1; ct[112] = 1; ct[8] = 2; ct[0] = 13;
  return new jk.models.Message({ type: "data", data: ct }).as_asn1();
}
function cmpUnpack(resp) {
  let m;
  try { m = new jk.models.Message(resp); } catch { return []; }
  if (!m.info || m.info.readInt32LE(4) !== 1) return [];
  m = new jk.models.Message(m.info.slice(8));
  return (m.info.certificate || []).map((c) => new jk.models.Certificate(c));
}
const cmpLookup = (keyid, url) => new Promise((resolve) => {
  const payload = cmpPayload(keyid);
  query("POST", url, { "Content-Length": payload.length }, payload, (resp, status) => {
    if (status !== 200 || !resp) return resolve([]);
    try { resolve(cmpUnpack(resp)); } catch { resolve([]); }
  }, 5000);
});

// ["hex", …] → {hex: {name, short_name, drfo}}; що не знайшли — пропускаємо
export async function certNames(keyIds) {
  const out = {};
  for (const hex of (keyIds || []).slice(0, 20)) {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) continue;
    const keyid = Buffer.from(hex, "hex");
    for (const url of CMP_URLS) {
      const certs = await cmpLookup(keyid, url);
      const cert = certs.find((c) => c.extension?.subjectKeyIdentifier
        && Buffer.from(c.extension.subjectKeyIdentifier).toString("hex").toLowerCase() === hex.toLowerCase()) || certs[0];
      if (cert) {
        out[hex.toLowerCase()] = { name: cert.subject.commonName || "", short_name: shortName(cert.subject),
          drfo: (cert.extension.ipn || {}).DRFO || drfoFromSubject(cert.subject) };
        break;
      }
    }
  }
  return out;
}
