// Налаштування → «Акаунт»: фото (обрізаємо до квадрата в браузері), ім'я, пошта, телефон.
import { useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Avatar, Field, NameFields, TextField } from "../../ui/index.js";
import { useForm } from "../../lib/form.js";
import { Section } from "./AccountSettings.jsx";

// --- фото: обрізаємо до квадрата 512 у браузері й надсилаємо ---
const SIZE = 512;
const square = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const out = Math.min(SIZE, side);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = out;
    const c = canvas.getContext("2d");
    c.imageSmoothingQuality = "high";
    // центр фото, без спотворення пропорцій
    c.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
    URL.revokeObjectURL(url);
    canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/webp", 0.9);
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(); };
  img.src = url;
});

export function AccountPane({ user, onChanged }) {
  const { toast, withBusy } = useApp();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { f, setErrors, bind } = useForm({ last_name: user.last_name || "", first_name: user.first_name || "", middle_name: user.middle_name || "", email: user.email || "" });
  const done = (d) => { if (!d.ok) { setErr(d.error || t("cart.network")); return; } toast(d.message, "success"); onChanged(); };
  const upload = async (file) => {
    setErr("");
    let blob;
    try { blob = await square(file); } catch { setErr(t("avatar.bad_file")); return; }
    const fd = new FormData();
    fd.append("avatar", blob, "avatar.webp");
    done(await withBusy(() => api.post("/api/profile/avatar", fd)));
  };
  const remove = async () => { setBusy(true); const d = await api.post("/api/profile/avatar/delete"); setBusy(false); done(d); };
  const save = async (e) => {
    e.preventDefault();
    setErrors({});
    const d = await withBusy(() => api.post("/api/profile", f));
    if (d.errors) { setErrors(d.errors); return; }
    if (!d.ok) { toast(d.error, "error"); return; }
    toast(d.message, "success");
    onChanged();
  };
  return (
    <>
      <Section sub="photo" title={t("avatar.title")}>
        <div className="avatar-edit">
          <Avatar user={user} className="size-20 text-2xl" />
          <div className="avatar-edit__actions">
            <label className="btn">
              <span className="ms">photo_camera</span>{user.avatar_url ? t("avatar.change") : t("avatar.upload")}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const file = e.target.files[0]; e.target.value = ""; if (file) upload(file); }} />
            </label>
            {user.avatar_url && <button type="button" className="btn" disabled={busy} onClick={remove}><span className="ms">delete</span>{t("avatar.delete")}</button>}
            <p className="field__error avatar-edit__error">{err}</p>
          </div>
        </div>
      </Section>
      <Section sub="personal" title={t("profile.personal")}>
        <form className="stack" noValidate onSubmit={save}>
          {/* логін — лише для перегляду: змінити його не можна */}
          <Field label={t("profile.login")} htmlFor="profile-login">
            <div className="field__prefixed">
              <span className="field__prefix" aria-hidden="true">@</span>
              <input className="field__input field__input--readonly" id="profile-login" value={user.username || ""} readOnly tabIndex={-1} aria-readonly="true" />
              <span className="field__suffix" title={t("profile.login_fixed")}><span className="ms">lock</span></span>
            </div>
          </Field>
          <NameFields bind={bind} />
          <TextField label={t("auth.email")} type="email" autoComplete="email" {...bind("email")} />
          <div className="actions"><button type="submit" className="btn btn--primary">{t("btn.save")}</button></div>
        </form>
      </Section>
    </>
  );
}

