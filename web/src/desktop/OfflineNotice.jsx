// Програма для ПК: каса без зв'язку з сервером (офлайн-режим, desktop/src/offline). Сторінка не перезавантажується —
// програма сама відповідає на запити, поки сервера немає.
//   * Повідомлення в кутку — коротко, саме зникає за кілька секунд; знову — лише коли стан змінився
//     (зв'язок зник, відправка не вдалася). Відправили — тост «Відправлено N»; сервер повернувся — сторінки перечитують дані.
//   * Постійно, поки немає зв'язку або є невідправлені продажі, — значок у лівій панелі (NetChip).
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { reloadAll } from "../lib/net.js";
import { useApp } from "../app/state.jsx";

const SHOW_MS = 6000;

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
  const was = useRef(true);
  const [shown, setShown] = useState(null);       // який стан зараз показано в кутку
  const st = stateOf(s);
  const key = st === "error" ? `error:${s.error}` : st;

  // тости: зв'язок повернувся, черга відправлена
  useEffect(() => {
    if (!s) return;
    if (s.online && !was.current) { toast(t("offline.back"), "success", 3000, "net-back"); reloadAll(); }
    was.current = s.online;
    const ev = s.event;
    if (ev?.kind === "synced") {
      toast(t("offline.synced", { n: ev.n }), "success");
      reloadAll();
      if (ev.oversold?.length) toast(t("offline.oversold", { list: ev.oversold.join(", ") }), "error", 0);
    }
  }, [s, toast]);

  // повідомлення — на SHOW_MS після кожної зміни стану, далі лише значок у панелі
  useEffect(() => {
    if (!key) { setShown(null); return undefined; }
    setShown(key);
    const timer = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [key]);

  if (!st || shown !== key) return null;
  const down = st === "down";
  return (
    <div className="toast notice" role="status" data-offline-notice>
      <span className="tile"><span className="ms">{down ? "cloud_off" : s.syncing ? "cloud_sync" : "cloud_upload"}</span></span>
      <div className="notice__body">
        <b>{down ? t("offline.badge") : t("offline.syncing")}</b>
        {down && <p>{t("offline.banner")}</p>}
        {s.queue > 0 && <p>{t("offline.queue", { n: s.queue })}</p>}
        {st === "error" && <p className="notice__err">{t("offline.sync_error", { error: s.error })}</p>}
      </div>
    </div>
  );
}

// Значок у лівій панелі над «Допомогою»: немає зв'язку / відправляємо / не вдалося. Пояснення — у підказці.
export function NetChip() {
  const s = useOffline();
  const st = stateOf(s);
  if (!st) return null;
  const label = st === "down" ? t("offline.chip_down") : st === "error" ? t("offline.chip_error") : t("offline.chip_sync");
  const title = [st === "down" ? t("offline.banner") : st === "error" ? t("offline.sync_error", { error: s.error }) : t("offline.syncing"),
    s.queue > 0 ? t("offline.queue", { n: s.queue }) : ""].filter(Boolean).join(" ");
  return (
    <div className={`nav-item net-chip net-chip--${st}`} role="status" title={title} data-net-chip>
      <span className={`ms${st === "sync" ? " is-spinning" : ""}`}>{st === "down" ? "cloud_off" : st === "error" ? "sync_problem" : "cloud_sync"}</span>
      <span className="nav-item__label">{label}{s.queue > 0 && <i className="net-chip__n">{s.queue}</i>}</span>
    </div>
  );
}
