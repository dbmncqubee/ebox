// Налаштування магазину → «Учасники»: власник першим (його не змінити), права — у вікні учасника (шаблони прав + окремі дії).
import { useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { Avatar, Modal, Setting } from "../../../ui/index.js";
import { PERM_GROUPS, PERM_PRESETS, PERM_DEPENDS } from "@shared/data.js";
import { isDesktop } from "../../../lib/desktop.js";
import { useReconnect } from "../../../lib/net.js";
import { MemberDiscount, DISC_DEFAULT } from "./MemberDiscount.jsx";

// ---------- Учасники: власник першим (його не змінити), права — у вікні учасника ----------
export function MembersTab({ storeId, ro }) {
  const { confirm, closeConfirm } = useApp();
  const [members, setMembers] = useState([]);
  const [login, setLogin] = useState("");
  const [error, setError] = useState("");
  const [edit, setEdit] = useState(null);
  const [cats, setCats] = useState([]);           // категорії мережі — для межі знижки «крім / лише»
  const [discDef, setDiscDef] = useState(null);   // межа знижки за замовчуванням (налаштування «Знижки»)
  const base = `/api/stores/${storeId}/members`;
  const take = (d) => { setMembers(d.members); if (d.cats) setCats(d.cats); setDiscDef(d.disc_default ?? null); };
  useEffect(() => {
    api.get(base).then((d) => (d.ok ? take(d) : setError(d.error || "")));
  }, [base]);
  useReconnect(() => api.get(base).then((d) => { if (d.ok) { take(d); setError(""); } }));
  const add = async () => {
    const username = login.trim().replace(/^@/, "");
    setError("");
    if (!username) return;
    const d = await api.post(base, { username });
    if (!d.ok) { setError(d.error); return; }
    setMembers(d.members); setLogin("");
  };
  const remove = (m) => confirm({
    title: t("members.confirm_title"), text: t("members.confirm").replace("{name}", m.name), okLabel: t("btn.delete"), icon: "person_remove",
    async onOk() {
      const d = await api.post(`${base}/${m.id}/delete`);
      if (d.ok) setMembers(d.members); else setError(d.error);
      closeConfirm();
    },
  });
  return (
    <>
      <div className="field" data-sub="add">
        <label className="field__label" htmlFor="member-email">{t("members.add_login")}</label>
        <div className="input-row">
          <div className="field__prefixed min-w-0 flex-1">
            <span className="field__prefix" aria-hidden="true">@</span>
            <input className="field__input" id="member-email" autoComplete="off" autoCapitalize="none" spellCheck="false" maxLength={21}
              placeholder={t("members.login_ph")} value={login} onChange={(e) => setLogin(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); } }} />
          </div>
          <button type="button" className="btn btn--primary input-row__btn" data-member-add onClick={add}><span className="ms">person_add</span>{t("members.add")}</button>
        </div>
        <p className="field__error">{error}</p>
      </div>
      <ul className="members" data-sub="list">
        {members.map((m) => (
          <li key={m.id ?? "owner"} className="member">
            <Avatar user={{ avatar_url: m.avatar, initials: m.initials }} className="avatar--md" />
            <div className="member__info"><span className="member__name">{m.name}</span><span className="member__email">{m.handle || ""}</span>
              {m.disc_summary && <span className="member__disc"><span className="ms">sell</span>{t("mdisc.summary", { s: m.disc_summary })}</span>}</div>
            <div className="member__actions">
              {m.owner ? (
                <span className="role-badge"><span className="ms">workspace_premium</span><span>{t("members.owner")}</span></span>
              ) : (
                <>
                  <button type="button" className="icon-btn" title={t("members.edit")} aria-label={t("members.edit")} onClick={() => setEdit(m)}><span className="ms">edit</span></button>
                  <button type="button" className="icon-btn icon-btn--danger" title={t("members.delete")} aria-label={t("members.delete")} onClick={() => remove(m)}><span className="ms">delete</span></button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <MemberModal member={edit} ro={ro} cats={cats} discDef={discDef} onClose={() => setEdit(null)}
        onSave={async (perms, discount) => {
          const d = await api.post(`${base}/${edit.id}`, { perms, discount });
          if (!d.ok) return d.error || t("cart.network");
          take(d); setEdit(null); return null;
        }} />
    </>
  );
}

// Вікно учасника: шаблони прав + окремі дії (дія без свого розділу не має сенсу)
function MemberModal({ member, ro, cats, discDef, onClose, onSave }) {
  const [perms, setPerms] = useState({});
  const [disc, setDisc] = useState(DISC_DEFAULT);
  const [error, setError] = useState("");
  const [last, setLast] = useState(null);
  if (member && member !== last) { setLast(member); setPerms({ ...member.perms }); setDisc({ ...DISC_DEFAULT, ...(member.discount || {}) }); setError(""); }
  const m = member || last;
  const toggle = (key, on) => {
    const next = { ...perms, [key]: on };
    if (on && PERM_DEPENDS[key]) next[PERM_DEPENDS[key]] = true;
    if (!on) for (const [k, parent] of Object.entries(PERM_DEPENDS)) if (parent === key) next[k] = false;
    setPerms(next);
  };
  const onKeys = new Set(Object.keys(perms).filter((k) => perms[k]));
  const presetOn = (keys) => keys.length === onKeys.size && keys.every((k) => onKeys.has(k));
  const applyPreset = (keys) => setPerms(Object.fromEntries(Object.keys(perms).map((k) => [k, keys.includes(k)])));
  const save = async () => { const err = await onSave(perms, disc); if (err) setError(err); };
  return (
    <Modal open={!!member} onClose={onClose} id="member-modal" title={t("members.edit")} ro={ro}
      footer={<button type="button" className="btn btn--primary" data-member-save data-autofocus onClick={save}>{t("btn.save_short")}</button>}>
      {m && (
        <>
          <div className="modal__body">
            <div className="member-card">
              <Avatar user={{ avatar_url: m.avatar, initials: m.initials }} />
              <div><p className="member-card__name">{m.name}</p><p className="fg-muted">{m.handle || ""}</p></div>
            </div>
            <Setting title={t("members.presets")}>
              <div className="flex flex-wrap gap-2">
                {PERM_PRESETS.map(([key, icon, keys]) => (
                  <button key={key} type="button" className={`btn${presetOn(keys) ? " btn--primary" : ""}`} aria-pressed={presetOn(keys)}
                    onClick={() => applyPreset(keys)}><span className="ms">{icon}</span>{t("preset." + key)}</button>
                ))}
                <button type="button" className={`btn btn--text${presetOn([]) ? " btn--primary" : ""}`} aria-pressed={presetOn([])} onClick={() => applyPreset([])}>
                  <span className="ms">block</span>{t("preset.none")}</button>
              </div>
            </Setting>
            {PERM_GROUPS.filter(([group]) => isDesktop || group !== "tills").map(([group, keys]) => (
              <Setting key={group} title={t("permgroup." + group)}>
                <div className="perm-list">
                  {keys.map((key) => (
                    <div key={key} className="perm-wrap">
                      <label className="perm switch">
                        <span className="perm__text"><span className="perm__title">{t("perm." + key)}</span></span>
                        <input type="checkbox" checked={!!perms[key]} onChange={(e) => toggle(key, e.target.checked)} />
                        <span className="switch__track"></span>
                      </label>
                      {/* «Знижка в кошику» увімкнено — під нею межа знижки цієї людини й окремі дозволи */}
                      {key === "sell_discount" && perms.sell_discount && <MemberDiscount value={disc} onChange={setDisc} cats={cats} def={discDef} />}
                    </div>
                  ))}
                </div>
              </Setting>
            ))}
          </div>
          <p className="field__error">{error}</p>
        </>
      )}
    </Modal>
  );
}
