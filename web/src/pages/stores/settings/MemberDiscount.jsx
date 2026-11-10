// Межа знижки учасника — у вікні прав, під «Знижка в кошику». Ролей немає: кожній людині — своє (server/src/lib/discount.js).
// Межа: як за замовчуванням / своя (% на товар, ₴ на чек) / без меж; окремі дозволи: знижка на чек і категорію, на акційний
// товар, дешевше закупівлі; категорії: усі / крім вибраних / лише вибрані.
import { t } from "../../../lib/i18n.js";
import { Segmented, Select } from "../../../ui/index.js";

export const DISC_DEFAULT = { mode: "default", pct: null, check: null, whole: true, promo: true, below: false, cats: "all", ids: [] };
const numOrNull = (v) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Math.max(0, Number(v)));

export function MemberDiscount({ value, onChange, cats, def }) {
  const d = { ...DISC_DEFAULT, ...(value || {}) };
  const set = (patch) => onChange({ ...d, ...patch });
  const names = new Map(cats.map((c) => [c.id, c.path || c.name]));
  const free = cats.filter((c) => !d.ids.includes(c.id));
  return (
    <div className="mdisc">
      <p className="mdisc__label">{t("mdisc.limit")}</p>
      <Segmented name="mdisc-mode" value={d.mode} onChange={(mode) => set({ mode })} ariaLabel={t("mdisc.limit")} className="segmented--fill"
        options={[{ value: "default", label: def === null ? t("mdisc.default_free") : t("mdisc.default", { n: def }) },
          { value: "own", label: t("mdisc.own") }, { value: "free", label: t("mdisc.free") }]} />
      {d.mode === "own" && (
        <div className="mdisc__grid">
          <label className="field"><span className="field__label">{t("mdisc.pct")}</span>
            <span className="price-input price-input--block"><input className="price-input__field" type="number" min="0" max="100" step="1" inputMode="decimal"
              placeholder={t("mdisc.no_limit")} value={d.pct ?? ""} onChange={(e) => set({ pct: numOrNull(e.target.value) })} /><span className="price-input__suffix">%</span></span></label>
          <label className="field"><span className="field__label">{t("mdisc.check")}</span>
            <span className="price-input price-input--block"><input className="price-input__field" type="number" min="0" step="1" inputMode="decimal"
              placeholder={t("mdisc.no_limit")} value={d.check ?? ""} onChange={(e) => set({ check: numOrNull(e.target.value) })} /><span className="price-input__suffix">₴</span></span></label>
        </div>
      )}
      <div className="perm-list mdisc__rows">
        <label className="perm switch"><span className="perm__text"><span className="perm__title">{t("mdisc.whole")}</span><small className="perm__sub">{t("mdisc.whole_hint")}</small></span>
          <input type="checkbox" checked={d.whole} onChange={(e) => set({ whole: e.target.checked })} /><span className="switch__track"></span></label>
        <label className="perm switch"><span className="perm__text"><span className="perm__title">{t("mdisc.promo")}</span><small className="perm__sub">{t("mdisc.promo_hint")}</small></span>
          <input type="checkbox" checked={d.promo} onChange={(e) => set({ promo: e.target.checked })} /><span className="switch__track"></span></label>
        <label className="perm switch"><span className="perm__text"><span className="perm__title">{t("mdisc.below")}</span><small className="perm__sub">{t("mdisc.below_hint")}</small></span>
          <input type="checkbox" checked={d.below} onChange={(e) => set({ below: e.target.checked })} /><span className="switch__track"></span></label>
      </div>
      <p className="mdisc__label">{t("mdisc.cats")}</p>
      <Segmented name="mdisc-cats" value={d.cats} onChange={(c) => set({ cats: c })} ariaLabel={t("mdisc.cats")} className="segmented--fill"
        options={[{ value: "all", label: t("mdisc.cats_all") }, { value: "except", label: t("mdisc.cats_except") }, { value: "only", label: t("mdisc.cats_only") }]} />
      {d.cats !== "all" && (
        <div className="mdisc__cats">
          {d.ids.map((id) => (
            <span key={id} className="chip">{names.get(id) || "—"}
              <button type="button" className="stamp-box__del" title={t("btn.delete")} aria-label={t("btn.delete")} onClick={() => set({ ids: d.ids.filter((x) => x !== id) })}><span className="ms">close</span></button>
            </span>
          ))}
          {free.length > 0 && (
            <div className="combo combo--single mdisc__add">
              <Select full value="" onChange={(v) => v && set({ ids: [...d.ids, Number(v)] })} ariaLabel={t("mdisc.add_cat")}
                options={[{ value: "", label: t("mdisc.add_cat") }, ...free.map((c) => ({ value: String(c.id), label: c.path || c.name }))]} />
            </div>
          )}
          {!cats.length && <p className="field__hint">{t("mdisc.no_cats")}</p>}
        </div>
      )}
    </div>
  );
}
