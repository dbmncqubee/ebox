// Програма для ПК: хрестик вікна → «Закрити вікно EBox?» у стилі сайту (а не системне вікно).
// Згорнути в трей / закрити програму; «Запам'ятати вибір» — більше не питати (змінюється в «Налаштуваннях»).
import { useEffect, useState } from "react";
import { t } from "../lib/i18n.js";
import { desk } from "../lib/desktop.js";
import { Modal } from "../ui/index.js";

export default function CloseAsk() {
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  useEffect(() => desk?.onCloseAsk?.(() => { setRemember(false); setOpen(true); }), []);
  const answer = (choice) => { setOpen(false); if (choice) desk.closeAnswer(choice, remember); };
  return (
    <Modal open={open} onClose={() => answer(null)} id="close-ask-modal" className="modal--sm" title={t("desk.ask_title")} footerClass="flex-col items-stretch"
      footer={(
        <>
          <button type="button" className="btn btn--primary btn--block" data-autofocus onClick={() => answer("tray")}><span className="ms">minimize</span>{t("desk.close_tray")}</button>
          <button type="button" className="btn btn--block" onClick={() => answer("quit")}><span className="ms">power_settings_new</span>{t("desk.close_quit")}</button>
        </>
      )}>
      <div className="modal__body">
        <p className="confirm__text">{t("desk.ask_text")}</p>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span className="check__body"><b>{t("desk.ask_remember")}</b><i>{t("desk.ask_remember_hint")}</i></span>
        </label>
      </div>
    </Modal>
  );
}
