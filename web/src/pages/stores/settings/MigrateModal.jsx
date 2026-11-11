// «Перенести з іншої програми» (1С, BAS…): файл → перевірка (що знайшлося, зіставлення колонок, склади) → перенесення.
// Сервер сам знаходить рядок заголовків і колонки (lib/migrate.js); тут їх видно й можна поправити.
import { useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { EmptyNote, Modal, Segmented, SelectField, Setting } from "../../../ui/index.js";
import { DataTable } from "../../../ui/DataTable.jsx";

const ACCEPT = ".xlsx,.xlsm,.csv,.txt,.html,.htm,.xls,.mxl,.ods";

export default function MigrateModal({ open, storeId, onClose }) {
  const { withBusy } = useApp();
  const base = `/api/stores/${storeId}/migrate`;
  const [kind, setKind] = useState("products");
  const [p, setP] = useState(null);                 // відповідь сервера: preview
  const [opts, setOpts] = useState({ existing: "update", target: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);
  const [drag, setDrag] = useState(false);
  const [was, setWas] = useState(open);
  if (open !== was) { setWas(open); if (open) { setP(null); setDone(null); setError(""); } }
  const upload = async (file) => {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    body.append("kind", kind);
    setError("");
    const r = await withBusy(() => api.post(`${base}/file`, body));
    if (!r.ok) { setError(r.error || t("cart.network")); return; }
    setP(r);
    setOpts({ existing: "update", target: r.targets?.[0]?.id ?? "" });
  };
  // інший аркуш / рядок заголовків / колонка — сервер перераховує
  const refresh = async (patch) => {
    const next = { token: p.token, sheet: p.sheet, header: p.header, map: p.map, ...patch };
    const r = await withBusy(() => api.post(`${base}/preview`, next));
    if (!r.ok) { setError(r.error || t("cart.network")); if (/пам'яті/.test(r.error || "")) setP(null); return; }
    setError("");
    setP(r);
  };
  const run = async () => {
    const r = await withBusy(() => api.post(`${base}/${p.kind}`, { token: p.token, sheet: p.sheet, header: p.header, map: p.map, ...opts }));
    if (!r.ok) { setError(r.error || t("cart.network")); return; }
    setDone(r.message);
  };

  const step = done ? "done" : p ? "check" : "file";
  const footer = step === "check" ? (
    <>
      <button type="button" className="btn btn--text mr-auto" onClick={() => { setP(null); setError(""); }}><span className="ms">arrow_back</span>{t("mig.other_file")}</button>
      <button type="button" className="btn btn--primary" disabled={!p.total || !!p.missing} onClick={run}>
        <span className="ms">move_down</span>{t("mig.run", { count: p.total })}</button>
    </>
  ) : step === "done" ? (
    <>
      <button type="button" className="btn mr-auto" onClick={() => { setP(null); setDone(null); }}>{t("mig.again")}</button>
      <button type="button" className="btn btn--primary" data-autofocus onClick={onClose}>{t("btn.done")}</button>
    </>
  ) : null;

  return (
    <Modal open={open} onClose={onClose} id="migrate-modal" className="modal--doc" title={t("mig.title")} sub={t("mig.sub")} footer={footer}>
      <div className="modal__body">
        {step === "file" && (
          <>
            <Setting title={t("mig.what")}>
              <Segmented name="mig-kind" value={kind} onChange={setKind} className="w-full"
                options={[{ value: "products", icon: "inventory_2", label: t("mig.kind_products") }, { value: "customers", icon: "group", label: t("mig.kind_customers") }]} />
            </Setting>
            <label className={`mig-drop${drag ? " is-over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files?.[0]); }}>
              <span className="tile tile--lg"><span className="ms">upload_file</span></span>
              <span className="mig-drop__text"><b>{t("mig.drop")}</b><i>{t("mig.formats")}</i></span>
              <span className="btn btn--primary"><span className="ms">folder_open</span>{t("mig.pick_file")}</span>
              <input type="file" accept={ACCEPT} className="sr-only" onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; upload(f); }} />
            </label>
            {error && <p className="alert"><span className="ms">error</span><span>{error}</span></p>}
            <div className="note note--gray">
              <span className="ms">help</span>
              <span><b className="block">{t("mig.how_title")}</b>{t(kind === "products" ? "mig.how_products" : "mig.how_customers")}
                <b className="mt-2 block">{t("mig.how_title_other")}</b>{t("mig.how_other")}</span>
            </div>
          </>
        )}

        {step === "check" && <Check p={p} opts={opts} setOpts={setOpts} refresh={refresh} error={error} />}

        {step === "done" && (
          <div className="wait">
            <span className="tile tile--lg"><span className="ms">task_alt</span></span>
            <p className="wait__title">{t("mig.done_title")}</p>
            <p className="wait__hint">{done}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}


function Check({ p, opts, setOpts, refresh, error }) {
  const colOptions = [{ value: "", label: t("mig.not_used") },
    ...p.columns.map((c) => ({ value: String(c.i), label: c.title, sub: c.samples[0] || "" }))];
  const setField = (f, v) => {
    const map = { ...p.map };
    if (v === "") delete map[f];
    else { for (const k of Object.keys(map)) if (String(map[k]) === v) delete map[k]; map[f] = Number(v); }
    refresh({ map });
  };
  const notes = [
    p.skipped.groups > 0 && t("mig.skipped_groups", { count: p.skipped.groups }),
    p.skipped.totals > 0 && t("mig.skipped_totals", { count: p.skipped.totals }),
    p.skipped.dup > 0 && t(p.kind === "products" ? "mig.skipped_dup" : "mig.skipped_dup_c", { count: p.skipped.dup }),
    p.skipped.no_phone > 0 && t("mig.skipped_no_phone", { count: p.skipped.no_phone }),
    p.warnings.unit > 0 && t("mig.warn_unit", { count: p.warnings.unit }),
    p.warnings.barcode > 0 && t("mig.warn_barcode", { count: p.warnings.barcode }),
    p.warnings.uktzed > 0 && t("mig.warn_uktzed", { count: p.warnings.uktzed }),
    p.photos > 0 && t("mig.photos", { count: p.photos }),
  ].filter(Boolean);
  const products = p.kind === "products";
  const pos = new Map(p.sample.map((r, i) => [r, i]));      // № рядка прикладу — ключ рядка таблиці
  return (
    <>
      {/* підсумок: файл і скільки знайшлося */}
      <div className="mig-sum">
        <span className="tile"><span className="ms">{products ? "inventory_2" : "group"}</span></span>
        <div className="mig-sum__body">
          <p className="title-sm truncate">{p.file}</p>
          <p className="mig-sum__stats">
            <span>{t("mig.found")} <b>{p.total}</b></span>
            <span className="chip chip--accent">{t("mig.will_create")}: {p.create}</span>
            <span className="chip">{t("mig.will_update")}: {p.update}</span>
          </p>
        </div>
      </div>
      {p.missing && <p className="alert"><span className="ms">error</span><span>{t("mig.need", { field: p.missing })}</span></p>}
      {error && <p className="alert"><span className="ms">error</span><span>{error}</span></p>}

      <Setting title={t("mig.columns")}>
        <p className="set-section__hint">{t("mig.columns_hint")}</p>
        <div className="row">
          {p.sheets.length > 1 && (
            <SelectField label={t("mig.sheet")} value={String(p.sheet)} onChange={(v) => refresh({ sheet: Number(v), header: null, map: null })}
              options={p.sheets.map((s, i) => ({ value: String(i), label: s }))} />
          )}
          <SelectField label={t("mig.header_row")} value={String(p.header)} onChange={(v) => refresh({ header: Number(v), map: null })}
            options={p.head_rows.map((r) => ({ value: String(r.i), label: t("mig.row_n", { n: r.i + 1 }), sub: r.text }))} />
        </div>
        <div className="row">
          {p.fields.map((f) => (
            <SelectField key={f.f} label={f.req ? `${f.label} *` : f.label} value={p.map[f.f] !== undefined ? String(p.map[f.f]) : ""}
              onChange={(v) => setField(f.f, v)} options={colOptions} />
          ))}
        </div>
      </Setting>

      <Setting title={t("mig.preview")}>
        {notes.length > 0 && <ul className="mig-notes">{notes.map((n) => <li key={n}><span className="ms">info</span>{n}</li>)}</ul>}
        {p.error_count > 0 && (
          <details className="mig-errors">
            <summary><span className="ms">warning</span>{t("mig.errors", { count: p.error_count })}<span className="ms">expand_more</span></summary>
            <ul>{p.errors.map((e) => <li key={e.row}><b>{t("mig.row_err", { row: e.row })}</b> · {e.name} — {e.error}</li>)}</ul>
          </details>
        )}
        {p.sample.length ? (
          <DataTable flat data-mig-preview label={t("mig.preview")} rows={p.sample} rowKey={(r) => pos.get(r)} columns={[
            ...(products ? [
              { key: "name", head: t("mig.col_name"), w: "minmax(0, 1fr)", render: (r) => <span className="dt-name">{r.name}</span> },
              { key: "sku", head: t("mig.col_sku"), w: "9rem", hide: 40, into: "name", render: (r) => <span className="nums">{r.sku || "—"}</span> },
              { key: "unit", head: t("mig.col_unit"), w: "4rem", hide: 46, render: (r) => r.unit },
              { key: "sale", head: t("mig.col_sale"), w: "6.5rem", end: true, render: (r) => r.sale || "—" },
              ...(p.see_cost ? [{ key: "buy", head: t("mig.col_purchase"), w: "6.5rem", end: true, hide: 50, into: "sale", render: (r) => r.purchase || "—" }] : []),
              { key: "qty", head: t("mig.col_qty"), w: "7rem", end: true, hide: 36, into: "name",
                render: (r) => (r.qty ? r.qty.split("; ").map((q) => <span key={q} className="block">{q}</span>) : "—") },
            ] : [
              { key: "phone", head: t("mig.col_phone"), w: "9.5rem", render: (r) => <span className="nums">{r.phone}</span> },
              { key: "name", head: t("mig.col_cname"), w: "minmax(0, 1fr)", render: (r) => <span className="dt-name">{r.name || "—"}</span> },
              { key: "bonus", head: t("mig.col_bonus"), w: "6rem", end: true, render: (r) => r.bonus || "—" },
              { key: "note", head: t("mig.col_note"), w: "minmax(0, 1fr)", hide: 44, into: "name", render: (r) => r.note || "—" },
            ]),
            { key: "state", head: null, sr: t("mig.col_state"), w: "6.5rem", end: true, render: (r) => <span className={`chip${r.exists ? "" : " chip--accent"}`}>{t(r.exists ? "mig.badge_upd" : "mig.badge_new")}</span> },
          ]} />
        ) : <EmptyNote box>{t("mig.nothing")}</EmptyNote>}
      </Setting>

      <Setting title={t("mig.options")}>
        {products && p.targets?.length > 1 && (
          <SelectField label={t("mig.target")} value={String(opts.target)} onChange={(v) => setOpts((o) => ({ ...o, target: v }))}
            options={p.targets.map((w) => ({ value: String(w.id), label: w.name }))} />
        )}
        {products && p.warehouses?.length > 0 && (
          <div className="field">
            <p className="field__label">{t("mig.wh_from_file")}</p>
            <ul className="mig-list">
              {p.warehouses.map((w) => (
                <li key={w.name}><span className="ms">warehouse</span>{w.name}
                  <span className={`chip${w.exists ? "" : w.will_create ? " chip--accent" : " chip--red"}`}>{t(w.exists ? "mig.wh_exists" : w.will_create ? "mig.wh_new" : "mig.wh_fallback")}</span></li>
              ))}
            </ul>
          </div>
        )}
        <div className="field">
          <p className="field__label">{t(products ? "mig.existing" : "mig.existing_c")}</p>
          <Segmented name="mig-existing" value={opts.existing} onChange={(v) => setOpts((o) => ({ ...o, existing: v }))} className="w-fit"
            options={[{ value: "update", label: t("mig.ex_update") }, { value: "skip", label: t("mig.ex_skip") }]} />
        </div>
      </Setting>
    </>
  );
}
