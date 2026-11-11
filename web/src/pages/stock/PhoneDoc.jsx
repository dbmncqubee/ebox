// Документ «Запасів» на телефоні (до 640px; на ширшому екрані — DocEditor.jsx). Той самий спільний документ (useDraft.js),
// інша розкладка — під одну руку й під сканер:
//   * зверху закріплене поле скану з великою кнопкою камери; сканер-пістолет / ТЗД працює без натискання на поле;
//   * останній відсканований товар — великою карткою з − / + і «Скасувати скан»;
//   * рядки — компактні (назва, хто додав, кількість); торкнулись — панель знизу з власною цифровою клавіатурою й цінами;
//   * дані документа (дата, постачальник, склад, коментар) — у панелі «Новий …» на початку й за кнопкою вгорі;
//   * списання — причина кнопками; інвентаризація — прогрес, «не пораховані / пораховані», «наосліп» (облік схований);
//   * невідомий штрихкод — створити товар, записати код наявному або пропустити;
//   * «Далі» — підсумок перед проведенням (інвентаризація: нестача, надлишок, що робити з непорахованим).
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { money as fmtMoney, qty as fmtQty, num } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { Modal, SelectField, Switch, EmptyNote, Segmented, TextField } from "../../ui/index.js";
import { ProductModal } from "../products/ProductModal.jsx";
import { useSuppliers } from "./SupplierModal.jsx";
import { useProductFind, FindResults } from "../../components/ProductFind.jsx";
import { CameraScanner, ScanButton, sameCode, useHasCamera } from "../../components/CameraScanner.jsx";
import { beep, unlockSound } from "../../lib/beep.js";
import { useWedge } from "../../lib/wedge.js";
import { conflictOptions } from "@shared/stockDraft.js";
import { useDraft } from "./useDraft.js";
import { nowParts, initOf } from "./DocEditor.jsx";

const REASONS = ["sd.reason_expired", "sd.reason_broken", "sd.reason_defect", "sd.reason_own"];
const qtyText = (v, unit) => `${fmtQty(v)} ${unit || ""}`.trim();
const short = (s) => String(s || "").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const AV = ["a1", "a2", "a3", "a4"];
const avClass = (name, people) => AV[Math.max(0, people.indexOf(name)) % AV.length];

export function PhoneDoc({ open, kind, request = false, data, ctx, storeId, uid, tick, onClose, onSaved, onMoved }) {
  const { toast, confirm, closeConfirm } = useApp();
  const seeCost = data.see_cost, canPrice = !!ctx.can.product_edit;
  const income = kind === "income", writeoff = kind === "writeoff", inventory = kind === "inventory", transfer = kind === "transfer";
  const targets = data.targets || data.warehouses;
  // переміщення: відправити — зі свого складу; запит — на свій склад з іншого
  const head0 = useMemo(() => {
    const mine = String(data.warehouses[0]?.id || "");
    const other = String(targets.find((w) => String(w.id) !== mine)?.id || "");
    if (kind !== "transfer") return { wh: mine };
    return request ? { wh: other, to: mine, req: "1" } : { wh: mine, to: other };
  }, [data.warehouses, kind, request]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useDraft({ storeId, kind, uid, open, tick, head0, onMoved, onError: (e) => e && toast(e, "error") });
  const { view, items, server } = d;
  const head = view.head;
  const blind = inventory && head.blind === "1";
  const closed = !!server && server.status !== "open";
  const away = d.offline || !!server?.offline;
  const [sheet, setSheet] = useState(null);            // {type: start|head|line|unknown|conflict|review, …}
  const [last, setLast] = useState(null);              // останній відсканований товар (id)
  const [tab, setTab] = useState("left");              // інвентаризація: не пораховані / пораховані
  const [unc, setUnc] = useState(null);                // {items, total, counted, left, next}
  const [camera, setCamera] = useState(false);
  const [camLog, setCamLog] = useState([]);            // останні скани камерою
  const [peer, setPeer] = useState(null);              // «Ковальчук О.: Цукор +3»
  const [busy, setBusy] = useState(false);
  const [newProduct, setNewProduct] = useState(null);
  const hasCamera = useHasCamera();
  const people = server?.people || [];
  const rate = parseFloat(data.rate) || 0;

  // відкрили: новий документ — одразу панель «Новий …» (постачальник / причина / що рахуємо), далі сканування
  const started = useRef(false);
  useEffect(() => {
    if (!open) { started.current = false; setSheet(null); setLast(null); setUnc(null); setCamLog([]); return; }
    setTab("left");
  }, [open, uid]);
  useEffect(() => {
    if (!open || started.current) return;
    const t0 = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      if (!d.server && !view.lines.length && !d.pending) setSheet({ type: "start" });
    }, 400);
    return () => clearTimeout(t0);
  }, [open, uid, d.server, view.lines.length, d.pending]);

  // інші щойно додали товар — коротка підказка над нижньою панеллю
  const seen = useRef(null);
  useEffect(() => {
    const rec = server?.recent || [];
    if (!rec.length) return;
    const top = rec[0].id;
    if (seen.current === null) { seen.current = top; return; }
    const fresh = rec.filter((r) => r.id > seen.current && r.src !== d.src);
    seen.current = Math.max(seen.current, top);
    if (!fresh.length) return;
    const r = fresh[0];
    setPeer({ who: r.who, text: `${items[r.product]?.name || "…"} ${r.type === "add" ? `${num(r.d) > 0 ? "+" : ""}${fmtQty(r.d)}` : `= ${fmtQty(r.qty)}`}` });
    const id = setTimeout(() => setPeer(null), 3500);
    return () => clearTimeout(id);
  }, [server]); // eslint-disable-line

  // інвентаризація: скільки в охопленні й що ще не пораховано (оновлюється, коли змінились рядки)
  const loadUnc = async (more = false) => {
    if (!inventory || !server) return;
    const r = await api.get(api.url(`/api/stores/${storeId}/stock/drafts/${uid}/uncounted`, { offset: more ? unc?.next : 0 }));
    if (!r.ok) return;
    setUnc((u) => (more && u ? { ...r, items: [...u.items, ...r.items] } : r));
  };
  const linesKey = view.lines.map((l) => l.id).join(",");
  useEffect(() => { const id = setTimeout(() => loadUnc(), 300); return () => clearTimeout(id); }, [open, inventory, !!server, linesKey, head.scope, head.wh]); // eslint-disable-line

  const lineOf = (id) => view.lines.find((l) => l.id === id) || null;
  const prodOf = (id) => items[id] || unc?.items.find((p) => p.id === id) || { id, name: "…", sku: "", qty: 0, unit: "", cost: null };
  const { act } = d;

  // скан (поле, сканер, камера): точний артикул чи код → +1; невідомий — панель «що робити»
  const lookup = async (code) => {
    const r = await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: head.wh, q: code }));
    return (r.items || []).find((p) => sameCode(p.sku, code) || sameCode(p.code, code)) || null;
  };
  const addScan = (p) => {
    const l = lineOf(p.id);
    act([l ? { type: "add", id: p.id, d: "1", top: true } : { type: "add", id: p.id, d: "1", init: initOf(p) }], [p]);
    setLast({ id: p.id, at: Date.now() });
  };
  const scan = async (code, fromCamera = false) => {
    if (closed) return { ok: false };
    const p = await lookup(code);
    if (!p) {
      if (!fromCamera) { beep(false); setSheet({ type: "unknown", code }); }
      return { ok: false, text: t("doc.scan_unknown", { code }) };
    }
    if (!fromCamera) beep(true);
    addScan(p);
    const after = num(lineOf(p.id)?.qty || 0) + 1;
    if (fromCamera) setCamLog((l) => [{ id: p.id, name: p.name, qty: after, unit: p.unit }, ...l].slice(0, 3));
    return { ok: true, text: `${p.name} +1 → ${fmtQty(after)} ${p.unit}` };
  };
  useWedge((code) => scan(code), open && !closed && !sheet && !camera && !newProduct);
  // вибір у пошуку (назва): прихід / списання — +1; інвентаризація — панель кількості (рахуємо, а не +1)
  const pickFound = (p) => {
    if (inventory) { setSheet({ type: "line", id: p.id, prod: p }); return; }
    addScan(p);
  };
  const undo = () => {
    const l = last && lineOf(last.id);
    if (!l) return;
    act([num(l.qty) <= 1 ? { type: "del", id: l.id } : { type: "add", id: l.id, d: "-1" }]);
    setLast(null);
  };

  // підсумки
  const uah = (v, cur) => num(v) * (cur === "USD" ? rate : 1);
  const lineSum = (l) => { const p = prodOf(l.id); return income ? num(l.qty) * uah(l.buy, l.buyCur) : writeoff || transfer ? num(l.qty) * num(p.cost) : (num(l.qty) - num(p.qty)) * num(p.cost); };
  const total = view.lines.reduce((a, l) => a + lineSum(l), 0);
  const totalQty = view.lines.reduce((a, l) => a + num(l.qty), 0);

  const submit = async (rest) => {
    if (busy) return;
    setBusy(true);
    if (!(await d.settle())) { setBusy(false); toast(t("sd.err_unsent"), "error"); return; }
    const r = await api.post(`/api/stores/${storeId}/stock/drafts/${uid}/post`, { version: d.version(), rest });
    setBusy(false);
    if (r.ok) { setSheet(null); onSaved(r); return; }
    if (r.draft) d.takeServer(r.draft);
    const msg = r.error || Object.values(r.errors || {})[0]?.[0];
    if (msg) toast(msg, "error");
    if (r.errors?.comment) setSheet({ type: "head" });
  };
  // закрили порожній документ, який ніхто інший не чіпав, — прибираємо його, щоб не висів у «в роботі»
  const leave = () => {
    if (server && server.status === "open" && !view.lines.length && !d.pending && people.length <= 1 && !away) api.post(`/api/stores/${storeId}/stock/drafts/${uid}/drop`);
    onClose();
  };
  const drop = () => confirm({ title: t("doc.draft_drop"), text: t("sd.drop_confirm"), okLabel: t("doc.draft_drop"), icon: "delete",
    onOk: async () => {
      closeConfirm();
      const r = await api.post(`/api/stores/${storeId}/stock/drafts/${uid}/drop`);
      if (!r.ok) { toast(r.error, "error"); return; }
      setSheet(null); onClose();
    } });

  const sup = useSuppliers(storeId, "doc-supplier-modal", (v) => act([{ type: "head", head: { supplier: v } }]));
  useEffect(() => { if (open && income) sup.load(); }, [open, income, storeId]); // eslint-disable-line
  const supName = sup.list?.find((s) => String(s.id) === String(head.supplier))?.name || "";
  const wh = targets.find((w) => String(w.id) === String(head.wh));
  const whTo = transfer ? targets.find((w) => String(w.id) === String(head.to) && String(w.id) !== String(head.wh)) : null;
  const title = (transfer && head.req === "1" ? t("doc.new_request") : t("doc.tab_" + kind)) + (income && supName ? ` · ${supName}` : "");
  const conflicts = view.conflicts;
  const counted = inventory ? (unc ? unc.counted : view.lines.length) : 0;

  const rowsDone = view.lines.map((l) => ({ l, p: prodOf(l.id) }));
  const showLeft = inventory && tab === "left";
  return (
    <>
      <Modal open={open} onClose={leave} id="doc-modal" className="pdoc" selfScroll
        header={(
          <header className="pdoc__bar">
            <button type="button" className="icon-btn" aria-label={t("sd.back")} onClick={leave}><span className="ms">arrow_back</span></button>
            <div className="pdoc__title">
              <b>{title}</b>
              <i>{server ? <><span className="pdoc__dot" aria-hidden="true" />{people.length > 1 ? t("sd.live_with", { names: people.join(", ") }) : t("sd.live")}</> : t("sd.new_short")}</i>
            </div>
            <button type="button" className="icon-btn" aria-label={t("sd.doc_data")} title={t("sd.doc_data")} onClick={() => setSheet({ type: "head" })}>
              <span className="ms">tune</span></button>
          </header>
        )}
        footer={closed ? <button type="button" className="btn btn--block" onClick={() => onClose()}>{t("sd.close")}</button> : (
          <div className="pdoc__foot">
            <div className="pdoc__sum">
              {inventory ? <><b>{unc ? `${counted} / ${unc.total}` : counted}</b><i>{t(blind ? "sd.inv_blind_hint" : "sd.inv_counted_hint")}</i></>
                : <><b>{seeCost ? fmtMoney(writeoff ? -total : total) : t("sd.positions", { n: view.lines.length })}</b>
                  <i>{t("sd.positions_qty", { n: view.lines.length, qty: fmtQty(totalQty) })}</i></>}
            </div>
            <button type="button" className="btn btn--primary pdoc__next" disabled={!view.lines.length || busy} onClick={() => setSheet({ type: "review" })}>
              {t(inventory ? "sd.finish" : "sd.next")}<span className="ms">arrow_forward</span></button>
          </div>
        )}>
        {away && <p className="pdoc__offline"><span className="ms">cloud_off</span>{t("sd.offline_short", { n: d.pending + (server?.pending || 0) })}</p>}
        <div className="modal__scroll pdoc__scroll">
          {closed && (
            <p className="note"><span className="ms">{server.status === "posted" ? "task_alt" : "delete"}</span>
              <span>{server.status === "posted" ? t("sd.closed_posted", { who: server.closed_by || "—", number: server.number || "—" }) : t("sd.closed_dropped", { who: server.closed_by || "—" })}</span></p>
          )}
          {view.note && (
            <p className="note note--amber"><span className="ms">history</span>
              <span>{t(view.note.after === "posted" ? "sd.note_after_posted" : "sd.note_after_dropped", { by: view.note.by || "—", number: view.note.number || "—", who: view.note.who || "—" })}</span></p>
          )}
          {writeoff && !closed && <ReasonChips value={head.comment} onPick={(v) => act([{ type: "head", head: { comment: v } }])} onOther={() => setSheet({ type: "head", focus: "comment" })} />}
          {!writeoff && (
            <div className="pdoc__chips">
              <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">event</span>
                {head.date ? `${head.date.slice(8)}.${head.date.slice(5, 7)}, ${head.time}` : t("sd.today")}</button>
              {transfer ? <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">swap_horiz</span>{wh?.name} → {whTo?.name || t("doc.place_to")}</button>
                : data.warehouses.length > 1 && <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">{wh?.is_store ? "storefront" : "warehouse"}</span>{wh?.name}</button>}
              {income && <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">local_shipping</span>{supName || t("sd.no_supplier")}</button>}
              {inventory && blind && <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">visibility_off</span>{t("sd.blind_short")}</button>}
              {head.comment && <button type="button" className="pdoc-chip" onClick={() => setSheet({ type: "head" })}><span className="ms">notes</span>{head.comment}</button>}
            </div>
          )}
          {inventory && (
            <div className="pdoc__prog">
              <div><b>{unc ? t("sd.counted_of", { n: counted, total: unc.total }) : t("sd.counted_n", { n: counted })}</b>
                {people.length > 1 && <span>{t("sd.people_n", { n: people.length })}</span>}</div>
              {unc && <span className="pdoc__track"><i style={{ width: `${unc.total ? Math.min(100, (counted / unc.total) * 100) : 0}%` }} /></span>}
            </div>
          )}
          {!closed && <ScanBar storeId={storeId} whId={head.wh} blind={blind} hasCamera={hasCamera} inventory={inventory}
            onScan={(code) => scan(code)} onPick={pickFound} onCamera={() => { unlockSound(); setCamLog([]); setCamera(true); }} />}

          {last && lineOf(last.id) && !closed && (
            <LastCard p={prodOf(last.id)} line={lineOf(last.id)} blind={blind} income={income} seeCost={seeCost}
              onStep={(dlt) => act([{ type: "add", id: last.id, d: String(dlt) }])} onOpen={() => setSheet({ type: "line", id: last.id })} onUndo={undo} />
          )}
          {conflicts.length > 0 && (
            <button type="button" className="note note--amber pdoc__conf" onClick={() => setSheet({ type: "conflict", i: 0 })}>
              <span className="ms">call_split</span><span><b className="font-semibold">{t("sd.conflicts_n", { n: conflicts.length })}</b> · {t("sd.conflicts_tap")}</span>
              <span className="ms">chevron_right</span></button>
          )}

          {inventory && (
            <Segmented name="pdoc-tab" className="pdoc-seg" value={tab} onChange={setTab} ariaLabel={t("sd.tab_left")}
              options={[{ value: "left", label: <>{t("sd.tab_left")}{unc && <span className="pdoc__n">{unc.left}</span>}</> },
                { value: "done", label: <>{t("sd.tab_done")}<span className="pdoc__n">{view.lines.length}</span></> }]} />
          )}
          {!inventory && <h3 className="eyebrow">{t("doc.items")}{view.lines.length > 0 && <span className="eyebrow__count">{view.lines.length}</span>}</h3>}

          {showLeft ? (
            !unc ? <EmptyNote icon={away ? "cloud_off" : "hourglass_empty"} box>{t(away ? "sd.left_offline" : "sd.loading")}</EmptyNote>
              : !unc.items.length ? <EmptyNote icon="task_alt" box>{t("sd.left_none")}</EmptyNote>
                : (
                  <div className="pdoc__list">
                    {unc.items.map((p) => (
                      <button key={p.id} type="button" className="pdoc-row" onClick={() => setSheet({ type: "line", id: p.id, prod: p })} disabled={closed}>
                        <span className="pdoc-row__n"><b>{p.name}</b><i>{p.sku}{!blind && <> · {t("doc.meta_book", { qty: fmtQty(p.qty), unit: p.unit })}</>}</i></span>
                        <span className="pdoc-qty is-empty">—</span>
                      </button>
                    ))}
                    {unc.next !== null && <button type="button" className="pdoc-row pdoc-row--more" onClick={() => loadUnc(true)}>{t("sd.more_left", { n: unc.left - unc.items.length })}</button>}
                  </div>
                )
          ) : !view.lines.length ? <EmptyNote icon="barcode_scanner" box>{t("sd.empty_scan")}</EmptyNote> : (
            <div className="pdoc__list">
              {[...rowsDone].reverse().map(({ l, p }) => {
                const cf = conflicts.some((c) => c.product === l.id);
                const diff = num(l.qty) - num(p.qty);
                const sub = cf ? <span className="pdoc-warn">{t("sd.row_conflict")}</span>
                  : <>{income && seeCost && l.buy ? `${fmtMoney(uah(l.buy, l.buyCur))} · ` : ""}{inventory && !blind ? <>{t("doc.meta_book", { qty: fmtQty(p.qty), unit: p.unit })} · <b className={diff < 0 ? "is-minus" : diff > 0 ? "is-plus" : ""}>{diff > 0 ? "+" : ""}{fmtQty(diff)}</b> · </> : ""}{(l.who || []).join(", ")}</>;
                return (
                  <button key={l.id} type="button" className={`pdoc-row${last?.id === l.id ? " is-last" : ""}${cf ? " is-conflict" : ""}`}
                    onClick={() => (cf ? setSheet({ type: "conflict", i: conflicts.findIndex((c) => c.product === l.id) }) : setSheet({ type: "line", id: l.id }))}>
                    <span className="pdoc-row__n"><b>{p.name}</b><i>{sub}</i></span>
                    <span className="pdoc-qty">{fmtQty(l.qty)}<small>{p.unit}</small></span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {peer && <p className="pdoc__peer" role="status"><span className={`pdoc-av ${avClass(peer.who, people)}`}>{short(peer.who)}</span><span><b>{peer.who}</b>: {peer.text}</span></p>}
      </Modal>

      {sheet?.type === "start" || sheet?.type === "head" ? (
        <HeadSheet start={sheet.type === "start"} kind={kind} head={head} data={data} storeId={storeId} sup={sup} recent={data.recent_suppliers || []}
          focus={sheet.focus} server={server} closed={closed}
          onApply={(h) => { if (h && Object.keys(h).length) act([{ type: "head", head: h }]); setSheet(null); }}
          onCancel={() => { setSheet(null); if (sheet.type === "start") leave(); }} onDrop={drop} />
      ) : null}
      {sheet?.type === "line" && (
        <LineSheet p={sheet.prod || prodOf(sheet.id)} line={lineOf(sheet.id)} kind={kind} blind={blind} seeCost={seeCost} canPrice={canPrice} closed={closed}
          onClose={() => setSheet(null)}
          onDone={(ops) => { if (ops.length) act(ops, sheet.prod ? [sheet.prod] : undefined); setSheet(null); }} />
      )}
      {sheet?.type === "unknown" && (
        <UnknownSheet code={sheet.code} storeId={storeId} whId={head.wh} canCreate={!!ctx.can.product_add} canAttach={canPrice}
          onClose={() => setSheet(null)}
          onCreate={() => { setSheet(null); setNewProduct({ sku: sheet.code }); }}
          onAttached={(p) => { setSheet(null); beep(true); addScan(p); toast(t("sd.code_attached", { code: sheet.code, name: p.name }), "success"); }} />
      )}
      {sheet?.type === "conflict" && conflicts.length > 0 && (
        <ConflictSheet list={conflicts} i={Math.min(sheet.i || 0, conflicts.length - 1)} items={items} people={people} closed={closed}
          onNav={(i) => setSheet({ type: "conflict", i })} onClose={() => setSheet(null)}
          onPick={(c, pick) => { act([{ type: "resolve", conflict: c.id, pick }]); if (conflicts.length <= 1) setSheet(null); }} />
      )}
      {sheet?.type === "review" && (
        <ReviewSheet kind={kind} lines={view.lines} prodOf={prodOf} uah={uah} seeCost={seeCost} blind={blind} conflicts={conflicts.length} unc={unc}
          reason={head.comment} busy={busy} away={away}
          onReason={(v) => act([{ type: "head", head: { comment: v } }])} onConflicts={() => setSheet({ type: "conflict", i: 0 })}
          onClose={() => setSheet(null)} onPost={submit} />
      )}
      {hasCamera && (
        <CameraScanner open={camera} repeat onClose={() => setCamera(false)} onCode={(code) => scan(code, true)}>
          {camLog.length > 0 && (
            <div className="pdoc-cam">
              <ul>{camLog.map((x, i) => <li key={i}><span>{x.name}</span><b>+1 → {fmtQty(x.qty)} {x.unit}</b></li>)}</ul>
              <div className="pdoc-cam__acts">
                <button type="button" className="btn" onClick={() => { undo(); setCamLog((l) => l.slice(1)); }}><span className="ms">undo</span>{t("sd.undo_scan")}</button>
                <button type="button" className="btn btn--primary" onClick={() => setCamera(false)}>{t("sd.done")}</button>
              </div>
            </div>
          )}
        </CameraScanner>
      )}
      <ProductModal open={!!newProduct} mode="create" ctx={ctx} wh={head.wh} preset={newProduct} onClose={() => setNewProduct(null)}
        onSaved={async (id) => {
          setNewProduct(null);
          if (!id) return;
          const r = await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: head.wh, ids: id }));
          if (r.ok && r.items[0]) addScan(r.items[0]);
        }} />
      {sup.modal}
    </>
  );
}

// Поле скану: на телефоні не тримаємо у фокусі (щоб не вискакувала клавіатура) — сканер працює й так (useWedge).
// Пишуть назву — список знайденого; Enter — точний артикул / код або перший знайдений
function ScanBar({ storeId, whId, blind, hasCamera, inventory, onScan, onPick, onCamera }) {
  const [q, setQ] = useState("");
  const { found, active, box, findLater, close, listNow, navKey } = useProductFind(async (text) =>
    (await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: whId, q: text }))).items || []);
  const pick = (p) => { close(); setQ(""); onPick(p); };
  const onKey = async (e) => {
    if (navKey(e) || e.key !== "Enter") return;
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    const { list, fresh } = await listNow(v);
    if (list.some((p) => sameCode(p.sku, v) || sameCode(p.code, v)) || /^\d{4,}$/.test(v)) { close(); setQ(""); onScan(v); e.target.blur(); return; }
    if (list.length) pick(list[fresh ? active : 0]);
  };
  return (
    <div className="doc-find pdoc-scan" ref={box}>
      <div className="search pdoc-scan__box">
        <span className="ms search__icon" aria-hidden="true">barcode_scanner</span>
        <input className="search__input" type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck="false"
          placeholder={t(inventory ? "sd.scan_ph_inv" : "sd.scan_ph")} aria-label={t("sd.scan_ph")} value={q} onKeyDown={onKey}
          onChange={(e) => { setQ(e.target.value); findLater(e.target.value); }} />
        {hasCamera && (
          <button type="button" className="pdoc-scan__cam" aria-label={t("scan.camera")} title={t("scan.camera")} onClick={onCamera}>
            <span className="ms">photo_camera</span></button>
        )}
      </div>
      {found && (
        <FindResults found={found} active={active} onLost={close} onPick={pick} hideQty={blind}>
          {!found.length && <EmptyNote as="li">{t("search.nothing")}</EmptyNote>}
        </FindResults>
      )}
    </div>
  );
}

// Щойно відсканований товар — велика картка: − кількість +, «Скасувати скан»
function LastCard({ p, line, blind, income, seeCost, onStep, onOpen, onUndo }) {
  return (
    <div className="pdoc-last">
      <button type="button" className="pdoc-last__top" onClick={onOpen}>
        <span><b>{p.name}</b><i>{p.sku}{!blind && p.qty !== undefined && <> · {t("doc.meta_now", { qty: fmtQty(p.qty), unit: p.unit })}</>}
          {income && seeCost && line.buy && <> · {line.buyCur === "USD" ? `${line.buy}` : fmtMoney(line.buy)}</>}</i></span>
        <span className="chip chip--green">+1</span>
      </button>
      <div className="pdoc-step">
        <button type="button" className="pdoc-step__b" aria-label={t("qty.less")} disabled={num(line.qty) <= 0} onClick={() => onStep(-1)}><span className="ms">remove</span></button>
        <button type="button" className="pdoc-step__v" onClick={onOpen}><b>{fmtQty(line.qty)}</b><span>{p.unit}</span></button>
        <button type="button" className="pdoc-step__b" aria-label={t("qty.more")} onClick={() => onStep(1)}><span className="ms">add</span></button>
      </div>
      <div className="pdoc-last__undo"><span>{t("sd.last_scan")}</span>
        <button type="button" className="btn btn--text btn--sm" onClick={onUndo}><span className="ms">undo</span>{t("sd.undo_scan")}</button></div>
    </div>
  );
}

// Причина списання: кнопками (обов'язкова); «Інше» — своїми словами в панелі даних документа
function ReasonChips({ value, onPick, onOther }) {
  const list = REASONS.map((k) => t(k));
  const other = !!value && !list.includes(value);
  return (
    <div className="pdoc-reasons">
      <span className="field__label">{t("doc.reason")}</span>
      <div className="pdoc-chips-wrap">
        {list.map((r) => (
          <button key={r} type="button" className={`pdoc-chip${value === r ? " is-on" : !value ? " is-need" : ""}`} aria-pressed={value === r} onClick={() => onPick(r)}>
            {value === r && <span className="ms">check</span>}{r}</button>
        ))}
        <button type="button" className={`pdoc-chip${other ? " is-on" : !value ? " is-need" : ""}`} aria-pressed={other} onClick={onOther}>
          <span className="ms">{other ? "check" : "edit"}</span>{other ? value : t("sd.reason_other")}</button>
      </div>
    </div>
  );
}

// Панель «Новий …» (на початку) і «Дані документа» (кнопка вгорі): постачальник з недавніх одним дотиком, склад, дата,
// коментар / причина; інвентаризація — що рахуємо (категорія) і «наосліп»
function HeadSheet({ start, kind, head, data, storeId, sup, recent, focus, server, closed, onApply, onCancel, onDrop }) {
  const income = kind === "income", writeoff = kind === "writeoff", inventory = kind === "inventory", transfer = kind === "transfer";
  const now = nowParts();
  const isReq = transfer && head.req === "1";        // запит: «звідки» — інший склад, «куди» — свій
  const [h, setH] = useState(() => ({ ...head, date: head.date || now.date, time: head.time || now.time, blind: start && inventory ? "1" : head.blind }));
  const [cats, setCats] = useState(null);
  const set = (k) => (v) => setH((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  useEffect(() => {
    if (!inventory) return;
    api.get(`/api/stores/${storeId}/categories`).then((r) => { if (r.ok) setCats(r.categories || []); });
  }, [inventory, storeId]);
  const supChips = income && sup.list ? [...new Set([...recent.map(String), String(h.supplier || "")].filter(Boolean))]
    .map((id) => sup.list.find((s) => String(s.id) === id)).filter(Boolean).slice(0, 4) : [];
  // новий постачальник (вікно «Додати») записується в документ одразу — показуємо його й тут
  useEffect(() => { setH((x) => ({ ...x, supplier: head.supplier })); }, [head.supplier]);
  // відправляємо лише змінене (щоб не перезаписати те, що тим часом змінили інші); дату «сьогодні, зараз» не фіксуємо —
  // документ отримає час проведення
  const apply = () => {
    const out = {};
    for (const k of Object.keys(h)) if (String(h[k] ?? "") !== String(head[k] ?? "")) out[k] = h[k];
    if (!head.date && h.date === now.date && h.time === now.time) { delete out.date; delete out.time; }
    if (out.date && !out.time) out.time = h.time;
    if (out.time && !out.date) out.date = h.date;
    if (start || Object.keys(out).length) onApply(out); else onApply(null);
  };
  const reasons = REASONS.map((k) => t(k));
  return (
    <Modal open onClose={onCancel} className="modal--sheet pdoc-sheet" title={t(start ? "doc.new_" + (isReq ? "request" : kind) : "sd.doc_data")}
      footer={<>
        {!start && server && !closed && <button type="button" className="btn btn--ghost pdoc-sheet__drop" onClick={onDrop}><span className="ms">delete</span>{t("doc.draft_drop")}</button>}
        <button type="button" className="btn btn--primary" data-autofocus disabled={closed} onClick={apply}>
          {start && <span className="ms">barcode_scanner</span>}{t(start ? (inventory ? "sd.start_count" : "sd.start_scan") : "sd.done")}</button>
      </>}>
      <div className="pdoc-form">
        {income && sup.list && (
          <div>
            <span className="field__label">{t("sd.from")}</span>
            <div className="pdoc-chips-wrap">
              {supChips.map((s) => (
                <button key={s.id} type="button" className={`pdoc-chip${String(h.supplier) === String(s.id) ? " is-on" : ""}`} onClick={() => set("supplier")(String(s.id))}>
                  {String(h.supplier) === String(s.id) && <span className="ms">check</span>}{s.name}</button>
              ))}
              <button type="button" className={`pdoc-chip${!h.supplier ? " is-on" : ""}`} onClick={() => set("supplier")("")}>
                {!h.supplier && <span className="ms">check</span>}{t("sd.no_supplier")}</button>
            </div>
            <div className="pdoc-form__select"><SelectField value={h.supplier} onChange={(v) => (v === "new" ? sup.onSelect(v) : set("supplier")(v))} options={sup.options} ariaLabel={t("doc.supplier")} /></div>
          </div>
        )}
        {(data.warehouses.length > 1 || transfer) && (
          <div>
            <span className="field__label">{t(transfer ? "doc.place_from" : "doc.place_" + kind)}</span>
            <div className="pdoc-chips-wrap">
              {(isReq ? (data.targets || []).filter((w) => String(w.id) !== String(h.to)) : data.warehouses).map((w) => {
                const on = String(h.wh) === String(w.id);
                const locked = !start && (server?.state?.lines?.length || 0) > 0;
                return (
                  <button key={w.id} type="button" className={`pdoc-chip${on ? " is-on" : ""}`} disabled={locked && !on} onClick={() => set("wh")(String(w.id))}>
                    <span className="ms">{on ? "check" : w.is_store ? "storefront" : "warehouse"}</span>{w.name}</button>
                );
              })}
            </div>
            {!start && (server?.state?.lines?.length || 0) > 0 && <p className="field__hint">{t("sd.wh_locked")}</p>}
          </div>
        )}
        {transfer && (
          <div>
            <span className="field__label">{t("doc.place_to")}</span>
            <div className="pdoc-chips-wrap">
              {(isReq ? data.warehouses : data.targets || data.warehouses).filter((w) => String(w.id) !== String(h.wh)).map((w) => {
                const on = String(h.to) === String(w.id);
                return (
                  <button key={w.id} type="button" className={`pdoc-chip${on ? " is-on" : ""}`} onClick={() => set("to")(String(w.id))}>
                    <span className="ms">{on ? "check" : w.is_store ? "storefront" : "warehouse"}</span>{w.name}</button>
                );
              })}
            </div>
          </div>
        )}
        {inventory && (
          <>
            <SelectField label={t("sd.scope")} value={h.scope || ""} onChange={set("scope")}
              options={[{ value: "", label: t("sd.scope_all") }, ...(cats || []).map((c) => ({ value: String(c.id), label: c.path || c.name }))]} />
            <div className="pdoc-form__sw">
              <span><b>{t("sd.blind")}</b><i>{t("sd.blind_hint")}</i></span>
              <Switch checked={h.blind === "1"} onChange={(on) => set("blind")(on ? "1" : "")} aria-label={t("sd.blind")} />
            </div>
          </>
        )}
        {writeoff && (
          <div>
            <span className="field__label">{t("doc.reason")}</span>
            <div className="pdoc-chips-wrap">
              {reasons.map((r) => (
                <button key={r} type="button" className={`pdoc-chip${h.comment === r ? " is-on" : ""}`} onClick={() => set("comment")(r)}>
                  {h.comment === r && <span className="ms">check</span>}{r}</button>
              ))}
            </div>
          </div>
        )}
        <div className="pdoc-form__2">
          <label className="field"><span className="field__label">{t("doc.date")}</span>
            <input className="field__input" type="date" value={h.date} max={now.date} onChange={set("date")} /></label>
          <label className="field"><span className="field__label">{t("doc.time")}</span>
            <input className="field__input" type="time" value={h.time} onChange={set("time")} /></label>
        </div>
        <label className="field"><span className="field__label">{t(writeoff ? "sd.reason_own_words" : "doc.comment")}</span>
          <input className="field__input" type="text" autoComplete="off" maxLength={255} autoFocus={focus === "comment"}
            value={writeoff && reasons.includes(h.comment) ? "" : h.comment}
            placeholder={t(writeoff ? "doc.reason_ph" : income ? "doc.comment_ph_income" : "doc.comment_ph")} onChange={set("comment")} /></label>
      </div>
    </Modal>
  );
}

// Рядок товару: поле кількості (і ціни приходу) — системна цифрова клавіатура телефона, без своїх кнопок.
// Кома — для вагового товару (кома чи крапка — однаково). «Далі» на клавіатурі — наступне поле, на останньому — «Готово».
// Інвентаризація нового товару — «скільки є».
function LineSheet({ p, line, kind, blind, seeCost, canPrice, closed, onClose, onDone }) {
  const income = kind === "income", inventory = kind === "inventory";
  const fields = [["qty", t(inventory ? "doc.col_fact" : "doc.col_qty")], ...(income && seeCost ? [["buy", t("sd.buy")]] : []), ...(income && canPrice ? [["sale", t("sd.sale")]] : [])];
  const init = { qty: line ? String(line.qty) : inventory ? "" : "1", buy: line?.buy ?? p.buy?.price ?? "", sale: line?.sale ?? p.sale?.price ?? "" };
  const [v, setV] = useState(init);
  const whole = !!p.whole;
  const refs = useRef([]);
  // лише цифри й одна кома (крапка); штучний товар — без коми
  const clean = (s, k) => {
    let x = String(s).replace(",", ".").replace(/[^\d.]/g, "");
    if (k === "qty" && whole) x = x.replace(/\./g, "");
    const i = x.indexOf(".");
    if (i >= 0) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, "");
    return x.slice(0, 12);
  };
  const done = () => {
    const ops = [];
    const q = String(v.qty).replace(/\.$/, "");
    if (!line || q !== String(line.qty)) {
      if (q === "" && !line) { onClose(); return; }
      ops.push({ type: "set", id: p.id, qty: q, ...(line ? {} : { init: initOf(p) }) });
    }
    if (income && (seeCost || canPrice)) {
      const pr = {};
      if (seeCost && String(v.buy) !== String(line?.buy ?? init.buy)) pr.buy = v.buy;
      if (canPrice && String(v.sale) !== String(line?.sale ?? init.sale)) pr.sale = v.sale;
      if (!line && (seeCost || canPrice)) { if (seeCost) pr.buy = v.buy; if (canPrice) pr.sale = v.sale; }
      if (Object.keys(pr).length) ops.push({ type: "price", id: p.id, ...pr });
    }
    onDone(ops);
  };
  return (
    <Modal open onClose={onClose} className="modal--sheet pdoc-sheet pdoc-line" title={p.name}
      footer={<button type="button" className="btn btn--primary btn--block" disabled={closed} onClick={done}>{t("sd.done")}</button>}
      sub={[p.sku, !blind && p.qty !== undefined ? t(inventory ? "doc.meta_book" : "doc.meta_now", { qty: fmtQty(p.qty), unit: p.unit }) : ""].filter(Boolean).join(" · ")}
      headerActions={line && !closed ? <button type="button" className="icon-btn icon-btn--danger" aria-label={t("doc.remove_line")} title={t("doc.remove_line")}
        onClick={() => onDone([{ type: "del", id: p.id }])}><span className="ms">delete</span></button> : null}>
      <div className="pdoc-pad">
        {fields.map(([k, label], i) => (
          <TextField key={k} label={label} ref={(el) => { refs.current[i] = el; }} className="pdoc-pad__input"
            type="text" inputMode={k === "qty" && whole ? "numeric" : "decimal"} enterKeyHint={i < fields.length - 1 ? "next" : "done"}
            autoComplete="off" autoFocus={i === 0} placeholder="0" disabled={closed}
            value={String(v[k] ?? "").replace(".", ",")} onChange={(s) => setV((x) => ({ ...x, [k]: clean(s, k) }))}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key !== "Enter") return; e.preventDefault(); if (i < fields.length - 1) refs.current[i + 1]?.focus(); else done(); }}
            end={<span className="pdoc-pad__unit">{k === "qty" ? p.unit : "₴"}</span>} />
        ))}
      </div>
    </Modal>
  );
}

// Невідомий штрихкод: створити товар із ним, записати його наявному товару (поле «Код товару») або пропустити
function UnknownSheet({ code, storeId, whId, canCreate, canAttach, onClose, onCreate, onAttached }) {
  const { toast, confirm, closeConfirm } = useApp();
  const [find, setFind] = useState(false);
  const [q, setQ] = useState("");
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!find || !q.trim()) { setList([]); return undefined; }
    const id = setTimeout(async () => setList((await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: whId, q }))).items || []), 200);
    return () => clearTimeout(id);
  }, [find, q, storeId, whId]);
  const attach = async (p, replace = false) => {
    const r = await api.post(`/api/stores/${storeId}/stock/attach-code`, { product_id: p.id, code, replace });
    if (r.ok) { onAttached({ ...p, code }); return; }
    if (r.has_code) {
      confirm({ title: t("sd.replace_code"), text: r.error, okLabel: t("sd.replace_code"), icon: "sync_alt", onOk: () => { closeConfirm(); attach(p, true); } });
      return;
    }
    toast(r.error, "error");
  };
  return (
    <Modal open onClose={onClose} className="modal--sheet pdoc-sheet" title={t("sd.unknown_title")}>
      <div className="pdoc-form">
        <div className="pdoc-bad"><i>{t("sd.unknown_text")}</i><b>{code}</b></div>
        {!find ? (
          <div className="pdoc-opts">
            {canCreate && <button type="button" className="pdoc-opt is-primary" onClick={onCreate}><span className="ms">add_box</span>{t("sd.unknown_create")}</button>}
            {canAttach && <button type="button" className="pdoc-opt" onClick={() => setFind(true)}><span className="ms">link</span>{t("sd.unknown_attach")}</button>}
            <button type="button" className="pdoc-opt" onClick={onClose}><span className="ms">skip_next</span>{t("sd.unknown_skip")}</button>
          </div>
        ) : (
          <>
            <div className="search pdoc-scan__box">
              <span className="ms search__icon" aria-hidden="true">search</span>
              <input className="search__input" type="text" autoFocus autoComplete="off" placeholder={t("sd.unknown_find_ph")} value={q} onChange={(e) => setQ(e.target.value)} />
              <ScanButton onCode={(c) => setQ(c)} />
            </div>
            <div className="pdoc__list">
              {list.map((p) => (
                <button key={p.id} type="button" className="pdoc-row" onClick={() => attach(p)}>
                  <span className="pdoc-row__n"><b>{p.name}</b><i>{p.sku}{p.code ? ` · ${t("sd.code_now", { code: p.code })}` : ""}</i></span>
                  <span className="ms">link</span></button>
              ))}
              {q.trim() && !list.length && <EmptyNote>{t("search.nothing")}</EmptyNote>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// Розбіжність після роботи без зв'язку — по одній: хто що додав і варіанти з підсумком
function ConflictSheet({ list, i, items, people, closed, onNav, onClose, onPick }) {
  const c = list[i];
  const p = items[c.product] || { name: "…", unit: "" };
  const q = (v) => qtyText(v, p.unit);
  const side = (s) => (c.type === "price" ? `${t("sd.buy")}: ${s.value.buy || "—"} · ${t("sd.sale")}: ${s.value.sale || "—"}`
    : s.value === null ? t("sd.side_removed") : num(c.base) && s.delta !== null ? `${num(s.delta) > 0 ? "+" : ""}${q(s.delta)} → ${q(s.value)}` : q(s.value));
  const label = (o) => {
    const who = (o.pick === "b" ? c.b : c.a).who.join(", ");
    if (c.type === "price") return [t("sd.pick_price", { who }), ""];
    if (o.once) return [t("sd.once"), q(o.value)];
    if (o.each) return [t("sd.each"), q(o.value)];
    if (o.pick === "both") return [t("sd.both"), q(o.value)];
    return o.value === null ? [t("sd.pick_removed", { who }), ""] : [t("sd.keep_of", { who }), q(o.value)];
  };
  return (
    <Modal open onClose={onClose} className="modal--sheet pdoc-sheet" title={p.name}
      sub={list.length > 1 ? t("sd.conflict_of", { n: i + 1, total: list.length }) : undefined}
      headerActions={list.length > 1 ? <button type="button" className="icon-btn" aria-label={t("sd.next_conflict")} onClick={() => onNav((i + 1) % list.length)}>
        <span className="ms">chevron_right</span></button> : null}>
      <div className="pdoc-form">
        <p className="pdoc-form__text">{c.type === "price" ? t("sd.conflict_price") : c.same ? t("sd.same_hint") : t("sd.conflict_diff")}</p>
        <ul className="pdoc-sides">
          {[c.a, c.b].map((s, k) => (
            <li key={k}>{s.who.map((w) => <span key={w} className={`pdoc-av ${avClass(w, people)}`}>{short(w)}</span>)}
              <span>{s.who.join(", ")}{s.offline && <i> · {t("sd.was_offline")}</i>}</span><b>{side(s)}</b></li>
          ))}
        </ul>
        <div className="pdoc-opts">
          {conflictOptions(c).map((o) => {
            const [a, b] = label(o);
            return (
              <button key={o.pick} type="button" className="pdoc-opt pdoc-opt--split" disabled={closed} onClick={() => onPick(c, o.pick)}>
                <span>{a}{b && <i>{t("sd.will_be")}</i>}</span>{b && <b>{b}</b>}</button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

// «Далі»: що станеться, коли провести. Інвентаризація — нестача й надлишок (у штуках і гривнях), найбільші різниці й
// явне питання про непораховане; списання без причини — вибрати тут же
function ReviewSheet({ kind, lines, prodOf, uah, seeCost, blind, conflicts, unc, reason, busy, away, onReason, onConflicts, onClose, onPost }) {
  const inventory = kind === "inventory", writeoff = kind === "writeoff", income = kind === "income";
  const [rest, setRest] = useState("");
  const diffs = inventory ? lines.map((l) => { const p = prodOf(l.id); return { l, p, d: num(l.qty) - num(p.qty) }; }).filter((x) => x.d !== 0) : [];
  const minus = diffs.filter((x) => x.d < 0), plusL = diffs.filter((x) => x.d > 0);
  const sumQ = (a) => a.reduce((s, x) => s + x.d, 0), sumM = (a) => a.reduce((s, x) => s + x.d * num(x.p.cost), 0);
  const qty = lines.reduce((a, l) => a + num(l.qty), 0);
  const money = lines.reduce((a, l) => { const p = prodOf(l.id); return a + (income ? num(l.qty) * uah(l.buy, l.buyCur) : num(l.qty) * num(p.cost)); }, 0);
  const left = inventory ? unc?.left ?? null : null;
  const noReason = writeoff && !String(reason || "").trim();
  return (
    <Modal open onClose={onClose} className="modal--sheet pdoc-sheet" title={t("sd.review_" + kind)}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{t(inventory ? "sd.count_more" : "sd.back_to_doc")}</button>
        {conflicts > 0 ? <button type="button" className="btn btn--primary" onClick={onConflicts}><span className="ms">call_split</span>{t("sd.resolve")}</button>
          : <button type="button" className="btn btn--primary" disabled={busy || noReason || (inventory && left > 0 && !rest)} onClick={() => onPost(rest === "zero" ? "zero" : "")}>
            <span className="ms">check_circle</span>{t("doc.post_" + kind)}</button>}
      </>}>
      <div className="pdoc-form">
        {away && <p className="note note--amber note--sm"><span className="ms">cloud_off</span><span>{t("sd.review_offline")}</span></p>}
        {conflicts > 0 && <p className="note note--amber"><span className="ms">call_split</span><span>{t("sd.review_conflicts", { n: conflicts })}</span></p>}
        {inventory ? (
          <>
            <div className="pdoc-stats">
              <div><i>{t("sd.shortage")}</i><b className={minus.length ? "is-minus" : ""}>{fmtQty(sumQ(minus))}</b>{seeCost && <small className={minus.length ? "is-minus" : "fg-muted"}>{fmtMoney(sumM(minus))}</small>}</div>
              <div><i>{t("sd.surplus")}</i><b className={plusL.length ? "is-plus" : ""}>{plusL.length ? "+" : ""}{fmtQty(sumQ(plusL))}</b>{seeCost && <small className={plusL.length ? "is-plus" : "fg-muted"}>{plusL.length ? "+" : ""}{fmtMoney(sumM(plusL))}</small>}</div>
            </div>
            {diffs.length > 0 && (
              <div className="pdoc__list">
                {[...diffs].sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 8).map(({ l, p, d }) => (
                  <div key={l.id} className="pdoc-row is-static">
                    <span className="pdoc-row__n"><b>{p.name}</b><i>{t("sd.book_vs_count", { book: fmtQty(p.qty), count: fmtQty(l.qty) })}</i></span>
                    <span className={`chip ${d < 0 ? "chip--red" : "chip--green"}`}>{d > 0 ? "+" : ""}{fmtQty(d)}</span>
                  </div>
                ))}
              </div>
            )}
            {!diffs.length && <p className="pdoc-form__text">{t("sd.no_diffs")}</p>}
            {left > 0 && (
              <div>
                <p className="pdoc-form__text"><b className="fg">{t("sd.left_question", { n: left })}</b></p>
                <div className="pdoc-chips-wrap">
                  <button type="button" className={`pdoc-chip${rest === "keep" ? " is-on" : ""}`} onClick={() => setRest("keep")}>{rest === "keep" && <span className="ms">check</span>}{t("sd.left_keep")}</button>
                  <button type="button" className={`pdoc-chip${rest === "zero" ? " is-on" : ""}`} onClick={() => setRest("zero")}>{rest === "zero" && <span className="ms">check</span>}{t("sd.left_zero")}</button>
                </div>
                <p className="field__hint">{t(rest === "zero" ? "sd.left_zero_hint" : "sd.left_keep_hint")}</p>
              </div>
            )}
            {left === null && <p className="field__hint">{t("sd.left_unknown")}</p>}
            {blind && <p className="field__hint">{t("sd.blind_review")}</p>}
          </>
        ) : (
          <>
            <div className="pdoc-stats">
              <div><i>{t("sd.positions_label")}</i><b>{lines.length}</b><small>{t("sd.qty_total", { qty: fmtQty(qty) })}</small></div>
              {seeCost && <div><i>{t(income ? "sd.sum_buy" : "sd.sum_cost")}</i><b className={writeoff ? "is-minus" : ""}>{writeoff ? "−" : ""}{fmtMoney(money)}</b></div>}
            </div>
            {writeoff && <ReasonChips value={reason} onPick={onReason} onOther={onClose} />}
            {noReason && <p className="field__hint fg-danger">{t("sd.need_reason")}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
