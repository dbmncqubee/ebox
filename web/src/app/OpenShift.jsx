// Вікно «Відкрити зміну»: касир обирає лише касу («Каса 1», «Каса 2»…) — касири не прив'язані до кас і міняються ними.
// Каси й підключені до них каси ПРРО налаштовує власник (налаштування магазину → «Каси й ПРРО»); тут — лише вибір.
//   Каса з касою ПРРО — зміна відкривається на її касі ПРРО (ФН під назвою). Каса без каси ПРРО в магазині, де інші
//   каси її мають, — недоступна (пояснення під назвою).
//   Програма для ПК — комп'ютер стає обраною касою (принтери, термінал); обрана раніше — вже позначена.
// Вікно з'являється лише коли касу не визначити самому (autoTill): уперше на цьому пристрої, каса зайнята іншим ПК чи
// без каси ПРРО. Зайнята каса (інший ПК на зв'язку) — недоступна, пропонуємо іншу.
// onOpen(wsId) — відкрити зміну на обраній касі.
import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { deskApi, isDesktop } from "../lib/desktop.js";
import { Modal, Spinner } from "../ui/index.js";
import { local } from "../lib/storage.js";

export const WS_BOUND_EVENT = "ebox:ws-bound";
const lastKey = (id) => `ebox:shift-till:${id}`;
export const rememberTill = (storeId, wsId) => { if (wsId) local.set(lastKey(storeId), String(wsId)); };
// зайнята: ця каса — інший комп'ютер, і він на зв'язку (лише для програми на ПК: вона стає цією касою)
const busyTill = (w, mine) => isDesktop && w.bound && w.id !== mine?.workstation_id && w.online;

// Яку касу взяти без запитання: { wsId } — відкривати одразу; null — показати вікно вибору.
// Кас немає зовсім — відкриваємо як раніше (каса ПРРО магазину)
export async function autoTill(store) {
  const id = store?.store?.id;
  const fiscal = store?.prro?.mode && store.prro.mode !== "off";
  const j = await api.get(`/api/stores/${id}/workstations`);
  if (!j.ok) return null;
  const items = j.items || [];
  if (!items.length) return { wsId: null };
  const mine = isDesktop ? await deskApi.binding(id).catch(() => null) : null;
  const want = isDesktop ? mine?.workstation_id : Number(local.get(lastKey(id))) || null;
  const w = items.find((x) => x.id === want);
  return w && usableTill(w, items, fiscal) && !busyTill(w, mine) ? { wsId: w.id } : null;
}

export function OpenShiftModal({ open, store, onClose, onOpen }) {
  const id = store?.store?.id;
  const p = store?.prro || {};
  const fiscal = p.mode && p.mode !== "off";
  const [tills, setTills] = useState(null);       // {items, error}
  const [mine, setMine] = useState(null);          // каса, якою вже є цей ПК (програма для ПК)
  const [till, setTill] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !id) return;
    setError(""); setBusy(false); setTills(null);
    (async () => {
      const b = isDesktop ? await deskApi.binding(id).catch(() => null) : null;
      const j = await api.get(`/api/stores/${id}/workstations`);
      const items = j.ok ? j.items : [];
      setMine(b);
      setTills(j.ok ? { items, error: "" } : { items: [], error: j.error || t("cart.network") });
      // наперед: каса цього ПК; інакше — єдина доступна (не зайнята)
      const usable = items.filter((w) => usableTill(w, items, fiscal) && !busyTill(w, b));
      setTill(b && usable.some((w) => w.id === b.workstation_id) ? b.workstation_id : usable.length === 1 ? usable[0].id : null);
    })();
  }, [open, id]); // eslint-disable-line

  const items = tills?.items || [];
  const ok = !!till || !items.length;    // кас ще немає взагалі — відкриваємо як раніше (каса ПРРО магазину)

  const submit = async (e) => {
    e?.preventDefault();
    if (!ok || busy) return;
    setBusy(true); setError("");
    try {
      // програма для ПК: комп'ютер стає обраною касою (якщо був іншою або ще не касою)
      const w = items.find((x) => x.id === till);
      if (isDesktop && w && w.id !== mine?.workstation_id) {
        const inf = await deskApi.info();
        const r = await api.post(`/api/stores/${id}/workstations/${w.id}/bind`, { device: inf?.device, version: inf?.version });
        if (!r.ok) throw new Error(r.error || t("cart.network"));
        await deskApi.bind(id, { workstation_id: w.id, name: w.name, token: r.token, store_name: store.store.name });
        window.dispatchEvent(new Event(WS_BOUND_EVENT));
      }
    } catch (err) {
      setBusy(false); setError(String(err?.message || err)); return;
    }
    setBusy(false);
    rememberTill(id, till);
    onOpen(till);
  };

  return (
    <Modal open={open} onClose={onClose} id="open-shift-modal" title={t("prro.open_shift")} sub={store?.store?.name}
      as="form" panelProps={{ onSubmit: submit, noValidate: true }}
      footer={<button type="submit" className="btn btn--primary btn--block" disabled={!ok || busy}>
        <span className="ms">lock_open</span>{t("prro.open_shift")}</button>}>
      <div className="modal__body">
        <section className="set-section">
          <h3 className="set-section__title">{t("shift.till_pick")}{p.testing ? ` · ${t("prro.test_banner_short")}` : ""}</h3>
          {!tills ? <Spinner /> : (
            <div className="pick-list">
              {items.map((w) => {
                const busyW = busyTill(w, mine);
                const usable = usableTill(w, items, fiscal) && !busyW;
                const sub = busyW ? t("shift.till_busy", { device: w.device || "ПК" }) : !usableTill(w, items, fiscal) ? t("shift.reg_none_short") : w.fiscal_num ? `ФН ${w.fiscal_num}` : "";
                return (
                  <label key={w.id} className={`pick-row${usable ? "" : " is-off"}`}>
                    <input type="radio" name="shift-till" checked={till === w.id} disabled={!usable} onChange={() => setTill(w.id)} />
                    <span className="tile"><span className="ms">point_of_sale</span></span>
                    <span className="pick-row__body"><b>{w.name}</b>
                      {(sub || w.id === mine?.workstation_id) && (
                        <i><span className="ms">{w.id === mine?.workstation_id ? "computer" : busyW ? "lock" : "receipt_long"}</span>
                          <span>{[w.id === mine?.workstation_id && t("shift.till_this"), sub].filter(Boolean).join(" · ")}</span></i>
                      )}</span>
                    <span className="ms pick-row__check">check_circle</span>
                  </label>
                );
              })}
              {!items.length && <p className="field__hint">{fiscal ? t("shift.no_tills") : t("ws.pick_empty")}</p>}
              {tills.error && <p className="field__error">{tills.error}</p>}
            </div>
          )}
        </section>
        {error && <p className="alert mb-0"><span className="ms">error</span><span>{error}</span></p>}
      </div>
    </Modal>
  );
}

// каса доступна для зміни: у магазині з ПРРО, де каси мають підключені каси ПРРО, — лише каса з касою ПРРО
function usableTill(w, items, fiscal) {
  if (!fiscal) return true;
  return !items.some((x) => x.fiscal_num) || !!w.fiscal_num;
}
