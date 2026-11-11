// Каси магазину (налаштування магазину → «Каси й ПРРО»): «Каса 1», «Каса 2»… Касири не прив'язані до кас — перед
// відкриттям зміни лише обирають касу. До кожної каси власник підключає касу ПРРО з податкової (ФН); підключена каса ПРРО
// зникає зі списку для інших кас. У програмі для ПК — ще «цей комп'ютер» і термінали каси (вікно каси).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { deskApi, isDesktop } from "../lib/desktop.js";
import { useApp } from "../app/state.jsx";
import { EmptyNote, Modal, Select, Setting, TextField } from "../ui/index.js";
import { useReconnect } from "../lib/net.js";
import { TillTerms } from "./TermManager.jsx";

function ThisPcBox() {
  const [info, setInfo] = useState(null);
  useEffect(() => { deskApi.info().then(setInfo); }, []);
  return (
    <div className="link-box" data-state="on">
      <span className="tile tile--lg"><span className="ms">computer</span></span>
      <div className="link-box__body">
        <p className="link-box__title">{t("desk.box_title", { v: info?.version || "" })}</p>
        <p className="link-box__text">{t("desk.box_text", { device: info?.device || "ПК" })}</p>
      </div>
    </div>
  );
}

const tillState = (w) => (!w.bound ? t("ws.not_bound_short")
  : `${w.device || "ПК"} · ${w.online ? t("ws.online") : t("ws.offline", { time: w.last_seen })}`);
const nextName = (items) => {
  const taken = new Set(items.map((x) => x.name.toLowerCase()));
  let n = items.length + 1;
  while (taken.has(t("ws.default_name", { n }).toLowerCase())) n++;
  return t("ws.default_name", { n });
};

// Налаштування магазину → «Каси»: каси і їхній стан; вікно каси — назва й термінали
// regs — каси ПРРО ключа ({items, bound}) або null (ключа немає / ПРРО вимкнено): тоді вибору каси ПРРО немає
export function TillsTab({ storeId, storeName, regs = null, owner = false, locked = false, onChanged, heading = true }) {
  const { confirm, closeConfirm, toast } = useApp();
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [till, setTill] = useState(null);     // {ws} | {ws:null} — нова
  const base = `/api/stores/${storeId}/workstations`;
  const call = useCallback(async (url, body) => {
    setErr("");
    const r = body === undefined ? await api.get(url) : await api.post(url, body);
    if (!r.ok) { setErr(r.error || t("cart.network")); return null; }
    setData(r);
    return r;
  }, []);
  useEffect(() => { call(base); }, [base, call]);
  useReconnect(() => call(base));
  const items = data?.items || [];
  return (
    <>
      <p className="field__hint">{regs ? t("shift.tills_hint") : t("ws.hint")}</p>
      {isDesktop && <ThisPcBox />}
      <div className={`flex items-center gap-3 ${heading ? "justify-between" : "justify-end"}`} data-sub="tills">
        {heading && <h3 className="section-title">{t("ws.tills_title")}</h3>}
        {data?.can_manage && <button type="button" className="btn btn--primary" onClick={() => setTill({ ws: null })}><span className="ms">add</span>{t("ws.add")}</button>}
      </div>
      <ul className="pick-list">
        {data && !items.length && <EmptyNote as="li" box>{t("ws.empty")}</EmptyNote>}
        {items.map((w) => (
          <li key={w.id} className="list-row">
            <span className="tile"><span className="ms">point_of_sale</span></span>
            <div className="list-row__body">
              <p className="list-row__title">{w.name}</p>
              <p className="list-row__meta"><span className={`dot ${w.bound ? (w.online ? "dot--on" : "dot--off") : "dot--none"}`}></span><span>{tillState(w)}</span></p>
              <p className="list-row__meta"><span className="ms">contactless</span><span>{w.terminal || t("ws.no_terminal")}</span></p>
              {regs && <p className="list-row__meta"><span className="ms">receipt_long</span><span>{w.fiscal_num ? `ФН ${w.fiscal_num}` : t("shift.reg_none_short")}</span></p>}
            </div>
            {data.can_manage && (
              <div className="list-row__actions">
                <button type="button" className="icon-btn" title={t("ws.rename")} aria-label={t("ws.rename")} onClick={() => setTill({ ws: w })}><span className="ms">edit</span></button>
                {w.bound && <button type="button" className="icon-btn" title={t("ws.unbind")} aria-label={t("ws.unbind")} onClick={() => call(`${base}/${w.id}/unbind`, {})}><span className="ms">link_off</span></button>}
                <button type="button" className="icon-btn icon-btn--danger" title={t("ws.delete")} aria-label={t("ws.delete")} onClick={() => confirm({
                  title: w.name, text: t("ws.delete_confirm", { name: w.name }), okLabel: t("ws.delete"),
                  onOk: () => { closeConfirm(); call(`${base}/${w.id}/delete`, {}); },
                })}><span className="ms">delete</span></button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="field__error">{err}</p>
      <TillModal target={till} onClose={() => setTill(null)} storeId={storeId} storeName={storeName} items={items} base={base} refresh={(r) => (r ? setData(r) : call(base))}
        regs={regs} owner={owner} locked={locked} onChanged={onChanged} />
    </>
  );
}

// Вікно каси: назва, каса ПРРО з податкової (ФН; лише вільні — не підключені до інших кас) і термінали
// (термінали — лише на комп'ютері саме цієї каси)
function TillModal({ target, onClose, storeId, storeName, items, base, refresh, regs, owner, locked, onChanged }) {
  const { toast, confirm, closeConfirm, openModal } = useApp();
  const [ws, setWs] = useState(null);
  const [name, setName] = useState("");
  const [fn, setFn] = useState("");
  const [err, setErr] = useState("");
  const [binding, setBinding] = useState(undefined);
  const [bindNew, setBindNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [autoAdd, setAutoAdd] = useState(false);
  const nameRef = useRef(null);
  const open = !!target;
  const isNew = !ws;
  const bound = !!(ws && binding && binding.workstation_id === ws.id);

  useEffect(() => {
    if (!target) return;
    setWs(target.ws); setErr(""); setAutoAdd(false);
    setName(target.ws ? target.ws.name : nextName(items));
    setFn(target.ws?.fiscal_num || "");
    if (isDesktop) deskApi.binding(storeId).then((b) => { setBinding(b); setBindNew(!b); });   // цей ПК ще не каса — одразу робимо його новою
    else { setBinding(null); setBindNew(false); }
    if (!target.ws) setTimeout(() => { nameRef.current?.focus(); nameRef.current?.select(); }, 50);
  }, [target]); // eslint-disable-line

  const stateText = ws ? `${tillState(ws)} · ${ws.terminal || t("ws.no_terminal")}` : "";
  // змінили термінали — одразу повідомляємо сайт (інакше власник побачить за хвилину)
  const notify = async () => {
    const b = await deskApi.binding(storeId);
    if (!b) return;
    const st = await deskApi.terminal_status(storeId);
    const r = await api.post(`${base}/${b.workstation_id}/ping`, { token: b.token, version: (await deskApi.info()).version, terminal: st });
    if (r.workstation) setWs((w) => ({ ...w, ...r.workstation }));
  };
  // відкрили вікно цієї каси — термінали могли змінитися в налаштуваннях програми: одразу оновлюємо стан на сайті
  useEffect(() => { if (open && bound) notify(); }, [open, bound]); // eslint-disable-line react-hooks/exhaustive-deps
  const bindHere = async (w) => {
    const info = await deskApi.info();
    const r = await api.post(`${base}/${w.id}/bind`, { device: info.device, version: info.version });
    if (!r.ok) { setErr(r.error || t("cart.network")); return null; }
    try {
      const b = await deskApi.bind(storeId, { workstation_id: w.id, name: w.name, token: r.token, store_name: storeName });
      setBinding(b);
    } catch (e) { setErr(e.message); return null; }
    return r.workstation;
  };
  // каса ПРРО: лише вільні (не підключені до інших кас) і своя
  const regOptions = [{ value: "", label: t("shift.reg_pick_none") },
    ...(regs?.items || []).filter((r) => !items.some((x) => x.id !== ws?.id && x.fiscal_num === r.fiscal_num))
      .map((r) => ({ value: r.fiscal_num, label: `ФН ${r.fiscal_num}${r.name ? " · " + r.name : ""}` }))];
  const saveReg = async (w) => {
    if (!regs || !owner || (fn || "") === (w.fiscal_num || "")) return true;
    const r = await api.post(`${base}/${w.id}/register`, { fiscal_num: fn });
    if (!r.ok) { setErr(r.error || t("cart.network")); return false; }
    refresh(r); onChanged?.();
    return true;
  };
  const save = async () => {
    setErr("");
    const nm = name.trim();
    if (isNew) {
      setBusy(true);
      try {
        const r = await api.post(base, { name: nm });
        if (!r.ok) { setErr(r.error || t("cart.network")); return; }
        refresh(r);
        let w = r.created;
        if (!(await saveReg(w))) { setWs(w); return; }
        if (bindNew) {
          const bw = await bindHere(w);
          setWs(bw ? { ...w, ...bw } : w);
          if (!bw) return;                      // каса є, прив'язка — кнопкою у вікні
          refresh();
          toast(t("ws.created_bound"), "success");
          setAutoAdd(true);                     // те саме вікно — уже з терміналами, одразу «Додати термінал»
        } else {
          onClose();
          toast(t("ws.created"), "success");
        }
      } finally { setBusy(false); }
      return;
    }
    if (nm && nm !== ws.name) {
      const r = await api.post(`${base}/${ws.id}/rename`, { name: nm });
      if (!r.ok) { setErr(r.error || t("cart.network")); return; }
      if (bound) await deskApi.bind(storeId, { ...binding, name: nm }).catch(() => {});
    }
    if (!(await saveReg(ws))) return;
    if (bound) await notify();
    onClose();
    toast(t("ws.saved"), "success");
    refresh();
  };
  return (
    <Modal open={open} onClose={onClose} id="till-modal" className="modal--wide-lg" title={isNew ? t("ws.new_title") : ws?.name}
      footer={(
        <>
          {!isNew && <button type="button" className="btn btn--danger" onClick={() => confirm({
            title: ws.name, text: t("ws.delete_confirm", { name: ws.name }), okLabel: t("ws.delete"),
            onOk: async () => { closeConfirm(); onClose(); refresh(await api.post(`${base}/${ws.id}/delete`, {})); },
          })}><span className="ms">delete</span>{t("ws.delete")}</button>}
          <button type="button" className="btn btn--primary" disabled={busy} onClick={save}>{isNew ? t("ws.create_btn") : t("btn.save_short")}</button>
        </>
      )}>
      <div className="modal__body">
        <TextField ref={nameRef} label={t("ws.name_label")} id="till-name" maxLength={60} autoComplete="off" value={name} hint={!isNew && stateText}
          onChange={setName} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
        {regs && (
          <div className="field">
            <span className="field__label">{t("shift.reg_pick")}</span>
            <div className="combo combo--single">
              <Select full value={fn} onChange={setFn} disabled={!owner || locked} ariaLabel={t("shift.reg_pick")} options={regOptions} />
            </div>
            <p className="field__hint">{owner ? t("shift.reg_pick_hint") : t("shift.reg_owner_only")}</p>
          </div>
        )}
        {isNew && isDesktop && binding !== undefined && (
          <label className="perm switch">
            <span className="perm__text"><span className="perm__title">{t("ws.bind_new")}</span>
              <span className="perm__hint">{binding ? t("ws.bind_new_rebind", { name: binding.name }) : t("ws.bind_new_hint")}</span></span>
            <input type="checkbox" checked={bindNew} onChange={(e) => setBindNew(e.target.checked)} />
            <span className="switch__track"></span>
          </label>
        )}
        {!isNew && isDesktop && (
          <Setting title={t("ws.terminals_title")}>
            {bound ? <TillTerms prefix="till" storeId={storeId} onChange={notify} autoAdd={autoAdd}
              onManage={() => { onClose(); openModal("settings", { section: "terminals" }); }} /> : (
              <div className="grid gap-3">
                <p className="field__hint">{binding ? t("ws.bound_here", { name: binding.name }) : t("ws.bound_other")}</p>
                <button type="button" className="btn btn--primary w-fit" onClick={async () => {
                  const bw = await bindHere(ws);        // один комп'ютер = одна каса в магазині
                  if (!bw) return;
                  setWs((w) => ({ ...w, ...bw }));
                  refresh();
                }}><span className="ms">link</span>{t("ws.bind_this_pc")}</button>
              </div>
            )}
          </Setting>
        )}
        <p className="field__error">{err}</p>
      </div>
    </Modal>
  );
}
