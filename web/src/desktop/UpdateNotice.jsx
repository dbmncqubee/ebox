// Програма для ПК: повідомлення про нову версію в кутку поверх усього. З'являється одразу, як програма знайшла
// нову версію, і саме не зникає:
//   available   — «Вийшла нова версія» + «Завантажити» (автооновлення вимкнене або ще не почалося);
//   downloading — хід завантаження (%), можна працювати далі;
//   ready       — «Завантажено» + «Оновити й перезапустити» (або встановиться, коли EBox повністю закриють);
//   installing  — запускаємо встановлення.
// × — сховати для цієї версії й цього етапу: «вийшла / завантажуємо» і «завантажено» — окремо, тож про готове
// оновлення людина дізнається, навіть якщо сховала повідомлення про нову версію. Кнопки є й у «Налаштуваннях» → «Про програму».
import { useEffect, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { local } from "../lib/storage.js";

const KEY = "ebox-lite:upd-notice-closed";
const SHOWN = new Set(["available", "downloading", "ready", "installing"]);
const stage = (st) => (st === "ready" || st === "installing" ? "ready" : "new");
const MB = (b) => ((b || 0) / 1048576).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default function UpdateNotice() {
  const [u, setU] = useState(null);
  const [closed, setClosed] = useState(() => local.get(KEY));
  useEffect(() => {
    if (!desk?.update) return undefined;
    desk.update.status?.().then((s) => s && setU(s));
    return desk.update.onStatus(setU);
  }, []);
  const st = u?.state;
  if (!u?.version || !SHOWN.has(st)) return null;
  const id = `${u.version}:${stage(st)}`;
  if (st !== "installing" && closed === id) return null;
  const close = () => { local.set(KEY, id); setClosed(id); };
  const busy = st === "installing";
  const pct = Math.max(0, Math.min(100, Math.round(u.percent || 0)));
  const download = () => (desk.update.download ? desk.update.download() : desk.update.check());

  const view = {
    available: { icon: "new_releases", title: t("desk.upd_new_title", { v: u.version }), text: t("desk.upd_new_text", { cur: u.current || "" }) },
    downloading: { icon: "downloading", title: t("desk.upd_new_title", { v: u.version }),
      text: u.total ? t("desk.upd_downloading", { v: u.version, p: pct, done: MB(u.transferred), total: MB(u.total) }) : t("desk.upd_dl_short", { v: u.version }) },
    ready: { icon: "system_update", title: t("desk.upd_notice_title", { v: u.version }), text: t("desk.upd_notice_text") },
    installing: { icon: "hourglass_top", title: t("desk.upd_notice_title", { v: u.version }), text: t("desk.upd_installing") },
  }[st];

  return (
    <div className="toast notice" role="alert" data-update-notice data-state={st}>
      <span className="tile"><span className="ms">{view.icon}</span></span>
      <div className="notice__body">
        <b>{view.title}</b>
        <p>{view.text}</p>
        {st === "downloading" && <span className="notice__bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>}
        {u.error && !busy && <p className="notice__err">{u.error}</p>}
        {st === "available" && (
          <button type="button" className="btn btn--primary btn--sm justify-self-start mt-2" data-update-download onClick={download}>
            <span className="ms">download</span>{t("desk.upd_get")}</button>
        )}
        {st === "ready" && (
          <button type="button" className="btn btn--primary btn--sm justify-self-start mt-2" data-update-install onClick={() => desk.update.install()}>
            <span className="ms">restart_alt</span>{t("desk.upd_install")}</button>
        )}
      </div>
      {!busy && (
        <button type="button" className="icon-btn icon-btn--sm notice__x" title={t(st === "ready" ? "desk.upd_notice_close" : "desk.upd_new_close")}
          aria-label={t(st === "ready" ? "desk.upd_notice_close" : "desk.upd_new_close")} onClick={close}>
          <span className="ms">close</span></button>
      )}
    </div>
  );
}
