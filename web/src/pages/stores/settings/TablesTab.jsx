// Налаштування магазину → «Імпорт і експорт»: перенесення з інших програм; вивантажити й завантажити товари, склади, клієнтів.
// → «Вигляд товарів» (LookTab): що налаштовано зараз і конструктор таблиці й карток (окреме вікно).
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import MigrateModal from "./MigrateModal.jsx";
import { Once, PrefGroup, PrefRow } from "../../../ui/index.js";

// вікно «Вигляд товарів» (таблиця й картки) — окремим шматком: вантажиться, коли його відкривають
const LookDesigner = lazy(() => import("./LookDesigner.jsx"));

// ---------- Таблиці: вивантажити й завантажити товари, склади, клієнтів, таблицю для постачальника ----------
export function TablesTab({ storeId }) {
  const { toast, notice, hideToast, withBusy } = useApp();
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [migrate, setMigrate] = useState(false);
  const fileRef = useRef(null);
  const target = useRef(null);
  const base = `/api/stores/${storeId}`;
  useEffect(() => { api.get(`${base}/tables`).then((x) => (x.ok ? setD(x) : setError(t("cart.network")))); }, [base]);
  // Артикули вже є — питаємо постійним повідомленням у кутку (не зникає саме, видно поверх вікна).
  // Після вибору помилку показуємо тостом: вікно налаштувань на той час можуть уже закрити
  const send = async (url, file, extra = {}, chosen = false) => {
    const body = new FormData();
    body.append("file", file);
    Object.entries(extra).forEach(([k, v]) => body.append(k, v));
    setError("");
    hideToast("tables-conflict");
    const r = await withBusy(() => api.post(url, body));
    if (r.needs_choice) {
      const skus = r.conflicts.map((c) => c.sku).join(",");
      const act = (action) => () => send(url, file, { action, selected: skus }, true);
      notice("tables-conflict", {
        icon: "content_copy", title: file.name, text: t("tables.conflicts", { count: r.conflicts.length }),
        actions: [
          { id: "replace", label: t("tables.replace"), primary: true, onClick: act("replace") },
          { id: "new", label: t("tables.as_new"), onClick: act("new") },
          { id: "skip", label: t("tables.skip"), onClick: act("skip") },
        ],
      });
      return;
    }
    if (!r.ok) {
      const msg = [r.error, ...(r.details || []).slice(0, 5)].filter(Boolean).join(" · ");
      if (chosen) toast(msg, "error", 8000); else setError(msg);
      return;
    }
    toast(r.message, "success");
  };
  const pick = (url) => { target.current = url; fileRef.current.value = ""; fileRef.current.click(); };
  // рядок таблиці: значок · назва й пояснення · «Вивантажити» / «Завантажити»
  const Row = ({ icon, title, hint, exp, imp, meta, sub }) => (
    <PrefRow icon={icon} title={<>{title}{meta && <span className="chip ml-2">{meta}</span>}</>} sub={hint} data-sub={sub}>
      {exp && <a className="btn btn--sm" href={exp} download><span className="ms">download</span>{t("tables.download")}</a>}
      {imp && <button type="button" className="btn btn--sm" onClick={() => pick(imp)}><span className="ms">upload_file</span>{t("tables.upload")}</button>}
    </PrefRow>
  );
  if (!d) return error ? <p className="field__error">{error}</p> : null;
  const canMigrate = d.can_import || d.can_customers_import;
  const io = d.can_export || d.can_import;
  return (
    <>
      {/* перенесення з 1С та інших програм — головне, з чого починає новий магазин */}
      {canMigrate && (
        <div className="key-cta key-cta--hero" data-sub="migrate">
          <span className="tile tile--lg"><span className="ms">move_down</span></span>
          <div className="key-cta__body">
            <p className="key-cta__title">{t("mig.title")}</p>
            <p className="key-cta__text">{t("mig.entry_hint")}</p>
          </div>
          <button type="button" className="btn btn--primary key-cta__btn" onClick={() => setMigrate(true)}><span className="ms">upload_file</span>{t("mig.start")}</button>
        </div>
      )}
      <MigrateModal open={migrate} storeId={storeId} onClose={() => setMigrate(false)} />
      {(io || d.can_customers) && (
        <PrefGroup sub="excel" title={t("tables.excel")} hint={t("tables.intro")}>
          {io && <Row sub="products" icon="inventory_2" title={t("tables.products")} hint={t("tables.products_hint")}
            exp={d.can_export && `${base}/products/export`} imp={d.can_import && `${base}/products/import`} />}
          {d.can_customers && (
            <Row sub="customers" icon="group" title={t("tables.customers")} hint={t("tables.customers_hint")} exp={`${base}/customers/export`}
              imp={d.can_customers_import && `${base}/customers/import`} />
          )}
        </PrefGroup>
      )}
      {io && d.warehouses.length > 0 && (
        <PrefGroup sub="warehouses" title={t("tables.warehouses")} hint={t("tables.warehouse_hint")}>
          {d.warehouses.map((w) => (
            <Row key={w.id} icon="warehouse" title={w.name} meta={t(w.linked ? "tables.wh_linked" : "tables.wh_network")}
              exp={d.can_export && `${base}/products/export?wh=${w.id}`} imp={d.can_import && `${base}/products/import?wh=${w.id}`} />
          ))}
        </PrefGroup>
      )}
      <p className="field__error">{error}</p>
      <input ref={fileRef} type="file" accept=".xlsx,.zip" hidden onChange={(e) => { const f = e.target.files[0]; if (f) send(target.current, f); }} />
    </>
  );
}

// ---------- Вигляд товарів: що зараз налаштовано (таблиця й картки) і кнопка конструктора ----------
export function LookTab({ storeId }) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const load = () => api.get(`/api/stores/${storeId}/product-table`).then((x) => x.ok && setD(x));
  useEffect(() => { load(); }, [storeId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const tb = d.table;
  const shown = tb.cols.filter((x) => x[1]).length;
  return (
    <>
      <div className="key-cta key-cta--hero" data-sub="look">
        <span className="tile tile--lg"><span className="ms">view_column</span></span>
        <div className="key-cta__body">
          <p className="key-cta__title">{t("pcol.title")}</p>
          <p className="key-cta__text">{t("pcol.row_hint")}</p>
        </div>
        <button type="button" className="btn btn--primary key-cta__btn" data-table-look onClick={() => setOpen(true)}>
          <span className="ms">palette</span>{t("pcol.open")}</button>
      </div>
      <PrefGroup sub="now" title={t("pcol.now")}>
        <PrefRow icon="font_download" title={t("font.title")} sub={tb.font} />
        <PrefRow icon="table_rows" title={t("pcol.tab_table")} sub={t("pcol.now_table", { size: tb.size, n: shown, total: tb.cols.length })} />
        <PrefRow icon="grid_view" title={t("pcol.tab_cards")} sub={t("pcol.now_cards", { size: tb.cards.size, photo: tb.cards.photo === "none" ? t("pcol.photo_none") : tb.cards.photo.replace("/", ":") })} />
      </PrefGroup>
      {!d.can_edit && <p className="note"><span className="ms">lock</span><span>{t("pcol.ro")}</span></p>}
      <Once when={open}><Suspense fallback={null}><LookDesigner open={open} storeId={storeId} onClose={() => setOpen(false)} onSaved={load} /></Suspense></Once>
    </>
  );
}
