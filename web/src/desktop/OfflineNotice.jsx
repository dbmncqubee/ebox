// Програма для ПК: каса без зв'язку з сервером (офлайн-режим, desktop/src/offline). Сторінка не перезавантажується —
// програма сама відповідає на запити, поки сервера немає. Повідомлення в кутку поверх усього:
//   * без зв'язку — що продажі зберігаються на ПК і скільки їх у черзі;
//   * зв'язок є — поки черга продажів без зв'язку відправляється, і якщо щось не пройшло.
// Відправили — тост «Відправлено N» (і що після цього пішло в мінус на складі); сервер повернувся — сторінки перечитують дані.
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { reloadAll } from "../lib/net.js";
import { useApp } from "../app/state.jsx";

export default function OfflineNotice() {
  const { toast } = useApp();
  const off = desk?.offline;
  const [s, setS] = useState(null);
  const was = useRef(true);
  useEffect(() => {
    if (!off) return undefined;
    const apply = (x) => {
      if (!x || typeof x !== "object" || !("online" in x)) return;
      setS(x);
      if (x.online && !was.current) { toast(t("offline.back"), "success", 3000, "net-back"); reloadAll(); }
      was.current = x.online;
      const ev = x.event;
      if (ev?.kind === "synced") {
        toast(t("offline.synced", { n: ev.n }), "success");
        reloadAll();
        if (ev.oversold?.length) toast(t("offline.oversold", { list: ev.oversold.join(", ") }), "error", 0);
      }
    };
    off.status().then(apply);
    return off.onStatus(apply);
  }, [off, toast]);
  if (!off || !s) return null;
  const down = !s.online;
  if (!down && !s.queue && !s.failed && !s.error) return null;
  return (
    <div className="toast notice" role="status" data-offline-notice>
      <span className="tile"><span className="ms">{down ? "cloud_off" : s.syncing ? "cloud_sync" : "cloud_upload"}</span></span>
      <div className="notice__body">
        <b>{down ? t("offline.badge") : t("offline.syncing")}</b>
        {down && <p>{t("offline.banner")}</p>}
        {s.queue > 0 && <p>{t("offline.queue", { n: s.queue })}</p>}
        {s.error && !down && <p className="notice__err">{t("offline.sync_error", { error: s.error })}</p>}
      </div>
    </div>
  );
}
