// Налаштування магазину → «Нова пошта»: ключ API, звідки відправляє кожен магазин мережі, стан посилок. Параметри посилки —
// не тут: їх вказують, коли приймають замовлення (тоді й створюється ТТН).
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../lib/api.js";
import { t } from "../../../../lib/i18n.js";
import { useApp } from "../../../../app/state.jsx";
import { PasswordField, SelectField, Setting, Switch, TextField } from "../../../../ui/index.js";
import { NpPlace } from "../../../../components/NpPick.jsx";
import { BrandMark } from "../../../../components/BrandMark.jsx";

export function NpTab({ storeId }) {
  const { toast, confirm, closeConfirm, withBusy } = useApp();
  const base = `/api/stores/${storeId}/np`;
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [senders, setSenders] = useState({});
  const [contacts, setContacts] = useState(null);
  const [key, setKey] = useState("");
  const [rekey, setRekey] = useState(false);
  const [errors, setErrors] = useState({});
  const load = useCallback(async () => {
    const x = await api.get(base);
    if (!x.ok) { toast(x.error, "error"); return; }
    setD(x); setCfg(x.cfg); setErrors({});
    setSenders(Object.fromEntries(x.stores.map((s) => [s.id, s.sender || {}])));
    if (x.connected) {
      const c = await api.get(`${base}/contacts`);
      setContacts(c.ok ? c.contacts : []);
      if (!c.ok) toast(c.error, "error");
    }
  }, [base]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);

  const connect = async () => {
    const r = await withBusy(() => api.post(`${base}/key`, { key }));
    if (r.ok) { toast(r.message, "success"); setKey(""); setRekey(false); load(); }
    else if (r.errors) setErrors(r.errors); else toast(r.error, "error");
  };
  const save = async () => {
    const r = await withBusy(() => api.post(base, { ...cfg, senders }));
    if (r.ok) { toast(r.message, "success"); load(); }
    else if (r.errors) setErrors(r.errors); else toast(r.error, "error");
  };
  const disconnect = () => confirm({
    title: t("np.disconnect_title"), text: t("np.disconnect_text"), okLabel: t("np.disconnect"), icon: "link_off",
    onOk: async () => {
      const r = await api.del(base);
      closeConfirm();
      toast(r.error || r.message, r.ok ? "success" : "error");
      load();
    },
  });
  if (!d) return null;
  const set = (k) => (v) => { setCfg((c) => ({ ...c, [k]: v })); setErrors({}); };
  const setSender = (id, patch) => setSenders((m) => ({ ...m, [id]: { ...(m[id] || {}), ...patch } }));

  if (!d.connected || rekey) {
    return (
      <div className="stack">
        <section className="ch-card ch-card--new">
          <header className="ch-card__head">
            <BrandMark kind="novaposhta" />
            <div className="ch-card__title"><b>{t("np.title")}</b><span className="fg-muted text-sm">{t("np.about")}</span></div>
          </header>
          {!rekey && (
            <ul className="ch-list">
              {["np.f_ttn", "np.f_auto", "np.f_print", "np.f_track", "np.f_cod"].map((k) => <li key={k}><span className="ms">check</span>{t(k)}</li>)}
            </ul>
          )}
        </section>
        <div className="note"><span className="ms">key</span><div><b>{t("np.key_how_title")}</b><p className="mt-1">{t("np.key_how")}</p></div></div>
        <Setting title={t("np.key")}>
          <PasswordField label={t("np.key_label")} value={key} onChange={(v) => { setKey(v); setErrors({}); }} autoComplete="off" error={errors.key?.[0]} data-autofocus />
        </Setting>
        <div className="ch-actions">
          {rekey && <button type="button" className="btn" onClick={() => setRekey(false)}>{t("btn.cancel")}</button>}
          <button type="button" className="btn btn--primary" disabled={!key.trim()} onClick={connect}><span className="ms">add_link</span>{t("np.connect")}</button>
        </div>
      </div>
    );
  }

  const contactOpts = [{ value: "", label: t("np.contact_pick") }, ...(contacts || []).map((c) => ({ value: c.ref, label: c.name, sub: c.phone }))];
  return (
    <div className="stack">
      <section className="ch-card">
        <header className="ch-card__head">
          <BrandMark kind="novaposhta" />
          <div className="ch-card__title"><b>{t("np.title")}</b><span className="fg-muted text-sm">{t("np.sender", { name: d.sender_name })}</span></div>
          {d.error ? <span className="chip chip--red">{t("ch.st_error")}</span> : <span className="chip chip--green">{t("ch.st_ok")}</span>}
        </header>
        {d.error && <div className="alert"><span className="ms">sync_problem</span><div>{d.error}</div></div>}
        <div className="ch-card__btns">
          <button type="button" className="btn" onClick={() => setRekey(true)}><span className="ms">key</span>{t("np.rekey")}</button>
          <button type="button" className="btn btn--danger" onClick={disconnect}><span className="ms">link_off</span>{t("np.disconnect")}</button>
        </div>
      </section>

      <Setting title={t("np.from")} data-sub="from">
        <p className="field__hint">{t(d.is_chain ? "np.from_hint_chain" : "np.from_hint")}</p>
        {d.stores.map((s) => {
          const v = senders[s.id] || {};
          return (
            <div key={s.id} className="np-sender">
              {d.is_chain && <h4 className="np-sender__name"><span className="ms">storefront</span>{s.name}</h4>}
              <div className="row">
                <SelectField label={t("np.contact")} value={v.contact_ref || ""} options={contactOpts}
                  onChange={(ref) => { const c = (contacts || []).find((x) => x.ref === ref); setSender(s.id, { contact_ref: ref, contact: c?.name || "", phone: v.phone || c?.phone || "" }); }} />
                <TextField label={t("np.phone")} value={v.phone || ""} onChange={(p) => setSender(s.id, { phone: p })} inputMode="tel" placeholder="380671234567"
                  error={errors[`phone_${s.id}`]?.[0]} />
              </div>
              <NpPlace storeId={storeId} value={v} labels={{ city: t("np.city_from"), wh: t("np.wh_from") }} onChange={(p) => setSender(s.id, p)} />
            </div>
          );
        })}
      </Setting>

      <Setting title={t("np.terms")} data-sub="terms">
        <div className="note" data-np-from-order><span className="ms">auto_awesome</span><div>{t("np.from_order")}</div></div>
      </Setting>

      <Setting title={t("np.auto_title")} data-sub="auto">
        <Switch checked={cfg.auto_ship} onChange={set("auto_ship")}>{t("np.auto_ship")}</Switch>
        <Switch checked={cfg.auto_done} onChange={set("auto_done")}>{t("np.auto_done")}</Switch>
        <p className="field__hint">{t("np.auto_states_hint")}</p>
      </Setting>

      <div className="ch-actions">
        <button type="button" className="btn btn--primary" onClick={save}><span className="ms">save</span>{t("btn.save")}</button>
      </div>
    </div>
  );
}

