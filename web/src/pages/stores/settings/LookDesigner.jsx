// Вікно «Вигляд товарів» (налаштування магазину → «Таблиці» → «Налаштувати»),
// як конструктори чека й етикеток. Дві вкладки:
//   «Таблиця» — розмір тексту, шаблони, колонки (увімкнути; B / I — жирний і курсив; вирівнювання; порядок — перетягнути за ⠿,
//               стрілки, клавіші ↑ ↓ на ⠿); праворуч — приклад: усі ввімкнені колонки (не вміщаються — приклад зменшується);
//   «Картки»  — розмір тексту, розмір картки, форма фото (і обрізати чи показати цілком), рядків назви, поля й порядок;
//               праворуч — картки на вигаданих товарах.
// Шрифт (випадний список) — спільний для таблиці й карток.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { money } from "../../../lib/format.js";
import { scrollerOf } from "../../../lib/virtual.js";
import { tableLook } from "../../../lib/fonts.js";
import { FontSelect } from "../../../components/FontSelect.jsx";
import { useApp } from "../../../app/state.jsx";
import { Modal, Segmented, Switch } from "../../../ui/index.js";
import { DataTable } from "../../../ui/DataTable.jsx";
import { ProductCard, cardsLook, productColumns } from "../../products/ProductList.jsx";
import { PRODUCT_COLS, CARD_FIELDS, CARD_PHOTOS, COL_PRESETS, FONT_SIZES, defaultTable, isPreset, presetCols } from "@shared/productTable.js";

// мініатюра формату «4/3»: прямокутник цих пропорцій, вписаний у 40 × 32 px
const ratioBox = (v) => { const [a, b] = v.split("/").map(Number), k = Math.min(40 / a, 32 / b); return { width: a * k, height: b * k }; };
const move = (list, from, to) => { const next = list.slice(); const [x] = next.splice(from, 1); next.splice(to, 0, x); return next; };

export default function LookDesigner({ open, storeId, onClose, onSaved }) {
  const { toast, withBusy, confirm, closeConfirm } = useApp();
  const base = `/api/stores/${storeId}/product-table`;
  const [tb, setTb] = useState(null);           // { cols, font, size, cards }
  const [canEdit, setCanEdit] = useState(false);
  const [tab, setTab] = useState("table");
  const dirty = useRef(false);
  useEffect(() => {
    if (!open) return;
    setTb(null); setTab("table"); dirty.current = false;
    api.get(base).then((x) => { if (x.ok) { setTb(x.table); setCanEdit(!!x.can_edit); } });
  }, [open, base]);
  const change = (fn) => { dirty.current = true; setTb((cur) => ({ ...cur, ...fn(cur) })); };
  const card = (patch) => change((cur) => ({ cards: { ...cur.cards, ...patch } }));
  const tryClose = () => {
    if (!dirty.current) { onClose(); return; }
    confirm({ title: t("lbd.unsaved"), text: t("lbd.unsaved_text"), okLabel: t("lbd.discard"), icon: "close", onOk() { closeConfirm(); onClose(); } });
  };
  // «Як за замовчуванням» — лише відкрита вкладка: «Таблиця» (колонки й розмір тексту) або «Картки»; шрифт спільний — лишається
  const reset = () => confirm({
    title: t(tab === "table" ? "pcol.reset_table_title" : "pcol.reset_cards_title"),
    text: t(tab === "table" ? "pcol.reset_table_text" : "pcol.reset_cards_text"), okLabel: t("pcol.reset"), icon: "restart_alt",
    onOk() {
      closeConfirm();
      const d = defaultTable();
      change(() => (tab === "table" ? { cols: d.cols, size: d.size } : { cards: d.cards }));
    } });
  const save = async () => {
    const r = await withBusy(() => api.post(base, tb));
    if (!r.ok) { toast(r.error, "error"); return; }
    dirty.current = false;
    toast(r.message, "success");
    onSaved?.();
    onClose();
  };
  const ro = !canEdit;
  const c = tb?.cards;
  const sizeRange = (value, onChange, data) => (
    <div className="lbd__range">
      <span className="tld__range-label">{t("pcol.size")}</span>
      <input type="range" min={FONT_SIZES.min} max={FONT_SIZES.max} step="1" value={value} aria-label={t("pcol.size")} data-look-size={data}
        onChange={(e) => onChange(Number(e.target.value))} />
      <span className="lbd__range-val tld__range-val">{value} px</span>
    </div>
  );
  return (
    <Modal open={open} onClose={tryClose} id="table-designer" className="modal--designer modal--designer-tb" title={t("pcol.title")}
      sub={tb ? `${tb.font} · ${t("pcol.tab_table")} ${tb.size} px · ${t("pcol.tab_cards")} ${c.size} px` : ""} selfScroll
      footer={(
        <>
          <button type="button" className="btn btn--text mr-auto" onClick={reset} disabled={ro}><span className="ms">restart_alt</span>{t("pcol.reset")}</button>
          <button type="button" className="btn" onClick={tryClose}>{t("btn.cancel")}</button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={ro || !tb} data-table-save><span className="ms">save</span>{t("btn.save_short")}</button>
        </>
      )}>
      {tb && (
        <div className="tld" data-autofocus tabIndex={-1}>
          {/* угорі — приклад у справжньому масштабі (широка таблиця гортається вбік) */}
          <section className={`tld__preview${tab === "cards" ? " tld__preview--cards" : ""}`} aria-label={t("pcol.preview")}>
            <div className="tld__preview-head">
              <Segmented name="look-tab" value={tab} onChange={setTab} ariaLabel={t("pcol.title")}
                options={[{ value: "table", icon: "table_rows", label: t("pcol.tab_table") }, { value: "cards", icon: "grid_view", label: t("pcol.tab_cards") }]} />
              <p className="lbd__sub">{t(tab === "table" ? "pcol.preview_hint" : "pcol.preview_cards_hint")}</p>
            </div>
            {tab === "table" ? <TablePreview tb={tb} /> : <CardsPreview tb={tb} />}
          </section>
          {/* знизу — загальне (шрифт, розмір, шаблони) ліворуч і колонки / поля праворуч */}
          <fieldset className="tld__body" disabled={ro}>
          <div className="tld__settings">
            <fieldset className="lbd__group">
              <legend className="lbd__legend">{t("font.title")}</legend>
              <FontSelect value={tb.font} onChange={(v) => change(() => ({ font: v }))} />
              <p className="lbd__sub">{t("pcol.font_both")}</p>
            </fieldset>
            {tab === "table" ? (
              <>
                <fieldset className="lbd__group">
                  <legend className="lbd__legend">{t("pcol.text")}</legend>
                  {sizeRange(tb.size, (v) => change(() => ({ size: v })), "table")}
                </fieldset>
                <fieldset className="lbd__group">
                  <legend className="lbd__legend">{t("pcol.presets")}</legend>
                  <div className="colcfg__presets">
                    {Object.keys(COL_PRESETS).map((name) => (
                      <button key={name} type="button" className={`chip-btn${isPreset(tb.cols, name) ? " is-on" : ""}`} data-col-preset={name}
                        onClick={() => change((cur) => ({ cols: presetCols(name, cur.cols) }))}>{t(`pcol.preset_${name}`)}</button>
                    ))}
                  </div>
                </fieldset>
              </>
            ) : (
              <>
                <fieldset className="lbd__group">
                  <legend className="lbd__legend">{t("pcol.text")}</legend>
                  {sizeRange(c.size, (v) => card({ size: v }), "cards")}
                </fieldset>
                {/* розмір картки однаковий завжди — обирається лише формат (пропорції фото), як 4:3 */}
                <fieldset className="lbd__group">
                  <legend className="lbd__legend">{t("pcol.card_photo")}</legend>
                  <div className="card-formats" role="radiogroup" aria-label={t("pcol.card_photo")}>
                    {CARD_PHOTOS.map((v) => (
                      <label key={v} className="card-format">
                        <input type="radio" name="card-photo" value={v} checked={c.photo === v} onChange={() => card({ photo: v })} />
                        <span className="card-format__pic" aria-hidden="true">
                          {v === "none" ? <span className="ms">hide_image</span> : <i style={ratioBox(v)} />}
                        </span>
                        <span className="card-format__name">{v === "none" ? t("pcol.photo_none") : v.replace("/", ":")}</span>
                      </label>
                    ))}
                  </div>
                  <p className="lbd__sub">{t("pcol.card_format_hint")}</p>
                  {c.photo !== "none" && (
                    <Segmented name="card-fit" value={c.fit} onChange={(v) => card({ fit: v })} className="w-full" ariaLabel={t("pcol.card_photo")}
                      options={[{ value: "cover", icon: "crop", label: t("pcol.fit_cover") }, { value: "contain", icon: "fit_screen", label: t("pcol.fit_contain") }]} />
                  )}
                </fieldset>
              </>
            )}
          </div>
          <div className="tld__cols">
            {tab === "table" ? (
              <fieldset className="lbd__group">
                <legend className="lbd__legend">{t("pcol.list")}</legend>
                <p className="lbd__sub">{t("pcol.list_hint")}</p>
                <FieldList items={tb.cols} defs={PRODUCT_COLS} ro={ro} onChange={(fn) => change((cur) => ({ cols: fn(cur.cols) }))}
                  hints={["photo", "code", "name", "cat", "plu", "buy", "qty"]} />
              </fieldset>
            ) : (
              <fieldset className="lbd__group">
                <legend className="lbd__legend">{t("pcol.card_fields")}</legend>
                <p className="lbd__sub">{t("pcol.card_fields_hint")}</p>
                <FieldList items={c.fields} defs={CARD_FIELDS} ro={ro} onChange={(fn) => card({ fields: fn(c.fields) })} hints={["name", "cat", "buy", "sku"]} hintPrefix="pcol.chint_" />
              </fieldset>
            )}
          </div>
          </fieldset>
        </div>
      )}
    </Modal>
  );
}

// Список колонок / полів: перемикач, B / I (жирний, курсив — як в етикетці), вирівнювання (ліворуч / по центру / праворуч), порядок — перетягнути за ⠿ (миша, палець;
// біля краю список гортається), стрілки чи клавіші ↑ ↓ на ⠿. Слухаємо вікно, а не саму ручку: React переставляє рядок
// у DOM — і ручка втрачала б захоплення вказівника
const STYLES = [[2, "bold", "format_bold"], [3, "italic", "format_italic"]];
const ALIGN_BTNS = [["l", "format_align_left", "pcol.align_l"], ["c", "format_align_center", "pcol.align_c"], ["r", "format_align_right", "pcol.align_r"]];
function FieldList({ items, defs, ro, onChange, hints = [], hintPrefix = "pcol.hint_" }) {
  const listRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const fixed = new Set(defs.filter((d) => d.fixed).map((d) => d.key));
  const shift = (key, by) => onChange((cur) => {
    const from = cur.findIndex(([k]) => k === key), to = from + by;
    return to < 0 || to >= cur.length ? cur : move(cur, from, to);
  });
  const toggle = (key, on) => onChange((cur) => cur.map((x) => (x[0] === key ? [x[0], on, x[2], x[3]] : x)));
  const flip = (key, at) => onChange((cur) => cur.map((x) => (x[0] === key ? x.map((v, j) => (j === at ? !v : v)) : x)));
  const align = (key, a) => onChange((cur) => cur.map((x) => (x[0] === key ? [x[0], x[1], x[2], x[3], a] : x)));
  const startDrag = (e, key) => {
    if (ro || e.button > 0) return;
    e.preventDefault();
    setDrag(key);
    const box = scrollerOf(listRef.current);
    const onMove = (ev) => {
      const y = ev.clientY;
      if (box) { const b = box.getBoundingClientRect(); if (y < b.top + 48) box.scrollTop -= 12; else if (y > b.bottom - 48) box.scrollTop += 12; }
      const rows = [...listRef.current.querySelectorAll("[data-col-row]")];
      onChange((cur) => {
        const from = cur.findIndex(([k]) => k === key);
        let to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
        if (to < 0) to = rows.length - 1; else if (to > from) to -= 1;
        return to === from ? cur : move(cur, from, to);
      });
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  };
  return (
    <ol className="colcfg" ref={listRef} data-cols-list>
      {items.map(([k, on, ...style], i) => (
        <li key={k} data-col-row={k} className={`colcfg__row${drag === k ? " is-drag" : ""}${on ? "" : " is-off"}`}>
          <button type="button" className="colcfg__grip" aria-label={t("pcol.drag", { name: t(`pcol.${k}`) })} title={t("pcol.drag", { name: t(`pcol.${k}`) })}
            onPointerDown={(e) => startDrag(e, k)}
            onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); shift(k, e.key === "ArrowUp" ? -1 : 1); } }}>
            <span className="ms">drag_indicator</span>
          </button>
          <Switch checked={on} onChange={(v) => toggle(k, v)} disabled={fixed.has(k)} className="colcfg__switch">
            <span className="colcfg__text">
              <span className="colcfg__name">{t(`pcol.${k}`)}</span>
              {hints.includes(k) && <span className="colcfg__hint">{t(`${hintPrefix}${k}`)}</span>}
            </span>
          </Switch>
          <span className="colcfg__move">
            <button type="button" className="icon-btn" disabled={i === 0} aria-label={t("pcol.up")} title={t("pcol.up")} onClick={() => shift(k, -1)}>
              <span className="ms">keyboard_arrow_up</span></button>
            <button type="button" className="icon-btn" disabled={i === items.length - 1} aria-label={t("pcol.down")} title={t("pcol.down")} onClick={() => shift(k, 1)}>
              <span className="ms">keyboard_arrow_down</span></button>
          </span>
          {/* другим рядочком, як панель етикетки: жирний / курсив (натиснута — увімкнено; у фото тексту немає) і вирівнювання */}
          <span className="colcfg__tools">
            {k !== "photo" && STYLES.map(([at, key, icon]) => (
              <button key={key} type="button" className="icon-btn label-el__toggle" aria-pressed={!!style[at - 2]} data-col-style={key}
                title={`${t("lbd." + key)}: ${t(`pcol.${k}`)}`} aria-label={`${t("lbd." + key)}: ${t(`pcol.${k}`)}`} onClick={() => flip(k, at)}>
                <span className="ms">{icon}</span></button>
            ))}
            {k !== "photo" && <span className="colcfg__sep" aria-hidden="true" />}
            {ALIGN_BTNS.map(([a, icon, label]) => (
              <button key={a} type="button" className="icon-btn label-el__toggle" aria-pressed={(style[2] || "c") === a} data-col-align={a}
                title={`${t(label)}: ${t(`pcol.${k}`)}`} aria-label={`${t(label)}: ${t(`pcol.${k}`)}`} onClick={() => align(k, a)}>
                <span className="ms">{icon}</span></button>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}

// ---------- приклади праворуч ----------
const NOOP = { current: { cart() {}, edit() {}, label() {}, photos() {}, info() {}, cat() {} } };
const useCats = () => useMemo(() => new Map([[1, { id: 1, name: t("pcol.demo_cat1"), path: t("pcol.demo_cat1") }], [2, { id: 2, name: t("pcol.demo_cat2"), path: t("pcol.demo_cat2") }]]), []);
function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

// Таблиця: три вигадані товари, УСІ ввімкнені колонки й кнопки дій — як на сторінці «Товари». Не вміщається — зменшується, щоб було видно всю
// (як папір у конструкторі чека), але не дрібніше за 30 %
function TablePreview({ tb }) {
  const rows = useMemo(() => demoRows(), []);
  const box = useRef(null);
  const avail = useWidth(box);
  const cats = useCats();
  const columns = productColumns({ cols: tb.cols, size: tb.size, canSell: true, sellLocked: false, canCost: true, hasCats: true, hasCode: true,
    catOf: (r) => [cats.get(r.category_id)].filter(Boolean), catOn: null, act: NOOP, slots: { info: true, photo: true, cart: true, edit: true }, fit: false });
  // ширина прикладу — та сама найменша ширина, що в справжньої таблиці
  const min = columns.minWidth;
  const look = tableLook(tb);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  // не дрібніше за 75 % — текст лишається читабельним, решта колонок — прокруткою вбік
  const zoom = avail ? Math.max(0.75, Math.min(1, avail / (min * rem))) : 1;    // таблиця заповнює ширину рівно: без пустоти збоку
  return (
    <>
      {zoom < 1 && <p className="tld__zoom"><span className="ms">zoom_out</span>{t("pcol.zoom", { n: Math.round(zoom * 100) })}</p>}
      <div className="tld__paper" ref={box} data-cols-preview>
        <DataTable flat ownAlign cards={false} label={t("pcol.preview")} columns={columns} rows={rows} className={look.className}
          style={{ ...look.style, width: zoom < 1 ? `${min}rem` : undefined, minWidth: `${min}rem`, zoom }}
          sig={() => `${tb.font}|${tb.size}|${JSON.stringify(tb.cols)}`} />
      </div>
    </>
  );
}

// Картки: ті самі вигадані товари справжньою сіткою карток (ширина, фото, поля — як буде на сторінці «Товари»)
function CardsPreview({ tb }) {
  const rows = useMemo(() => demoRows(), []);
  const cats = useCats();
  const cv = cardsLook(tb);
  return (
    <div className="tld__cards" data-cards-preview>
      <section className={cv.className} style={cv.style}>
        {rows.map((r) => (
          <ProductCard key={r.id} r={r} canSell sellLocked={false} act={NOOP} cats={[cats.get(r.category_id)].filter(Boolean)} catOn="" fields={cv.fields} photo={cv.photo} />
        ))}
      </section>
    </div>
  );
}

// вигадані фото — м'які градієнти (як заглушки товарів на знімках «Допомоги»)
const demoPhoto = (a, b) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><circle cx="200" cy="150" r="70" fill="#fff" fill-opacity=".28"/></svg>`)}`;
function demoRows() {
  const m = (v) => ({ uah: money(v), orig: null });
  const base = { is_recipe: false, excise: false, qty_positive: true, promo: null, photo_count: 1, cart: {}, form: {}, label: { weighed: false } };
  return [
    { ...base, id: 1, number: 1, sku: "2000000000017", code: "KM-250", uktzed: "0901219000", plu: null, name: t("pcol.demo1"), unit_label: t("unit.pcs"),
      qty: "26", low: false, min: "5", purchase: m(120), sale: m(189), market: m(199), description: t("pcol.demo1_desc"), category_id: 1, photo: demoPhoto("#a1714f", "#5b3a29"),
      params: [[t("pcol.demo_p1"), "250 г"], [t("pcol.demo_p2"), t("pcol.demo_p2v")]] },
    { ...base, id: 2, number: 2, sku: "2200012000000", code: "", uktzed: "0406902100", plu: 12, name: t("pcol.demo2"), unit_label: t("unit.kg"),
      qty: "3.5", low: true, min: "5", purchase: m(310), sale: m(420), market: m(449), promo: { badge: "−10%", price: money(378), until: null }, description: t("pcol.demo2_desc"),
      category_id: 2, params: [], label: { weighed: true }, photo: demoPhoto("#f2c94c", "#d89b2b") },
    { ...base, id: 3, number: 3, sku: "4820000000031", code: "MW-15", uktzed: "2201101100", plu: null, name: t("pcol.demo3"), unit_label: t("unit.pcs"),
      qty: "48", low: false, min: "12", purchase: m(14), sale: m(22), description: "", category_id: null, params: [], photo: demoPhoto("#9cc9e6", "#4b8cc2") },
  ];
}
