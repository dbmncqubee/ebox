import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { money as fmtMoney } from "../../lib/format.js";
import { EmptyNote, SearchInput, Setting } from "../../ui/index.js";
import { DataTable, ItemCell, actColumn } from "../../ui/DataTable.jsx";
import { useProductFind, FindResults } from "../../components/ProductFind.jsx";
import { ScanButton } from "../../components/CameraScanner.jsx";

// Склад виробу: інгредієнти з кількістю на 1 виріб. Біля кожного — його вартість; їх сума сама йде в «Ціну закупівлі»,
// ціну продажу людина вписує сама.
// Кількість зберігається в одиниці інгредієнта; кг і л зручніше вводити в грамах і мілілітрах.
export function RecipeBox({ storeId, items, setItems, seeCost, setF, error }) {
  const [q, setQ] = useState("");
  const { found, active, box, find, findLater, close, listNow, navKey } = useProductFind(async (text) =>
    ((await api.get(api.url(`/api/stores/${storeId}/products/find`, { ingredients: 1, q: text }))).items || [])
      .filter((p) => !items.some((it) => it.id === p.id)));
  const scale = (u) => (u === "kg" ? { f: 1000, label: unitLabel("g") } : u === "l" ? { f: 1000, label: unitLabel("ml") } : null);
  const cost = items.reduce((s, it) => s + (parseFloat(it.qty) || 0) * (parseFloat(it.cost) || 0), 0);
  // собівартість виробу — у гривні з інгредієнтів, вручну не вводиться
  useEffect(() => {
    if (!seeCost) return;
    setF((x) => (x.purchase_price === cost.toFixed(2) && x.purchase_currency === "UAH" ? x : { ...x, purchase_price: cost.toFixed(2), purchase_currency: "UAH" }));
  }, [cost, seeCost, setF]);
  const add = (p) => {
    if (!p) return;
    setItems([...items, { id: p.id, name: p.name, sku: p.sku, unit: p.unit_code, unit_label: p.unit, qty: "", cost: p.cost }]);
    setQ(""); close();
    setTimeout(() => box.current?.querySelector(".dt__row:last-child input")?.focus(), 0);
  };
  const onKey = async (e) => {
    if (navKey(e) || e.key !== "Enter") return;
    e.preventDefault(); e.stopPropagation();          // Enter тут — додати інгредієнт, а не зберегти товар
    const { list: l, fresh } = await listNow(q);
    add(l[fresh ? active : 0]);
  };
  return (
    <Setting title={t("recipe.title")} className="setting--bonus recipe" ref={box}>
      <p className="field__hint">{t("recipe.hint")}</p>
      <div className="doc-find">
        <SearchInput placeholder={t("recipe.add_ph")}
          value={q} onKeyDown={onKey} onChange={(e) => { setQ(e.target.value); findLater(e.target.value); }}
          end={<ScanButton onCode={async (c) => {
            // камера: один знайдений товар — одразу інгредієнтом; кілька — список під полем, як після введення
            setQ(c);
            const l = await find(c);
            if (l.length === 1) { add(l[0]); return { ok: true, text: t("scan.added", { name: l[0].name }) }; }
            return l.length ? { ok: true, text: c } : { ok: false, text: t("scan.not_found", { code: c }) };
          }} />} />
        {found && (
          <FindResults found={found} active={active} onLost={close} onPick={add}>
            {!found.length && <EmptyNote as="li">{t("recipe.none_found")}</EmptyNote>}
          </FindResults>
        )}
      </div>
      {items.length > 0 && (
        <DataTable flat label={t("recipe.title")} rows={items} columns={[
          { key: "item", head: t("recipe.col_item"), w: "minmax(0, 1fr)", render: (it) => <ItemCell name={it.name} sub={it.sku} /> },
          { key: "qty", head: t("recipe.col_qty"), w: "9.5rem", render: (it) => {
            const sc = scale(it.unit);
            const shown = (parseFloat(it.qty) || 0) * (sc ? sc.f : 1);
            return <span className="recipe__qty">
              <RecipeQty value={shown ? String(+shown.toFixed(3)) : ""} label={it.name}
                onChange={(v) => setItems(items.map((x) => (x === it ? { ...x, qty: String(+((parseFloat(v.replace(",", ".")) || 0) / (sc ? sc.f : 1)).toFixed(6)) } : x)))} />
              <span>{sc ? sc.label : it.unit_label}</span>
            </span>;
          } },
          ...(seeCost ? [{ key: "cost", head: t("recipe.col_cost"), w: "6.5rem", end: true, hide: 30,
            render: (it) => (it.cost != null ? fmtMoney((parseFloat(it.qty) || 0) * parseFloat(it.cost)) : "") }] : []),
          actColumn(1, (it) => (
            <div className="act-btns"><button type="button" className="icon-btn icon-btn--danger" title={t("recipe.remove")} aria-label={t("recipe.remove")}
              onClick={() => setItems(items.filter((x) => x !== it))}><span className="ms">close</span></button></div>
          ), { sr: t("recipe.remove") }),
        ]} />
      )}
      {!items.length && <EmptyNote className="px-0">{t("recipe.empty")}</EmptyNote>}
      <div className="field"><p className="field__error">{error || ""}</p></div>
    </Setting>
  );
}
function RecipeQty({ value, label, onChange }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setV(value); }, [value]);
  return <input className="field__input" type="number" min="0" step="any" inputMode="decimal" aria-label={label} value={v}
    onFocus={() => { focused.current = true; }} onBlur={() => { focused.current = false; setV(value); }}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); e.currentTarget.closest(".recipe")?.querySelector(".search__input")?.focus(); } }}
    onChange={(e) => { setV(e.target.value); onChange(e.target.value); }} />;
}

// Артикул зайнятий: замінити / інший / залишити
