// Вибір міста й відділення Нової пошти: поле з пошуком і випадним списком (довідник НП — через сервер EBox).
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { EmptyNote, Field } from "../ui/index.js";

// Поле пошуку зі списком: fetch(q) → [{key, label, sub}]; onPick(item). Порожній запит теж шукає, якщо allowEmpty.
function SearchPick({ label, value, placeholder, fetch: fetchList, onPick, allowEmpty = false, disabled, minChars = 2, icon = "search", error }) {
  const [q, setQ] = useState(null);                 // null — показуємо обране значення
  const [list, setList] = useState(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0), timer = useRef(null), box = useRef(null);
  const run = (text) => {
    clearTimeout(timer.current);
    if (!allowEmpty && text.trim().length < minChars) { setList(null); return; }
    timer.current = setTimeout(async () => {
      const my = ++seq.current;
      setBusy(true);
      const items = await fetchList(text.trim()).catch(() => []);
      if (my !== seq.current) return;
      setBusy(false); setList(items); setActive(0);
    }, 250);
  };
  useEffect(() => {
    const onDoc = (e) => { if (!box.current?.contains(e.target)) { setList(null); setQ(null); } };
    document.addEventListener("click", onDoc);
    return () => { document.removeEventListener("click", onDoc); clearTimeout(timer.current); };
  }, []);
  const pick = (it) => { setList(null); setQ(null); onPick(it); };
  const onKey = (e) => {
    if (!list?.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); pick(list[active]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setList(null); setQ(null); }
  };
  return (
    <Field label={label} error={error}>
      <div className="doc-find np-pick" ref={box}>
        <div className="search">
          <span className={`ms search__icon${busy ? " is-spinning" : ""}`} aria-hidden="true">{busy ? "progress_activity" : icon}</span>
          <input className="search__input" type="text" autoComplete="off" spellCheck="false" disabled={disabled} aria-label={label}
            placeholder={placeholder} value={q ?? value ?? ""} onKeyDown={onKey}
            onFocus={(e) => { e.target.select(); if (allowEmpty && q === null) { setQ(""); run(""); } }}
            onChange={(e) => { setQ(e.target.value); run(e.target.value); }} />
        </div>
        {list && (
          <ul className="doc-results">
            {list.map((it, i) => (
              <li key={it.key}><button type="button" className={`doc-result${i === active ? " is-active" : ""}`} onClick={() => pick(it)}>
                <span><b>{it.label}</b>{it.sub && <><br /><i>{it.sub}</i></>}</span></button></li>
            ))}
            {!list.length && <EmptyNote as="li">{t("search.nothing")}</EmptyNote>}
          </ul>
        )}
      </div>
    </Field>
  );
}

// Місто + відділення: value = {city_ref, city, wh_ref, wh}
export function NpPlace({ storeId, value, onChange, labels = {} }) {
  const v = value || {};
  const cities = async (q) => ((await api.get(api.url(`/api/stores/${storeId}/np/cities`, { q }))).cities || [])
    .map((c) => ({ key: c.ref, label: c.short || c.name, sub: c.name, c }));
  const whs = async (q) => ((await api.get(api.url(`/api/stores/${storeId}/np/warehouses`, { city: v.city_ref, q }))).warehouses || [])
    .map((w) => ({ key: w.ref, label: w.name, sub: w.postomat ? t("np.postomat") : "", w }));
  return (
    <div className="row np-place">
      <SearchPick label={labels.city || t("np.city")} value={v.city} placeholder={t("np.city_ph")} icon="location_city" fetch={cities}
        onPick={(it) => onChange({ city_ref: it.c.ref, city: it.c.name, wh_ref: "", wh: "" })} />
      <SearchPick label={labels.wh || t("np.wh")} value={v.wh} placeholder={v.city_ref ? t("np.wh_ph") : t("np.wh_first")} icon="storefront"
        disabled={!v.city_ref} allowEmpty fetch={whs} onPick={(it) => onChange({ ...v, wh_ref: it.w.ref, wh: it.w.name })} />
    </div>
  );
}
