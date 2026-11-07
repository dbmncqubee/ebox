// Налаштування → «Безпека»: пароль, активні сеанси.
import { useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Field, Modal, PasswordField, PasswordInput } from "../../ui/index.js";
import { useForm } from "../../lib/form.js";
import { Section, Loading } from "./AccountSettings.jsx";

const sessionMeta = (s) => `${s.ip ? s.ip + " · " : ""}${t("sessions.active", { date: s.last_seen })} · ${t("sessions.started", { date: s.created })}`;
export function SecurityPane({ sessions, onChanged }) {
  const { toast, withBusy } = useApp();
  const empty = { current_password: "", new_password: "", new_password2: "" };
  const { f, setF, setErrors, bind } = useForm(empty);
  const save = async (e) => {
    e.preventDefault();
    setErrors({});
    const d = await withBusy(() => api.post("/api/profile/password", f));
    if (d.errors) { setErrors(d.errors); return; }
    if (!d.ok) { toast(d.error, "error"); return; }
    toast(d.message, "success");
    setF(empty);
  };

  // завершення чужого сеансу — з паролем, окремим вікном
  const [target, setTarget] = useState(null);
  const [last, setLast] = useState(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef(null);
  if (target && target !== last) { setLast(target); setPw(""); setErr(""); }   // пароль потрібен для кожного сеансу окремо
  const s = target || last;
  const submit = async (e) => {
    e.preventDefault();
    if (!target || busy) return;
    if (!pw) { setErr(t("err.required")); pwRef.current?.focus(); return; }
    setBusy(true);
    const d = await api.post(`/api/profile/sessions/${target.id}/end`, { password: pw });
    setBusy(false);
    if (d.ok || d.gone) {
      setTarget(null);
      toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
      onChanged();
    } else {
      setErr(d.error);
      pwRef.current?.select();
      setShake((x) => x + 1);
    }
  };
  return (
    <>
      <Section sub="password" title={t("profile.password")}>
        <form className="stack" noValidate onSubmit={save}>
          <PasswordField label={t("profile.current_password")} autoComplete="current-password" {...bind("current_password")} />
          <div className="row">
            <PasswordField label={t("profile.new_password")} autoComplete="new-password" {...bind("new_password")} />
            <PasswordField label={t("profile.new_password2")} autoComplete="new-password" {...bind("new_password2")} />
          </div>
          <div className="actions"><button type="submit" className="btn btn--primary"><span className="ms">lock_reset</span>{t("profile.change_password")}</button></div>
        </form>
      </Section>
      <Section sub="devices" title={t("sessions.title")}>
        {sessions ? (
          <ul className="sessions">
            {sessions.map((x) => (
              <li key={x.id} className="session">
                <span className="tile" aria-hidden="true"><span className="ms">{x.mobile ? "smartphone" : "computer"}</span></span>
                <div className="session__info">
                  <span className="session__name"><span>{x.device || t("sessions.unknown")}</span>{x.current && <span className="session__current">{t("sessions.current")}</span>}</span>
                  <span className="session__meta">{sessionMeta(x)}</span>
                </div>
                {!x.current && <button type="button" className="btn" onClick={() => setTarget(x)}>{t("sessions.end")}</button>}
              </li>
            ))}
          </ul>
        ) : <Loading />}
        <Modal open={!!target} onClose={() => setTarget(null)} id="session-end-modal" className="modal--sm" title={t("sessions.end_title")}
          as="form" panelProps={{ onSubmit: submit, noValidate: true }}
          footer={<button type="submit" className="btn btn--danger btn--block" disabled={busy}><span className="ms">logout</span>{t("sessions.end_title")}</button>}>
          <div className="modal__body">
            <div className="session session--card">
              <span className="tile" aria-hidden="true"><span className="ms">{s?.mobile ? "smartphone" : "computer"}</span></span>
              <div className="session__info">
                <span className="session__name">{s?.device || t("sessions.unknown")}</span>
                <span className="session__meta">{s ? sessionMeta(s) : ""}</span>
              </div>
            </div>
            <Field key={shake} className={shake ? "shake" : ""} label={t("sessions.password")} htmlFor="session-end-password" error={err}>
              <PasswordInput ref={pwRef} id="session-end-password" autoComplete="current-password" required data-autofocus value={pw} onChange={(e) => { setPw(e.target.value); setErr(""); }} />
            </Field>
          </div>
        </Modal>
      </Section>
    </>
  );
}
