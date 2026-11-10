// Налаштування магазину → «Знижки»: межа за замовчуванням, «не дешевше закупівлі» й категорії — спільні для мережі.
// Ролей немає: своя межа людини — у правах учасника («Учасники» → олівець → «Знижка в кошику»); тут — лише список, у кого вона є.
import { useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { PrefGroup, PrefRow, PrefSwitch, Select } from "../../../ui/index.js";

const numOrNull = (v) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Math.max(0, Number(v)));

export function DiscountTab({ storeId, saveRef, onMembers }) {
  const { toast, withBusy } = useApp();
  const base = `/api/stores/${storeId}/discounts`;
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const load = () => api.get(base).then((r) => { if (r.ok) { setD(r); setF(r.settings); } else toast(r.error, "error"); });
  useEffect(() => { load(); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  saveRef.current = async () => {
    if (!f) return false;
    const r = await withBusy(() => api.post(base, f));
    if (!r.ok) { toast(r.error, "error"); return false; }
    toast(r.message, "success");
    load();
    return true;
  };
  if (!d || !f) return null;
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const setCat = (id, rule) => setF((x) => { const cats = { ...x.cats }; if (rule) cats[id] = rule; else delete cats[id]; return { ...x, cats }; });
  const names = new Map(d.tree.map((c) => [String(c.id), c]));
  const ruled = Object.keys(f.cats).filter((id) => names.has(id));
  const freeCats = d.tree.filter((c) => !f.cats[c.id]);
  const custom = d.members.filter((m) => m.can && m.custom);
  const noDisc = d.members.filter((m) => !m.can);
  return (
    <>
      <PrefGroup sub="default" title={t("dtab.default")} hint={t("dtab.default_hint")}>
        <PrefRow icon="percent" title={t("mdisc.pct")} sub={t("dtab.pct_hint")}>
          <span className="price-input dtab__num"><input className="price-input__field" type="number" min="0" max="100" step="1" inputMode="decimal"
            placeholder={t("mdisc.no_limit")} value={f.pct ?? ""} onChange={(e) => set({ pct: numOrNull(e.target.value) })} /><span className="price-input__suffix">%</span></span>
        </PrefRow>
        <PrefRow icon="receipt_long" title={t("mdisc.check")} sub={t("dtab.check_hint")}>
          <span className="price-input dtab__num"><input className="price-input__field" type="number" min="0" step="1" inputMode="decimal"
            placeholder={t("mdisc.no_limit")} value={f.check ?? ""} onChange={(e) => set({ check: numOrNull(e.target.value) })} /><span className="price-input__suffix">₴</span></span>
        </PrefRow>
        <PrefSwitch icon="savings" title={t("dtab.floor")} sub={t("dtab.floor_hint")} checked={f.floor} onChange={(floor) => set({ floor })} />
      </PrefGroup>

      <PrefGroup sub="people" title={t("dtab.people")} hint={t("dtab.people_hint")}>
        {!custom.length && !noDisc.length && <PrefRow icon="group" title={t("dtab.people_none")} />}
        {custom.map((m) => (
          <PrefRow key={m.id} title={m.name} sub={m.summary} onClick={onMembers} icon="person" />
        ))}
        {noDisc.map((m) => <PrefRow key={m.id} title={m.name} sub={t("dtab.no_right")} onClick={onMembers} icon="person_off" />)}
      </PrefGroup>

      <PrefGroup sub="cats" title={t("dtab.cats")} hint={t("dtab.cats_hint")}>
        {!ruled.length && <PrefRow icon="category" title={t("dtab.cats_none")} />}
        {ruled.map((id) => {
          const c = names.get(id), r = f.cats[id];
          return (
            <PrefRow key={id} icon="folder" title={c.path || c.name} sub={t("dtab.cat_n", { n: c.n })}>
              <div className="dtab__rule">
                <div className="combo combo--single dtab__mode">
                  <Select full value={r.mode} onChange={(mode) => setCat(id, mode === "none" ? { mode } : { mode, pct: r.pct ?? 5 })} ariaLabel={t("dtab.rule")}
                    options={[{ value: "none", label: t("dtab.rule_none") }, { value: "max", label: t("dtab.rule_max") }]} />
                </div>
                {r.mode === "max" && (
                  <span className="price-input dtab__num"><input className="price-input__field" type="number" min="0" max="100" step="1" inputMode="decimal"
                    value={r.pct ?? ""} onChange={(e) => setCat(id, { mode: "max", pct: numOrNull(e.target.value) ?? 0 })} /><span className="price-input__suffix">%</span></span>
                )}
                <button type="button" className="icon-btn" title={t("btn.delete")} aria-label={t("btn.delete")} onClick={() => setCat(id, null)}><span className="ms">delete</span></button>
              </div>
            </PrefRow>
          );
        })}
        {freeCats.length > 0 && (
          <div className="combo combo--single dtab__add">
            <Select full value="" onChange={(v) => v && setCat(v, { mode: "none" })} ariaLabel={t("dtab.add_cat")}
              options={[{ value: "", label: t("dtab.add_cat") }, ...freeCats.map((c) => ({ value: String(c.id), label: c.path || c.name }))]} />
          </div>
        )}
        {!d.tree.length && <p className="field__hint">{t("mdisc.no_cats")}</p>}
      </PrefGroup>
    </>
  );
}
