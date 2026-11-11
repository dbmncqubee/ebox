// Друк на принтерах кас (lib/remotePrint.js):
//  RemotePrintUI — на телефоні / ноутбуці: вікно «На якому принтері друкувати?» (кас із принтером кілька чи каса в іншій мережі),
//    пояснення, чому принтера немає (reason), і повідомлення;
//  RemotePrintHost — у програмі для ПК: віддає принтери цієї каси й друкує завдання, що надходять з телефонів.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { desk, deskApi, isDesktop } from "../../lib/desktop.js";
import { getPrintPrefs, listPrinters, shareOn } from "../../lib/print.js";
import { expand, registerRemoteUI, setPrintHost, setTillWaiting } from "../../lib/remotePrint.js";
import { useApp } from "../../app/state.jsx";
import { Modal } from "../../ui/index.js";

export function RemotePrintUI() {
  const { toast } = useApp();
  const [ask, setAsk] = useState(null);             // { kind, items, sel, reason, resolve }
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => registerRemoteUI({
    pick: (kind, items, last, reason) => new Promise((resolve) => {
      const sel = items.find((p) => `${p.ws_id}|${p.printer}` === last) || items[0];
      setAsk({ kind, items, sel, reason, resolve });
    }),
    toast: (...a) => toastRef.current(...a),
  }), []);
  const done = (v) => { ask?.resolve(v); setAsk(null); };
  const icon = ask?.kind === "label" ? "label" : "receipt_long";
  const lbl = ask?.kind === "label";
  const empty = !!ask && !ask.items.length;
  return (
    <Modal open={!!ask} onClose={() => done(undefined)} id="remote-print-modal" className="modal--sm"
      title={empty ? t(lbl ? "rp.none_label" : "rp.none_receipt") : t(lbl ? "rp.pick_label" : "rp.pick_receipt")}
      footer={<>
        <button type="button" className="btn btn--text" onClick={() => done(null)}><span className="ms">open_in_browser</span>{t("rp.browser")}</button>
        {empty
          ? <button type="button" className="btn btn--primary" data-autofocus onClick={() => done(undefined)}>{t("btn.close")}</button>
          : <button type="button" className="btn btn--primary" data-autofocus onClick={() => done(ask.sel)}><span className="ms">print</span>{t("label.print_btn")}</button>}
      </>}>
      {/* принтера немає — чому і що зробити на ПК */}
      {empty && <p className="rp-why">{ask.reason === "no_share" ? t(lbl ? "rp.no_share_label" : "rp.no_share_receipt") : t("rp.no_till")}</p>}
      {/* каса в іншій мережі, ніж телефон: друкувати можна, але спершу питаємо */}
      {ask?.items[0]?.far && <p className="rp-why">{t("rp.far")}</p>}
      {ask && !empty && (
        <div className="pick-list" role="radiogroup" aria-label={t(lbl ? "rp.pick_label" : "rp.pick_receipt")}>
          {ask.items.map((p) => (
            <label key={`${p.ws_id}|${p.printer}`} className="pick-row">
              <input type="radio" name="rp-printer" checked={p === ask.sel} onChange={() => setAsk((a) => ({ ...a, sel: p }))} />
              <span className="ms">{icon}</span>
              <span className="pick-row__body"><b>{p.label}</b><i>{p.ws_name}</i></span>
              <span className="ms pick-row__check" aria-hidden="true">check_circle</span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

// Будильник у Worker. Програма для ПК живе в треї з прихованим вікном, а Chromium у прихованій сторінці пригальмовує
// setTimeout до разу на хвилину — каса «зникала» для телефонів (на зв'язку — лише ті, що стукали за 20 с).
// Таймери Worker так не гальмуються; не вдалося створити Worker — звичайний setTimeout.
function alarm(fn) {
  let w = null, timer = 0;
  try {
    const src = "let t=0;onmessage=(e)=>{clearTimeout(t);if(e.data>0)t=setTimeout(()=>postMessage(0),e.data)}";
    const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = () => fn();
  } catch { w = null; }
  return {
    after: (ms) => (w ? w.postMessage(ms) : (timer = setTimeout(fn, ms))),
    stop: () => { clearTimeout(timer); w?.terminate(); },
  };
}

// Програма для ПК: для кожного магазину, де цей ПК — каса, раз на 3 с — «ось мої принтери, є завдання?»;
// друкує завдання без вікна на тому принтері, що вибрав телефон, і повідомляє результат.
// Віддавати принтери не можна / вимкнено — раз на 30 с, щоб телефони перестали їх бачити.
export function RemotePrintHost({ stores }) {
  const ids = (stores || []).map((s) => s.id).join();
  useEffect(() => {
    if (!isDesktop || !desk?.print || !ids) return undefined;
    let alive = true, awake = null, names = { at: 0, list: [] };
    // каси цього ПК (магазин → прив'язка); є хоч одна — кнопка «Черга друку» показує завдання для неї
    const bound = async () => {
      const out = [];
      for (const id of ids.split(",")) { const b = await deskApi.binding(id); if (b) out.push({ id, b, base: `/api/stores/${id}/workstations/${b.workstation_id}` }); }
      return out;
    };
    const queue = {
      list: async () => {
        const out = [];
        for (const { b, base } of await bound()) {
          const r = await api.post(`${base}/print-queue`, { token: b.token }).catch(() => null);
          for (const j of r?.items || []) out.push({ ...j, cancel: () => api.post(`${base}/print-jobs/${j.id}/cancel`, { token: b.token }) });
        }
        return out.sort((a, c) => c.id - a.id);
      },
    };
    let hosted = false;
    const tick = async () => {
      let on = false, waiting = 0;
      try {
        if (Date.now() - names.at > 60000) names = { at: Date.now(), list: await listPrinters() };
        const prefs = await getPrintPrefs();
        const pr = (k) => (prefs[k]?.mode === "direct" && prefs[k].printer
          ? { name: prefs[k].printer, label: names.list.find((p) => p.name === prefs[k].printer)?.label || prefs[k].printer } : null);
        const printers = { receipt: pr("receipt"), label: pr("label") };
        on = shareOn() && !!(printers.receipt || printers.label);
        // приймаємо друк — ПК не засинає від простою (програма 1.0.51+); інакше телефон друкує в нікуди
        if (on !== awake) { awake = on; desk.awake?.(on); }
        const tills = await bound();
        if (!!tills.length !== hosted) { hosted = !!tills.length; setPrintHost(hosted ? queue : null); }
        for (const { b, base } of tills) {
          if (!alive) break;
          const r = await api.post(`${base}/print-poll`, { token: b.token, share: on, printers }).catch(() => null);
          waiting += (r?.waiting || 0) + (r?.jobs?.length || 0);
          setTillWaiting(waiting);
          for (const job of r?.jobs || []) {
            const o = job.opts || {};
            let res;
            // етикетка догори дриґом на цьому принтері — перевертає каса (налаштування її принтера)
            const page = expand(job.html, o.copies);
            try { res = await desk.print(page, { width: o.width, height: o.height, dir: o.dir, silent: true, printer: job.printer }); }
            catch (e) { res = { ok: false, error: e.message }; }
            const ok = !(res && typeof res === "object" && "ok" in res) || res.ok;
            await api.post(`${base}/print-jobs/${job.id}/done`, { token: b.token, ok, error: res?.error || "" }).catch(() => {});
            setTillWaiting(--waiting);
          }
        }
      } catch { /* немає зв'язку — спробуємо наступного разу */ }
      // у черзі ще є — одразу за наступним (каса забирає по одному)
      if (alive) clock.after(on ? (waiting > 0 ? 300 : 3000) : 30000);
    };
    const clock = alarm(tick);
    tick();
    return () => { alive = false; clock.stop(); desk.awake?.(false); setPrintHost(null); };
  }, [ids]);
  return null;
}
