// Запаси → перегляд документа. Переміщення — ще й дії тієї сторони, що зараз має діяти: відправити за запитом
// (скільки є) чи відхилити, прийняти (скільки прийшло; менше — нестача), скасувати.
import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { num } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { Modal, TextField } from "../../ui/index.js";
import { DataTable, ItemCell } from "../../ui/DataTable.jsx";

// стан переміщення → мітка (той самий колір, що й у журналі)
export const TRANSFER_TONE = { requested: "chip--blue", transit: "chip--amber", received: "chip--green", short: "chip--red", rejected: "chip--red", canceled: "chip" };
export const transferState = (d) => (d.status === "received" && d.short ? "short" : d.status);
export const TransferChip = ({ d }) => { const st = transferState(d); return <span className={`chip ${TRANSFER_TONE[st] || ""}`}>{t("doc.st_" + st)}</span>; };

// Рядки проведеного документа: товар, скільки (прийшло / списано / облік і факт), ціни, залишок після, сума
function viewColumns(k, seeCost) {
  const item = { key: "item", head: t("doc.col_item"), w: "minmax(0, 1fr)", render: (l) => <ItemCell name={l.name} sub={l.sku} /> };
  const after = { key: "after", head: t("doc.col_stock_after"), w: "8rem", end: true, hide: 30, into: "item", render: (l) => `${l.before} → ${l.after}`,
    under: (l) => <span>{t("doc.col_stock_after")}: {l.before} → {l.after}</span> };
  const sum = seeCost ? [{ key: "sum", head: t("doc.col_sum"), w: "8rem", end: true, render: (l) => <span className="dt-strong">{l.sum ?? "—"}</span> }] : [];
  if (k === "income") return [item,
    { key: "qty", head: t("doc.col_got"), w: "6.5rem", end: true, render: (l) => `+${l.qty} ${l.unit}` },
    { key: "buy", head: t("doc.col_buy"), w: "7.5rem", end: true, hide: 40, into: "item", render: (l) => l.buy || "—", under: (l) => l.buy && <span>{t("doc.col_buy")}: {l.buy}</span> },
    { key: "sale", head: t("doc.col_sale"), w: "7.5rem", end: true, hide: 46, into: "item", render: (l) => l.sale || "—", under: (l) => l.sale && <span>{t("doc.col_sale")}: {l.sale}</span> },
    after, ...sum];
  if (k === "writeoff") return [item,
    { key: "qty", head: t("doc.col_off"), w: "6.5rem", end: true, render: (l) => <span className="is-minus font-medium">−{l.qty} {l.unit}</span> }, after, ...sum];
  return [item,
    { key: "book", head: t("doc.col_book"), w: "6.5rem", end: true, hide: 34, into: "item", render: (l) => `${l.before} ${l.unit}`, under: (l) => <span>{t("doc.col_book")}: {l.before} {l.unit}</span> },
    { key: "fact", head: t("doc.col_fact"), w: "6.5rem", end: true, render: (l) => `${l.after} ${l.unit}` },
    { key: "diff", head: t("doc.col_diff"), w: "6.5rem", end: true, render: (l) => <span className={`font-medium${l.diff_sign < 0 ? " is-minus" : l.diff_sign > 0 ? " is-plus" : ""}`}>{l.diff}</span> },
    ...sum];
}

// Поле кількості в рядку (відправити / прийнято): − число +
function QtyInput({ l, value, max, onChange }) {
  const v = num(value);
  const step = (d) => onChange(String(Math.max(0, max != null ? Math.min(max, v + d) : v + d)));
  return (
    <div className="qty-stepper doc-qty">
      <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} disabled={v <= 0} onClick={() => step(-1)}><span className="ms">remove</span></button>
      <input className="qty-stepper__input" type="number" min="0" step={l.whole ? "1" : "any"} inputMode="decimal" value={value} aria-label={l.name}
        onChange={(e) => onChange(e.target.value)} />
      <span className="qty-stepper__unit">{l.unit}</span>
      <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")} disabled={max != null && v >= max} onClick={() => step(1)}><span className="ms">add</span></button>
    </div>
  );
}

// ---------- Перегляд документа ----------
export function DocView({ id, storeId, onClose, onChanged }) {
  const { toast } = useApp();
  const [doc, setDoc] = useState(null);
  const [qty, setQty] = useState({});            // рядок → кількість (відправити / прийнято)
  const [ask, setAsk] = useState(null);          // "reject" | "cancel" — вікно чекає на причину
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return;
    setDoc(null); setAsk(null); setReason("");
    api.get(`/api/stores/${storeId}/stock/${id}`).then((d) => {
      if (!d.ok) { toast(d.error, "error"); onClose(); return; }
      setDoc(d.doc);
      // відправити — скільки просять (але не більше, ніж є); прийняти — скільки відправили
      const a = d.doc.acts || {};
      setQty(Object.fromEntries(d.doc.lines.map((l) => [l.id, String(a.send ? Math.min(l.req_raw ?? l.qty_raw, Math.max(0, l.have ?? 0)) : l.qty_raw)])));
    });
  }, [id, storeId]); // eslint-disable-line
  const k = doc?.kind;
  const tr = k === "transfer";
  const req = tr && doc.lines.some((l) => l.req !== null);        // переміщення за запитом
  const st = tr ? doc.status : "";
  const acts = doc?.acts || {};
  const place = (name, isStore) => (name ? `${name} · ${t(isStore ? "doc.place_store" : "doc.place_wh")}` : "—");
  const closedBy = { received: "doc.m_received", rejected: "doc.m_rejected", canceled: "doc.m_canceled" }[st];
  const meta = !doc ? [] : tr ? [
    ["flag", t("doc.m_status"), <TransferChip key="st" d={{ status: st, short: doc.lines.some((l) => l.short) }} />],
    [doc.is_store ? "storefront" : "warehouse", t("doc.place_from"), place(doc.warehouse, doc.is_store)],
    [doc.to_is_store ? "storefront" : "warehouse", t("doc.place_to"), place(doc.to_warehouse, doc.to_is_store)],
    ["schedule", t("doc.m_created"), `${doc.time} · ${doc.author || "—"}`],
    ...(doc.sent ? [["local_shipping", t("doc.m_sent"), `${doc.sent.time} · ${doc.sent.by || "—"}`]] : []),
    ...(closedBy && doc.received ? [[st === "received" ? "inventory" : "block", t(closedBy), `${doc.received.time} · ${doc.received.by || "—"}`]] : []),
    ...(doc.reply ? [["chat", t("doc.m_reply"), doc.reply]] : []),
    ...(doc.comment ? [["notes", t("doc.comment"), doc.comment]] : []),
  ] : [
    ["schedule", t("doc.col_date"), doc.time], ["person", t("doc.col_author"), doc.author || "—"], [doc.is_store ? "storefront" : "warehouse", t("doc.place_" + k), place(doc.warehouse, doc.is_store)],
    ...(k === "income" ? [["handshake", t("doc.supplier"), doc.supplier || "—"]] : []),
    ...(doc.comment ? [["notes", t(k === "writeoff" ? "doc.reason" : "doc.comment"), doc.comment]] : []),
  ];
  // переміщення: колонки — за станом і тим, що зараз робить людина
  const lineQty = (l) => `${l.qty} ${l.unit}`;
  const trColumns = () => {
    const item = { key: "item", head: t("doc.col_item"), w: "minmax(0, 1fr)", render: (l) => <ItemCell name={l.name} sub={l.sku} /> };
    const input = (max) => (l) => <QtyInput l={l} value={qty[l.id] ?? ""} max={max ? max(l) : null} onChange={(v) => setQty((q) => ({ ...q, [l.id]: v }))} />;
    if (st === "requested") return [item,
      { key: "req", head: t("doc.col_req"), w: "7rem", end: true, render: (l) => `${l.req ?? l.qty} ${l.unit}` },
      ...(acts.send ? [{ key: "have", head: t("doc.col_have"), w: "7rem", end: true, hide: 34, into: "item", render: (l) => <span className={l.have < (l.req_raw ?? 0) ? "is-minus" : ""}>{l.have} {l.unit}</span>,
        under: (l) => <span>{t("doc.col_have")}: {l.have} {l.unit}</span> },
      { key: "send", head: t("doc.col_send"), w: "11rem", render: input((l) => Math.max(0, l.have ?? 0)) }] : [])];
    const sent = { key: "sent", head: t("doc.col_sent"), w: "7rem", end: true, render: (l) => (req && l.req && l.req !== l.qty ? <><span>{lineQty(l)}</span><span className="dt-sub">{t("doc.col_req")}: {l.req}</span></> : lineQty(l)) };
    if (st === "transit") return [item, sent, ...(acts.receive ? [{ key: "got", head: t("doc.col_got_tr"), w: "11rem", render: input((l) => l.qty_raw) }] : [])];
    if (st === "received") return [item, sent,
      { key: "got", head: t("doc.col_got_tr"), w: "7rem", end: true, render: (l) => (l.got !== null ? `${l.got} ${l.unit}` : lineQty(l)) },
      { key: "short", head: t("doc.col_short"), w: "7rem", end: true, render: (l) => (l.short ? <span className="is-minus font-medium">−{l.short} {l.unit}</span> : "—") }];
    return [item, req && st !== "canceled" ? { key: "req", head: t("doc.col_req"), w: "7rem", end: true, render: (l) => `${l.req ?? l.qty} ${l.unit}` } : sent];
  };
  const pos = new Map((doc?.lines || []).map((l, i) => [l, i]));      // № рядка — ключ рядка таблиці
  const run = async (name, body = {}) => {
    setBusy(true);
    const r = await api.post(`/api/stores/${storeId}/stock/${id}/${name}`, body);
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(r.message, "success");
    onChanged?.();
    onClose();
  };
  const lines = () => doc.lines.map((l) => ({ id: l.id, qty: qty[l.id] ?? "" }));
  const hint = tr && (acts.send ? t("doc.hint_send") : acts.receive ? t("doc.hint_receive") : st === "requested" ? t("doc.hint_requested") : st === "transit" ? t("doc.hint_transit") : null);
  const footer = !doc ? null : ask ? (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => setAsk(null)}>{t("doc.act_back")}</button>
      <button type="button" className="btn btn--danger" disabled={busy} onClick={() => run(ask, { reason })}>
        <span className="ms">{ask === "reject" ? "block" : "undo"}</span>{t(ask === "reject" ? "doc.act_reject" : "doc.act_cancel")}</button>
    </>
  ) : tr && (acts.send || acts.receive || acts.cancel) ? (
    <>
      {acts.cancel && <button type="button" className="btn btn--ghost doc-drop" disabled={busy} onClick={() => setAsk("cancel")}><span className="ms">undo</span>{t("doc.act_cancel")}</button>}
      {acts.reject && <button type="button" className="btn" disabled={busy} onClick={() => setAsk("reject")}><span className="ms">block</span>{t("doc.act_reject")}</button>}
      {acts.send && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => run("send", { lines: lines() })}><span className="ms">local_shipping</span>{t("doc.act_send")}</button>}
      {acts.receive && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => run("receive", { lines: lines() })}><span className="ms">inventory</span>{t("doc.act_receive")}</button>}
    </>
  ) : doc.see_cost ? (
    <span className="doc-total">{t("doc.positions", { n: doc.lines.length })}
      <b className={doc.total_sign < 0 ? "is-minus" : doc.total_sign > 0 && k !== "income" && !tr ? "is-plus" : ""}>{doc.total}</b></span>
  ) : null;
  return (
    <Modal open={!!id} onClose={onClose} id="doc-view-modal" className="modal--doc"
      title={doc ? t(req ? "doc.view_title_request" : "doc.view_title_" + k, { n: doc.number }) : t("doc.view")} footer={footer}>
      {doc && (
        <div className="modal__body">
          <dl className="doc-meta">
            {meta.map(([ic, label, v]) => <div key={label}><dt><span className="ms">{ic}</span>{label}</dt><dd>{v}</dd></div>)}
          </dl>
          {ask ? (
            <TextField label={t("doc.m_reply")} value={reason} onChange={setReason} placeholder={t("doc.reason_ph")} maxLength={255} data-autofocus />
          ) : (
            <>
              {hint && <p className="note note--sm"><span className="ms">info</span><span>{hint}</span></p>}
              <DataTable flat label={t("doc.items")} rows={doc.lines} rowKey={(l) => pos.get(l)} columns={tr ? trColumns() : viewColumns(k, doc.see_cost)} />
              {(!tr || ["received", "rejected", "canceled"].includes(st)) && <p className="doc-immutable"><span className="ms">lock</span>{t("doc.immutable")}</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
