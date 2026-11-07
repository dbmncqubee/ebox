// Дрібні спільні частини: аватар, логотип EBox, заголовок сторінки, край панелі для зміни ширини.
import { PANES, useResizer } from "../lib/resize.js";

export function Avatar({ user, className = "" }) {
  return (
    <span className={`avatar ${className}`} aria-hidden="true">
      {user?.avatar_url || user?.avatar ? <img className="avatar__img" src={user.avatar_url || user.avatar} alt="" /> : (user?.initials || "?")}
    </span>
  );
}

// Логотип: зелена плашка (фірмовий колір) і літера E
export function Brand() {
  return (
    <span className="brand">
      <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="currentColor" />
        <path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <span className="brand__name">EBox</span>
    </span>
  );
}

// ---------- Групи налаштувань у стилі GTK (libadwaita): група → рамка з рядками → рядок ----------
// <PrefGroup title hint sub suffix> — підпис групи (sub — ціль для пошуку в бічних вкладках, revealSub);
// boxed={false} — вміст без рамки (форма, картка), інакше діти — рядки <PrefRow> в одній рамці.
export function PrefGroup({ title, hint, sub, suffix, boxed = true, className = "", children, ...rest }) {
  return (
    <section className={`pref-group ${className}`} data-sub={sub} {...rest}>
      {(title || hint || suffix) && (
        <header className="pref-group__head">
          <div className="min-w-0">{title && <h3 className="pref-group__title">{title}</h3>}{hint && <p className="pref-group__hint">{hint}</p>}</div>
          {suffix}
        </header>
      )}
      {boxed ? <div className="pref-list">{children}</div> : <div className="pref-group__body">{children}</div>}
    </section>
  );
}
// Рядок: значок · назва й пояснення · керування праворуч (children). onClick — рядок-посилання зі стрілкою;
// stack — керування під назвою на всю ширину; tone — "danger" | "accent"
export function PrefRow({ icon, title, sub, children, onClick, stack, tone, className = "", ...rest }) {
  const cls = `pref-row${stack ? " pref-row--stack" : ""}${tone ? ` pref-row--${tone}` : ""}${onClick ? " pref-row--link" : ""} ${className}`;
  const inner = (
    <>
      {icon && <span className="pref-row__icon" aria-hidden="true"><span className="ms">{icon}</span></span>}
      <span className="pref-row__body">
        <span className="pref-row__title">{title}</span>
        {sub && <span className="pref-row__sub">{sub}</span>}
      </span>
      {children !== undefined && <span className="pref-row__suffix">{children}</span>}
      {onClick && <span className="ms pref-row__chev" aria-hidden="true">chevron_right</span>}
    </>
  );
  return onClick
    ? <button type="button" className={cls} onClick={onClick} {...rest}>{inner}</button>
    : <div className={cls} {...rest}>{inner}</div>;
}
// Рядок-перемикач (AdwSwitchRow): клік по всьому рядку перемикає
export function PrefSwitch({ icon, title, sub, checked, onChange, disabled, ...rest }) {
  return (
    <label className="pref-row pref-row--switch" {...rest}>
      {icon && <span className="pref-row__icon" aria-hidden="true"><span className="ms">{icon}</span></span>}
      <span className="pref-row__body">
        <span className="pref-row__title">{title}</span>
        {sub && <span className="pref-row__sub">{sub}</span>}
      </span>
      <span className="switch">
        <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
        <span className="switch__track" />
      </span>
    </label>
  );
}

// Заголовок сторінки — один на весь EBox: значок у плашці (як картки на головній), назва, під нею — пояснення
export const PageHeader = ({ icon, title, children }) => (
  <header className="page-header">
    {icon && <span className="tile tile--lg" aria-hidden="true"><span className="ms">{icon}</span></span>}
    <div className="min-w-0">
      <h1 className="page-header__title">{title}</h1>
      {children && <p className="page-header__sub">{children}</p>}
    </div>
  </header>
);

// Край панелі, за який її тягнуть, щоб змінити ширину (бічна панель, кошик); подвійний клік — як було
export function ResizeHandle({ pane, label }) {
  const h = useResizer(pane);
  return <div className={`resize-handle resize-handle--${PANES[pane].side}`} role="separator" aria-orientation="vertical"
    aria-label={label} title={label} tabIndex={0} {...h} />;
}
