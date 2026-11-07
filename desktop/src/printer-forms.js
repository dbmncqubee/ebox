// Формат паперу й орієнтація в драйвері — для будь-якого принтера Windows.
// Chromium не передає драйверу свій формат: драйвер друкує на своєму форматі за замовчуванням (напр. «80 x 297 мм» →
// чек різався на шматки, етикетка — не того розміру й не в тому напрямку). Тому перед друком читаємо можливості
// саме цього принтера (Print Schema: PrintCapabilities — формати й розміри, власний розмір, орієнтації, область друку)
// і ставимо для цього користувача (без прав адміністратора) формат під документ. Назви форматів і моделі принтерів
// не важливі: усе — з розмірів у мікронах. Немає потрібного в драйвері — квиток не чіпаємо, друк іде як є.
import { runPs, q } from "./printer-drivers.js";

const PSF = "http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework";
const PSK = "http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords";
const ROLL = 1000000;   // формат від 1 м завдовжки — рулон (стрічка чека)

// --- мінімальний розбір XML (простори імен — за URI, префікси в різних драйверів різні)
const unesc = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => (
  { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))));
export function parseXml(s) {
  const root = { children: [], ns: {} };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!(?:[^>"']|"[^"]*"|'[^']*')*>|<\/[^>]*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(String(s || "")))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text = (top.text || "") + m[1];
    else if (m[2]) {
      const attrs = {}, ns = { ...top.ns };
      for (const a of m[3].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        const v = unesc(a[2] ?? a[3]);
        attrs[a[1]] = v;
        if (a[1] === "xmlns") ns[""] = v; else if (a[1].startsWith("xmlns:")) ns[a[1].slice(6)] = v;
      }
      const [p, l] = m[2].includes(":") ? m[2].split(":") : ["", m[2]];
      const el = { local: l, uri: ns[p] || "", attrs, ns, children: [], text: "" };
      top.children.push(el);
      if (!m[4]) stack.push(el);
    } else if (m[0].startsWith("</")) { if (stack.length > 1) stack.pop(); }
    else if (m[5] != null) top.text = (top.text || "") + unesc(m[5]);
  }
  return root.children[0] || null;
}
// значення атрибута-QName («psk:Portrait») → { uri, local, raw }
const qn = (el, v) => { const s = String(v || ""); const [p, l] = s.includes(":") ? s.split(":") : ["", s]; return { uri: el.ns[p] || "", local: l, raw: s }; };
const keyOf = (n) => `${n.uri}|${n.local}`;
const kids = (el, local) => (el?.children || []).filter((c) => c.uri === PSF && c.local === local);
const named = (el, local, kw) => kids(el, local).find((c) => { const n = qn(c, c.attrs.name); return n.uri === PSK && n.local === kw; });
const deep = (el, local, kw) => {
  if (!el) return null;
  for (const c of el.children) {
    if (c.uri === PSF && c.local === local) { const n = qn(c, c.attrs.name); if (n.uri === PSK && n.local === kw) return c; }
    const r = deep(c, local, kw);
    if (r) return r;
  }
  return null;
};
const val = (el) => { const v = kids(el, "Value")[0]; return v ? v.text.trim() : ""; };
const num = (el) => { const n = Number(val(el)); return Number.isFinite(n) ? n : 0; };
const sizeOf = (o, kw) => num(named(o, "ScoredProperty", kw) || named(o, "Property", kw));

// Модель принтера з PrintCapabilities (+ поточний квиток користувача)
export function capsModel(capsXml, ticketXml) {
  const caps = parseXml(capsXml);
  const media = deep(caps, "Feature", "PageMediaSize");
  const opts = kids(media, "Option").map((o) => {
    const n = qn(o, o.attrs.name);
    return { name: n.raw, uri: n.uri, local: n.local, key: keyOf(n), w: sizeOf(o, "MediaSizeWidth"), h: sizeOf(o, "MediaSizeHeight"),
      label: val(named(o, "Property", "DisplayName")), custom: n.uri === PSK && n.local === "CustomMediaSize" };
  });
  const par = (kw) => {
    const d = deep(caps, "ParameterDef", kw);
    // MinValue / MaxValue — у просторі psf (за схемою) або psk (деякі драйвери)
    const lim = (n) => num(kids(d, "Property").find((c) => { const k = qn(c, c.attrs.name); return k.local === n && (k.uri === PSF || k.uri === PSK); }));
    return d ? { min: lim("MinValue"), max: lim("MaxValue") } : null;
  };
  const cw = par("PageMediaSizeMediaSizeWidth"), ch = par("PageMediaSizeMediaSizeHeight");
  const custom = cw && ch && opts.some((o) => o.custom) ? { wMin: cw.min, wMax: cw.max || Infinity, hMin: ch.min, hMax: ch.max || Infinity } : null;
  const orients = kids(deep(caps, "Feature", "PageOrientation"), "Option").map((o) => { const n = qn(o, o.attrs.name); return { name: n.raw, uri: n.uri, local: n.local, key: keyOf(n) }; });
  const imageable = imageableWidth(caps);
  let cur = null;
  const t = parseXml(ticketXml);
  const tm = kids(deep(t, "Feature", "PageMediaSize"), "Option")[0];
  if (tm) {
    const to = kids(deep(t, "Feature", "PageOrientation"), "Option")[0];
    cur = { key: keyOf(qn(tm, tm.attrs.name)), w: sizeOf(tm, "MediaSizeWidth"), h: sizeOf(tm, "MediaSizeHeight"), orient: to ? keyOf(qn(to, to.attrs.name)) : "" };
  }
  return { opts, custom, orients, imageable, cur };
}
// ширина області друку (мкм) з PrintCapabilities для поточного квитка; 0 — драйвер не каже
export function imageableWidth(caps) {
  const root = typeof caps === "string" ? parseXml(caps) : caps;
  const p = deep(root, "Property", "PageImageableSize");
  if (!p) return 0;
  const area = named(p, "Property", "ImageableArea");
  return num(named(area, "Property", "ExtentWidth")) || num(named(p, "Property", "ImageableSizeWidth"));
}

// Папір і ширина друку (мм). Основне — розмір формату (мкм); назва — лише підказка, якщо в ній є ширина паперу:
// «80(72.1) x 3276 mm», «80mm Roll», «Roll Paper 3.15in» (формат часто задано шириною друку, а не паперу)
const mm = (um) => Math.round(um / 100) / 10;
export function formWidths(o) {
  const w = mm(o.w), lb = String(o.label || "");
  const d = (s) => Number(String(s).replace(",", "."));
  const p = /^\s*(\d+(?:[.,]\d+)?)\s*\(\s*(\d+(?:[.,]\d+)?)\s*\)/.exec(lb);
  if (p && Math.abs(d(p[2]) - w) <= 1.5) return { paper: d(p[1]), printable: d(p[2]) };
  const near = (paper) => paper >= w - 0.6 && paper <= w + 14;   // папір ширший за смугу друку на поля, не більше
  // «80 mm», «3.15in», «80 x 3276 mm» (одиниця — після другого числа)
  for (const m of lb.matchAll(/(\d+(?:[.,]\d+)?)(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?\s*(mm|мм|in\b|inch|")/gi)) {
    const v = d(m[1]) * (/^(in|inch|")/i.test(m[2]) ? 25.4 : 1);
    if (near(v)) return { paper: Math.round(v * 10) / 10, printable: w };
  }
  return { paper: w, printable: w };
}

// Орієнтація: стандартна назва (psk:Portrait), а якщо драйвер називає по-своєму (Seagull: «psk:Книжная») —
// за стандартним порядком варіантів (книжна, альбомна, книжна зворотна, альбомна зворотна). Немає функції — null.
const ORIENTS = ["Portrait", "Landscape", "ReversePortrait", "ReverseLandscape"];
export function orientName(orients = [], key) {
  const list = [].concat(orients || []).filter(Boolean).map((o) => (typeof o === "string" ? { name: o, uri: PSK, local: o.split(":").pop(), key: `${PSK}|${o.split(":").pop()}` } : o));
  const std = list.find((o) => o.uri === PSK && o.local === key);
  if (std) return std;
  if (list.length >= 2 && !list.some((o) => o.uri === PSK && ORIENTS.includes(o.local))) return list[ORIENTS.indexOf(key)] || null;
  return null;
}

// Вибір формату драйвера. size: { width, height? } мм (без height — чек на рулоні). Сторінка вже повернута як треба
// (напрямок етикетки — у самій сторінці), тож драйверу — книжна; альбомна — лише коли формат є тільки повернутий (H×W).
// → { key, name, uri, local, w, h (мкм), custom?, keep, printable (мм), landscape, orient } або null (не чіпати)
export function pickForm(model, size) {
  const { opts = [], cur, custom, orients } = model || {};
  const W = Number(size?.width) || 0, H = Number(size?.height) || 0;
  if (!W) return null;
  const fixed = opts.filter((o) => !o.custom && o.w > 0 && o.h > 0);
  const done = (f, landscape = false) => {
    const orient = orientName(orients, landscape ? "Landscape" : "Portrait");
    const sameMedia = !!cur && cur.key === f.key && (f.custom ? Math.abs(cur.w - f.w) < 600 && Math.abs(cur.h - f.h) < 600 : true);
    return { ...f, landscape, orient, keep: sameMedia && (!orient || cur.orient === orient.key) };
  };
  const customOpt = opts.find((o) => o.custom);
  const fits = (w, h) => custom && w >= custom.wMin && w <= custom.wMax && h >= custom.hMin && h <= custom.hMax;
  const asCustom = (w, h) => ({ ...customOpt, w, h, custom: true });
  const near = (o, w, h) => Math.abs(o.w - w * 1000) <= 600 && Math.abs(o.h - h * 1000) <= 600;
  if (!H) {   // чек: рулон тієї ж ширини паперу; немає — власний розмір; немає й того — найширший рулон
    const rolls = fixed.filter((o) => o.h >= ROLL).map((o) => ({ ...o, ...formWidths(o) }));
    const byPaper = rolls.filter((o) => Math.abs(o.paper - W) <= 1.5);
    let pick = byPaper.find((o) => cur && o.key === cur.key)
      || byPaper.sort((a, b) => a.printable - b.printable)[0]   // ширина друку — найменша (менше ризику обрізати)
      || rolls.filter((o) => o.printable >= W - 1).sort((a, b) => a.printable - b.printable)[0]   // чек вміщується в смугу друку
      || rolls.filter((o) => o.paper >= W - 1).sort((a, b) => a.paper - b.paper || a.printable - b.printable)[0];
    if (!pick && custom) {
      const cw = Math.min(custom.wMax, Math.max(custom.wMin, W * 1000));
      // довжина — по вмісту (Chromium передає її в кожному завданні), тут — лише «рулон»: 1 м або скільки дозволяє драйвер
      const chh = Math.min(custom.hMax, Math.max(custom.hMin, ROLL));
      if (customOpt) return done({ ...asCustom(cw, chh), printable: mm(cw) });
    }
    pick = pick || rolls.sort((a, b) => b.printable - a.printable)[0];
    return pick ? done({ ...pick, printable: pick.printable }) : null;
  }
  // етикетка: точний формат W×H → власний розмір драйвера → «USER» (розмір іде в завданні) → формат H×W альбомною
  const exact = fixed.find((o) => near(o, W, H));
  if (exact) return done({ ...exact, printable: mm(exact.w) });
  if (customOpt && fits(W * 1000, H * 1000)) return done({ ...asCustom(W * 1000, H * 1000), printable: W });
  const user = fixed.find((o) => /^(Stock)?USER$/i.test(o.local) || /^(USER|User defined|Custom)\b/i.test(o.label || ""));
  if (user) return done({ ...user, printable: W });
  const rotated = fixed.find((o) => near(o, H, W));
  if (rotated) return done({ ...rotated, printable: mm(rotated.w) }, true);
  return null;
}

// Квиток-дельта для драйвера (PageMediaSize + PageOrientation). Префікси — свої, простори імен — як у драйвера.
export function ticketDelta(f) {
  const ns = new Map([[PSF, "psf"], [PSK, "psk"]]);
  const pre = (uri) => { if (!ns.has(uri)) ns.set(uri, `n${ns.size}`); return ns.get(uri); };
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  const I = (v) => `<psf:Value xsi:type="xsd:integer">${Math.round(v)}</psf:Value>`;
  let body;
  if (f.custom) {
    body = `<psf:Feature name="psk:PageMediaSize"><psf:Option name="psk:CustomMediaSize"><psf:ScoredProperty name="psk:MediaSizeWidth"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeWidth"/></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeHeight"/></psf:ScoredProperty></psf:Option></psf:Feature>`
      + `<psf:ParameterInit name="psk:PageMediaSizeMediaSizeWidth">${I(f.w)}</psf:ParameterInit><psf:ParameterInit name="psk:PageMediaSizeMediaSizeHeight">${I(f.h)}</psf:ParameterInit>`;
  } else {
    body = `<psf:Feature name="psk:PageMediaSize"><psf:Option name="${pre(f.uri)}:${esc(f.local)}"><psf:ScoredProperty name="psk:MediaSizeWidth">${I(f.w)}</psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight">${I(f.h)}</psf:ScoredProperty></psf:Option></psf:Feature>`;
  }
  if (f.orient) body += `<psf:Feature name="psk:PageOrientation"><psf:Option name="${pre(f.orient.uri)}:${esc(f.orient.local)}"/></psf:Feature>`;
  const xmlns = [...ns].map(([uri, p]) => ` xmlns:${p}="${esc(uri)}"`).join("");
  return `<psf:PrintTicket${xmlns} xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1">${body}</psf:PrintTicket>`;
}

// --- PowerShell: прочитати можливості й квиток / записати дельту (System.Printing, без прав адміністратора)
const PS_HEAD = (name) => `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Printing, ReachFramework
$q = (New-Object System.Printing.LocalPrintServer).GetPrintQueue(${q(name)})
function X($s) { $r = New-Object System.IO.StreamReader($s, [Text.Encoding]::UTF8); $r.ReadToEnd() }
`;
const READ_PS = (name) => PS_HEAD(name) + `
@{ caps = (X $q.GetPrintCapabilitiesAsXml()); ticket = (X $q.UserPrintTicket.GetXmlStream()) } | ConvertTo-Json -Compress
`;
const WRITE_PS = (name, delta) => PS_HEAD(name) + `
$d = [Convert]::FromBase64String('${Buffer.from(delta, "utf8").toString("base64")}')
$r = $q.MergeAndValidatePrintTicket($q.UserPrintTicket, (New-Object System.Printing.PrintTicket((New-Object System.IO.MemoryStream(,$d)))))
$q.UserPrintTicket = $r.ValidatedPrintTicket
$q.Commit(); $q.Refresh()
@{ caps = (X $q.GetPrintCapabilitiesAsXml($q.UserPrintTicket)); ticket = (X $q.UserPrintTicket.GetXmlStream()) } | ConvertTo-Json -Compress
`;

const formDone = new Map();   // принтер → { key, form } — що вже поставлено за цей запуск
// Ставить драйверу формат під документ. → { printable (мм), landscape, w, h } або null. Ніколи не кидає й не блокує друк.
export async function ensureForm(printer, size, log) {
  if (process.platform !== "win32" || !printer || !(Number(size?.width) > 0)) return null;
  const key = `${size.width}x${size.height || "roll"}`;
  const done = formDone.get(printer);
  if (done?.key === key) return done.form;
  let form = null;
  try {
    const now = JSON.parse((await runPs(READ_PS(printer), 12000)) || "{}");
    const model = capsModel(now.caps, now.ticket);
    const f = pickForm(model, size);
    if (f) {
      let imageable = model.imageable;
      if (!f.keep) {
        const after = JSON.parse((await runPs(WRITE_PS(printer, ticketDelta(f)), 12000)) || "{}");
        const m2 = capsModel(after.caps, after.ticket);
        imageable = m2.imageable;
        log?.info?.("друк: формат", printer, key, "→", f.custom ? "custom" : f.local, f.orient?.local || "", m2.cur ? `${mm(m2.cur.w)}x${mm(m2.cur.h)}` : "");
      }
      // область друку вужча за формат (поля драйвера) — верстаємо по ній
      const printable = imageable > 0 && imageable < f.w - 300 ? Math.min(f.printable, mm(imageable)) : f.printable;
      form = { printable, landscape: f.landscape, w: f.w, h: f.h };
    }
    formDone.set(printer, { key, form });
  } catch (e) {
    log?.warn?.("друк: формат паперу", printer, e.message);   // наступного разу спробуємо знову
  }
  return form;
}
