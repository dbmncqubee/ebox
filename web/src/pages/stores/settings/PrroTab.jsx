// Налаштування магазину → «ПРРО»: ключ КЕП (у профілі) → каса зі списку податкової → касири → режим, автозакриття зміни.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { Avatar, Segmented, Select, Setting, Switch, TextField } from "../../../ui/index.js";
import KeyBlock from "../../../components/KeyBlock.jsx";

// ---------- ПРРО: ключ КЕП (у профілі) → каса зі списку податкової → касири → режим ----------
const nice = (v) => {
  const s = String(v || "");
  if (s !== s.toUpperCase()) return s;
  const small = new Set(["область", "район", "м.", "вул.", "буд.", "обл.", "р-н", "с.", "смт", "пров.", "просп.", "кв."]);
  return s.toLowerCase().replace(/[^\s,]+/g, (w) => (small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
};
export function PrroTab({ storeId, saveRef }) {
  const { toast, withBusy, openModal } = useApp();
  const [s, setS] = useState(null);                  // налаштування з сервера
  const [regs, setRegs] = useState(null);            // {items, current} | {error} | "loading"
  const [fn, setFn] = useState("");
  const [links, setLinks] = useState({});            // user_id → key_id
  const [shared, setShared] = useState(true);
  const [mode, setMode] = useState("off");
  const [confirmWord, setConfirmWord] = useState("");
  const [autoClose, setAutoClose] = useState(false);
  const [autoAt, setAutoAt] = useState("23:50");
  const [offTill, setOffTill] = useState("");         // каса, що видає фіскальні чеки без зв'язку
  const [error, setError] = useState("");
  const [openKey, setOpenKey] = useState(null);
  const auto = useRef(false);
  const base = `/api/stores/${storeId}/prro`;

  const loadRegisters = useCallback(async (cfg) => {
    setRegs("loading");
    const d = await api.get(`${base}/registers`);
    if (!d.ok) { setRegs({ error: d.error }); return; }
    setRegs(d);
    // одна каса і ще не обрана — підключаємо її самі (як у Приваті)
    if (d.items.length === 1 && !d.current && !cfg.shift_open && !auto.current) {
      auto.current = true;
      const r = await api.post(`${base}/register`, { fiscal_num: d.items[0].fiscal_num });
      if (r.ok) { toast(r.message, "success"); load(); } else showError(r.error);
    }
  }, [base]); // eslint-disable-line
  const load = useCallback(async () => {
    const d = await api.get(`${base}/settings`);
    if (!d.ok) { setError(d.error || t("cart.network")); return; }
    setS(d);
    setFn(d.cfg.fiscal_num); setMode(d.cfg.mode); setShared(d.cfg.shared_key); setConfirmWord("");
    setAutoClose(d.cfg.auto_close); setAutoAt(d.cfg.auto_close_at);
    setOffTill(d.offline?.ws_id ? String(d.offline.ws_id) : String(d.offline?.tills?.[0]?.id || ""));
    setLinks(Object.fromEntries(d.cashiers.map((c) => [c.user_id, c.op?.id || ""])));
    if (d.cfg.has_key) loadRegisters(d.cfg);
  }, [base, loadRegisters]);
  useEffect(() => { load(); }, [load]);

  const showError = (msg) => { setError(msg || ""); if (msg) toast(msg, "error"); };
  // «Зберегти»: касири → спільний ключ → каса → режим (лише те, що змінили)
  const save = async () => {
    if (!s) return;
    showError("");
    const done = [];
    await withBusy(async () => {
      for (const c of s.cashiers) {
        if ((links[c.user_id] || "") === (c.op?.id || "")) continue;
        const r = await api.post(`${base}/link`, { user_id: c.user_id, key_id: links[c.user_id] || "" });
        if (!r.ok) { showError(r.error); return; }
        done.push(r.message);
      }
      if (s.cfg.fiscal_num && shared !== s.cfg.shared_key) {
        const r = await api.post(`${base}/shared`, { shared_key: shared ? "1" : "0" });
        if (!r.ok) { showError(r.error); return; }
        done.push(r.message);
      }
      if (fn && fn !== s.cfg.fiscal_num) {
        const r = await api.post(`${base}/register`, { fiscal_num: fn });
        if (!r.ok) { await load(); showError(r.error); return; }
        done.push(r.message);
      }
      if (autoClose !== s.cfg.auto_close || autoAt !== s.cfg.auto_close_at) {
        const r = await api.post(`${base}/auto-close`, { auto_close: autoClose, auto_close_at: autoAt });
        if (!r.ok) { showError(r.error); return; }
        done.push(r.message);
      }
      if (s.offline && offTill && offTill !== (s.offline.ws_id ? String(s.offline.ws_id) : "")) {
        const r = await api.post(`${base}/offline-till`, { ws_id: offTill });
        if (!r.ok) { showError(r.error); return; }
        done.push(r.message);
      }
      if (mode === "live" && !s.can_live && s.cfg.mode !== "live") { showError(t("prro.live_locked")); return; }
      if (mode !== s.cfg.mode && s.cfg.ready && !s.cfg.shift_open) {
        const r = await api.post(`${base}/mode`, { mode, confirm: confirmWord });
        if (!r.ok) { showError(r.error); return; }
        done.push(r.message);
      }
      await load();
      toast(done.length ? done.join(" · ") : t("prro.nothing_changed"), "success");
    });
  };
  saveRef.current = save;

  const refreshOps = async () => {
    const r = await withBusy(() => api.post(`${base}/operators`));
    if (r.ok) { toast(r.message, "success"); load(); } else showError(r.error);
  };
  if (!s) return error ? <p className="field__error">{error}</p> : null;
  const { cfg } = s;
  const locked = cfg.shift_open;
  return (
    <div className="grid min-w-0 gap-6" onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); save(); } }}>
      {cfg.mode === "test" && <div className="prro-test" role="note"><span className="ms">science</span><span>{t("prro.test_banner_short")}</span></div>}
      {locked && <p className="note"><span className="ms">lock</span><span>{t("prro.locked_shift_note")}</span></p>}
      {!cfg.has_key && (
        <div className="key-cta">
          <span className="tile tile--lg"><span className="ms">key</span></span>
          <div className="key-cta__body">
            <p className="key-cta__title">{t("prro.cta_title")}</p>
            <p className="key-cta__text">{t("prro.cta_text")}</p>
          </div>
          <button type="button" className="btn key-cta__btn" onClick={() => openModal("settings", { section: "kep" })}><span className="ms">upload</span>{t("prro.open_profile_key")}</button>
        </div>
      )}
      {cfg.has_key && (
        <Setting title={t("prro.step_register")} data-sub="register" aside={<button className="btn btn--text" type="button" onClick={() => loadRegisters(cfg)}>{t("prro.reload_registers")}</button>}>
          <div className="pick-list">
            {regs === "loading" && <p className="field__hint">{t("prro.registers_loading")}</p>}
            {regs?.error && <p className="alert mb-0"><span className="ms">error</span><span>{regs.error}</span></p>}
            {regs?.items?.map((it) => (
              <label key={it.fiscal_num} className="pick-row">
                <input type="radio" name="prro_fn" className="sr-only" value={it.fiscal_num} checked={fn === it.fiscal_num} disabled={locked}
                  onChange={() => setFn(it.fiscal_num)} />
                <span className="tile"><span className="ms">point_of_sale</span></span>
                <span className="pick-row__body"><b>{[it.name, it.point_name].filter(Boolean).map(nice).join(" · ")}</b>
                  <i><span className="ms">location_on</span><span>{[nice(it.org_name), nice(it.point_addr)].filter(Boolean).join(", ")}</span></i>
                  <i><span className="ms">receipt_long</span><span>ФН {it.fiscal_num}</span></i></span>
                <span className="ms pick-row__check">check_circle</span>
              </label>
            ))}
          </div>
          {cfg.check_fail && <p className="alert mb-0"><span className="ms">error</span><span>{t("prro.check_fail_at", { time: cfg.check_fail.time })} {cfg.check_fail.error}</span></p>}
        </Setting>
      )}
      {cfg.fiscal_num && (
        <Setting title={t("prro.cashiers")} data-sub="cashiers" aside={<button className="btn btn--text" type="button" onClick={refreshOps}>{t("prro.operators_refresh")}</button>}>
          <ul className="grid gap-3">
            {s.cashiers.map((c) => {
              const cls = c.key_ok ? "text-green-700 dark:text-green-400" : c.op && c.has_key ? "text-red-600 dark:text-red-400" : "text-gray-500 dark:text-gray-400";
              const status = c.op
                ? `${t(c.op.chief ? "prro.role_chief" : "prro.role_cashier")} · ${c.key_ok ? t("prro.key_ready") : c.has_key ? t("prro.key_mismatch")
                  : t("prro.key_missing_row") + (cfg.shared_key && s.owner_key ? " " + t("prro.key_missing_shared") : "")}`
                : c.owner ? (c.has_key ? t("prro.owner_not_cashier") : t("prro.key_missing_row")) : t("prro.not_cashier");
              return (
                <li key={c.user_id} className="grid gap-3 row-box p-3">
                  <div className="flex items-center gap-x-3">
                    <Avatar user={{ avatar_url: c.avatar, initials: c.initials }} className="size-8 text-xs" />
                    <div className="min-w-0 flex-1">
                      <p className="text-strong">{c.name}{c.owner && <span className="text-xs font-normal fg-muted"> · {t("prro.owner")}</span>}</p>
                      <p className={`text-xs ${cls}`}>{status}</p>
                    </div>
                  </div>
                  <div className="combo combo--single">
                    <Select full value={links[c.user_id] || ""} onChange={(v) => setLinks((x) => ({ ...x, [c.user_id]: v }))}
                      ariaLabel={t(c.owner ? "prro.owner_role_label" : "prro.link_label")}
                      options={[{ value: "", label: t(c.owner ? "prro.owner_role_none" : "prro.link_none") },
                        ...s.op_labels.map((o) => ({ value: o.id, label: `${o.label} · ${t(o.chief ? "prro.role_chief" : "prro.role_cashier")}` }))]} />
                  </div>
                  {!c.owner && c.op && !c.key_ok && (
                    <details className="group" open={openKey === c.user_id} onToggle={(e) => setOpenKey(e.currentTarget.open ? c.user_id : null)}>
                      <summary className="btn w-fit cursor-pointer list-none"><span className="ms">key</span>{t("prro.upload_for", { name: c.first_name })}</summary>
                      <div className="mt-3">
                        <KeyBlock info={null} saveUrl={`${base}/member-key/${c.user_id}`} canDelete={false} onSaved={load} />
                      </div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          <label className="check">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            <span>{t("prro.shared_label")}</span>
          </label>
        </Setting>
      )}
      <Setting title={t("prro.step_mode")} data-sub="mode" disabled={!cfg.ready || locked}>
        <Segmented name="prro_mode" value={mode} onChange={setMode} className={!cfg.ready ? "opacity-50" : ""} ariaLabel={t("prro.step_mode")}
          options={s.modes.map((m) => ({ value: m, label: t("prro.mode_" + m) }))} />
        {!cfg.ready ? <p className="field__hint">{t("prro.mode_locked")}</p> : (
          <>
            {!s.can_live && cfg.mode !== "live" && mode === "live" && (
              <p className="alert mb-0"><span className="ms">lock</span><span>{t("prro.live_locked")}</span></p>
            )}
            {s.can_live && mode === "live" && cfg.mode !== "live" && (
              <TextField label={t("prro.live_confirm_label", { word: s.live_confirm })} id="prro-confirm" autoComplete="off" value={confirmWord} onChange={setConfirmWord} />
            )}
          </>
        )}
      </Setting>
      {/* автозакриття — лише коли ПРРО працює (тестовий чи робочий режим) */}
      {cfg.fiscal_num && mode !== "off" && (
        <Setting title={t("prro.auto_close")} data-sub="auto-close">
          <Switch checked={autoClose} onChange={setAutoClose}>{t("prro.auto_close_label")}</Switch>
          {autoClose && (
            <TextField label={t("prro.auto_close_time")} id="prro-auto-at" fieldClass="w-40" type="time" step="60" required value={autoAt} onChange={setAutoAt} />
          )}
          <p className="field__hint">{t("prro.auto_close_hint")}</p>
        </Setting>
      )}
      {/* офлайн-режим ПРРО: одна каса на ПРРО (номери офлайн-сесії йдуть одним ланцюжком); вимкнути не можна — без зв'язку чеки лише фіскальні */}
      {cfg.fiscal_num && mode !== "off" && s.offline && (
        <Setting title={t("offline.prro_title")} data-sub="offline">
          {!s.offline.tills.length ? <p className="field__hint">{t("offline.prro_no_tills")}</p> : (
            <div className="combo combo--single">
              <Select full value={offTill} onChange={setOffTill} ariaLabel={t("offline.prro_till")}
                options={s.offline.tills.map((w) => ({ value: String(w.id), label: w.name }))} />
            </div>
          )}
          {!s.offline.supported && offTill && <p className="note note--amber note--sm"><span className="ms">cloud_off</span><span>{t("offline.prro_unsupported")}</span></p>}
          <p className="field__hint">{t("offline.prro_hint")} {t("offline.prro_key_note")}</p>
        </Setting>
      )}
      <p className="field__error">{error}</p>
    </div>
  );
}
