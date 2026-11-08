// Фільтри товарів (кнопка-іконка «Фільтри» на сторінці товарів): категорія, назва, ціна продажу від / до (у гривнях
// чи доларах), дата додавання від / до і сортування. Застосовуються лише кнопкою «Показати». Під панеллю — обрані фільтри «чіпами» з хрестиком (прибрати один) і «Скинути все».
import { useState } from "react";
import { t } from "../../lib/i18n.js";
import { Modal, Select, SelectField, TextField } from "../../ui/index.js";
import { CURRENCIES } from "./ProductModal.jsx";
import { CategoryField } from "../../components/Categories.jsx";

export const NO_FILTERS = { cat: "", name: "", price_from: "", price_to: "", price_cur: "UAH", date_from: "", date_to: "", sort: "" };
const SORTS = ["", "name", "price_asc", "price_desc", "new", "old"];
const SORT_ICON = { "": "tag", name: "sort_by_alpha", price_asc: "arrow_upward", price_desc: "arrow_downward", new: "schedule", old: "history" };
const day = (s) => (s ? s.split("-").reverse().join(".") : "");

// товарів у категорії разом з підкатегоріями (фільтр показує і їх)
const totals = (list) => {
  const n = Object.fromEntries(list.map((c) => [c.id, c.n]));
  const parent = Object.fromEntries(list.map((c) => [c.id, c.parent_id]));
  for (const c of list) for (let p = parent[c.id]; p; p = parent[p]) n[p] += c.n;
  return n;
};

// скільки фільтрів обрано (бейдж на кнопці)
export const filterCount = (f) => [f.cat, f.name?.trim(), f.price_from || f.price_to, f.date_from || f.date_to, f.sort].filter(Boolean).length;

export function FiltersModal({ open, value, cats, onApply, onClose }) {
  const [f, setF] = useState(value);
  const [was, setWas] = useState(false);
  if (open !== was) { setWas(open); if (open) setF(value); }
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal open={open} onClose={onClose} id="filters-products" className="modal--wide" title={t("flt.title")}
      footer={<>
        <button type="button" className="btn btn--text mr-auto" onClick={() => setF(NO_FILTERS)} disabled={!filterCount(f)}>
          <span className="ms">filter_alt_off</span>{t("flt.reset")}</button>
        <button type="button" className="btn btn--primary" data-filters-apply onClick={() => onApply(f)}>{t("flt.apply")}</button>
      </>}>
      <div className="modal__body flt-grid">
        {/* компактно (влазить і на низькому екрані): категорія й сортування поруч, далі назва, далі ціна й дата поруч */}
        {cats.list?.length > 0 && <CategoryField cats={cats} value={f.cat} onChange={set("cat")} none={t("cat.all")} extra={[{ value: "none", label: t("cat.none") }]}
          counts={totals(cats.list)} wideTo=".flt-grid" />}
        <SelectField label={t("flt.sort")} value={f.sort} onChange={set("sort")}
          options={SORTS.map((s) => ({ value: s, icon: SORT_ICON[s], label: t("flt.sort_" + (s || "default")) }))} />
        <TextField label={t("flt.name")} placeholder={t("flt.name_hint")} value={f.name} maxLength={200} autoComplete="off" fieldClass="flt-grid__wide"
          onChange={set("name")} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onApply(f); } }} />
        {/* ціна й дата — кожна окремим рядком на всю ширину: два поля поруч з тим самим відступом, що й між колонками */}
        <div className="field flt-grid__wide">
          <span className="field__label">{t("flt.price")}</span>
          {/* від / до — звичайне поле «ціна + валюта» (як у картці товару); валюта в обох одна: змінили в одному — змінилась і в іншому.
              Ціни в доларах сервер рахує за курсом магазину */}
          <div className="flt-pair">
            {[["price_from", "flt.from", "flt.price_from"], ["price_to", "flt.to", "flt.price_to"]].map(([k, ph, aria]) => (
              <div key={k} className="combo">
                <input className="combo__input" type="number" min="0" step="0.01" inputMode="decimal" placeholder={t(ph)} aria-label={t(aria)}
                  value={f[k]} onChange={(e) => set(k)(e.target.value)} />
                <Select value={f.price_cur || "UAH"} onChange={set("price_cur")} options={CURRENCIES} ariaLabel={t("product.currency")} />
              </div>
            ))}
          </div>
        </div>
        <DateFields className="flt-grid__wide" label={t("flt.date")} from={f.date_from} to={f.date_to} onFrom={set("date_from")} onTo={set("date_to")} />
      </div>
    </Modal>
  );
}

const curSym = (c) => (c === "USD" ? "$" : "₴");

// Дати «від / до» у вікнах фільтрів (товари, звіти) — одного вигляду: підпис усередині поля й видно завжди
// (порожнє поле дати на iPhone не показує нічого)
export function DateFields({ className = "", label, from, to, onFrom, onTo, min, max, caps = ["flt.from", "flt.to"] }) {
  return (
    <div className={`field ${className}`}>
      <span className="field__label">{label}</span>
      <div className="flt-pair">
        {[[from, onFrom, caps[0], "flt.date_from", min, to || max], [to, onTo, caps[1], "flt.date_to", from || min, max]].map(([v, on, cap, aria, lo, hi]) => (
          <label key={aria} className="price-input flt-date">
            <span className="flt-date__cap">{t(cap)}</span>
            <input className="price-input__field" type="date" aria-label={t(aria)} value={v} min={lo} max={hi} onChange={(e) => on(e.target.value)} />
          </label>
        ))}
      </div>
    </div>
  );
}

// Обрані фільтри під панеллю: кожен — чіп з хрестиком
export function FilterChips({ value, cats, onChange }) {
  const f = value;
  const drop = (patch) => onChange({ ...f, ...patch });
  const chips = [];
  if (f.cat) chips.push(["cat", f.cat === "none" ? t("cat.none") : cats.path(f.cat) || t("cat.title"), { cat: "" }]);
  if (f.name?.trim()) chips.push(["name", t("flt.chip_name", { v: f.name.trim() }), { name: "" }]);
  const cur = curSym(f.price_cur);
  const range = (k, a, b) => (a && b ? t(`flt.chip_${k}`, { from: a, to: b, cur }) : a ? t(`flt.chip_${k}_from`, { v: a, cur }) : t(`flt.chip_${k}_to`, { v: b, cur }));
  if (f.price_from || f.price_to) chips.push(["price", range("price", f.price_from, f.price_to), { price_from: "", price_to: "", price_cur: "UAH" }]);
  if (f.date_from || f.date_to) chips.push(["date", range("date", day(f.date_from), day(f.date_to)), { date_from: "", date_to: "" }]);
  if (f.sort) chips.push(["sort", t("flt.sort_" + f.sort), { sort: "" }]);
  if (!chips.length) return null;
  return (
    <div className="filter-chips" data-filter-chips>
      {chips.map(([k, label, patch]) => (
        <span key={k} className="filter-chip">
          <span className="ms" aria-hidden="true">{{ cat: "folder", name: "title", price: "payments", date: "calendar_month", sort: SORT_ICON[f.sort] }[k]}</span>
          <span className="filter-chip__text">{label}</span>
          <button type="button" className="filter-chip__x" aria-label={t("flt.remove")} title={t("flt.remove")} onClick={() => drop(patch)}><span className="ms">close</span></button>
        </span>
      ))}
      {chips.length > 1 && <button type="button" className="btn btn--text btn--sm" onClick={() => onChange(NO_FILTERS)}>{t("flt.reset")}</button>}
    </div>
  );
}
