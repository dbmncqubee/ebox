// Черга друку на касах (lib/remotePrint.js): кнопка (бічна панель, меню телефона) і вікно зі списком завдань.
//  «Надіслані вами» — завдання з цього облікового запису (телефон, планшет, браузер, інший ПК): що, на який принтер і касу,
//    стан, місце в черзі; у черзі — «Скасувати», з помилкою — «Надіслати ще раз».
//  «На цю касу» (програма для ПК, що приймає друк) — завдання для цієї каси: від кого, що, стан; у черзі — «Скасувати»;
//    каса з підтвердженням — «Друкувати» / «Відхилити».
// Поки вікно відкрите, список оновлюється раз на 2 с.
import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "../../lib/i18n.js";
import { cancelMine, hostQueue, isPrintHost, myQueue, queueState, retryMine, subscribeQueue } from "../../lib/remotePrint.js";
import { useApp } from "../../app/state.jsx";
import { Empty, Modal, Segmented } from "../../ui/index.js";

export const OPEN_QUEUE = "ebox:print-queue";
export const openPrintQueue = () => window.dispatchEvent(new Event(OPEN_QUEUE));

// { shown, count }: кнопку видно, коли цей ПК — каса, або відкрито магазин із правом друку на касах
export function usePrintQueue() {
  const s = useSyncExternalStore(subscribeQueue, queueState);
  return { shown: s.host || s.store, count: s.till + s.mine };
}

const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "");
const STATE = {
  queued: { cls: "chip--accent", icon: "schedule" },
  hold: { cls: "chip--amber", icon: "pending_actions" },
  printing: { cls: "chip--amber", icon: "print" },
  done: { cls: "chip--green", icon: "check" },
  error: { cls: "chip--red", icon: "error" },
  rejected: { cls: "chip--red", icon: "block" },
  cancelled: { cls: "chip", icon: "block" },
};

function JobRow({ job, till, act }) {
  const key = job.hold ? "hold" : job.state;
  const st = STATE[key] || STATE.queued;
  const label = job.hold ? t(till ? "pq.hold_till" : "pq.hold") : job.state === "queued" ? t("pq.queued", { n: job.place || 1 }) : t(`pq.${job.state}`);
  // каса бачить, від кого; той, хто надіслав, — на яку касу
  const where = till ? [job.from, job.printer] : [job.printer, job.till];
  const name = job.title;
  return (
    <li className="list-row pq-row" data-state={key}>
      <span className="ms pq-row__icon" aria-hidden="true">{job.kind === "label" ? "label" : "receipt_long"}</span>
      <div className="list-row__body">
        <div className="list-row__title"><span>{name}</span>{job.copies > 1 && <span className="fg-muted">×{job.copies}</span>}</div>
        <div className="list-row__meta">{[...where, hhmm(job.created)].filter(Boolean).join(" · ")}</div>
        {(job.state === "error" || job.state === "rejected") && job.error && <p className="pq-row__err">{job.error}</p>}
      </div>
      {/* стан — позначкою праворуч, по центру рядка */}
      <span className={`${st.cls} pq-row__state`}><span className="ms" aria-hidden="true">{st.icon}</span>{label}</span>
      <div className="list-row__actions">
        {/* каса з підтвердженням: людина на касі вирішує, друкувати чи ні */}
        {till && job.hold && (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => act(job.accept)}>
            <span className="ms">print</span>{t("pq.accept")}
          </button>
        )}
        {till && job.hold && (
          <button type="button" className="icon-btn" title={t("pq.reject")} aria-label={`${t("pq.reject")}: ${name}`} onClick={() => act(job.reject)}>
            <span className="ms">block</span>
          </button>
        )}
        {job.state === "queued" && !(till && job.hold) && (
          <button type="button" className="icon-btn" title={t("pq.cancel")} aria-label={`${t("pq.cancel")}: ${name}`}
            onClick={() => act(till ? job.cancel : () => cancelMine(job.id))}>
            <span className="ms">close</span>
          </button>
        )}
        {job.retry && !till && (
          <button type="button" className="icon-btn" title={t("pq.retry")} aria-label={`${t("pq.retry")}: ${name}`} onClick={() => act(() => retryMine(job))}>
            <span className="ms">refresh</span>
          </button>
        )}
      </div>
    </li>
  );
}

function JobList({ items, till, act }) {
  // зараз: спершу те, що друкується, далі — за місцем у черзі (№1, №2…)
  const busy = items.filter((j) => j.state === "queued" || j.state === "printing")
    .sort((a, b) => (a.state === "printing" ? 0 : 1) - (b.state === "printing" ? 0 : 1) || a.id - b.id);
  const past = items.filter((j) => !busy.includes(j));
  return (
    <div className="pq">
      {busy.length > 0 && (
        <section className="pq__group" aria-label={t("pq.now")}>
          <h3 className="pq__head">{t("pq.now")}</h3>
          <ul className="pick-list">{busy.map((j) => <JobRow key={j.id} job={j} till={till} act={act} />)}</ul>
        </section>
      )}
      {past.length > 0 && (
        <section className="pq__group" aria-label={t("pq.past")}>
          <h3 className="pq__head">{t("pq.past")}</h3>
          <ul className="pick-list">{past.map((j) => <JobRow key={j.id} job={j} till={till} act={act} />)}</ul>
        </section>
      )}
    </div>
  );
}

export function PrintQueue() {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);           // { till: [...] | null, mine: [...] }
  const [tab, setTab] = useState(null);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN_QUEUE, on);
    return () => window.removeEventListener(OPEN_QUEUE, on);
  }, []);
  const load = async () => {
    const [till, mine] = await Promise.all([isPrintHost() ? hostQueue().catch(() => []) : null, myQueue().catch(() => [])]);
    setData({ till, mine });
  };
  useEffect(() => {
    if (!open) { setData(null); setTab(null); return undefined; }
    load();
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn) => {
    const r = await fn().catch(() => null);
    if (r && r.ok === false) toast(r.error || t("cart.network"), "error");
    load();
  };
  // ПК-каса: дві вкладки — «На цю касу» і «Надіслані вами»; інші пристрої — лише свої завдання
  const host = !!data?.till;
  const active = (l) => (l || []).filter((j) => j.state === "queued" || j.state === "printing").length;
  const shown = host ? tab || (data.till.length || !data.mine.length ? "till" : "mine") : "mine";
  const list = data ? (shown === "till" ? data.till : data.mine) : null;
  return (
    <Modal open={open} onClose={() => setOpen(false)} id="print-queue-modal" className="modal--journal" title={t("pq.title")}
      sub={t(shown === "till" ? "pq.sub_till" : "pq.sub_mine")} selfScroll>
      <div className="oj">
      {host && (
        <div className="oj-head">
          <Segmented name="pq-tab" className="oj-tabs" ariaLabel={t("pq.title")} value={shown} onChange={setTab} options={[
            { value: "till", icon: "print_connect", label: t("pq.tab_till", { n: active(data.till) }) },
            { value: "mine", icon: "send", label: t("pq.tab_mine", { n: active(data.mine) }) },
          ]} />
        </div>
      )}
      <div className="oj-list">
        {list === null ? <Empty icon="hourglass_empty" title={t("pq.loading")} sm />
          : !list.length ? <Empty icon="print" title={t(shown === "till" ? "pq.empty_till" : "pq.empty_mine")} sm />
            : <JobList items={list} till={shown === "till"} act={act} />}
      </div>
      </div>
    </Modal>
  );
}
