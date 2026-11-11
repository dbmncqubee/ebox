// Каса цього комп'ютера (сторінки «Товари» і «Звіти», лише програма для ПК): кнопка в панелі,
// «Яка це каса?», термінали каси, оплата й повернення на терміналі.
// useDesk() повертає { desk, chip, modals }: desk — для кошика й повернення (null у браузері).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { deskApi, isDesktop, TERMINALS_EVENT } from "../lib/desktop.js";
import { useApp } from "../app/state.jsx";
import { EmptyNote, Modal, Setting, Spinner } from "../ui/index.js";
import { TillTerms } from "./TermManager.jsx";
import { onReconnect } from "../lib/net.js";
import { WS_BOUND_EVENT } from "../app/OpenShift.jsx";

const MSG = { manual: "ws.pay_manual", cancelled: "ws.pay_cancelled", declined: "ws.pay_declined", savedFail: "ws.pay_saved_fail" };

export function useDesk({ storeId, storeName, withChip = true }) {
  const { toast, openModal } = useApp();
  const [info, setInfo] = useState(null);
  const [binding, setBinding] = useState(undefined);       // undefined — ще не знаємо; null — ПК не каса
  const [terms, setTerms] = useState([]);
  const [termOk, setTermOk] = useState(null);
  const [pick, setPick] = useState(null);                  // {items, can_manage, error} — вікно «Яка це каса?»
  const [tillOpen, setTillOpen] = useState(false);
  const [pay, setPay] = useState(null);                    // {title, amount, msg, cancelling}
  const termState = useRef({});
  const st = useRef({});
  st.current = { binding, terms, info };
  const base = `/api/stores/${storeId}/workstations`;

  const loadTerms = useCallback(async () => { const r = await deskApi.terminals(storeId); setTerms(r.items); return r.items; }, [storeId]);

  // раз на хвилину: каса на зв'язку + що з терміналом (бачить власник у налаштуваннях магазину)
  const ping = useCallback(async () => {
    const { binding: b, terms: tr, info: inf } = st.current;
    if (!b) return;
    let s = { ok: false, info: "" };
    if (tr.length) s = await deskApi.terminal_status(storeId);
    setTermOk(tr.length ? !!s.ok : null);
    const r = await api.post(`${base}/${b.workstation_id}/ping`, { token: b.token, version: inf?.version, terminal: s });
    if (r.unbound) {                     // власник відв'язав цю касу або видалив її
      await deskApi.unbind(storeId);
      setBinding(null); setTerms([]);
      toast(t("ws.unbound_toast"), "error");
    }
  }, [base, storeId, toast]);
  // термінали ПК змінили в налаштуваннях програми — кошик одразу бачить нові, власник — на сайті
  useEffect(() => {
    if (!isDesktop) return undefined;
    const on = async () => { if (st.current.binding) { st.current.terms = await loadTerms(); ping(); } };
    window.addEventListener(TERMINALS_EVENT, on);
    return () => window.removeEventListener(TERMINALS_EVENT, on);
  }, [loadTerms, ping]);

  // касу обрали у вікні «Відкрити зміну» (app/OpenShift.jsx) — перечитуємо прив'язку й термінали
  useEffect(() => {
    if (!isDesktop) return undefined;
    const on = async () => {
      const b = await deskApi.binding(storeId);
      st.current.binding = b; setBinding(b);
      st.current.terms = b ? await loadTerms() : [];
      if (!b) setTerms([]);
      ping();
    };
    window.addEventListener(WS_BOUND_EVENT, on);
    return () => window.removeEventListener(WS_BOUND_EVENT, on);
  }, [storeId, loadTerms, ping]);

  const openPick = useCallback(async (auto) => {
    const j = await api.get(base);
    if (!j.ok) { if (!auto) setPick({ items: [], can_manage: false, error: j.error || t("cart.network") }); return; }
    if (auto && !j.items.length) return;   // кас ще немає — вікно саме не показуємо
    setPick({ items: j.items, can_manage: j.can_manage, error: "" });
  }, [base]);

  useEffect(() => {
    if (!isDesktop) return undefined;
    let alive = true;
    (async () => {
      const inf = await deskApi.info();
      const b = await deskApi.binding(storeId);
      const tr = b ? (await deskApi.terminals(storeId)).items : [];
      if (!alive) return;
      st.current = { binding: b, terms: tr, info: inf };
      setInfo(inf); setBinding(b); setTerms(tr);
      ping();
      // цей комп'ютер ще не каса цього магазину — одразу питаємо, яка це каса (раз за сеанс)
      if (withChip && !b && !sessionStorage.getItem(`link-pick-${storeId}`)) {
        sessionStorage.setItem(`link-pick-${storeId}`, "1");
        openPick(true);
      }
    })();
    return () => { alive = false; };
  }, [storeId]); // eslint-disable-line

  useEffect(() => {
    if (!isDesktop) return undefined;
    // термінал підключається сам (програма весь час стукає до нього) — тут лише показуємо стан
    const watch = async () => {
      const { binding: b, terms: tr } = st.current;
      if (!b || !tr.length || document.hidden) return;
      const s = await deskApi.terminal_status(storeId);
      (s.items || []).forEach((it) => {
        if (termState.current[it.id] === false && it.ok) toast(t("ws.term_back", { name: it.name }), "success");
        termState.current[it.id] = !!it.ok;
      });
      setTermOk(!!s.ok);
    };
    const a = setInterval(ping, 60000), w = setInterval(watch, 5000);
    const offBack = onReconnect(ping);    // зв'язок повернувся — одразу повідомляємо сайт, що каса на зв'язку
    watch();
    return () => { clearInterval(a); clearInterval(w); offBack(); };
  }, [storeId, ping, toast]);

  const bindTo = async (w) => {
    const r = await api.post(`${base}/${w.id}/bind`, { device: info?.device, version: info?.version });
    if (!r.ok) { setPick((p) => ({ ...p, error: r.error || t("cart.network") })); return; }
    let b;
    try { b = await deskApi.bind(storeId, { workstation_id: w.id, name: w.name, token: r.token, store_name: storeName }); }
    catch (e) { setPick((p) => ({ ...p, error: e.message })); return; }
    st.current.binding = b;
    setBinding(b);
    st.current.terms = await loadTerms();
    setPick(null);
    ping();
    setTillOpen(true);                     // одразу — підключити термінал цієї каси
  };
  const createAndBind = async (name) => {
    const r = await api.post(base, { name: name.trim() });
    if (!r.ok) { setPick((p) => ({ ...p, error: r.error || t("cart.network") })); return; }
    await bindTo(r.created);
  };
  const unbind = async () => {
    if (!binding) return;
    await api.post(`${base}/${binding.workstation_id}/unbind`, { token: binding.token });
    await deskApi.unbind(storeId);
    setBinding(null); setTerms([]); setTermOk(null);
    setTillOpen(false);
  };

  // оплата / повернення на терміналі: вікно очікування, Esc не закриває (оплата вже на терміналі)
  const onTerminal = useCallback(async (title, amount, run) => {
    setPay({ title, amount, msg: "", cancelling: false });
    try { return await run(); }
    catch (e) { return { ok: false, error: String(e?.message || e || t("cart.network")) }; }
    finally { setPay(null); }
  }, []);

  const desk = useMemo(() => (!isDesktop ? null : {
    binding,
    hasTerminal: () => !!(binding && terms.length),
    // термінал на зв'язку? true / false / undefined (ще не перевіряли); id не вказано — основний
    online: (id) => termState.current[id || (terms.find((x) => x.default) || terms[0] || {}).id],
    terminals: () => (binding ? terms : []),
    msg: (key, vars) => t(MSG[key], vars),
    // terminalId — обраний у кошику (немає — основний)
    pay: (amount, terminalId) => onTerminal(t("ws.pay_wait"), amount, () => deskApi.pay(storeId, amount, terminalId)),
    // повернення — на той термінал, де була оплата (за TID з чека), інакше на основний
    refund: (amount, rrn, title, tid, auth) => onTerminal(title, amount, () => deskApi.refund(storeId, amount, rrn, null, tid, auth)),
  }), [binding, terms, storeId, onTerminal]);

  if (!isDesktop) return { desk: null, chip: null, modals: null };

  const chip = withChip && binding !== undefined ? (
    <button type="button" className={`link-chip${binding ? "" : " is-none"}`} onClick={() => (binding ? setTillOpen(true) : openPick(false))}>
      <span className="ms">point_of_sale</span><span>{binding ? binding.name : t("ws.chip_none")}</span>
      {binding && terms.length > 0 && (
        <span className={`link-chip__term${termOk === false ? " is-off" : ""}`} title={`${t("ws.chip_terminal")} · ${terms.map((x) => x.name).join(", ")}`}>
          <span className="ms">contactless</span></span>
      )}
    </button>
  ) : null;

  const modals = (
    <>
      <PickModal data={pick} storeName={storeName} onClose={() => setPick(null)} onPick={bindTo} onCreate={createAndBind} />
      <Modal open={tillOpen && !!binding} onClose={() => setTillOpen(false)} id="link-till-modal" className="modal--wide-lg" title={binding?.name}
        footer={(
          <>
            <button type="button" className="btn btn--text mr-auto" onClick={unbind}><span className="ms">link_off</span>{t("ws.unbind")}</button>
            <button type="button" className="btn btn--primary" onClick={() => setTillOpen(false)}>{t("ws.done")}</button>
          </>
        )}>
        <div className="modal__body">
          <p className="note"><span className="ms">computer</span><span>{info?.device} · {t("ws.this")}</span></p>
          <Setting title={t("ws.terminals_title")}>
            {tillOpen && binding && <TillTerms prefix="link" storeId={storeId} onChange={async () => { st.current.terms = await loadTerms(); ping(); }}
              onManage={() => { setTillOpen(false); openModal("settings", { section: "terminals" }); }} />}
          </Setting>
        </div>
      </Modal>
      <Modal open={!!pay} onClose={() => {}} noEsc id="link-pay-modal" className="modal--sm" header={null}>
        <div className="modal__body">
          <div className="wait">
            <Spinner />
            <p className="wait__title" id="link-pay-modal-title">{pay?.title}</p>
            <p className="wait__amount nums">{pay ? `${Number(pay.amount).toLocaleString("uk-UA", { minimumFractionDigits: 2 })} ₴` : ""}</p>
            <p className="wait__hint">{t("ws.pay_wait_hint")}</p>
            <p className="wait__msg">{pay?.msg}</p>
            <button type="button" className="btn" disabled={pay?.cancelling} onClick={async () => {
              setPay((p) => ({ ...p, cancelling: true, msg: t("ws.pay_cancelling") }));
              await deskApi.pay_cancel(storeId);
            }}><span className="ms">close</span>{t("ws.pay_cancel")}</button>
          </div>
        </div>
      </Modal>
    </>
  );
  return { desk, chip, modals };
}

// «Яка це каса?» — цей комп'ютер ще не прив'язано до каси магазину
function PickModal({ data, storeName, onClose, onPick, onCreate }) {
  const [last, setLast] = useState(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  if (data && data !== last) {
    setLast(data);
    if (data.can_manage && data !== last) {
      const taken = new Set(data.items.map((x) => x.name.toLowerCase()));
      let n = data.items.length + 1;
      while (taken.has(t("ws.default_name", { n }).toLowerCase())) n++;
      setName(t("ws.default_name", { n }));
    }
  }
  const d = data || last || { items: [] };
  useEffect(() => { if (data?.can_manage && !data.items.length) setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 50); }, [data]);
  const create = async () => { setBusy(true); try { await onCreate(name); } finally { setBusy(false); } };
  return (
    <Modal open={!!data} onClose={onClose} id="link-pick-modal" title={t("ws.pick_title")}>
      <div className="modal__body">
        <p className="modal__lead">{t("ws.pick_hint", { store: storeName })}</p>
        {(d.items.length > 0 || !d.can_manage) && (
          <ul className="pick-list">
            {!d.items.length && !d.can_manage && <EmptyNote as="li" box>{t("ws.pick_empty")}</EmptyNote>}
            {d.items.map((w) => (
              <li key={w.id}>
                <button type="button" className="pick-row" onClick={() => onPick(w)}>
                  <span className="tile"><span className="ms">point_of_sale</span></span>
                  <span className="pick-row__body"><b>{w.name}</b><i><span className="ms">computer</span>
                    <span>{w.bound ? `${t("ws.busy")} ${w.device || "ПК"}${w.terminal ? " · " + w.terminal : ""}` : t("ws.free")}</span></i></span>
                  <span className="ms pick-row__chev">chevron_right</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {d.can_manage && (
          <div className="field">
            <p className="field__hint">{d.items.length ? t("ws.new_more") : t("ws.new_first")}</p>
            <div className="input-row">
              <input ref={ref} className="field__input" maxLength={60} autoComplete="off" aria-label={t("ws.name_label")} value={name}
                onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); create(); } }} />
              <button type="button" className="btn btn--primary" disabled={busy} onClick={create}><span className="ms">add</span>{t("ws.create_bind")}</button>
            </div>
          </div>
        )}
        <p className="field__error">{d.error}</p>
      </div>
    </Modal>
  );
}
