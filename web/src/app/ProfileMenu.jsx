// Профіль — у самому низу бічної панелі (ПК, планшет): аватар і прізвище з ім'ям; згорнута панель — лише аватар.
// Натиснути — список над кнопкою (у згорнутій — праворуч від неї):
//   «Додати профіль» — вікно входу ще одним обліковим записом у цьому браузері;
//   нижче — усі профілі цього браузера: поточний з галочкою, інший — перейти на нього;
//   у самому низу — «Вийти» з поточного профілю (є інші — далі працюємо наступним, ні — сторінка входу).
// Профілі зберігає сервер (routes/auth.js: ebox_accounts); після переходу сторінка завантажується наново — магазини,
// права й каса вже іншого користувача.
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { isDesktop } from "../lib/desktop.js";
import { useApp } from "./state.jsx";
import { Avatar, Modal, PasswordField, TextField } from "../ui/index.js";
import { useForm } from "../lib/form.js";

export const profileName = (u) => [u?.last_name, u?.first_name].filter(Boolean).join(" ") || u?.full_name || u?.email || "";

export function ProfileMenu() {
  const { me, confirm, closeConfirm, toast } = useApp();
  const user = me?.user;
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pos, setPos] = useState(null);
  const [list, setList] = useState(null);
  const ref = useRef(null);
  const btn = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!user) return null;

  // список прив'язаний до вікна (fixed): панель гортається й обрізала б його
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    const r = btn.current.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const compact = document.documentElement.matches('[data-sidebar="collapsed"], [data-rail]');
    setPos(compact ? { bottom: innerHeight - r.bottom, left: r.right + 0.75 * rem }
      : { bottom: innerHeight - r.top + 0.5 * rem, left: r.left, width: Math.max(r.width, 18 * rem) });
    setOpen(true);
    const d = await api.get("/api/auth/accounts");
    if (d.ok) setList(d.accounts);
  };
  const accounts = list?.length ? list : [{ ...user, current: true }];
  const others = accounts.filter((a) => !a.current);

  const add = () => { setOpen(false); setAdding(true); };
  const go = async (id) => {
    setOpen(false);
    const d = await api.post("/api/auth/switch", { id });
    if (d.ok) location.href = "/stores";
    else toast(d.error || t("err.bad_request"), "error");
  };
  const logout = () => {
    setOpen(false);
    confirm({
      title: t("nav.logout_title"), okLabel: t("nav.logout"), icon: "logout",
      text: others.length ? t("nav.logout_next_text", { name: profileName(user), next: profileName(others[0]) }) : t("nav.logout_text"),
      async onOk() {
        closeConfirm();
        const d = await api.post("/api/auth/logout");
        location.href = d.switched ? "/stores" : isDesktop ? "/login" : "/";
      },
    });
  };

  return (
    <div className="profile" ref={ref}>
      <button type="button" ref={btn} className={`nav-item profile__btn${open ? " is-open" : ""}`} aria-haspopup="menu" aria-expanded={open}
        title={profileName(user)} onClick={toggle}>
        <Avatar user={user} className="profile__ava" />
        <span className="nav-item__label">{profileName(user)}</span>
        <span className="ms profile__chev">unfold_more</span>
      </button>
      {open && pos && (
        <div className="profile-menu popover" role="menu" aria-label={t("nav.profiles")} style={{ bottom: pos.bottom, left: pos.left, width: pos.width }}>
          <button type="button" role="menuitem" className="shift-nav__item" onClick={add}>
            <span className="ms">person_add</span>{t("nav.add_profile")}
          </button>
          <div className="profile-menu__list">
            {accounts.map((a) => (
              <button key={a.id} type="button" role="menuitemradio" aria-checked={!!a.current} className={`profile-menu__acc${a.current ? " is-current" : ""}`}
                title={a.current ? t("nav.profile_current") : t("nav.profile_switch")} onClick={a.current ? () => setOpen(false) : () => go(a.id)}>
                <Avatar user={a} className="profile-menu__ava" />
                <span className="profile-menu__text"><b>{profileName(a)}</b><small>{a.email || (a.username ? `@${a.username}` : "")}</small></span>
                {a.current && <span className="ms profile-menu__check">check</span>}
              </button>
            ))}
          </div>
          <button type="button" role="menuitem" className="shift-nav__item shift-nav__item--danger" onClick={logout}>
            <span className="ms">logout</span>{t("nav.logout")}
          </button>
        </div>
      )}
      <AddProfileModal open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

// Вікно «Додати профіль»: пошта й пароль ще одного облікового запису. Увійшли — сторінка наново вже з новим профілем
// (магазини, права й каса — іншого користувача); попередній лишається в списку профілів
function AddProfileModal({ open, onClose }) {
  const { f, setF, setErrors, bind } = useForm({ email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ email: "", password: "" }); setBusy(false); setError(""); setErrors({}); } }, [open]); // eslint-disable-line
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setError("");
    const d = await api.post("/api/auth/login", f);
    if (d.ok) { location.href = "/stores"; return; }
    setBusy(false);
    setErrors(d.errors || {});
    setError(d.error || "");
  };
  return (
    <Modal open={open} onClose={onClose} id="add-profile-modal" className="modal--sm" title={t("auth.add_title")} sub={t("auth.add_sub")}
      as="form" panelProps={{ onSubmit: submit, noValidate: true }}
      footer={<button type="submit" className="btn btn--primary btn--block" disabled={busy}><span className="ms">person_add</span>{t("auth.add_btn")}</button>}>
      <div className="modal__body stack">
        {error && <div className="alert" role="alert"><span className="ms">error</span>{error}</div>}
        <TextField label={t("auth.email")} type="email" autoComplete="email" autoFocus {...bind("email")} />
        <PasswordField label={t("auth.password")} autoComplete="current-password" {...bind("password")} />
      </div>
    </Modal>
  );
}
