// Запаси → перегляд проведеного документа.
import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Modal } from "../../ui/index.js";
import { DataTable, ItemCell } from "../../ui/DataTable.jsx";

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
  if (k === "transfer") return [item,
    { key: "qty", head: t("doc.col_moved"), w: "6.5rem", end: true, render: (l) => `${l.qty} ${l.unit}` },
    { key: "from", head: t("doc.col_from_left"), w: "8rem", end: true, hide: 34, into: "item", render: (l) => `${l.before} → ${l.after}`,
      under: (l) => <span>{t("doc.col_from_left")}: {l.before} → {l.after}</span> },
    { key: "to", head: t("doc.col_to_left"), w: "8rem", end: true, hide: 40, into: "item", render: (l) => (l.to_before != null ? `${l.to_before} → ${l.to_after}` : "—"),
      under: (l) => l.to_before != null && <span>{t("doc.col_to_left")}: {l.to_before} → {l.to_after}</span> },
    ...sum];
  if (k === "writeoff") return [item,
    { key: "qty", head: t("doc.col_off"), w: "6.5rem", end: true, render: (l) => <span className="is-minus font-medium">−{l.qty} {l.unit}</span> }, after, ...sum];
  return [item,
    { key: "book", head: t("doc.col_book"), w: "6.5rem", end: true, hide: 34, into: "item", render: (l) => `${l.before} ${l.unit}`, under: (l) => <span>{t("doc.col_book")}: {l.before} {l.unit}</span> },
    { key: "fact", head: t("doc.col_fact"), w: "6.5rem", end: true, render: (l) => `${l.after} ${l.unit}` },
    { key: "diff", head: t("doc.col_diff"), w: "6.5rem", end: true, render: (l) => <span className={`font-medium${l.diff_sign < 0 ? " is-minus" : l.diff_sign > 0 ? " is-plus" : ""}`}>{l.diff}</span> },
    ...sum];
}

// ---------- Перегляд проведеного документа ----------
export function DocView({ id, storeId, onClose }) {
  const { toast } = useApp();
  const [doc, setDoc] = useState(null);
  useEffect(() => {
    if (!id) return;
    setDoc(null);
    api.get(`/api/stores/${storeId}/stock/${id}`).then((d) => { if (d.ok) setDoc(d.doc); else { toast(d.error, "error"); onClose(); } });
  }, [id, storeId]); // eslint-disable-line
  const k = doc?.kind;
  const meta = doc ? [
    ["schedule", t("doc.col_date"), doc.time], ["person", t("doc.col_author"), doc.author || "—"], [doc.is_store ? "storefront" : "warehouse", t("doc.place_" + k), doc.warehouse ? `${doc.warehouse} · ${t(doc.is_store ? "doc.place_store" : "doc.place_wh")}` : "—"],
    ...(k === "transfer" ? [[doc.to_is_store ? "storefront" : "warehouse", t("doc.place_to"), doc.to_warehouse ? `${doc.to_warehouse} · ${t(doc.to_is_store ? "doc.place_store" : "doc.place_wh")}` : "—"]] : []),
    ...(k === "income" ? [["handshake", t("doc.supplier"), doc.supplier || "—"]] : []),
    ...(doc.comment ? [["notes", t(k === "writeoff" ? "doc.reason" : "doc.comment"), doc.comment]] : []),
  ] : [];
  const pos = new Map((doc?.lines || []).map((l, i) => [l, i]));      // № рядка — ключ рядка таблиці
  return (
    <Modal open={!!id} onClose={onClose} id="doc-view-modal" className="modal--doc"
      title={doc ? t("doc.view_title_" + k, { n: doc.number }) : t("doc.view")}
      footer={doc && doc.see_cost ? <span className="doc-total">{t("doc.positions", { n: doc.lines.length })}
        <b className={doc.total_sign < 0 ? "is-minus" : doc.total_sign > 0 && k !== "income" && k !== "transfer" ? "is-plus" : ""}>{doc.total}</b></span> : null}>
      {doc && (
        <div className="modal__body">
          <dl className="doc-meta">
            {meta.map(([ic, label, v]) => <div key={label}><dt><span className="ms">{ic}</span>{label}</dt><dd>{v}</dd></div>)}
          </dl>
          <DataTable flat label={t("doc.items")} rows={doc.lines} rowKey={(l) => pos.get(l)} columns={viewColumns(k, doc.see_cost)} />
          <p className="doc-immutable"><span className="ms">lock</span>{t("doc.immutable")}</p>
        </div>
      )}
    </Modal>
  );
}
