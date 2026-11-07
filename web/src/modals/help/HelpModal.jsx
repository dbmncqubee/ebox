// «Допомога»: як налаштувати магазин — кроки зліва (бічна панель вікна з пошуком; пройдені — з галочкою);
// праворуч шапка кроку (значок у колі, група, назва, пояснення, крапки кроків групи, шкала проходження)
// і знімки екрана з підписами, що натиснути. «Далі» / «Назад» і перехід до кроку завжди відкривають його з початку.
import { useEffect, useRef, useState } from "react";
import { t } from "../../lib/i18n.js";
import { HELP_STEPS } from "./steps.js";
import { useApp } from "../../app/state.jsx";
import { Modal, SideNav } from "../../ui/index.js";

export default function HelpModal() {
  const { modal, closeModal } = useApp();
  const [cur, setCur] = useState(0);
  const body = useRef(null);
  const close = () => closeModal("help");
  const open = !!modal.help;
  // openModal("help", "Продажі онлайн") — одразу на перший крок цієї групи
  useEffect(() => {
    if (!open || typeof modal.help !== "string") return;
    const i = HELP_STEPS.findIndex((s) => s[4] === modal.help);
    if (i >= 0) setCur(i);
    // і показати цей крок у списку зліва
    setTimeout(() => document.querySelector('#help-modal .side-nav [aria-selected="true"]')?.scrollIntoView({ block: "center" }), 350);
  }, [open, modal.help]);
  useEffect(() => {
    if (!open) return;
    const top = () => { body.current?.closest(".modal__panel")?.querySelectorAll(".modal__scroll, .help").forEach((el) => { el.scrollTop = 0; }); };
    top(); requestAnimationFrame(top);
  }, [cur, open]);
  const total = HELP_STEPS.length;
  const last = cur === total - 1;
  const [icon, head, intro, shots, group] = HELP_STEPS[cur];
  // кроки цієї групи — крапки під заголовком
  const groupSteps = HELP_STEPS.map((s, i) => [s, i]).filter(([s]) => s[4] === group);
  return (
    <Modal open={open} onClose={close} id="help-modal" className="modal--help" title={t("help.title")}
      side={
        <SideNav label={t("help.steps")} value={cur} onChange={setCur}
          items={HELP_STEPS.map(([, h, txt, sh, g], i) => ({ key: i, num: i + 1, done: i < cur, label: h, group: g, keywords: `${txt} ${sh.map((x) => x[1]).join(" ")}` }))} />
      }
      footer={(
        <>
          <span className="help__count nums">{t("help.step", { n: cur + 1, total })}</span>
          <button type="button" className="btn" disabled={cur === 0} onClick={() => setCur(cur - 1)}><span className="ms">arrow_back</span>{t("help.prev")}</button>
          <button type="button" className="btn btn--primary" onClick={() => (last ? close() : setCur(cur + 1))}>
            {last ? <><span className="ms">check</span>{t("help.done")}</> : <>{t("help.next")}<span className="ms">arrow_forward</span></>}
          </button>
        </>
      )}>
      <div className="modal__body help" ref={body}>
        <section className="help__hero" key={cur}>
          <span className="help__planet" aria-hidden="true"><span className="ms">{icon}</span></span>
          <div className="help__hero-text">
            <p className="help__of">{group}</p>
            <h3 className="help__head">{head}</h3>
            <p className="help__intro">{intro}</p>
          </div>
          {groupSteps.length > 1 && (
            <ol className="help__orbit" aria-label={group}>
              {groupSteps.map(([s, i]) => (
                <li key={i}>
                  <button type="button" className={`help__moon${i === cur ? " is-cur" : i < cur ? " is-done" : ""}`} title={s[1]} aria-label={s[1]}
                    aria-current={i === cur ? "step" : undefined} onClick={() => setCur(i)} />
                </li>
              ))}
            </ol>
          )}
          <span className="help__progress" aria-hidden="true"><span style={{ width: `${((cur + 1) / total) * 100}%` }} /></span>
        </section>
        <ol className="help__shots">
          {shots.map(([img, text], k) => (
            <li key={img} className="help__shot">
              <p className="help__shot-text"><span className="help__shot-num nums">{k + 1}</span><span>{text}</span></p>
              <img src={`/help/${img}.webp`} alt={text} width="1600" height="900" loading="lazy" decoding="async" />
            </li>
          ))}
        </ol>
      </div>
    </Modal>
  );
}
