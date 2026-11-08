// «Запаси»: три вкладки — прихід, списання, інвентаризація. У кожній — журнал документів (перегляд кожного у вікні)
// і кнопка нового документа: пошук товару як на сторінці товарів (сканер теж), рядки, «Провести».
// У приході незнайдений товар можна одразу створити.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { Segmented } from "../../ui/index.js";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { useReconnect } from "../../lib/net.js";
import { DocEditor, readDraft, dropDraft } from "./DocEditor.jsx";
import { DocView } from "./DocView.jsx";

const KINDS = [["income", "add_box"], ["writeoff", "indeterminate_check_box"], ["inventory", "fact_check"]];

export default function Stock() {
  const { ctx, storeId } = useStore();
  const { toast, confirm, closeConfirm } = useApp();
  const [params, setParams] = useSearchParams();
  const kind = KINDS.some(([k]) => k === params.get("tab")) ? params.get("tab") : "income";
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(false);
  const [view, setView] = useState(null);           // id документа
  // незавершений документ цього виду (на цьому пристрої) — панель над журналом; відкриваємо редактор саме з ним
  const [draft, setDraft] = useState(null);
  useEffect(() => { if (!editor) setDraft(readDraft(storeId, kind)); }, [storeId, kind, editor]);
  const dropIt = () => confirm({ title: t("doc.draft_drop"), text: t("doc.draft_drop_confirm"), okLabel: t("doc.draft_drop"), icon: "delete",
    onOk: () => { closeConfirm(); dropDraft(storeId, kind); setDraft(null); } });
  useTitle(t("doc.title"), ctx.store.name);

  const load = async () => {
    const d = await api.get(api.url(`/api/stores/${storeId}/stock`, { kind }));
    if (d.ok) setData(d); else toast(d.error, "error");
  };
  useEffect(() => { setData((d) => (d && d.kind === kind ? d : null)); load(); }, [storeId, kind]); // eslint-disable-line
  useReconnect(load);
  const icon = KINDS.find(([k]) => k === kind)[1];
  const manyWh = (data?.warehouses.length || 0) > 1;
  return (
    <>
      <Toolbar>
        <div className="page-toolbar">
          {data?.can[kind] && (
            <button type="button" className="btn btn--primary" data-doc-new onClick={() => setEditor(true)}>
              <span className="ms">{icon}</span>{t("doc.new_" + kind)}</button>
          )}
          <Segmented name="stock-tab" value={kind} onChange={(v) => setParams(v === "income" ? {} : { tab: v })} ariaLabel={t("doc.title")}
            options={KINDS.map(([k, ic]) => ({ value: k, icon: ic, label: t("doc.tab_" + k) }))} />
        </div>
      </Toolbar>
      <div className="page-scroll">
        <h1 className="sr-only">{t("doc.title")}</h1>
        {draft && !editor && data?.can[kind] && (
          <div className="doc-draft" data-doc-draft>
            <span className="tile"><span className="ms">edit_note</span></span>
            <span className="doc-draft__text"><b>{t("doc.draft_" + kind)}</b>
              <i>{t("doc.draft_meta", { n: draft.rows.length, time: new Date(draft.at).toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" }) })}</i></span>
            <span className="doc-draft__acts">
              <button type="button" className="btn btn--ghost" onClick={dropIt}><span className="ms">delete</span>{t("doc.draft_drop")}</button>
              <button type="button" className="btn btn--primary" onClick={() => setEditor(true)}><span className="ms">play_arrow</span>{t("doc.draft_continue")}</button>
            </span>
          </div>
        )}
        {data && (
          <DataTable label={t("doc.title")} rows={data.docs} empty={{ icon, text: t("doc.empty_" + kind) }} columns={[
            { key: "num", head: t("doc.col_number"), w: "4.5rem", render: (d) => <span className="dt-strong">{d.number}</span> },
            // телефон: дата — рядочком під постачальником, щоб його назва не стискалась до нуля
            { key: "date", head: t("doc.col_date"), w: "7.5rem", hide: 32, into: "who", under: (d) => <span className="nums">{d.date} {d.clock}</span>,
              render: (d) => <><span className="nums">{d.date}</span><span className="dt-sub nums">{d.clock}</span></> },
            ...(manyWh ? [{ key: "place", head: t("doc.place_" + kind), w: "minmax(0, 1fr)", hide: 52, into: "who",
              render: (d) => <><span className="dt-name">{d.warehouse}</span><span className="dt-sub">{t(d.is_store ? "doc.place_store" : "doc.place_wh")}</span></>,
              under: (d) => <span>{d.warehouse}</span> }] : []),
            { key: "who", head: t(kind === "income" ? "doc.col_supplier" : kind === "writeoff" ? "doc.col_reason" : "doc.col_comment"), w: "minmax(0, 1.3fr)", render: (d) => {
              const main = kind === "income" ? d.supplier : d.comment;
              return <><span className={main ? "dt-name" : "fg-muted"}>{main || "—"}</span>{kind === "income" && d.comment && <span className="dt-sub">{d.comment}</span>}</>;
            } },
            { key: "author", head: t("doc.col_author"), w: "minmax(0, 1fr)", hide: 44, into: "who", render: (d) => d.author || "—" },
            { key: "pos", head: t("doc.col_positions"), w: "6rem", end: true, hide: 36, render: (d) => d.positions },
            ...(data.see_cost ? [{ key: "sum", head: t("doc.col_sum"), w: "8rem", end: true,
              render: (d) => <span className={`dt-strong${d.total_sign < 0 ? " is-minus" : d.total_sign > 0 && kind !== "income" ? " is-plus" : ""}`}>{d.total}</span> }] : []),
            actColumn(1, (d) => (
              <div className="act-btns"><button type="button" className="icon-btn" data-doc-view title={t("doc.view")} aria-label={t("doc.view")} onClick={() => setView(d.id)}>
                <span className="ms">visibility</span></button></div>
            ), { sr: t("doc.view") }),
          ]} />
        )}
      </div>
      {data && <DocEditor open={editor} kind={kind} data={data} ctx={ctx} storeId={storeId} draft={draft} onClose={() => setEditor(false)}
        onSaved={(d) => { toast(d.message, "success"); setEditor(false); load(); }} />}
      <DocView id={view} storeId={storeId} onClose={() => setView(null)} />
    </>
  );
}
