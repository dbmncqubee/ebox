// Особистий ключ КЕП (Налаштування → «Ключ КЕП» і розділ «ПРРО» налаштувань магазину — той самий ключ): обрати файл, пароль — перевірити й зберегти.
import { useId, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { useApp } from "../app/state.jsx";
import { Field, PasswordInput } from "../ui/index.js";

// info — що за ключ завантажено ({name, provider, drfo, valid_to}) або null; locked — відкрита зміна цим ключем
export default function KeyBlock({ info, locked, saveUrl = "/api/prro/my-key", onSaved, canDelete = true }) {
  const { toast, withBusy, confirm, closeConfirm } = useApp();
  const ns = useId();
  const fileRef = useRef(null), certRef = useRef(null);
  const [probe, setProbe] = useState(null);       // {who, has_certs}
  const [needCert, setNeedCert] = useState(false);
  const [password, setPassword] = useState("");
  const [result, setResult] = useState(null);     // {ok, text}
  const [busy, setBusy] = useState(false);

  // одразу після вибору файлу: що за ключ (банк, податкова…) і чи потрібен окремий сертифікат
  const onFile = async () => {
    setProbe(null); setNeedCert(false);
    const file = fileRef.current?.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("key", file);
    const p = await api.post("/api/prro/key/probe", fd);
    if (!p.ok) return;
    const who = [p.provider, p.format].filter(Boolean).join(" · ");
    setProbe({ who });
    setNeedCert(p.has_certs === false);
  };
  const save = async () => {
    const file = fileRef.current?.files[0];
    if (!file) { fileRef.current?.click(); return; }
    const fd = new FormData();
    fd.append("key", file);
    fd.append("password", password);
    [...(certRef.current?.files || [])].forEach((c) => fd.append("certs", c));
    setBusy(true);
    const res = await withBusy(() => api.post(saveUrl, fd));
    setBusy(false);
    if (!res.ok) {
      setResult({ ok: false, text: res.error });
      if (res.need_cert) { setNeedCert(true); setTimeout(() => certRef.current?.focus(), 0); }
      return;
    }
    toast(res.message, "success");
    setResult(null); setPassword(""); setProbe(null);
    if (fileRef.current) fileRef.current.value = "";
    onSaved?.();
  };
  const del = () => confirm({
    title: t("prro.key_delete"), text: t("prro.key_delete_confirm"), okLabel: t("prro.key_delete"),
    async onOk() {
      const res = await withBusy(() => api.post("/api/prro/my-key/delete"));
      closeConfirm();
      if (!res.ok) { setResult({ ok: false, text: res.error }); return; }
      toast(res.message, "success");
      onSaved?.();
    },
  });
  return (
    <div className="grid gap-4">
      {info && (
        <div className="customer-card">
          <span className="avatar avatar--sm"><span className="ms">verified_user</span></span>
          <div className="min-w-0 flex-1">
            <p className="text-strong">{info.name || "—"}{info.provider && <span className="font-normal fg-muted"> · {info.provider}</span>}</p>
            <p className="text-xs fg-muted">{[info.drfo, info.valid_to ? `${t("prro.key_valid")} ${info.valid_to}` : ""].filter(Boolean).join(" · ")}</p>
          </div>
          {!locked && canDelete && <button className="btn btn--text" type="button" onClick={del}>{t("prro.key_delete")}</button>}
        </div>
      )}
      {locked ? (
        <p className="note"><span className="ms">lock</span><span>{t("prro.key_in_use")}</span></p>
      ) : (
        <>
          <Field label={t(info ? "prro.key_file_new" : "prro.key_file")} htmlFor={`${ns}-key`}>
            <input ref={fileRef} className="field__input" id={`${ns}-key`} type="file" accept=".dat,.jks,.pfx,.p12,.zs2,.pk8" onChange={onFile} />
            {probe?.who && <p className="field__hint key-probe"><span className="ms">verified_user</span><b>{probe.who}</b></p>}
          </Field>
          {needCert && (
            <Field label={t("prro.cert_file")} htmlFor={`${ns}-certs`}>
              <input ref={certRef} className="field__input" id={`${ns}-certs`} type="file" multiple accept=".cer,.crt,.der,.pem,.p7b,.p7c" />
            </Field>
          )}
          <Field label={t("prro.key_password")} htmlFor={`${ns}-pass`}>
            <div className="input-row">
              <PasswordInput id={`${ns}-pass`} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); save(); } }} />
              <button className="btn btn--primary input-row__btn" type="button" disabled={busy} onClick={save}>
                <span className="ms">upload</span>{t("prro.key_load")}</button>
            </div>
          </Field>
          {result && (
            <div><p className={result.ok ? "note" : "alert mb-0"}><span className="ms">{result.ok ? "check_circle" : "error"}</span><span>{result.text}</span></p></div>
          )}
        </>
      )}
    </div>
  );
}
