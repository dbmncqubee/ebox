// Налаштування → обліковий запис: профіль (фото, особисті дані), пароль і пристрої, ключ КЕП, підписка й платежі.
// Кожен розділ складається з блоків <Section sub="…">: підпункти бічної панелі прокручують до них.
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { Spinner } from "../../ui/index.js";
import KeyBlock from "../../components/KeyBlock.jsx";
import { useReconnect } from "../../lib/net.js";

export const Section = ({ sub, title, hint, children, className = "" }) => (
  <section className={`set-section ${className}`} data-sub={sub}>
    {(title || hint) && <header>{title && <h3 className="set-section__title">{title}</h3>}{hint && <p className="set-section__hint">{hint}</p>}</header>}
    {children}
  </section>
);

// Дані профілю (дата реєстрації, сеанси, ключ КЕП) — один запит на все вікно
export function useProfile(open) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => { const d = await api.get("/api/profile"); if (d.ok) setData(d); }, []);
  useEffect(() => { if (open) load(); }, [open, load]);
  useReconnect(load);
  return [data, load];
}

export function KepPane({ kep, onSaved }) {
  return (
    <Section sub="key" hint={t("settings.kep_hint")}>
      {kep ? <KeyBlock info={kep.key} locked={kep.locked} onSaved={onSaved} /> : <Loading />}
    </Section>
  );
}

export const Loading = () => <p className="set-loading"><Spinner /></p>;
