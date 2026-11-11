// Черга друку на касах (lib/remotePrint.js): кнопка (бічна панель, меню телефона) і вікно зі списком завдань.
//  Телефон / ноутбук — завдання, надіслані з цього облікового запису: що, на який принтер і касу, стан, місце в черзі;
//    у черзі — «Скасувати», з помилкою — «Ще раз».
//  Програма для ПК (каса) — завдання, що прийшли на цю касу: від кого, що, стан; у черзі — «Скасувати».
// Поки вікно відкрите, список оновлюється раз на 2 с.
import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "../../lib/i18n.js";
import { isDesktop } from "../../lib/desktop.js";
import { cancelMine, hostQueue, myQueue, queueState, retryMine, subscribeQueue } from "../../lib/remotePrint.js";
import { useApp } from "../../app/state.jsx";
import { Empty, Modal } from "../../ui/index.js";

export const OPEN_QUEUE = "ebox:print-queue";
export const openPrintQueue = () => window.dispatchEvent(new Event(OPEN_QUEUE));

// { shown, count }: кнопку видно, коли цей ПК — каса чи на телефоні відкрито магазин із правом друку на касах
export function usePrintQueue() {
  const s = useSyncExternalStore(subscribeQueue, queueState);
  return isDesktop ? { shown: s.host, count: s.till } : { shown: s.store, count: s.mine };
}

const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "");
const STATE = {
  queued: { cls: "chip--accent", icon: "schedule" },
  printing: { cls: "chip--amber", icon: "print" },
  done: { cls: "chip--green", icon: "check" },
  error: { cls: "chip--red", icon: "error" },
  cancelled: { cls: "chip", icon: "block" },
};

function JobRow({ job, till, onCancel, onRetry }) {
  const st = STATE[job.state] || STATE.queued;
  const label = job.state === "queued" ? t("pq.queued", { n: job.place || 1 }) : t(`pq.${job.state}`);
  // каса бачить, від кого; телефон — на яку касу
  const where = till ? [job.from, job.printer] : [job.printer, job.till];
  return (
    <li className="list-row pq-row" data-state={job.state}>
      <span className="ms pq-row__icon" aria-hidden="true">{job.kind === "label" ? "label" : "receipt_long"}</span>
      <div className="list-row__body">
        <div className="list-row__title"><span>{job.title}</span>{job.copies > 1 && <span className="fg-muted">×{job.copies}</span>}</div>
        <div className="list-row__meta">{[...where, hhmm(job.created)].filter(Boolean).join(" · ")}</div>
        <span className={`${st.cls} pq-row__state`}><span className="ms" aria-hidden="true">{st.icon}</span>{label}</span>
        {job.state === "error" && job.error && <p className="pq-row__err">{job.error}</p>}
      </div>
      {(job.state === "queued" || job.retry) && (
        <div className="list-row__actions">
          {job.state === "queued" && (
            <button type="button" className="icon-btn" title={t("pq.cancel")} aria-label={`${t("pq.cancel")}: ${job.title}`} onClick={() => onCancel(job)}>
              <span className="ms">close</span>
            </button>
          )}
          {job.retry && !till && (
            <button type="button" className="icon-btn" title={t("pq.retry")} aria-label={`${t("pq.retry")}: ${job.title}`} onClick={() => onRetry(job)}>
              <span className="ms">refresh</span>
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function PrintQueue() {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN_QUEUE, on);
    return () => window.removeEventListener(OPEN_QUEUE, on);
  }, []);
  const load = async () => setItems(await (isDesktop ? hostQueue() : myQueue()).catch(() => []));
  useEffect(() => {
    if (!open) { setItems(null); return undefined; }
    load();
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn) => {
    const r = await fn().catch(() => null);
    if (r && r.ok === false) toast(r.error || t("cart.network"), "error");
    load();
  };
  const cancel = (job) => act(() => (isDesktop ? job.cancel() : cancelMine(job.id)));
  const retry = (job) => act(() => retryMine(job));
  // зараз: спершу те, що друкується, далі — за місцем у черзі (№1, №2…)
  const busy = (items || []).filter((j) => j.state === "queued" || j.state === "printing")
    .sort((a, b) => (a.state === "printing" ? 0 : 1) - (b.state === "printing" ? 0 : 1) || a.id - b.id);
  const past = (items || []).filter((j) => !busy.includes(j));
  return (
    <Modal open={open} onClose={() => setOpen(false)} id="print-queue-modal" title={t("pq.title")}
      sub={t(isDesktop ? "pq.sub_till" : "pq.sub_mine")}>
      {items === null ? <Empty icon="hourglass_empty" title={t("pq.loading")} sm />
        : !items.length ? <Empty icon="print" title={t(isDesktop ? "pq.empty_till" : "pq.empty_mine")} sm />
          : (
            <div className="pq">
              {busy.length > 0 && (
                <section className="pq__group" aria-label={t("pq.now")}>
                  <h3 className="pq__head">{t("pq.now")}</h3>
                  <ul className="pick-list">{busy.map((j) => <JobRow key={j.id} job={j} till={isDesktop} onCancel={cancel} onRetry={retry} />)}</ul>
                </section>
              )}
              {past.length > 0 && (
                <section className="pq__group" aria-label={t("pq.past")}>
                  <h3 className="pq__head">{t("pq.past")}</h3>
                  <ul className="pick-list">{past.map((j) => <JobRow key={j.id} job={j} till={isDesktop} onCancel={cancel} onRetry={retry} />)}</ul>
                </section>
              )}
            </div>
          )}
    </Modal>
  );
}
