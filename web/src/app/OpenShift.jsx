// Вікно «Відкрити зміну»: зміну відкривають лише з обраною касою — касири не прив'язані до кас і міняються ними (1, 2…).
//   Програма для ПК — «Каса цього комп'ютера» (робоче місце магазину: принтери, термінал); обрана раніше — вже позначена.
//     Кас ще немає (а право є) — тут же створити нову.
//   ПРРО (є ключ і фіскальний режим) — «Каса ПРРО» (офіційна, з податкової): власник обирає зі списку кас його ключа,
//     касир бачить ту, що обрав власник.
// «Відкрити зміну» — прив'язати ПК до обраної каси (якщо інша), обрати касу ПРРО (якщо інша) і відкрити зміну.
import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { deskApi, isDesktop } from "../lib/desktop.js";
import { Modal, Spinner } from "../ui/index.js";

export const WS_BOUND_EVENT = "ebox:ws-bound";
const nice = (s) => String(s || "").replace(/\s+/g, " ").trim();

export function OpenShiftModal({ open, store, onClose, onOpen }) {
  const id = store?.store?.id;
  const p = store?.prro || {};
  const fiscal = p.mode && p.mode !== "off";
  const [tills, setTills] = useState(null);       // {items, can_manage, error}
  const [mine, setMine] = useState(null);          // каса, до якої вже прив'язано цей ПК
  const [till, setTill] = useState(null);
  const [newName, setNewName] = useState("");
  const [regs, setRegs] = useState(null);          // {items, error}
  const [fn, setFn] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !id) return;
    setError(""); setBusy(false); setNewName("");
    setFn(p.fiscal_num || "");
    if (isDesktop) {
      setTills(null);
      (async () => {
        const b = await deskApi.binding(id).catch(() => null);
        const j = await api.get(`/api/stores/${id}/workstations`);
        setMine(b);
        setTill(b?.workstation_id || null);
        setTills(j.ok ? { items: j.items, can_manage: j.can_manage, error: "" } : { items: [], can_manage: false, error: j.error || t("cart.network") });
      })();
    }
    if (fiscal && store.is_owner) {
      setRegs(null);
      api.get(`/api/stores/${id}/prro/registers`).then((d) => {
        setRegs(d.ok ? { items: d.items, error: "" } : { items: [], error: d.error || "" });
        if (d.ok && !p.fiscal_num && d.items.length === 1) setFn(d.items[0].fiscal_num);
      });
    }
  }, [open, id]); // eslint-disable-line

  const needTill = isDesktop;
  const tillOk = !needTill || !!till || (tills?.can_manage && newName.trim());
  const fnOk = !fiscal || !!fn;

  const submit = async (e) => {
    e?.preventDefault();
    if (!tillOk || !fnOk || busy) return;
    setBusy(true); setError("");
    try {
      // 1) каса цього ПК: нова — створити; інша — прив'язати
      if (needTill) {
        let w = tills?.items.find((x) => x.id === till);
        if (!till && newName.trim()) {
          const r = await api.post(`/api/stores/${id}/workstations`, { name: newName.trim() });
          if (!r.ok) throw new Error(r.error || t("cart.network"));
          w = r.created;
        }
        if (w && w.id !== mine?.workstation_id) {
          const inf = await deskApi.info();
          const r = await api.post(`/api/stores/${id}/workstations/${w.id}/bind`, { device: inf?.device, version: inf?.version });
          if (!r.ok) throw new Error(r.error || t("cart.network"));
          await deskApi.bind(id, { workstation_id: w.id, name: w.name, token: r.token, store_name: store.store.name });
          window.dispatchEvent(new Event(WS_BOUND_EVENT));
        }
      }
      // 2) каса ПРРО: інша — обрати (лише власник)
      if (fiscal && store.is_owner && fn && fn !== p.fiscal_num) {
        const r = await api.post(`/api/stores/${id}/prro/register`, { fiscal_num: fn });
        if (!r.ok) throw new Error(r.error || t("cart.network"));
      }
    } catch (err) {
      setBusy(false); setError(String(err?.message || err)); return;
    }
    setBusy(false);
    onOpen();
  };

  const regName = (it) => [it.name, it.point_name].filter(Boolean).map(nice).join(" · ") || `ФН ${it.fiscal_num}`;
  return (
    <Modal open={open} onClose={onClose} id="open-shift-modal" title={t("prro.open_shift")} sub={store?.store?.name}
      as="form" panelProps={{ onSubmit: submit, noValidate: true }}
      footer={<button type="submit" className="btn btn--primary btn--block" disabled={!tillOk || !fnOk || busy}>
        <span className="ms">lock_open</span>{t("prro.open_shift")}</button>}>
      <div className="modal__body">
        {needTill && (
          <section className="set-section">
            <h3 className="set-section__title">{t("shift.till_title")}</h3>
            <p className="field__hint">{t("shift.till_hint")}</p>
            {!tills ? <Spinner /> : (
              <div className="pick-list">
                {tills.items.map((w) => (
                  <label key={w.id} className="pick-row">
                    <input type="radio" name="shift-till" checked={till === w.id} onChange={() => { setTill(w.id); setNewName(""); }} />
                    <span className="tile"><span className="ms">point_of_sale</span></span>
                    <span className="pick-row__body"><b>{w.name}</b><i><span className="ms">computer</span>
                      <span>{w.id === mine?.workstation_id ? t("shift.till_this") : w.bound ? `${t("ws.busy")} ${w.device || "ПК"}` : t("ws.free")}</span></i></span>
                    <span className="ms pick-row__check">check_circle</span>
                  </label>
                ))}
                {!tills.items.length && !tills.can_manage && <p className="field__hint">{t("ws.pick_empty")}</p>}
                {tills.error && <p className="field__error">{tills.error}</p>}
              </div>
            )}
            {/* нова каса: назва — і її буде обрано (обрана зі списку вище — поле очищається) */}
            {tills?.can_manage && (
              <input className="field__input" maxLength={60} autoComplete="off" placeholder={t("shift.till_new")}
                aria-label={t("ws.name_label")} value={newName} onChange={(e) => { setNewName(e.target.value); setTill(null); }} />
            )}
          </section>
        )}
        {fiscal && (
          <section className="set-section">
            <h3 className="set-section__title">{t("shift.reg_title")}{p.testing ? ` · ${t("prro.test_banner_short")}` : ""}</h3>
            {store.is_owner ? (
              !regs ? <Spinner /> : (
                <div className="pick-list">
                  {regs.items.map((it) => (
                    <label key={it.fiscal_num} className="pick-row">
                      <input type="radio" name="shift-reg" checked={fn === it.fiscal_num} onChange={() => setFn(it.fiscal_num)} />
                      <span className="tile"><span className="ms">receipt_long</span></span>
                      <span className="pick-row__body"><b>{regName(it)}</b><i><span className="ms">tag</span><span>ФН {it.fiscal_num}</span></i></span>
                      <span className="ms pick-row__check">check_circle</span>
                    </label>
                  ))}
                  {regs.error && <p className="field__hint">{regs.error}</p>}
                  {fn && fn !== p.fiscal_num && p.mode === "live" && <p className="field__hint">{t("shift.reg_change_hint")}</p>}
                </div>
              )
            ) : p.fiscal_num ? (
              <div className="pick-row is-current">
                <span className="tile"><span className="ms">receipt_long</span></span>
                <span className="pick-row__body"><b>{nice(p.point_name) || t("shift.reg_title")}</b><i><span className="ms">tag</span><span>ФН {p.fiscal_num}</span></i></span>
              </div>
            ) : <p className="field__hint">{t("shift.reg_none")}</p>}
          </section>
        )}
        {error && <p className="alert mb-0"><span className="ms">error</span><span>{error}</span></p>}
      </div>
    </Modal>
  );
}
