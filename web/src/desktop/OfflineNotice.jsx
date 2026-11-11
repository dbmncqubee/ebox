// Програма для ПК: каса без зв'язку з сервером (офлайн-режим, desktop/src/offline). Сторінка не перезавантажується —
// програма сама відповідає на запити, поки сервера немає.
//   * Повідомлень про зв'язок немає зовсім (ні «Без зв'язку», ні «Зв'язок відновлено», ні «Відправлено N») —
//     про стан зв'язку й черги каже лише кнопка в лівій панелі (NetChip), завжди видна: колір і значок, число в черзі.
//   * Сервер повернувся чи черга відправилась — сторінки тихо перечитують дані.
//   * Лишається одне повідомлення — коли після відправки залишок пішов у мінус: це вже не про зв'язок, а про товар.
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { reloadAll } from "../lib/net.js";
import { useApp } from "../app/state.jsx";
import { Modal, PrefGroup, PrefRow, Segmented, Spinner } from "../ui/index.js";

// після втрати зв'язку дані перечитуємо не частіше ніж раз на стільки: без стабільного інтернету стан може «блимати»
const RELOAD_MS = 20000;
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
  const lost = useRef(false);
  const reloadedAt = useRef(0);
  useEffect(() => {
    if (!s) return;
    if (!s.online) lost.current = true;
    else if (lost.current) {
      lost.current = false;
      if (Date.now() - reloadedAt.current > RELOAD_MS) { reloadedAt.current = Date.now(); reloadAll(); }
    }
    const ev = s.event;
    if (ev?.kind === "synced") {
      reloadAll();
      if (ev.oversold?.length) toast(t("offline.oversold", { list: ev.oversold.join(", ") }), "error", 0);
    }
  }, [s, toast]);
  return null;
}

// Значок у лівій панелі над «Допомогою» — у програмі для ПК завжди (і коли зв'язок є): немає зв'язку / відправляємо /
// не вдалося / синхронізовано. Натиснути — вікно «Синхронізація»: що зроблено на цьому ПК без зв'язку (продажі, товари,
// документи запасів) — окремо те, що ще в черзі, і те, що вже синхронізовано з базою на сервері
export function NetChip() {
  const s = useOffline();
  const [open, setOpen] = useState(false);
  if (!s && !open) return null;   // не програма для ПК (або стан ще не прийшов)
  const st = stateOf(s) || "ok";
  const label = st === "down" ? t("offline.chip_down") : st === "error" ? t("offline.chip_error") : st === "sync" ? t("offline.chip_sync") : t("offline.chip_ok");
  const title = [st === "down" ? t("offline.banner") : st === "error" ? t("offline.sync_error", { error: s.error }) : st === "sync" ? t("offline.syncing") : t("offline.j_online"),
    s?.queue > 0 ? t("offline.queue", { n: s.queue }) : ""].filter(Boolean).join(" ");
  const icon = st === "down" ? "cloud_off" : st === "error" ? "sync_problem" : st === "sync" ? "cloud_sync" : "cloud_done";
  return (
    <>
      {s && (
        <button type="button" className={`nav-item net-chip net-chip--${st}`} title={title} data-net-chip onClick={() => setOpen(true)}>
          <span className={`ms${st === "sync" ? " is-spinning" : ""}`}>{icon}</span>
          <span className="nav-item__label">{label}</span>
          {/* скільки операцій чекає відправки — і в згорнутій панелі (кружок у куті значка) */}
          {s.queue > 0 && <span className="nav-item__count net-chip__count" title={t("offline.queue", { n: s.queue })}>{s.queue > 99 ? "99+" : s.queue}</span>}
        </button>
      )}
      <OfflineJournal open={open} onClose={() => setOpen(false)} status={s} />
    </>
  );
}

// стан запису — позначкою (як «Надруковано» в черзі друку): чекає — бурштинова, помилка — червона, відправлено — зелена
const OJ_TONE = { pending: "chip--amber", failed: "chip--red", sent: "chip--green" };
const STATUS = { pending: ["schedule", "offline.j_pending"], failed: ["error", "offline.j_failed"], sent: ["cloud_done", "offline.j_sent"] };
const KIND_ICON = { sale: "receipt_long", product: "add_box", edit: "edit", delete: "delete", stock: "inventory",
  customer: "person", category: "category", supplier: "local_shipping", return: "assignment_return" };
const when = (iso) => { try { return iso ? new Date(iso).toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" }) : ""; } catch { return ""; } };
const byNewest = (k) => (a, b) => String(b[k] || b.at).localeCompare(String(a[k] || a.at));

// Вікно «Синхронізація» (широке, сталої висоти): стан зв'язку, під ним дві вкладки —
//   «У черзі» — не прийнято сервером (якщо є, зверху) і те, що ще чекає відправки;
//   «Синхронізовано» — що вже в базі на сервері.
// Відкривається на черзі, якщо в ній щось є, інакше — на синхронізованому.
function OfflineJournal({ open, onClose, status }) {
  const [list, setList] = useState(null);
  const [tab, setTab] = useState(null);
  const [q, setQ] = useState("");
  const off = desk?.offline;
  useEffect(() => {
    if (!open) return;
    setList(null);
    setTab(null);
    setQ("");
    (off?.journal ? off.journal() : Promise.resolve(null)).then((l) => setList(Array.isArray(l) ? l : [])).catch(() => setList([]));
  }, [open, off, status?.online, status?.queue, status?.syncing]);

  // усі магазини ПК в одному списку; назва магазину — у підписі рядка, якщо магазинів кілька
  const many = (list?.length || 0) > 1;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (it) => !words.length || words.every((w) => [it.title, it.detail, it.store, it.error].filter(Boolean).join(" ").toLowerCase().includes(w));
  const all = (list || []).flatMap((g) => g.items.map((it) => ({ ...it, store: g.store }))).filter(hit);
  const failed = all.filter((it) => it.status === "failed").sort(byNewest("at"));
  const pending = all.filter((it) => it.status === "pending").sort(byNewest("at"));
  const sent = all.filter((it) => it.status === "sent").sort(byNewest("sent_at"));
  const row = (it) => {
    const [icon, word] = STATUS[it.status] || STATUS.pending;
    const sub = [many ? it.store : "", when(it.at), it.detail,
      it.status === "sent" && it.sent_at ? t("offline.j_sent_at", { when: when(it.sent_at) }) : "", it.error].filter(Boolean).join(" · ");
    return (
      <PrefRow key={`${it.uid}-${it.status}`} icon={KIND_ICON[it.kind] || "history"} tone={it.status === "failed" ? "danger" : undefined} title={it.title} sub={sub}>
        <span className={`chip ${OJ_TONE[it.status] || ""} oj-status`}><span className="ms">{icon}</span>{t(word)}</span>
      </PrefRow>
    );
  };
  const online = !status || status.online;
  const waiting = failed.length + pending.length;
  const shown = tab || (waiting ? "queue" : "sent");
  const head = !online ? t("offline.banner") : status?.syncing ? t("offline.syncing") : t("offline.j_online");

  return (
    <Modal open={open} onClose={onClose} id="offline-journal" className="modal--journal" title={t("offline.j_title")} sub={head} selfScroll>
      {list === null ? <div className="oj-list"><Spinner /></div> : !off?.journal ? <div className="oj-list"><p className="fg-muted">{t("offline.j_old")}</p></div> : (
        <div className="oj">
          {/* як на сторінці товарів: пошук угорі, під ним вкладки на всю ширину; стоять на місці — гортається лише список під ними */}
          <div className="oj-head">
            <div className="search">
              <span className="ms search__icon" aria-hidden="true">search</span>
              <input className="search__input" type="search" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck="false"
                placeholder={t("offline.j_search")} aria-label={t("offline.j_search")} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Segmented name="oj-tab" className="oj-tabs" ariaLabel={t("offline.j_title")} value={shown} onChange={setTab} options={[
              { value: "queue", icon: failed.length ? "sync_problem" : "schedule", label: t("offline.j_tab_queue", { n: waiting }) },
              { value: "sent", icon: "cloud_done", label: t("offline.j_tab_sent", { n: sent.length }) },
            ]} />
          </div>
          <div className="oj-list">
          {shown === "queue" ? <>
            {failed.length > 0 && <PrefGroup title={t("offline.j_failed_t", { n: failed.length })} data-oj="failed">{failed.map(row)}</PrefGroup>}
            <PrefGroup title={t("offline.j_queue_t", { n: pending.length })} hint={!online ? t("offline.j_queue_hint") : undefined} data-oj="pending">
              {pending.length ? pending.map(row) : <PrefRow icon="done_all" title={t("offline.j_queue_empty")} />}
            </PrefGroup>
          </> : (
            <PrefGroup title={t("offline.j_sent_t", { n: sent.length })} hint={t("offline.j_sent_hint")} data-oj="sent">
              {sent.length ? sent.map(row) : <PrefRow icon="history" title={t("offline.j_sent_empty")} />}
            </PrefGroup>
          )}
          </div>
        </div>
      )}
    </Modal>
  );
}
