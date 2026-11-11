// Налаштування магазину → «Учасники»: власник першим (його не змінити), права — у вікні учасника (шаблони прав + окремі дії).
import { useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { Avatar, Modal, Setting, PrefRow, Switch } from "../../../ui/index.js";
import { PERM_TREE, PERM_PRESETS, PERM_DEPENDS } from "@shared/data.js";
import { useReconnect } from "../../../lib/net.js";

// ---------- Учасники: власник першим (його не змінити), права — у вікні учасника ----------
export function MembersTab({ storeId, ro }) {
  const { confirm, closeConfirm } = useApp();
  const [members, setMembers] = useState([]);
  const [login, setLogin] = useState("");
  const [error, setError] = useState("");
  const [edit, setEdit] = useState(null);
  const base = `/api/stores/${storeId}/members`;
  useEffect(() => {
    api.get(base).then((d) => (d.ok ? setMembers(d.members) : setError(d.error || "")));
  }, [base]);
  useReconnect(() => api.get(base).then((d) => { if (d.ok) { setMembers(d.members); setError(""); } }));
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
            <div className="member__info"><span className="member__name">{m.name}</span><span className="member__email">{m.handle || ""}</span></div>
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
      <MemberModal member={edit} ro={ro} onClose={() => setEdit(null)}
        onSave={async (perms) => {
          const d = await api.post(`${base}/${edit.id}`, { perms });
          if (!d.ok) return d.error || t("cart.network");
          setMembers(d.members); setEdit(null); return null;
        }} />
    </>
  );
}

// Вікно учасника (широке, як налаштування): шаблони прав, далі — сторінки EBox. Кожна сторінка — блок: угорі її головний
// перемикач (є сторінка в учасника чи ні), під ним із відступом — дії на ній. Вимкнули сторінку — дії вимкнені й бліді
function MemberModal({ member, ro, onClose, onSave }) {
  const [perms, setPerms] = useState({});
  const [error, setError] = useState("");
  const [last, setLast] = useState(null);
  if (member && member !== last) { setLast(member); setPerms({ ...member.perms }); setError(""); }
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
  const save = async () => { const err = await onSave(perms); if (err) setError(err); };
  return (
    <Modal open={!!member} onClose={onClose} id="member-modal" className="modal--wide-lg" title={m ? m.name : t("members.edit")} sub={m?.handle || undefined} ro={ro}
      footer={<button type="button" className="btn btn--primary" data-member-save data-autofocus onClick={save}>{t("btn.save_short")}</button>}>
      {m && (
        <>
          <div className="modal__body">
            <Setting title={t("members.presets")}>
              <div className="perm-presets">
                {PERM_PRESETS.map(([key, icon, keys]) => (
                  <button key={key} type="button" className={`btn${presetOn(keys) ? " btn--primary" : ""}`} aria-pressed={presetOn(keys)}
                    onClick={() => applyPreset(keys)}><span className="ms">{icon}</span>{t("preset." + key)}</button>
                ))}
                <button type="button" className={`btn btn--text${presetOn([]) ? " btn--primary" : ""}`} aria-pressed={presetOn([])} onClick={() => applyPreset([])}>
                  <span className="ms">block</span>{t("preset.none")}</button>
              </div>
            </Setting>
            {PERM_TREE.map(([group, icon, page, keys]) => {
              const pageOn = !page || !!perms[page];
              return (
                <div key={group} className="pref-list perm-block" data-perm-group={group}>
                  {page ? (
                    <PrefRow icon={icon} title={t("permgroup." + group)} sub={t("perm." + page)}>
                      <Switch checked={!!perms[page]} onChange={(v) => toggle(page, v)} aria-label={t("permgroup." + group)} />
                    </PrefRow>
                  ) : <PrefRow icon={icon} title={t("permgroup." + group)} />}
                  {keys.map((key) => (
                    <PrefRow key={key} className={`perm-kid${pageOn ? "" : " is-off"}`} title={t("perm." + key)}>
                      <Switch checked={!!perms[key]} disabled={!pageOn} onChange={(v) => toggle(key, v)} aria-label={t("perm." + key)} />
                    </PrefRow>
                  ))}
                </div>
              );
            })}
          </div>
          <p className="field__error">{error}</p>
        </>
      )}
    </Modal>
  );
}
