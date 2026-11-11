// «Запаси»: вкладки — прихід, переміщення між складами, списання, інвентаризація. Угорі — «Новий …» і пошук по центру
// (як на сторінці товарів), під ними — вкладки. У кожній — журнал документів (перегляд кожного у вікні)
// і кнопка нового документа: пошук товару як на сторінці товарів (сканер теж), рядки, «Провести».
// У приході незнайдений товар можна одразу створити.
// Незавершені документи — спільні: над журналом панель кожного (хто почав, хто працює, що й скільки вже додано),
// оновлюється наживо («довгий» запит /stock/drafts-changes, як на сторінці замовлень). Продовжити може будь-хто з правом.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { qty as fmtQty } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar, useStore } from "../../app/StoreLayout.jsx";
import { SearchInput, Segmented } from "../../ui/index.js";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { useReconnect } from "../../lib/net.js";
import { DocEditor, readDraft, dropDraft } from "./DocEditor.jsx";
import { DocView, TransferChip, transferState } from "./DocView.jsx";
import { reloadStoreCtx } from "../../app/StoreLayout.jsx";
import { PhoneDoc } from "./PhoneDoc.jsx";
import { usePhone } from "../../lib/phone.js";
import { newUid, deviceId } from "./useDraft.js";

const KINDS = [["income", "add_box"], ["transfer", "swap_horiz"], ["writeoff", "indeterminate_check_box"], ["inventory", "fact_check"]];
const PREVIEW = 3;

export default function Stock() {
  const { ctx, storeId, wh: whInfo } = useStore();       // whInfo — сторінка складу мережі (/warehouses/:id/stock)
  const { toast, confirm, closeConfirm } = useApp();
  const [params, setParams] = useSearchParams();
  const kind = KINDS.some(([k]) => k === params.get("tab")) ? params.get("tab") : "income";
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(null);       // uid документа у вікні
  const [view, setView] = useState(null);           // id документа
  const [drafts, setDrafts] = useState(null);       // незавершені документи цього виду (останній відомий стан)
  const [tick, setTick] = useState(0);              // зміна в незавершених документах (довгий запит)
  const [q, setQ] = useState("");                   // пошук у журналі
  const [req, setReq] = useState(false);            // новий документ переміщення — запит товару (а не «відправити»)
  const [flt, setFlt] = useState("all");            // переміщення: усі / чекають на вас
  const place = whInfo ? whInfo.name : ctx.store.name;
  useTitle(t("doc.title"), place);
  const phone = usePhone();          // телефон: документ — PhoneDoc (скан під пальцем), «Новий …» — внизу над панеллю розділів

  const load = async () => {
    const d = await api.get(api.url(`/api/stores/${storeId}/stock`, { kind, wh: whInfo?.id }));
    if (d.ok) setData(d); else toast(d.error, "error");
  };
  const loadDrafts = async () => {
    const d = await api.get(api.url(`/api/stores/${storeId}/stock/drafts`, { kind }));
    if (d.ok && d.drafts) setDrafts({ kind, list: d.drafts });   // немає зв'язку — лишається останній відомий стан
  };
  useEffect(() => { setData((d) => (d && d.kind === kind ? d : null)); load(); loadDrafts(); }, [storeId, kind]); // eslint-disable-line
  useReconnect(() => { load(); loadDrafts(); });
  useEffect(() => { if (tick) loadDrafts(); }, [tick]); // eslint-disable-line
  // інші додали товар, провели чи видалили документ — бачимо одразу; прихована вкладка не запитує
  useEffect(() => {
    const stop = new AbortController();
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      let since = "";
      while (!stop.signal.aborted) {
        if (document.hidden) { await pause(2000); continue; }
        let d;
        try { d = await api.get(api.url(`/api/stores/${storeId}/stock/drafts-changes`, { since }), { signal: stop.signal }); } catch { return; }
        if (stop.signal.aborted) return;
        if (!d.ok) { await pause(5000); continue; }
        if (since && d.version !== since) setTick((n) => n + 1);
        since = d.version;
      }
    })();
    return () => stop.abort();
  }, [storeId]);

  // чернетка старого зразка (була лише на цьому пристрої) → спільний документ, щоб її бачили й інші
  useEffect(() => {
    if (!data?.can[kind]) return;
    const old = readDraft(storeId, kind);
    if (!old) return;
    const ops = [{ uid: newUid(), type: "head", head: old.head || {} },
      ...old.rows.filter((r) => r.p?.id).map((r) => ({ uid: newUid(), type: "set", id: r.p.id, qty: r.qty,
        init: { buy: r.buy || "", buyCur: r.buyCur || "UAH", sale: r.sale || "", saleCur: r.saleCur || "UAH" } }))];
    api.post(`/api/stores/${storeId}/stock/drafts/${newUid()}/ops`, { kind, head: old.head || {}, src: deviceId(), base: 0, ops })
      .then((r) => { if (r.ok) { dropDraft(storeId, kind); loadDrafts(); } });
  }, [data, storeId, kind]); // eslint-disable-line

  const dropIt = (d) => confirm({ title: t("doc.draft_drop"), text: t("sd.drop_confirm"), okLabel: t("doc.draft_drop"), icon: "delete",
    onOk: async () => {
      closeConfirm();
      const r = await api.post(`/api/stores/${storeId}/stock/drafts/${d.uid}/drop`);
      if (!r.ok) toast(r.error, "error");
      loadDrafts();
    } });
  const icon = KINDS.find(([k]) => k === kind)[1];
  const manyWh = (data?.warehouses.length || 0) > 1;
  const transfer = kind === "transfer";
  const needTwo = transfer && !!data && (data.targets?.length || 0) < 2;   // переміщення — лише коли складів щонайменше два
  const canNew = !!data?.can[kind] && !needTwo;
  // незавершені — лише ті, що ведуться з цього місця (склади магазину чи цей склад); запит — з того місця, куди просять
  const here = new Set((data?.warehouses || []).map((w) => String(w.id)));
  const list = (drafts?.kind === kind ? drafts.list : []).filter((d) => {
    const h = d.state?.head || {};
    return !data || !h.wh || here.has(String(h.req === "1" ? h.to : h.wh));
  });
  const waiting = transfer && data ? data.docs.filter((d) => d.waits).length : 0;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const docs = !data ? [] : data.docs.filter((d) => {
    if (transfer && flt === "wait" && !d.waits) return false;
    if (!words.length) return true;
    const hay = [d.number, d.date, d.clock, d.supplier, d.comment, d.author, d.warehouse, d.to_warehouse, d.status ? t("doc.st_" + transferState(d)) : ""].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const startNew = (asRequest) => { setReq(asRequest); setEditor(newUid()); };
  return (
    <>
      <Toolbar title={t("doc.title")} sub={place}>
        {/* як панель товарів: «Новий …» ліворуч, пошук по центру; телефон — зелений «+» у шапці, пошук рядком нижче */}
        <div className="ptoolbar">
          {/* переміщення: «Відправити товар» (зі свого складу) і «Запросити товар» (на свій склад) — обидва ведуть до підтвердження іншою стороною */}
          {canNew && transfer ? (
            <button type="button" className="btn btn--primary ptoolbar__add" data-doc-new title={t("doc.btn_send")} onClick={() => startNew(false)}>
              <span className="ms">local_shipping</span>{t("doc.btn_send")}</button>
          ) : canNew ? (
            <button type="button" className="btn btn--primary ptoolbar__add" data-doc-new title={t("doc.new_" + kind)} onClick={() => startNew(false)}>
              <span className="ms">{phone ? "add" : icon}</span>{t("doc.new_" + kind)}</button>
          ) : <span />}
          <div className="ptoolbar__search">
            <SearchInput className="ptoolbar__find" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("doc.search_ph")} />
          </div>
          <div className="ptoolbar__end">
            {canNew && transfer && <button type="button" className="btn" data-doc-request title={t("doc.btn_request")} onClick={() => startNew(true)}>
              <span className="ms">move_to_inbox</span>{t("doc.btn_request")}</button>}
          </div>
        </div>
      </Toolbar>
      <div className="page-scroll">
        {/* вид документа — вкладками під панеллю, як «Товари / Послуги» */}
        <Segmented name="stock-tab" value={kind} onChange={(v) => setParams(v === "income" ? {} : { tab: v })} ariaLabel={t("doc.title")} className="pkind stock-kinds"
          options={KINDS.map(([k, ic]) => ({ value: k, icon: ic, label: t("doc.tab_" + k) }))} />
        {/* переміщення: усі чи лише ті, що чекають на вас (прийняти / відправити за запитом) */}
        {transfer && data && (
          <Segmented name="stock-flt" value={flt} onChange={setFlt} ariaLabel={t("doc.tab_transfer")} className="stock-flt"
            options={[{ value: "all", icon: "list", label: t("doc.flt_all") }, { value: "wait", icon: "notifications", label: waiting ? `${t("doc.flt_wait")} · ${waiting}` : t("doc.flt_wait") }]} />
        )}
        {data?.can[kind] && list.map((d) => <DraftPanel key={d.uid} d={d} onOpen={() => setEditor(d.uid)} onDrop={() => dropIt(d)} />)}
        {phone && data?.can[kind] && list.length > 0 && <h2 className="eyebrow">{t("sd.posted_docs")}<span className="eyebrow__count">{data.docs.length}</span></h2>}
        {data && (
          <DataTable label={t("doc.title")} rows={docs} scrollKey={`${kind}|${q}`}
            empty={{ icon, text: needTwo ? t("doc.transfer_need_two") : words.length || flt === "wait" ? t("search.nothing") : t("doc.empty_" + kind) }}
            rowProps={(d) => (transfer && d.waits ? { className: "is-waiting" } : {})} columns={[
            { key: "num", head: t("doc.col_number"), w: "4.5rem", render: (d) => <span className="dt-strong">{d.number}</span> },
            // телефон: дата — рядочком під постачальником, щоб його назва не стискалась до нуля
            { key: "date", head: t("doc.col_date"), w: "7.5rem", hide: 32, into: "who", under: (d) => <span className="nums">{d.date} {d.clock}</span>,
              render: (d) => <><span className="nums">{d.date}</span><span className="dt-sub nums">{d.clock}</span></> },
            ...(transfer ? [{ key: "route", head: t("doc.col_route"), w: "minmax(0, 1.3fr)", hide: 40, into: "who",
              render: (d) => <span className="dt-name">{d.warehouse} → {d.to_warehouse || "—"}</span>, under: (d) => <span>{d.warehouse} → {d.to_warehouse || "—"}</span> }]
              : manyWh ? [{ key: "place", head: t("doc.place_" + kind), w: "minmax(0, 1fr)", hide: 52, into: "who",
              render: (d) => <><span className="dt-name">{d.warehouse}</span><span className="dt-sub">{t(d.is_store ? "doc.place_store" : "doc.place_wh")}</span></>,
              under: (d) => <span>{d.warehouse}</span> }] : []),
            { key: "who", head: t(kind === "income" ? "doc.col_supplier" : kind === "writeoff" ? "doc.col_reason" : "doc.col_comment"), w: "minmax(0, 1.3fr)", render: (d) => {
              const main = kind === "income" ? d.supplier : d.comment;
              return <><span className={main ? "dt-name" : "fg-muted"}>{main || "—"}</span>{kind === "income" && d.comment && <span className="dt-sub">{d.comment}</span>}</>;
            } },
            { key: "author", head: t("doc.col_author"), w: "minmax(0, 1fr)", hide: 44, into: "who", render: (d) => d.author || "—" },
            { key: "pos", head: t("doc.col_positions"), w: "6rem", end: true, hide: 36, render: (d) => d.positions },
            // переміщення: стан праворуч (як оплата в чеках)
            ...(transfer ? [{ key: "st", head: t("doc.col_status"), w: "9.5rem", end: true, render: (d) => <TransferChip d={d} /> }] : []),
            ...(data.see_cost ? [{ key: "sum", head: t("doc.col_sum"), w: "8rem", end: true, hide: transfer ? 48 : undefined,
              render: (d) => <span className={`dt-strong${d.total_sign < 0 ? " is-minus" : d.total_sign > 0 && kind !== "income" && !transfer ? " is-plus" : ""}`}>{d.total}</span> }] : []),
            actColumn(1, (d) => (
              <div className="act-btns"><button type="button" className="icon-btn" data-doc-view title={t("doc.view")} aria-label={t("doc.view")} onClick={() => setView(d.id)}>
                <span className="ms">visibility</span></button></div>
            ), { sr: t("doc.view") }),
          ]} />
        )}
      </div>
      {data && phone && <PhoneDoc open={!!editor} kind={kind} request={req} data={data} ctx={ctx} storeId={storeId} uid={editor} tick={tick}
        onClose={() => { setEditor(null); loadDrafts(); }} onMoved={(uid) => { setEditor(uid); loadDrafts(); }}
        onSaved={(d) => { toast(d.message, "success"); setEditor(null); load(); loadDrafts(); reloadStoreCtx(); }} />}
      {data && !phone && <DocEditor open={!!editor} kind={kind} request={req} data={data} ctx={ctx} storeId={storeId} uid={editor} tick={tick}
        onClose={() => { setEditor(null); loadDrafts(); }} onMoved={(uid) => { setEditor(uid); loadDrafts(); }}
        onSaved={(d) => { toast(d.message, "success"); setEditor(null); load(); loadDrafts(); reloadStoreCtx(); }} />}
      <DocView id={view} storeId={storeId} onClose={() => setView(null)} onChanged={() => { load(); reloadStoreCtx(); }} />
    </>
  );
}

// Незавершений документ над журналом: хто почав і коли, хто ще працює, перші товари з кількістю, розбіжності
function DraftPanel({ d, onOpen, onDrop }) {
  const lines = d.state.lines;
  const more = lines.length - PREVIEW;
  return (
    <div className="doc-draft" data-doc-draft={d.uid}>
      <span className="tile"><span className="ms">edit_note</span></span>
      <span className="doc-draft__text">
        <b>{t("sd.in_work_" + d.kind)}
          {d.conflicts > 0 && <span className="chip chip--red">{t("sd.conflicts_n", { n: d.conflicts })}</span>}
          {d.local && <span className="chip">{t("sd.local")}</span>}</b>
        <i><span className="doc-draft__avs" aria-hidden="true">{d.people.slice(0, 3).map((p, i) => <span key={p} className={`pdoc-av a${(i % 4) + 1}`} style={{ zIndex: 3 - i }}>{p.split(" ").map((w) => w[0]).join("").slice(0, 2)}</span>)}</span>
          {t("sd.started", { who: d.author, time: d.started })}{d.people.length > 1 && <> · {t("sd.people", { names: d.people.join(", ") })}</>}</i>
        {lines.length > 0 && (
          <span className="doc-draft__lines">
            {lines.slice(0, PREVIEW).map((l) => `${d.items[l.id]?.name || "…"} — ${fmtQty(l.qty)} ${d.items[l.id]?.unit || ""}`.trim()).join(" · ")}
            {more > 0 && ` · ${t("sd.more", { n: more })}`}
          </span>
        )}
      </span>
      <span className="doc-draft__acts">
        <button type="button" className="btn btn--ghost" onClick={onDrop}><span className="ms">delete</span>{t("doc.draft_drop")}</button>
        <button type="button" className="btn btn--primary" onClick={onOpen}><span className="ms">play_arrow</span>{t("doc.draft_continue")}</button>
      </span>
    </div>
  );
}
