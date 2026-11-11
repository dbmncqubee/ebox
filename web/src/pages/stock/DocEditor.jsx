// Запаси → документ (прихід, переміщення, списання, інвентаризація). Документ спільний: щойно в ньому з'явився перший товар, його
// бачать усі, кому дозволено цей вид документа (хто почав, хто ще працює, що й скільки додано — наживо), і будь-хто з
// них може продовжити й провести. Без зв'язку — видно останній відомий стан, дії чекають на пристрої (useDraft.js).
// Розбіжності після роботи без зв'язку — блок над рядками: для кожного товару обидва варіанти й вибір.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { money as fmtMoney, qty as fmtQty, num } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { EmptyNote, Modal, Select, SelectField } from "../../ui/index.js";
import { DataTable, ItemCell, actColumn } from "../../ui/DataTable.jsx";
import { ProductModal, CURRENCIES } from "../products/ProductModal.jsx";
import { useSuppliers } from "./SupplierModal.jsx";
import { useProductFind, FindResults } from "../../components/ProductFind.jsx";
import { beep, unlockSound } from "../../lib/beep.js";
import { local } from "../../lib/storage.js";
import { CameraScanner, sameCode, useHasCamera } from "../../components/CameraScanner.jsx";
import { conflictOptions } from "@shared/stockDraft.js";
import { useDraft } from "./useDraft.js";

// Чернетки старого зразка (до спільних документів жили лише на цьому пристрої) — Stock.jsx переносить їх у спільні
const draftKey = (storeId, kind) => `ebox:doc-draft:${storeId}:${kind}`;
export const readDraft = (storeId, kind) => { const d = local.json(draftKey(storeId, kind), null); return d && Array.isArray(d.rows) && d.rows.length ? d : null; };
export const dropDraft = (storeId, kind) => local.set(draftKey(storeId, kind), null);

const fix = (n) => String(Math.round(n * 1000) / 1000);
const pad = (n) => String(n).padStart(2, "0");
export const nowParts = () => { const d = new Date(); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; };
export const initOf = (p) => ({ buy: p.buy ? p.buy.price : "", buyCur: p.buy ? p.buy.currency : "UAH", sale: p.sale ? p.sale.price : "", saleCur: p.sale ? p.sale.currency : "UAH" });

export function DocEditor({ open, kind, request = false, data, ctx, storeId, uid, tick, onClose, onSaved, onMoved }) {
  const { toast, confirm, closeConfirm } = useApp();
  const seeCost = data.see_cost, canPrice = !!ctx.can.product_edit;
  const rate = parseFloat(data.rate) || 0;
  const income = kind === "income", writeoff = kind === "writeoff", inventory = kind === "inventory", transfer = kind === "transfer";
  const canSup = !!(ctx.can.product_add || ctx.can.product_edit);
  // переміщення: відправити — звідки свій склад, куди — інший; запит — куди свій склад, звідки — інший (змінити можна в шапці)
  const targets = data.targets || data.warehouses;
  const head0 = useMemo(() => {
    const mine = String(data.warehouses[0]?.id || "");
    const other = String(targets.find((w) => String(w.id) !== mine)?.id || "");
    if (kind !== "transfer") return { wh: mine };
    return request ? { wh: other, to: mine, req: "1" } : { wh: mine, to: other };
  }, [data.warehouses, kind, request]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useDraft({ storeId, kind, uid, open, tick, head0, onMoved, onError: (e) => e && toast(e, "error") });
  const { view, items, server } = d;
  const head = view.head, now = nowParts();
  const isReq = transfer && head.req === "1";        // запит товару: склад «звідки» відправить сам
  const docKind = isReq ? "request" : kind;           // тексти вікна: «Запит товару» / «Нове переміщення» …
  const blind = inventory && head.blind === "1";      // інвентаризація «наосліп»: облік не видно, доки рахують
  const closed = !!server && server.status !== "open";
  // без зв'язку: у браузері — запити не дійшли; у програмі для ПК — відповіла сама програма (останній відомий стан)
  const away = d.offline || !!server?.offline, unsent = d.pending + (server?.pending || 0);
  const [errors, setErrors] = useState({});
  const [rowErr, setRowErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [newProduct, setNewProduct] = useState(null);   // preset
  const box = useRef(null);
  useEffect(() => { if (open) { setQ(""); setErrors({}); setRowErr(null); } }, [open, uid]);

  const rows = view.lines.map((l) => ({ ...l, key: l.id, p: items[l.id] || { id: l.id, name: "…", sku: "", qty: 0, unit: "", cost: null } }));
  // на екрані — від нового до старого: щойно доданий чи відсканований товар (скан піднімає рядок — top) угорі
  const newestFirst = [...rows].reverse();
  const setH = (k) => (v) => d.act([{ type: "head", head: { [k]: v?.target ? v.target.value : v } }]);
  const sup = useSuppliers(storeId, "doc-supplier-modal", setH("supplier"));
  useEffect(() => {
    if (open && income && canSup) sup.load();
  }, [open, income, storeId]); // eslint-disable-line
  const focus = (id) => setTimeout(() => box.current?.querySelector(`[data-row="${id}"] [data-qty]`)?.select(), 0);
  const focusFind = () => setTimeout(() => box.current?.querySelector("[data-find]")?.focus(), 0);
  const change = (ops, prods) => { d.act(ops, prods); setRowErr(null); };
  // товар із пошуку: уже є в документі — у приході й списанні +1 (повторний скан; скан піднімає рядок угорі), інакше новий рядок угорі.
  // Скан (Enter) лишає курсор у пошуку — можна сканувати далі; клік мишею — курсор у кількість.
  const pick = (prod, scan) => {
    setQ("");
    if (view.lines.some((l) => l.id === prod.id)) {
      // повторний скан: +1 (у списанні — ще одна одиниця на списання); інвентаризація — рахуємо сканом
      if (!inventory || scan) change([{ type: "add", id: prod.id, d: "1", ...(scan ? { top: true } : {}) }], [prod]);
      if (scan) focusFind(); else focus(prod.id);
      return;
    }
    change([inventory && !scan ? { type: "set", id: prod.id, qty: fix(num(prod.qty)), init: initOf(prod) } : { type: "add", id: prod.id, d: "1", init: initOf(prod) }], [prod]);
    if (scan) focusFind(); else focus(prod.id);
  };
  const uah = (v, cur) => num(v) * (cur === "USD" ? rate : 1);
  const cost = (r) => num(r.p?.cost);
  const rowSum = (r) => (income ? num(r.qty) * uah(r.buy, r.buyCur) : writeoff || transfer ? num(r.qty) * cost(r) : (num(r.qty) - num(r.p.qty)) * cost(r));
  const total = rows.reduce((a, r) => a + rowSum(r), 0);
  const many = (server?.people.length || 0) > 1;

  const submit = async () => {
    if (busy) return;
    setErrors({}); setRowErr(null);
    if (!rows.length) { toast(t("doc.err_empty"), "error"); focusFind(); return; }
    setBusy(true);
    if (!(await d.settle())) { setBusy(false); toast(t("sd.err_unsent"), "error"); return; }
    const r = await api.post(`/api/stores/${storeId}/stock/drafts/${uid}/post`, { version: d.version() });
    setBusy(false);
    if (r.ok) { onSaved(r); return; }
    if (r.draft) d.takeServer(r.draft);
    if (r.errors) setErrors(r.errors);
    const ln = r.line !== undefined ? (r.draft?.state || view).lines[r.line] : null;
    if (ln) { setRowErr(ln.id); focus(ln.id); }
    if (r.error) toast(r.error, "error");
  };
  const drop = () => confirm({ title: t("doc.draft_drop"), text: t("sd.drop_confirm"), okLabel: t("doc.draft_drop"), icon: "delete",
    onOk: async () => {
      closeConfirm();
      const r = await api.post(`/api/stores/${storeId}/stock/drafts/${uid}/drop`);
      if (!r.ok) { toast(r.error, "error"); return; }
      onClose();
    } });
  const cols = [[t("doc.col_item")], [t(inventory ? "doc.col_fact" : "doc.col_qty")]];
  const money = (r, field, cur, label) => (
    <div className="combo">
      <input className="combo__input" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" value={r[field]} aria-label={label} disabled={closed}
        onChange={(e) => change([{ type: "price", id: r.id, [field]: e.target.value }])} />
      <Select value={r[cur]} onChange={(v) => change([{ type: "price", id: r.id, [cur]: v }])} options={CURRENCIES} ariaLabel={t("product.currency")} disabled={closed} />
    </div>
  );
  // хто почав і хто ще працює; документа на сервері ще немає — підказка, що його побачать інші
  const sub = server ? [t("sd.started", { who: server.author, time: server.started }), many ? t("sd.people", { names: server.people.join(", ") }) : ""].filter(Boolean).join(" · ")
    : t("sd.new_hint");
  return (
    <>
      <Modal open={open} onClose={() => onClose()} id="doc-modal" className="modal--doc" title={t((server ? "sd.title_" : "doc.new_") + docKind)} sub={sub}
        footer={<>
          {server && !closed && <button type="button" className="btn btn--ghost doc-drop" onClick={drop}><span className="ms">delete</span>{t("doc.draft_drop")}</button>}
          {closed ? <button type="button" className="btn" onClick={() => onClose()}>{t("sd.close")}</button>
            : <button type="button" className="btn btn--primary" disabled={busy || !rows.length || view.conflicts.length > 0} onClick={submit}>
              <span className="ms">check_circle</span>{t("doc.post_" + docKind)}</button>}
        </>}>
        <div className="modal__body" ref={box}>
          {(away || d.pending > 0) && (
            <p className={`note note--sm${away ? " note--amber" : ""}`} data-doc-sync>
              <span className="ms">{away ? "cloud_off" : "cloud_upload"}</span>
              <span>{away ? t("sd.offline", { n: unsent }) : t("sd.sending", { n: d.pending })}</span>
            </p>
          )}
          {closed && (
            <p className="note" data-doc-closed><span className="ms">{server.status === "posted" ? "task_alt" : "delete"}</span>
              <span>{server.status === "posted" ? t("sd.closed_posted", { who: server.closed_by || "—", number: server.number || "—" }) : t("sd.closed_dropped", { who: server.closed_by || "—" })}</span></p>
          )}
          {view.note && (
            <p className="note note--amber" data-doc-note><span className="ms">history</span>
              <span>{t(view.note.after === "posted" ? "sd.note_after_posted" : "sd.note_after_dropped", { by: view.note.by || "—", number: view.note.number || "—", who: view.note.who || "—" })}</span></p>
          )}
          <h3 className="section-title">{t("doc.head_" + docKind)}</h3>
          <fieldset className="doc-head" disabled={closed}>
            <div className={`field doc-head__date${errors.date ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="doc-date">{t("doc.date")}</label>
              <input className="field__input" id="doc-date" type="date" value={head.date || now.date} max={now.date}
                onChange={(e) => d.act([{ type: "head", head: { date: e.target.value, time: head.time || now.time } }])} />
              <p className="field__error">{errors.date?.[0] || ""}</p>
            </div>
            <div className="field doc-head__time">
              <label className="field__label" htmlFor="doc-time">{t("doc.time")}</label>
              <input className="field__input" id="doc-time" type="time" value={head.time || now.time}
                onChange={(e) => d.act([{ type: "head", head: { time: e.target.value, date: head.date || now.date } }])} />
            </div>
            {(data.warehouses.length > 1 || transfer) && (
              <div className="doc-head__pick">
                {/* склад — лише в порожньому документі: від нього залежать залишки в усіх рядках */}
                <SelectField label={t(transfer ? "doc.place_from" : "doc.place_" + kind)} value={head.wh} onChange={setH("wh")} disabled={closed || rows.length > 0}
                  hint={rows.length > 0 ? t("sd.wh_locked") : undefined}
                  options={(isReq ? targets.filter((w) => String(w.id) !== String(head.to)) : data.warehouses).map((w) => ({ value: String(w.id), label: w.name, icon: w.is_store ? "storefront" : "warehouse", sub: t(w.is_store ? "doc.place_store" : "doc.place_wh") }))} />
              </div>
            )}
            {transfer && (
              <div className="doc-head__pick">
                {/* куди — інший склад мережі (запит — свій склад); змінити можна й коли товари вже додано */}
                <SelectField label={t("doc.place_to")} value={head.to === head.wh ? "" : head.to || ""} onChange={setH("to")} disabled={closed}
                  error={errors.to?.[0]}
                  options={(isReq ? data.warehouses : targets).filter((w) => String(w.id) !== String(head.wh)).map((w) => ({ value: String(w.id), label: w.name, icon: w.is_store ? "storefront" : "warehouse", sub: t(w.is_store ? "doc.place_store" : "doc.place_wh") }))} />
              </div>
            )}
            {income && sup.list && (
              <div className="doc-head__pick">
                <SelectField label={t("doc.supplier")} value={head.supplier} onChange={sup.onSelect} options={sup.options} disabled={closed} />
              </div>
            )}
            <div className={`field doc-head__wide${errors.comment ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="doc-comment">{t(writeoff ? "doc.reason" : "doc.comment")}</label>
              <input className="field__input" id="doc-comment" type="text" autoComplete="off" maxLength={255} value={head.comment}
                placeholder={t(writeoff ? "doc.reason_ph" : income ? "doc.comment_ph_income" : "doc.comment_ph")} onChange={setH("comment")} />
              <p className="field__error">{errors.comment?.[0] || ""}</p>
            </div>
          </fieldset>

          {!closed && (
            <RowSearch storeId={storeId} whId={head.wh} value={q} autofocus canCreate={income && !!ctx.can.product_add}
              onChange={setQ} onPick={pick} onCreate={(v) => { setQ(""); setNewProduct(/^\d{4,}$/.test(v) ? { sku: v } : { name: v }); }} />
          )}

          <Conflicts list={view.conflicts} items={items} disabled={closed} onPick={(c, p) => change([{ type: "resolve", conflict: c.id, pick: p }])} />

          <h3 className="section-title">{t("doc.items")}{rows.length > 0 && <span className="eyebrow__count">{rows.length}</span>}</h3>
          <div className="doc-items">
            {rows.length > 0 && (
              <DataTable flat label={t("doc.items")} rows={newestFirst} rowKey={(r) => r.key}
                rowProps={(r) => ({ "data-row": r.key, className: rowErr === r.key ? "is-error" : "" })} columns={[
                  { key: "item", head: cols[0][0], w: "minmax(0, 1fr)", render: (r) => {
                    const diff = num(r.qty) - num(r.p.qty);
                    return <ItemCell name={r.p.name} sub={<>{t("doc.meta_sku", { sku: r.p.sku })}{!blind && <> · {t(inventory ? "doc.meta_book" : "doc.meta_now", { qty: fmtQty(r.p.qty), unit: r.p.unit })}</>}
                      {inventory && !blind && r.qty !== "" && <b className={`font-medium${diff < 0 ? " is-minus" : diff > 0 ? " is-plus" : ""}`}> · {t("doc.meta_diff", { qty: (diff > 0 ? "+" : "") + fmtQty(diff) })}</b>}
                      {many && r.who?.length > 0 && <> · {r.who.join(", ")}</>}</>} />;
                  } },
                  { key: "qty", head: cols[1][0], w: "11rem", render: (r) => (
                    <div className="qty-stepper doc-qty">
                      <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} disabled={closed || num(r.qty) <= 0}
                        onClick={() => change([{ type: "add", id: r.id, d: "-1" }])}><span className="ms">remove</span></button>
                      <input className="qty-stepper__input" data-qty type="number" min="0" step={r.p.whole ? "1" : "any"} inputMode="decimal" placeholder="0" disabled={closed}
                        value={r.qty} aria-label={cols[1][0]} onChange={(e) => change([{ type: "set", id: r.id, qty: e.target.value }])}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusFind(); } }} />
                      <span className="qty-stepper__unit">{r.p.unit}</span>
                      <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")} disabled={closed}
                        onClick={() => change([{ type: "add", id: r.id, d: "1" }])}><span className="ms">add</span></button>
                    </div>) },
                  ...(income && seeCost ? [{ key: "buy", head: t("doc.col_buy"), w: "10.5rem", wrap: 40, render: (r) => money(r, "buy", "buyCur", t("doc.col_buy")) }] : []),
                  ...(income && canPrice ? [{ key: "sale", head: t("doc.col_sale"), w: "10.5rem", wrap: 40, render: (r) => money(r, "sale", "saleCur", t("doc.col_sale")) }] : []),
                  actColumn(1, (r) => (
                    <div className="act-btns"><button type="button" className="icon-btn icon-btn--danger" title={t("doc.remove_line")} aria-label={t("doc.remove_line")} disabled={closed}
                      onClick={() => change([{ type: "del", id: r.id }])}><span className="ms">delete</span></button></div>
                  ), { sr: t("doc.remove_line") }),
                ]} />
            )}
            {!rows.length && <EmptyNote icon="inventory_2" box>{t("doc.no_lines")}</EmptyNote>}
            {rows.length > 0 && seeCost && !blind && (
              <div className="doc-items__foot">
                <span className="doc-total">{t("doc.total")}
                  <b className={inventory && total < 0 ? "is-minus" : inventory && total > 0 ? "is-plus" : ""}>{inventory && total > 0 ? "+" : ""}{fmtMoney(total)}</b></span>
              </div>
            )}
            {income && rows.length > 0 && (seeCost || canPrice) && <p className="field__hint">{t("doc.prices_hint")}</p>}
          </div>
        </div>
      </Modal>
      <ProductModal open={!!newProduct} mode="create" ctx={ctx} wh={head.wh} preset={newProduct} onClose={() => setNewProduct(null)}
        onSaved={async (id) => {
          setNewProduct(null);
          if (!id) return;
          const r = await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: head.wh, ids: id }));
          if (r.ok && r.items[0]) pick(r.items[0], false);
        }} />
      {sup.modal}
    </>
  );
}

// Розбіжності після роботи без зв'язку: кілька людей змінили той самий товар. Обидва варіанти з іменами й вибір:
// однакова кількість — «один раз» чи «кожне»; різна — залишити одну з двох або врахувати обидві; ціни — одні з двох
function Conflicts({ list, items, disabled, onPick }) {
  if (!list.length) return null;
  return (
    <section className="doc-conflicts" data-doc-conflicts aria-label={t("sd.conflicts_title")}>
      <p className="note note--amber"><span className="ms">call_split</span>
        <span><b className="font-semibold">{t("sd.conflicts_title")}</b> · {t("sd.conflicts_hint")}</span></p>
      {list.map((c) => {
        const p = items[c.product] || { name: "…", sku: "", unit: "" };
        const q = (v) => `${fmtQty(v)} ${p.unit}`.trim();
        const price = (v) => `${t("doc.col_buy")}: ${v.buy ? `${v.buy} ${v.buyCur}` : "—"} · ${t("doc.col_sale")}: ${v.sale ? `${v.sale} ${v.saleCur}` : "—"}`;
        const side = (s) => (c.type === "price" ? price(s.value) : s.value === null ? t("sd.side_removed")
          : num(c.base) && s.delta !== null ? `${q(s.value)} (${num(s.delta) > 0 ? "+" : ""}${fmtQty(s.delta)})` : q(s.value));
        const label = (o) => {
          const who = (o.pick === "b" ? c.b : c.a).who.join(", ");
          if (c.type === "price") return t("sd.pick_price", { who });
          if (o.once) return t("sd.pick_once", { qty: q(o.value) });
          if (o.each) return t("sd.pick_each", { qty: q(o.value) });
          if (o.pick === "both") return t("sd.pick_both", { qty: q(o.value) });
          return o.value === null ? t("sd.pick_removed", { who }) : t("sd.pick_keep", { qty: q(o.value), who });
        };
        return (
          <div className="doc-conflict" key={c.id} data-conflict={c.id}>
            <div className="doc-conflict__head"><b>{p.name}</b><span>{c.type === "price" ? t("sd.price_title") : t("doc.meta_sku", { sku: p.sku })}</span></div>
            <ul className="doc-conflict__sides">
              {[c.a, c.b].map((s, i) => (
                <li key={i}><span>{s.who.join(", ")}{s.offline && <i> · {t("sd.was_offline")}</i>}</span><b>{side(s)}</b></li>
              ))}
            </ul>
            {c.same && <p className="doc-conflict__ask">{t("sd.same_hint")}</p>}
            <div className="doc-conflict__picks">
              {conflictOptions(c).map((o) => (
                <button key={o.pick} type="button" className="btn" disabled={disabled} onClick={() => onPick(c, o.pick)}>{label(o)}</button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

// Поле пошуку товару: пишете назву або скануєте штрихкод — випадний список; Enter — точний артикул або перший знайдений.
// Не знайдено — у приході пропонуємо створити товар (з цим артикулом чи назвою).
function RowSearch({ storeId, whId, value, autofocus, canCreate, onChange, onPick, onCreate }) {
  const hasCamera = useHasCamera();
  const [camera, setCamera] = useState(false);
  // камера: точний артикул → +1 у документ (вікно сканує далі, поки його не закриють)
  const onCamera = async (code) => {
    const list = (await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: whId, q: code }))).items || [];
    const p = list.find((x) => sameCode(x.sku, code) || sameCode(x.code, code));
    if (!p) return { ok: false, text: t("doc.scan_unknown", { code }) };
    onPick(p, true);
    return { ok: true, text: t("doc.scan_added", { name: p.name }) };
  };
  const { found, active, box, findLater, close, listNow, navKey } = useProductFind(async (text) =>
    (await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: whId, q: text }))).items || []);
  const pick = (p, scan) => { close(); onPick(p, scan); };
  const create = () => { const v = value.trim(); close(); onCreate(v); };
  const onKey = async (e) => {
    if (navKey(e) || e.key !== "Enter") return;
    e.preventDefault(); e.stopPropagation();
    const v = value.trim();
    if (!v) return;
    const { list, fresh } = await listNow(v);
    const exact = list.find((p) => sameCode(p.sku, v) || sameCode(p.code, v));
    if (exact) pick(exact, true);
    else if (list.length) pick(list[fresh ? active : 0], true);
    else {
      // відскановано штрихкод, а такого товару немає — низький сигнал (вимикається в «Налаштування» → «Звук»)
      if (/^\d{4,}$/.test(v)) beep(false);
      if (canCreate) create();
    }
  };
  const isCode = /^\d{4,}$/.test(value.trim());
  return (
    <div className="doc-find" ref={box}>
      {/* підпис над полем — як «Дата», «Коментар»; значок — лупа (сканер на ПК просто «друкує» код у поле, окремого значка не треба) */}
      <label className="field__label doc-find__label" htmlFor="doc-find">{t("doc.find_label")}</label>
      <div className="search">
        <span className="ms search__icon" aria-hidden="true">search</span>
        <input className="search__input" id="doc-find" data-find data-autofocus={autofocus || undefined} type="text" autoComplete="off" spellCheck="false" placeholder={t("doc.find_ph")}
          value={value} onKeyDown={onKey}
          onChange={(e) => { onChange(e.target.value); findLater(e.target.value); }} />
        {hasCamera && (
          <button type="button" className="icon-btn icon-btn--sm search__camera" aria-label={t("scan.camera")} title={t("scan.camera")}
            onClick={() => { unlockSound(); setCamera(true); }}><span className="ms">photo_camera</span></button>
        )}
      </div>
      {hasCamera && <CameraScanner open={camera} repeat onClose={() => setCamera(false)} onCode={onCamera} />}
      {found && (
        <FindResults found={found} active={active} onLost={close} onPick={(p) => pick(p, false)}>
          {!found.length && !canCreate && <EmptyNote as="li">{t("search.nothing")}</EmptyNote>}
          {canCreate && value.trim() && !found.some((p) => p.sku === value.trim()) && (
            <li><button type="button" className="doc-result doc-result--new" onClick={create}>
              <span className="ms">add_box</span>
              <span>{isCode ? t(found.length ? "doc.create_sku_other" : "doc.create_sku", { q: value.trim() }) : t(found.length ? "doc.create_other" : "doc.create_new", { q: value.trim() })}</span>
            </button></li>
          )}
        </FindResults>
      )}
    </div>
  );
}
