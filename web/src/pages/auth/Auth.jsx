// Вхід і реєстрація — звичайні сторінки, що гортаються цілком.
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Brand, Field, NameFields, PasswordField, TextField } from "../../ui/index.js";
import { useTitle } from "../../app/Layout.jsx";
import { isDesktop } from "../../lib/desktop.js";
import { useForm } from "../../lib/form.js";

export function useSitePage() {
  useEffect(() => {
    document.documentElement.classList.add("site-page");
    return () => document.documentElement.classList.remove("site-page");
  }, []);
}

function AuthLayout({ children }) {
  const { openModal } = useApp();
  useSitePage();
  return (
    <>
      <button type="button" className="icon-btn auth__settings" aria-label={t("nav.settings")} title={t("nav.settings")} onClick={() => openModal("settings")}>
        <span className="ms">settings</span></button>
      <main className="auth">
        <div className="auth__panel">
          {isDesktop ? <span className="auth__home"><Brand /></span> : <a href="/" className="auth__home"><Brand /></a>}
          {children}
        </div>
      </main>
    </>
  );
}

const safeNext = (n) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/stores");

export function Login() {
  const { me, loadMe } = useApp();
  const [q] = useSearchParams();
  const nav = useNavigate();
  const { f, setErrors, bind } = useForm({ email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const add = q.get("add") === "1";       // «Додати профіль» (меню профілю): ще один обліковий запис у цьому браузері
  useTitle(t(add ? "auth.add_title" : "auth.login_title"));
  if (me?.user && !add) return <Navigate to={safeNext(q.get("next"))} replace />;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setError("");
    const d = await api.post("/api/auth/login", f);
    setBusy(false);
    // новий профіль — сторінка наново: магазини, права й каса вже іншого користувача
    if (d.ok && add) { location.href = "/stores"; return; }
    if (d.ok) { await loadMe(); nav(safeNext(q.get("next")), { replace: true }); return; }
    setErrors(d.errors || {});
    setError(d.error || "");
  };
  return (
    <AuthLayout>
      <h1 className="auth__title">{t(add ? "auth.add_title" : "auth.login_title")}</h1>
      <p className="auth__sub">{t(add ? "auth.add_sub" : "auth.login_sub")}</p>
      {q.get("ended") && (
        <div className="alert alert--session" role="alert">
          <span className="ms">lock</span>
          <div><b>{t("auth.session_ended")}</b><p>{t("auth.session_ended_text")}</p></div>
        </div>
      )}
      {error && <div className="alert" role="alert"><span className="ms">error</span>{error}</div>}
      <form className="stack" noValidate onSubmit={submit}>
        <TextField label={t("auth.email")} type="email" autoComplete="email" autoFocus {...bind("email")} />
        <PasswordField label={t("auth.password")} autoComplete="current-password" {...bind("password")} />
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t("auth.login_btn")}</button>
      </form>
      {add && me?.user ? <p className="auth__switch"><Link to="/stores">{t("auth.add_back")}</Link></p>
        : <p className="auth__switch">{t("auth.no_account")} <Link to="/register">{t("auth.to_register")}</Link></p>}
    </AuthLayout>
  );
}

export function Register() {
  const { me, loadMe, toast } = useApp();
  const nav = useNavigate();
  const { f, set, setErrors, err, bind } = useForm({ last_name: "", first_name: "", middle_name: "", username: "", email: "", password: "", password2: "" });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  useTitle(t("auth.register_title"));
  if (me?.user) return <Navigate to="/stores" replace />;
  // паролі збігаються? — перевіряємо після того, як поле «Повторіть пароль» покинули
  const mismatch = touched && f.password2 !== "" && f.password !== f.password2;
  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (f.password2 !== "" && f.password !== f.password2) return;
    setBusy(true); setErrors({});
    const d = await api.post("/api/auth/register", f);
    setBusy(false);
    if (d.ok) { await loadMe(); toast(d.message, "success"); nav("/stores", { replace: true }); return; }
    setErrors(d.errors || {});
  };
  return (
    <AuthLayout>
      <h1 className="auth__title">{t("auth.register_title")}</h1>
      <p className="auth__sub">{t("auth.register_sub")}</p>
      <form className="stack" noValidate onSubmit={submit}>
        <NameFields bind={bind} autoFocus />
        <Field label={t("auth.username")} htmlFor="reg-username" error={err("username")}>
          <div className="field__prefixed">
            <span className="field__prefix" aria-hidden="true">@</span>
            <input className="field__input" id="reg-username" autoComplete="off" autoCapitalize="none" spellCheck="false" maxLength={20}
              pattern="[a-z][a-z0-9_.]{3,19}" value={f.username} onChange={(e) => set("username")(e.target.value.replace(/^@+/, "").toLowerCase())} />
          </div>
        </Field>
        <TextField label={t("auth.email")} type="email" autoComplete="email" {...bind("email")} />
        <PasswordField label={t("auth.password")} autoComplete="new-password" {...bind("password")} />
        <PasswordField label={t("auth.password2")} autoComplete="new-password" {...bind("password2")}
          onBlur={() => setTouched(true)} error={mismatch ? t("err.password_match") : err("password2")} />
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t("auth.register_btn")}</button>
      </form>
      <p className="auth__switch">{t("auth.have_account")} <Link to="/login">{t("auth.to_login")}</Link></p>
    </AuthLayout>
  );
}
