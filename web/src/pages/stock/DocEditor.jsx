// Запаси → новий документ (прихід, списання, інвентаризація): дані документа, пошук товару, рядки.
import { useEffect, useRef, useState } from "react";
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
import { CameraScanner, useHasCamera } from "../../components/CameraScanner.jsx";

// Незавершений документ: щойно в ньому є хоч один рядок — зберігається на цьому пристрої (окремо для кожного магазину й виду);
// закрили вікно — над журналом панель «Незавершений прихід»: продовжити будь-коли або видалити. Проведено — чернетка зникає
export const draftKey = (storeId, kind) => `ebox:doc-draft:${storeId}:${kind}`;
export const readDraft = (storeId, kind) => { const d = local.json(draftKey(storeId, kind), null); return d && Array.isArray(d.rows) && d.rows.length ? d : null; };
export const dropDraft = (storeId, kind) => local.set(draftKey(storeId, kind), null);

const fix = (n) => String(Math.round(n * 1000) / 1000);
// ---------- Новий документ (як у Checkbox: дані документа зверху, під ними поле пошуку, далі рядки товарів) ----------
const pad = (n) => String(n).padStart(2, "0");
const nowParts = () => { const d = new Date(); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; };
let rowSeq = 0;

export function DocEditor({ open, kind, data, ctx, storeId, draft, onClose, onSaved }) {
  const { toast } = useApp();
  const seeCost = data.see_cost, canPrice = !!ctx.can.product_edit;
  const rate = parseFloat(data.rate) || 0;
  const income = kind === "income", writeoff = kind === "writeoff", inventory = kind === "inventory";
  const canSup = !!(ctx.can.product_add || ctx.can.product_edit);
  const [head, setHead] = useState({ date: "", time: "", wh: "", supplier: "", comment: "" });
  const [rows, setRows] = useState([]);
  const [errors, setErrors] = useState({});
  const [rowErr, setRowErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [newProduct, setNewProduct] = useState(null);   // preset
  const [was, setWas] = useState(false);
  const box = useRef(null);
  if (open !== was) {
    setWas(open);
    if (open) {
      // чернетка — продовжуємо з того самого місця (ті самі рядки, склад, постачальник, коментар)
      const fresh = { ...nowParts(), wh: String(data.warehouses[0]?.id || ""), supplier: "", comment: "" };
      setHead(draft ? { ...fresh, ...draft.head } : fresh);
      setRows(draft ? draft.rows.map((r) => ({ ...r, key: ++rowSeq })) : []);
      setQ(""); setErrors({}); setRowErr(null);
    }
  }
  // кожна зміна відкритого документа — у чернетку; рядків немає — чернетки теж немає
  useEffect(() => {
    if (!open || !was) return;
    if (rows.length) local.setJson(draftKey(storeId, kind), { head, rows: rows.map(({ key, ...r }) => r), at: new Date().toISOString() });
    else dropDraft(storeId, kind);
  }, [open, was, rows, head, storeId, kind]);
  const setH = (k) => (v) => setHead((h) => ({ ...h, [k]: v?.target ? v.target.value : v }));
  const sup = useSuppliers(storeId, "doc-supplier-modal", setH("supplier"));
  useEffect(() => {
    if (open && income && canSup) sup.load();
  }, [open, income, storeId]); // eslint-disable-line
  const focus = (key) => setTimeout(() => box.current?.querySelector(`[data-row="${key}"] [data-qty]`)?.select(), 0);
  const focusFind = () => setTimeout(() => box.current?.querySelector("[data-find]")?.focus(), 0);
  const patch = (key, p) => { setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r))); setRowErr(null); };
  // товар із пошуку: уже є в документі — у приході й списанні +1 (повторний скан), інакше новий рядок унизу.
  // Скан (Enter) лишає курсор у пошуку — можна сканувати далі; клік мишею — курсор у кількість.
  const pick = (prod, scan) => {
    setQ("");
    const twin = rows.find((r) => r.p.id === prod.id);
    if (twin) {
      // повторний скан: +1 (у списанні — ще одна одиниця на списання, тобто −1 на складі); інвентаризація — рахуємо сканом
      if (!inventory || scan) patch(twin.key, { qty: fix(num(twin.qty) + 1) });
      if (scan) focusFind(); else focus(twin.key);
      return;
    }
    const key = ++rowSeq;
    setRows((rs) => [...rs, { key, p: prod, qty: inventory && !scan ? fix(num(prod.qty)) : "1",
      buy: prod.buy ? prod.buy.price : "", buyCur: prod.buy ? prod.buy.currency : "UAH", sale: prod.sale ? prod.sale.price : "", saleCur: prod.sale ? prod.sale.currency : "UAH" }]);
    if (scan) focusFind(); else focus(key);
  };
  const removeRow = (key) => setRows((rs) => rs.filter((r) => r.key !== key));
  const uah = (v, cur) => num(v) * (cur === "USD" ? rate : 1);
  const cost = (r) => num(r.p?.cost);
  const rowSum = (r) => (!r.p ? 0 : income ? num(r.qty) * uah(r.buy, r.buyCur) : writeoff ? num(r.qty) * cost(r) : (num(r.qty) - num(r.p.qty)) * cost(r));
  const filled = rows;
  const total = filled.reduce((a, r) => a + rowSum(r), 0);

  const submit = async () => {
    if (busy) return;
    setErrors({}); setRowErr(null);
    if (!filled.length) { toast(t("doc.err_empty"), "error"); focusFind(); return; }
    setBusy(true);
    const d = await api.post(`/api/stores/${storeId}/stock`, { kind, warehouse_id: head.wh, supplier_id: head.supplier || null, comment: head.comment,
      date: head.date, time: head.time,
      lines: filled.map((r) => ({ id: r.p.id, qty: r.qty, buy_price: r.buy, buy_currency: r.buyCur, sale_price: r.sale, sale_currency: r.saleCur })) });
    setBusy(false);
    if (d.ok) { dropDraft(storeId, kind); onSaved(d); return; }
    if (d.errors) setErrors(d.errors);
    if (d.line !== undefined && filled[d.line]) { setRowErr(filled[d.line].key); focus(filled[d.line].key); }
    if (d.error) toast(d.error, "error");
  };
  const cols = [[t("doc.col_item")], [t(inventory ? "doc.col_fact" : "doc.col_qty")],
    ...(income && seeCost ? [[t("doc.col_buy")]] : []), ...(income && canPrice ? [[t("doc.col_sale")]] : [])];
  const money = (key, r, field, cur, label) => (
    <div className="combo">
      <input className="combo__input" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" value={r[field]} aria-label={label}
        onChange={(e) => patch(key, { [field]: e.target.value })} />
      <Select value={r[cur]} onChange={(v) => patch(key, { [cur]: v })} options={CURRENCIES} ariaLabel={t("product.currency")} />
    </div>
  );
  return (
    <>
      <Modal open={open} onClose={onClose} id="doc-modal" className="modal--doc" title={t("doc.new_" + kind)}
        footer={<button type="button" className="btn btn--primary" disabled={busy || !filled.length} onClick={submit}><span className="ms">check_circle</span>{t("doc.post_" + kind)}</button>}>
        <div className="modal__body" ref={box}>
          <h3 className="section-title">{t("doc.head_" + kind)}</h3>
          <div className="doc-head">
            <div className={`field doc-head__date${errors.date ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="doc-date">{t("doc.date")}</label>
              <input className="field__input" id="doc-date" type="date" value={head.date} max={nowParts().date} onChange={setH("date")} />
              <p className="field__error">{errors.date?.[0] || ""}</p>
            </div>
            <div className="field doc-head__time">
              <label className="field__label" htmlFor="doc-time">{t("doc.time")}</label>
              <input className="field__input" id="doc-time" type="time" value={head.time} onChange={setH("time")} />
            </div>
            {data.warehouses.length > 1 && (
<div className="doc-head__pick">
              <SelectField label={t("doc.place_" + kind)} value={head.wh} onChange={(v) => { setH("wh")(v); setRows([]); }}
                options={data.warehouses.map((w) => ({ value: String(w.id), label: w.name, icon: w.is_store ? "storefront" : "warehouse",
                  sub: t(w.is_store ? "doc.place_store" : "doc.place_wh") }))} />
              </div>
            )}
            {income && sup.list && (
              <div className="doc-head__pick">
                <SelectField label={t("doc.supplier")} value={head.supplier} onChange={sup.onSelect} options={sup.options} />
              </div>
            )}
            <div className={`field doc-head__wide${errors.comment ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="doc-comment">{t(writeoff ? "doc.reason" : "doc.comment")}</label>
              <input className="field__input" id="doc-comment" type="text" autoComplete="off" maxLength={255} value={head.comment}
                placeholder={t(writeoff ? "doc.reason_ph" : income ? "doc.comment_ph_income" : "doc.comment_ph")} onChange={setH("comment")} />
              <p className="field__error">{errors.comment?.[0] || ""}</p>
            </div>
          </div>

          <RowSearch storeId={storeId} whId={head.wh} value={q} autofocus canCreate={income && !!ctx.can.product_add}
            onChange={setQ} onPick={pick} onCreate={(v) => { setQ(""); setNewProduct(/^\d{4,}$/.test(v) ? { sku: v } : { name: v }); }} />

          <h3 className="section-title">{t("doc.items")}{rows.length > 0 && <span className="eyebrow__count">{rows.length}</span>}</h3>
          <div className="doc-items">
            {rows.length > 0 && (
              <DataTable flat label={t("doc.items")} rows={rows} rowKey={(r) => r.key}
                rowProps={(r) => ({ "data-row": r.key, className: rowErr === r.key ? "is-error" : "" })} columns={[
                  { key: "item", head: cols[0][0], w: "minmax(0, 1fr)", render: (r) => {
                    const diff = num(r.qty) - num(r.p.qty);
                    return <ItemCell name={r.p.name} sub={<>{t("doc.meta_sku", { sku: r.p.sku })} · {t(inventory ? "doc.meta_book" : "doc.meta_now", { qty: fmtQty(r.p.qty), unit: r.p.unit })}
                      {inventory && r.qty !== "" && <b className={`font-medium${diff < 0 ? " is-minus" : diff > 0 ? " is-plus" : ""}`}> · {t("doc.meta_diff", { qty: (diff > 0 ? "+" : "") + fmtQty(diff) })}</b>}</>} />;
                  } },
                  { key: "qty", head: cols[1][0], w: "11rem", render: (r) => (
                    <div className="qty-stepper doc-qty">
                      <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} disabled={num(r.qty) <= 0}
                        onClick={() => patch(r.key, { qty: fix(Math.max(0, num(r.qty) - 1)) })}><span className="ms">remove</span></button>
                      <input className="qty-stepper__input" data-qty type="number" min="0" step={r.p.whole ? "1" : "any"} inputMode="decimal" placeholder="0"
                        value={r.qty} aria-label={cols[1][0]} onChange={(e) => patch(r.key, { qty: e.target.value })}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusFind(); } }} />
                      <span className="qty-stepper__unit">{r.p.unit}</span>
                      <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")}
                        onClick={() => patch(r.key, { qty: fix(num(r.qty) + 1) })}><span className="ms">add</span></button>
                    </div>) },
                  ...(income && seeCost ? [{ key: "buy", head: t("doc.col_buy"), w: "10.5rem", wrap: 40, render: (r) => money(r.key, r, "buy", "buyCur", t("doc.col_buy")) }] : []),
                  ...(income && canPrice ? [{ key: "sale", head: t("doc.col_sale"), w: "10.5rem", wrap: 40, render: (r) => money(r.key, r, "sale", "saleCur", t("doc.col_sale")) }] : []),
                  actColumn(1, (r) => (
                    <div className="act-btns"><button type="button" className="icon-btn icon-btn--danger" title={t("doc.remove_line")} aria-label={t("doc.remove_line")}
                      onClick={() => removeRow(r.key)}><span className="ms">delete</span></button></div>
                  ), { sr: t("doc.remove_line") }),
                ]} />
            )}
            {!rows.length && <EmptyNote icon="barcode_scanner" box>{t("doc.no_lines")}</EmptyNote>}
            {rows.length > 0 && seeCost && (
              <div className="doc-items__foot">
                <span className="doc-total">{t("doc.total")}
                  <b className={inventory && total < 0 ? "is-minus" : inventory && total > 0 ? "is-plus" : ""}>{inventory && total > 0 ? "+" : ""}{fmtMoney(total)}</b></span>
              </div>
            )}
            {income && filled.length > 0 && (seeCost || canPrice) && <p className="field__hint">{t("doc.prices_hint")}</p>}
          </div>
        </div>
      </Modal>
      <ProductModal open={!!newProduct} mode="create" ctx={ctx} wh={head.wh} preset={newProduct} onClose={() => setNewProduct(null)}
        onSaved={async (id) => {
          setNewProduct(null);
          if (!id) return;
          const d = await api.get(api.url(`/api/stores/${storeId}/products/find`, { doc: 1, wh: head.wh, ids: id }));
          if (d.ok && d.items[0]) pick(d.items[0], false);
        }} />
      {sup.modal}
    </>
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
    const p = list.find((x) => x.sku === code);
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
    const exact = list.find((p) => p.sku === v);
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
      <div className="search">
        <span className="ms search__icon" aria-hidden="true">{hasCamera ? "search" : "barcode_scanner"}</span>
        <input className="search__input" data-find data-autofocus={autofocus || undefined} type="text" autoComplete="off" spellCheck="false" placeholder={t("doc.find_ph")} aria-label={t("doc.col_item")}
          value={value} onKeyDown={onKey}
          onChange={(e) => { onChange(e.target.value); findLater(e.target.value); }} />
        {hasCamera && (
          <button type="button" className="icon-btn icon-btn--sm search__camera" aria-label={t("scan.camera")} title={t("scan.camera")}
            onClick={() => { unlockSound(); setCamera(true); }}><span className="ms">barcode_scanner</span></button>
        )}
      </div>
      {hasCamera && <CameraScanner open={camera} onClose={() => setCamera(false)} onCode={onCamera} />}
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

// ---------- Перегляд проведеного документа ----------
