// Програма для ПК: оновлення завантажено (автооновлення само знаходить і завантажує нову версію у фоні) —
// повідомлення в кутку поверх усього, з кнопкою «Оновити й перезапустити». Само не зникає; × — сховати
// (для цієї версії більше не показуємо: оновлення й так встановиться, коли EBox повністю закриють,
// а кнопка лишається в «Налаштуваннях» → «Про програму»).
import { useEffect, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { local } from "../lib/storage.js";

const KEY = "ebox-lite:upd-notice-closed";

export default function UpdateNotice() {
  const [u, setU] = useState(null);
  const [closed, setClosed] = useState(() => local.get(KEY));
  useEffect(() => {
    if (!desk?.update) return undefined;
    desk.update.status?.().then((s) => s && setU(s));
    return desk.update.onStatus(setU);
  }, []);
  const st = u?.state;
  if (!u?.version || (st !== "ready" && st !== "installing") || (st === "ready" && closed === u.version)) return null;
  const close = () => { local.set(KEY, u.version); setClosed(u.version); };
  const busy = st === "installing";
  return (
    <div className="toast notice" role="alert" data-update-notice>
      <span className="tile"><span className="ms">{busy ? "hourglass_top" : "system_update"}</span></span>
      <div className="notice__body">
        <b>{t("desk.upd_notice_title", { v: u.version })}</b>
        <p>{busy ? t("desk.upd_installing") : t("desk.upd_notice_text")}</p>
        {u.error && !busy && <p className="notice__err">{u.error}</p>}
        {!busy && (
          <button type="button" className="btn btn--primary btn--sm justify-self-start mt-2" data-update-install onClick={() => desk.update.install()}>
            <span className="ms">restart_alt</span>{t("desk.upd_install")}</button>
        )}
      </div>
      {!busy && (
        <button type="button" className="icon-btn icon-btn--sm notice__x" title={t("desk.upd_notice_close")} aria-label={t("desk.upd_notice_close")} onClick={close}>
          <span className="ms">close</span></button>
      )}
    </div>
  );
}
