// Блок «Варіанти» у вікні товару: властивості (колір, розмір, будь-що інше) і таблиця залишків.
// Кожне поєднання — окремий товар зі своїм залишком; зберігається разом із карткою товару.
import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Switch, TextField } from "../../ui/index.js";
import { ScanButton } from "../../components/CameraScanner.jsx";

const MAX_OPTIONS = 3;
const NEW_OPTION = { name: "", text: "", photos: false, price: false };
const NO_LINK = { q: "", found: null, picked: null, vals: {} };
const splitValues = (s) => {
  const out = [];
  for (const raw of String(s || "").split(/[,;\n]/)) {
    const v = raw.trim();
    if (v && !out.some((x) => x.toLocaleLowerCase("uk") === v.toLocaleLowerCase("uk"))) out.push(v);
  }
  return out;
};
const keyOf = (vals) => JSON.stringify(vals.map((v) => String(v).toLocaleLowerCase("uk")));
const toOptions = (list) => list.map((o) => ({ name: o.name.trim(), values: splitValues(o.text), photos: o.photos, price: o.price }));
const combos = (options) => options.reduce((acc, o) => acc.flatMap((a) => o.values.map((v) => [...a, v])), [[]]);

// Що надіслати разом із карткою: властивості, назва моделі й лише змінені залишки.
// Не чіпали кількість — не надсилаємо: перше поєднання нової моделі лишається із залишком товару.
export function variantBody(v) {
  if (!v) return {};
  const options = toOptions(v.options);
  const stock = combos(options).map((vals) => ({ vals, key: keyOf(vals) }))
    .filter((c) => v.qty[c.key] !== undefined && String(v.qty[c.key]) !== String(v.initial[c.key] ?? ""))
    .map((c) => ({ vals: c.vals, qty: String(v.qty[c.key]) }));
  return { variant_options: options, variant_name: v.name, variant_stock: stock };
}

// value — стан блоку (null — товар без варіантів), onChange — новий стан
export function VariantsBox({ storeId, productId, wh, quantity, productName, value: v, onChange, error, canEdit, reloadKey }) {
  const { toast } = useApp();
  const [link, setLink] = useState(NO_LINK);
  const [linkError, setLinkError] = useState("");
  const set = (patch) => onChange({ ...v, ...patch });

  const load = async () => {
    if (!productId) return;
    const j = await api.get(api.url(`/api/stores/${storeId}/products/${productId}/variant`, { wh }));
    if (!j.ok || !j.group) { onChange(null); return; }
    const qty = Object.fromEntries(j.group.items.map((x) => [keyOf(x.vals), String(x.qty)]));
    onChange({ groupId: j.group.id, name: j.group.name, locked: true, items: j.group.items, qty, initial: { ...qty },
      options: j.group.options.map((o) => ({ name: o.name, text: o.values.join(", "), photos: !!o.photos, price: !!o.price })) });
  };
  useEffect(() => { setLink(NO_LINK); setLinkError(""); load(); }, [storeId, productId, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => onChange({ groupId: null, name: "", locked: false, items: [], options: [{ ...NEW_OPTION }], qty: {}, initial: {} });
  if (!v) {
    return (
      <div className="variants-empty" data-product-variants>
        <span className="tile"><span className="ms">style</span></span>
        <b>{t("variant.empty_title")}</b>
        <p>{t("variant.empty_text")}</p>
        <button type="button" className="btn" onClick={start}><span className="ms">add</span>{t("variant.add")}</button>
      </div>
    );
  }

  const options = toOptions(v.options);
  const ready = options.length > 0 && options.every((o) => o.name && o.values.length);
  const all = ready ? combos(options) : [];
  // новий варіант починається з поточного залишку товару: він стане першим поєднанням
  const firstKey = all.length ? keyOf(all[0]) : null;
  const qtyOf = (vals) => {
    const key = keyOf(vals);
    if (v.qty[key] !== undefined) return v.qty[key];
    return !v.groupId && key === firstKey ? String(quantity ?? "0") : "0";
  };
  const setQty = (vals, val) => set({ qty: { ...v.qty, [keyOf(vals)]: val } });
  const setOption = (i, patch) => set({ options: v.options.map((o, k) => (k === i ? { ...o, ...patch } : o)) });
  const qtyInput = (vals) => (
    <input className="field__input variant-qty" inputMode="decimal" aria-label={vals.join(" ")} value={qtyOf(vals)}
      onChange={(e) => setQty(vals, e.target.value)} />
  );

  const findProducts = async (q = link.q) => {
    setLinkError("");
    const j = await api.get(api.url(`/api/stores/${storeId}/products/find`, { q }));
    const inGroup = new Set(v.items.map((x) => x.product_id));
    setLink((l) => ({ ...l, found: j.ok ? j.items.filter((x) => !inGroup.has(x.id)) : [], picked: null }));
  };
  const linkProduct = async () => {
    setLinkError("");
    const j = await api.post(`/api/stores/${storeId}/variants/${v.groupId}/link`, { product_id: link.picked.id, vals: v.options.map((_, i) => link.vals[i] || "") });
    if (!j.ok) { setLinkError(j.error || Object.values(j.errors || {})[0]?.[0] || t("cart.network")); return; }
    toast(j.message, "success");
    setLink(NO_LINK);
    load();
  };
  const unlink = async () => {
    const j = await api.del(`/api/stores/${storeId}/variants/${v.groupId}/link/${productId}`);
    if (!j.ok) { setLinkError(j.error || t("cart.network")); return; }
    toast(j.message, "success");
    onChange(null);
  };

  return (
    <div className={`variants-box${error ? " field--invalid" : ""}`} data-product-variants>
      <TextField label={t("variant.name")} value={v.name} placeholder={productName || t("variant.name_ph")} onChange={(x) => set({ name: x })} />
      <div className="variant-options">
        <span className="variants-box__title">{t("variant.options_title")}</span>
        {v.options.map((o, i) => (
          <div className="variant-option" key={i}>
            <div className="variant-option__row">
              <TextField label={t("variant.option")} value={o.name} placeholder={t(i ? "variant.option_ph2" : "variant.option_ph")} onChange={(x) => setOption(i, { name: x })} />
              <TextField label={t("variant.values")} value={o.text} placeholder={t(i ? "variant.values_ph2" : "variant.values_ph")} onChange={(x) => setOption(i, { text: x })} />
              {!v.locked && (
                <button type="button" className="icon-btn icon-btn--danger" aria-label={t("variant.option_remove")} title={t("variant.option_remove")}
                  onClick={() => (v.options.length > 1 ? set({ options: v.options.filter((_, k) => k !== i) }) : onChange(null))}><span className="ms">close</span></button>
              )}
            </div>
            <div className="variant-option__flags">
              <Switch checked={o.photos} onChange={(x) => setOption(i, { photos: x })}>{t("variant.by_photo")}</Switch>
              <Switch checked={o.price} onChange={(x) => setOption(i, { price: x })}>{t("variant.by_price")}</Switch>
            </div>
          </div>
        ))}
        {!v.locked && v.options.length < MAX_OPTIONS && (
          <button type="button" className="btn btn--text variant-options__add" onClick={() => set({ options: [...v.options, { ...NEW_OPTION }] })}>
            <span className="ms">add</span>{t("variant.option_add")}</button>
        )}
      </div>

      {ready && <span className="variants-box__title">{t("variant.stock_title")}</span>}
      {ready && options.length === 2 && (
        <div className="variant-table-wrap">
          <table className="variant-table">
            <thead><tr><th>{options[0].name} / {options[1].name}</th>{options[1].values.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{options[0].values.map((r) => <tr key={r}><th>{r}</th>{options[1].values.map((c) => <td key={c}>{qtyInput([r, c])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {ready && options.length !== 2 && (
        <div className="variant-table-wrap">
          <table className="variant-table">
            <thead><tr>{options.map((o) => <th key={o.name}>{o.name}</th>)}<th>{t("variant.qty")}</th></tr></thead>
            <tbody>{all.map((vals) => <tr key={keyOf(vals)}>{vals.map((x, i) => <th key={i}>{x}</th>)}<td>{qtyInput(vals)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {error && <p className="field__error">{error}</p>}

      {v.groupId && canEdit && (
        <>
          <div className="variant-link">
            <div className="variant-link__row">
              <TextField label={t("variant.link")} value={link.q} placeholder={t("variant.link_ph")} onChange={(x) => setLink((l) => ({ ...l, q: x }))}
                end={<ScanButton onCode={(c) => { setLink((l) => ({ ...l, q: c })); findProducts(c); }} />} />
              <button type="button" className="btn" disabled={!link.q.trim()} onClick={() => findProducts()}><span className="ms">search</span>{t("variant.link_find")}</button>
            </div>
            {link.found && !link.found.length && <p className="field__hint">{t("variant.link_none")}</p>}
            {link.found && !link.picked && link.found.length > 0 && (
              <div className="variant-link__found">
                {link.found.map((x) => (
                  <button type="button" className="variant-row" key={x.id} onClick={() => setLink((l) => ({ ...l, picked: x, vals: {} }))}>
                    <span className="variant-row__main"><b>{x.name}</b><small>{x.sku}</small></span>
                  </button>
                ))}
              </div>
            )}
            {link.picked && (
              <div className="variant-link__row">
                {v.options.map((o, i) => (
                  <TextField key={i} label={o.name} value={link.vals[i] || ""} onChange={(x) => setLink((l) => ({ ...l, vals: { ...l.vals, [i]: x } }))} />
                ))}
                <button type="button" className="btn" onClick={linkProduct}>{t("variant.link_add")}</button>
              </div>
            )}
            {linkError && <p className="field__error">{linkError}</p>}
          </div>
          <button type="button" className="btn btn--text variants-box__add" onClick={unlink}><span className="ms">link_off</span>{t("variant.unlink")}</button>
        </>
      )}
    </div>
  );
}
