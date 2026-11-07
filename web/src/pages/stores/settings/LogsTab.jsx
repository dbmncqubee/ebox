// Налаштування магазину → «Журнал»: нові дії зверху, наступна порція — коли прокрутка доходить до кінця.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { EmptyNote, SearchInput } from "../../../ui/index.js";

// ---------- Журнал: нові зверху, наступна порція — коли прокрутка доходить до кінця ----------
export function LogsTab({ storeId }) {
  const [entries, setEntries] = useState(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const st = useRef({ more: false, busy: false, last: null });
  const listRef = useRef(null);
  const base = `/api/stores/${storeId}/logs`;
  const load = useCallback(async (append, query) => {
    if (st.current.busy) return;
    st.current.busy = true;
    setError("");
    const d = await api.get(api.url(base, { before: append ? st.current.last : "", q: query.trim() }));
    st.current.busy = false;
    if (!d.ok) { setError(d.error || t("cart.network")); st.current.more = false; return; }
    setEntries((old) => (append ? [...(old || []), ...d.entries] : d.entries));
    if (d.entries.length) st.current.last = d.entries.at(-1).id;
    st.current.more = !!d.more;
  }, [base]);
  useEffect(() => {
    const id = setTimeout(() => { st.current.last = null; load(false, q); }, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [q, load]);
  // порція не заповнила видиму область — одразу беремо наступну
  useEffect(() => { check(); });
  const check = () => {
    const el = listRef.current;
    if (!el || !st.current.more || st.current.busy) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 150) load(true, q);
  };
  return (
    <>
      <SearchInput className="search--inline" placeholder={t("logs.search")} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="logs" data-sub="logs" ref={listRef} onScroll={check}>
        {entries && !entries.length && <EmptyNote as="li" box>{q ? t("logs.nothing") : t("logs.empty")}</EmptyNote>}
        {entries?.map((e) => (
          <li key={e.id} className="log">
            <span className="tile tile--sm"><span className="ms">{e.icon}</span></span>
            <div className="log__body"><p className="log__text">{e.text}</p><p className="log__meta">{e.user} · {e.time}</p></div>
          </li>
        ))}
      </ul>
      <p className="field__error">{error}</p>
    </>
  );
}
