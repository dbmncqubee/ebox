// Список магазинів / складів: одна картка з рядками. Увесь рядок — посилання (зайти), праворуч — позначка й кнопка налаштувань.
// items: [{ id, to, icon, name, meta: [[іконка, текст, підказка?]], badge, onEdit, editLabel }]
import { Link } from "react-router-dom";
import { norm } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { SearchInput } from "../ui/index.js";


export default function PlaceList({ items, query = "" }) {
  const q = norm(query.trim());
  const shown = q ? items.filter((it) => norm(`${it.name} ${it.meta.map((m) => m[1]).join(" ")}`).includes(q)) : items;
  return (
    <ul className="place-list card">
      {shown.map((it) => (
        <li key={it.id} className="place-row">
          <span className="tile"><span className="ms">{it.icon}</span></span>
          <div className="place-row__body">
            <Link className="place-row__name" to={it.to}>{it.name}</Link>
            {!!it.meta.length && (
              <p className="place-row__meta">
                {it.meta.filter((m) => m[1]).map(([icon, text, title]) => (
                  <span key={icon} title={title}><span className="ms">{icon}</span><span>{text}</span></span>
                ))}
              </p>
            )}
          </div>
          <div className="place-row__side">
            {it.badge}
            {it.onEdit && (
              <button type="button" className="icon-btn place-row__edit" title={it.editLabel} aria-label={it.editLabel} onClick={it.onEdit}>
                <span className="ms">settings</span>
              </button>
            )}
            <span className="ms place-row__chev" aria-hidden="true">chevron_right</span>
          </div>
        </li>
      ))}
      {!shown.length && <li className="place-row place-row--empty"><span className="ms">search_off</span>{t("search.nothing")}</li>}
    </ul>
  );
}

// Пошук у списку магазинів / складів (з'являється, коли їх більше трьох)
export function ListSearch({ value, onChange, placeholder }) {
  return (
    <SearchInput className="sm:max-w-sm" placeholder={placeholder}
      value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && value) { e.stopPropagation(); onChange(""); } }} />
  );
}
