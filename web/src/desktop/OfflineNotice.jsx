// Програма для ПК: каса без зв'язку з сервером (офлайн-режим, desktop/src/offline). Сторінка не перезавантажується —
// програма сама відповідає на запити, поки сервера немає.
//   * Повідомлення в кутку з хрестиком. «Без зв'язку» — один раз на кожну втрату зв'язку (поки не закриють або зв'язок
//     стійко не повернеться; «блимання» — та сама втрата); помилка відправки — на кілька секунд. Відправили — тост «Відправлено N»;
//     сервер повернувся — сторінки перечитують дані.
//   * Постійно, поки немає зв'язку або є невідправлені продажі, — значок у лівій панелі (NetChip).
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { reloadAll } from "../lib/net.js";
import { useApp } from "../app/state.jsx";
import { EmptyNote, Modal, PrefGroup, PrefRow, Spinner } from "../ui/index.js";

const SHOW_MS = 6000;
// Зв'язок «повернувся» лише тоді, коли тримається стільки: програма перевіряє сервер кожні 5 с і без стабільного інтернету
// стан може «блимати» (сервер на мить відповів — наступна дія знову без зв'язку). Блимання — це та сама втрата зв'язку.
const RESTORE_MS = 20000;

// Стан зв'язку від програми: { online, queue, failed, syncing, error } або null (не програма для ПК)
export function useOffline() {
  const off = desk?.offline;
  const [s, setS] = useState(null);
  useEffect(() => {
    if (!off) return undefined;
    const apply = (x) => { if (x && typeof x === "object" && "online" in x) setS(x); };
    off.status().then(apply);
    return off.onStatus(apply);
  }, [off]);
  return s;
}

// що показувати: down — немає зв'язку; error — відправка не вдалася; sync — відправляємо чергу; null — усе гаразд
const stateOf = (s) => (!s ? null : !s.online ? "down" : s.error ? "error" : s.queue || s.syncing ? "sync" : null);

export default function OfflineNotice() {
  const { toast } = useApp();
  const s = useOffline();
  const lost = useRef(false);          // триває втрата зв'язку (доки зв'язок стійко не повернувся)
  const restoreTimer = useRef(null);
  const reloadedAt = useRef(0);
  const seen = useRef(new Set());      // що вже показали за цю втрату — удруге не показуємо, хоч би як стан «блимав»
  const [loss, setLoss] = useState(0); // номер втрати зв'язку: кожна нова — одне нове повідомлення
  const [shown, setShown] = useState(null);
  const st = stateOf(s);
  // відправку черги видно значком у панелі й тостом «Відправлено N» — окремим вікном у кутку не показуємо
  const key = st === "down" ? `down:${loss}` : st === "error" ? `error:${s.error}` : null;

  useEffect(() => {
    if (!s) return;
    if (!s.online) {
      clearTimeout(restoreTimer.current); restoreTimer.current = null;
      if (!lost.current) { lost.current = true; seen.current.clear(); setLoss((n) => n + 1); }   // нова втрата зв'язку
    } else if (lost.current && !restoreTimer.current) {
      // сервер відповідає: дані перечитуємо одразу (не частіше ніж раз на RESTORE_MS), а «Зв'язок відновлено» —
      // лише коли зв'язок протримався RESTORE_MS; зник раніше — це та сама втрата, без нових повідомлень
      if (Date.now() - reloadedAt.current > RESTORE_MS) { reloadedAt.current = Date.now(); reloadAll(); }
      restoreTimer.current = setTimeout(() => {
        restoreTimer.current = null; lost.current = false;
        toast(t("offline.back"), "success", 3000, "net-back");
      }, RESTORE_MS);
    }
    const ev = s.event;
    if (ev?.kind === "synced") {
      toast(t("offline.synced", { n: ev.n }), "success");
      reloadAll();
      if (ev.oversold?.length) toast(t("offline.oversold", { list: ev.oversold.join(", ") }), "error", 0);
    }
  }, [s, toast]);
  useEffect(() => () => clearTimeout(restoreTimer.current), []);

  // «Без зв'язку» — один раз на кожну втрату зв'язку: висить, доки не закриють хрестиком або зв'язок не повернеться
  // (нові дії без зв'язку й «блимання» його не повертають). Помилка відправки — на SHOW_MS, теж один раз. Далі — значок у панелі.
  useEffect(() => {
    if (!key || seen.current.has(key)) { setShown(null); return undefined; }
    seen.current.add(key);
    setShown(key);
    if (st === "down") return undefined;
    const timer = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!key || shown !== key) return null;
  const down = st === "down";
  return (
    <div className="toast notice" role="status" data-offline-notice>
      <span className="tile"><span className="ms">{down ? "cloud_off" : "cloud_upload"}</span></span>
      <div className="notice__body">
        <b>{down ? t("offline.badge") : t("offline.syncing")}</b>
        {down && <p>{t("offline.banner")}</p>}
        {s.queue > 0 && <p>{t("offline.queue", { n: s.queue })}</p>}
        {st === "error" && <p className="notice__err">{t("offline.sync_error", { error: s.error })}</p>}
      </div>
      <button type="button" className="icon-btn icon-btn--sm notice__x" title={t("btn.close")} aria-label={t("btn.close")} data-offline-close
        onClick={() => setShown(null)}><span className="ms">close</span></button>
    </div>
  );
}

// Значок у лівій панелі над «Допомогою»: немає зв'язку / відправляємо / не вдалося. Натиснути — вікно «Без зв'язку»:
// що саме й коли зроблено на цьому ПК без зв'язку (продажі, товари, документи запасів) і чи вже відправлено
export function NetChip() {
  const s = useOffline();
  const [open, setOpen] = useState(false);
  const st = stateOf(s);
  if (!st && !open) return null;
  const label = st === "down" ? t("offline.chip_down") : st === "error" ? t("offline.chip_error") : t("offline.chip_sync");
  const title = [st === "down" ? t("offline.banner") : st === "error" ? t("offline.sync_error", { error: s.error }) : t("offline.syncing"),
    s?.queue > 0 ? t("offline.queue", { n: s.queue }) : ""].filter(Boolean).join(" ");
  return (
    <>
      {st && (
        <button type="button" className={`nav-item net-chip net-chip--${st}`} title={title} data-net-chip onClick={() => setOpen(true)}>
          <span className={`ms${st === "sync" ? " is-spinning" : ""}`}>{st === "down" ? "cloud_off" : st === "error" ? "sync_problem" : "cloud_sync"}</span>
          <span className="nav-item__label">{label}</span>
          {/* скільки операцій чекає відправки — і в згорнутій панелі (кружок у куті значка) */}
          {s.queue > 0 && <span className="nav-item__count net-chip__count" title={t("offline.queue", { n: s.queue })}>{s.queue > 99 ? "99+" : s.queue}</span>}
        </button>
      )}
      <OfflineJournal open={open} onClose={() => setOpen(false)} status={s} />
    </>
  );
}

const STATUS = { pending: ["schedule", "offline.j_pending"], failed: ["error", "offline.j_failed"], sent: ["cloud_done", "offline.j_sent"] };
const KIND_ICON = { sale: "receipt_long", product: "add_box", edit: "edit", delete: "delete", stock: "inventory",
  customer: "person", category: "category", supplier: "local_shipping", return: "assignment_return" };
const when = (iso) => { try { return new Date(iso).toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" }); } catch { return ""; } };
function OfflineJournal({ open, onClose, status }) {
  const [list, setList] = useState(null);
  const off = desk?.offline;
  useEffect(() => {
    if (!open) return;
    setList(null);
    (off?.journal ? off.journal() : Promise.resolve(null)).then((l) => setList(Array.isArray(l) ? l : [])).catch(() => setList([]));
  }, [open, off, status?.queue, status?.syncing]);
  return (
    <Modal open={open} onClose={onClose} id="offline-journal" title={t("offline.j_title")}
      sub={status && !status.online ? t("offline.banner") : status?.queue ? t("offline.queue", { n: status.queue }) : t("offline.j_sub")}>
      {list === null ? <Spinner /> : !off?.journal ? <p className="fg-muted">{t("offline.j_old")}</p> : !list.length ? <EmptyNote icon="cloud_done">{t("offline.j_empty")}</EmptyNote> : list.map((g) => (
        <PrefGroup key={g.store_id} title={g.store}>
          {g.items.map((it) => {
            const [icon, word] = STATUS[it.status] || STATUS.pending;
            return (
              <PrefRow key={`${it.uid}-${it.status}`} icon={KIND_ICON[it.kind] || "history"} tone={it.status === "failed" ? "danger" : undefined} title={it.title}
                sub={[when(it.at), it.detail, it.error].filter(Boolean).join(" · ")}>
                <span className={`oj-status oj-status--${it.status}`}><span className="ms">{icon}</span>{t(word)}</span>
              </PrefRow>
            );
          })}
        </PrefGroup>
      ))}
    </Modal>
  );
}
