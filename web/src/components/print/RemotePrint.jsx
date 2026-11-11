// Друк на принтерах кас (lib/remotePrint.js):
//  RemotePrintUI — на будь-якому пристрої: вікно «Куди друкувати?» — цей пристрій (вікно друку браузера / Windows) або принтер каси;
//    пояснення, чому питаємо (принтер не підключений, каси не віддають принтер), «Запам'ятати»; і повідомлення;
//  RemotePrintHost — у програмі для ПК: віддає принтери цієї каси й друкує завдання з інших пристроїв — одразу чи після
//    підтвердження людиною в «Черзі друку» (налаштування «Приймати друк»).
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { desk, deskApi, isDesktop } from "../../lib/desktop.js";
import { getPrintPrefs, listPrinters, shareAsk, shareOn } from "../../lib/print.js";
import { expand, keyOf, registerRemoteUI, setPrintHost, setTillWaiting } from "../../lib/remotePrint.js";
import { useApp } from "../../app/state.jsx";
import { Modal } from "../../ui/index.js";
import { openPrintQueue } from "./PrintQueue.jsx";

export function RemotePrintUI() {
  const { toast } = useApp();
  const [ask, setAsk] = useState(null);             // { kind, items, sel, reason, missing, gone, remember, resolve }
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => registerRemoteUI({
    pick: ({ kind, items, last, reason, missing, gone }) => new Promise((resolve) => {
      // обране: запам'ятоване / минуле; інакше перша каса в цій мережі; інакше — цей пристрій
      const sel = last === "local" ? "local" : items.find((p) => keyOf(p) === last) || items.find((p) => !p.far) || "local";
      setAsk({ kind, items, sel, reason, missing, gone, remember: false, resolve });
    }),
    toast: (...a) => toastRef.current(...a),
  }), []);
  const done = (v) => { ask?.resolve(v); setAsk(null); };
  // поки вікно закривається (анімація), показуємо те саме, що було, — без порожнього списку й чужого заголовка
  const lastRef = useRef(null);
  if (ask) lastRef.current = ask;
  const view = ask || lastRef.current;
  const lbl = view?.kind === "label";
  const icon = lbl ? "label" : "receipt_long";
  const title = t(lbl ? "rp.pick_label" : "rp.pick_receipt");
  const meta = (p) => [p.ws_name, p.ask ? t("rp.tag_ask") : "", p.far ? t("rp.tag_far") : ""].filter(Boolean).join(" · ");
  return (
    <Modal open={!!ask} onClose={() => done(undefined)} id="remote-print-modal" title={title}
      footer={<>
        <button type="button" className="btn btn--text" onClick={() => done(undefined)}>{t("btn.cancel")}</button>
        <button type="button" className="btn btn--primary" data-autofocus onClick={() => ask && done({ target: ask.sel, remember: ask.remember })}>
          <span className="ms">print</span>{t("label.print_btn")}
        </button>
      </>}>
      {view && (
        <div className="rp-pick">
          {/* чому питаємо: принтер ПК не підключений / запам'ятований недоступний / каси не віддають принтер */}
          {view.missing && <p className="rp-why rp-why--warn"><span className="ms">print_disabled</span>{t("rp.missing", { printer: view.missing })}</p>}
          {view.gone && <p className="rp-why rp-why--warn"><span className="ms">sync_problem</span>{t("rp.gone_saved", { printer: view.gone })}</p>}
          {view.reason && <p className="rp-why"><span className="ms">info</span>{view.reason === "no_share" ? t(lbl ? "rp.no_share_label" : "rp.no_share_receipt") : t("rp.no_till")}</p>}
          <div className="pick-list" role="radiogroup" aria-label={title}>
            <label className="pick-row">
              <input type="radio" name="rp-printer" checked={view.sel === "local"} onChange={() => setAsk((a) => ({ ...a, sel: "local" }))} />
              <span className="ms">{isDesktop ? "computer" : "devices"}</span>
              <span className="pick-row__body"><b>{t(isDesktop ? "rp.local_pc" : "rp.local_web")}</b><i>{t(isDesktop ? "rp.local_pc_sub" : "rp.local_web_sub")}</i></span>
              <span className="ms pick-row__check" aria-hidden="true">check_circle</span>
            </label>
            {view.items.map((p) => (
              <label key={keyOf(p)} className="pick-row">
                <input type="radio" name="rp-printer" checked={p === view.sel} onChange={() => setAsk((a) => ({ ...a, sel: p }))} />
                <span className="ms">{icon}</span>
                <span className="pick-row__body"><b>{p.label}</b><i>{meta(p)}</i></span>
                <span className="ms pick-row__check" aria-hidden="true">check_circle</span>
              </label>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={view.remember} onChange={(e) => setAsk((a) => ({ ...a, remember: e.target.checked }))} />
            <span className="check__body"><b>{t(lbl ? "rp.remember_label" : "rp.remember_receipt")}</b><i>{t("rp.remember_hint")}</i></span>
          </label>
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
    // надрукувати завдання на принтері, що вибрали на тому пристрої, і сказати серверу результат
    const printJob = async (base, token, job) => {
      const o = job.opts || {};
      let res;
      // етикетка догори дриґом на цьому принтері — перевертає каса (налаштування її принтера)
      const page = expand(job.html, o.copies);
      try { res = await desk.print(page, { width: o.width, height: o.height, dir: o.dir, silent: true, printer: job.printer }); }
      catch (e) { res = { ok: false, error: e.message }; }
      const ok = !(res && typeof res === "object" && "ok" in res) || res.ok;
      await api.post(`${base}/print-jobs/${job.id}/done`, { token, ok, error: res?.error || "" }).catch(() => {});
      return ok ? { ok: true } : { ok: false, error: res?.error || t("rp.failed") };
    };
    const queue = {
      wsIds: async () => (await bound()).map((x) => x.b.workstation_id),
      list: async () => {
        const out = [];
        for (const { b, base } of await bound()) {
          const r = await api.post(`${base}/print-queue`, { token: b.token }).catch(() => null);
          for (const j of r?.items || []) out.push({ ...j,
            cancel: () => api.post(`${base}/print-jobs/${j.id}/cancel`, { token: b.token }),
            // каса з підтвердженням: «Друкувати» — забрати й надрукувати; «Відхилити»
            accept: async () => {
              const a = await api.post(`${base}/print-jobs/${j.id}/accept`, { token: b.token }).catch(() => null);
              return a?.ok ? printJob(base, b.token, a.job) : a || { ok: false, error: t("cart.network") };
            },
            reject: () => api.post(`${base}/print-jobs/${j.id}/reject`, { token: b.token }),
          });
        }
        return out.sort((a, c) => c.id - a.id);
      },
    };
    let seen = 0;     // скільки завдань чекало підтвердження минулого разу — з'явилось нове → «Черга друку» й сповіщення
    let hosted = false;
    const tick = async () => {
      let on = false, waiting = 0, held = 0, took = 0;
      try {
        if (Date.now() - names.at > 60000) names = { at: Date.now(), list: await listPrinters() };
        const prefs = await getPrintPrefs();
        const pr = (k) => (prefs[k]?.mode === "direct" && prefs[k].printer
          ? { name: prefs[k].printer, label: names.list.find((p) => p.name === prefs[k].printer)?.label || prefs[k].printer, ...(shareAsk(k) ? { ask: true } : {}) } : null);
        const printers = { receipt: pr("receipt"), label: pr("label") };
        on = shareOn() && !!(printers.receipt || printers.label);
        // приймаємо друк — ПК не засинає від простою (програма 1.0.51+); інакше телефон друкує в нікуди
        if (on !== awake) { awake = on; desk.awake?.(on); }
        const tills = await bound();
        if (!!tills.length !== hosted) { hosted = !!tills.length; setPrintHost(hosted ? queue : null); }
        for (const { b, base } of tills) {
          if (!alive) break;
          const r = await api.post(`${base}/print-poll`, { token: b.token, share: on, off: !shareOn(), printers }).catch(() => null);
          waiting += (r?.waiting || 0) + (r?.jobs?.length || 0);
          held += r?.held || 0;
          took += r?.jobs?.length || 0;
          setTillWaiting(waiting);
          for (const job of r?.jobs || []) {
            await printJob(base, b.token, job);
            setTillWaiting(--waiting);
          }
        }
        // з підтвердженням: прийшов новий запит — відкрити «Чергу друку» і сповістити (вікно програми може бути в треї)
        if (held > seen) {
          openPrintQueue();
          try { new Notification(t("pq.notify_title"), { body: t("pq.notify_body", { n: held }) }); } catch { /* без сповіщень */ }
        }
        seen = held;
      } catch { /* немає зв'язку — спробуємо наступного разу */ }
      // у черзі ще є — одразу за наступним (каса забирає по одному)
      if (alive) clock.after(on ? (took > 0 ? 300 : 3000) : 30000);
    };
    const clock = alarm(tick);
    tick();
    return () => { alive = false; clock.stop(); desk.awake?.(false); setPrintHost(null); };
  }, [ids]);
  return null;
}
