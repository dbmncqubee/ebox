// Головна сторінка (лише сайт; програма для ПК одразу відкриває кабінет).
// Перший екран → коротко в цифрах → для якого магазину → шість головних можливостей (решта — коротким списком) →
// продажі онлайн → як почати → програма для Windows → тарифи → питання → заклик.
// Ті самі відступи (--gutter / --pad) і компоненти, що й у кабінеті.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../lib/i18n.js";
import { fill } from "../../lib/format.js";
import { C } from "./texts.js";
import { useSite } from "../../lib/site.js";
import { useApp } from "../../app/state.jsx";
import { Brand } from "../../ui/index.js";
import { DataTable, actColumn } from "../../ui/DataTable.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { useSitePage } from "../auth/Auth.jsx";
import { MINIS } from "./Minis.jsx";
import { DownloadCard } from "./Download.jsx";
import { BrandMark } from "../../components/BrandMark.jsx";
import { PeriodPick, PlanCard, useBusinessStores } from "../../components/Plans.jsx";

// решта можливостей — коротким списком «А ще» (порядок: спершу те, що відрізняє EBox)
const MORE = ["offline", "stock", "label", "receipt", "promo", "stores", "recipe", "terminal", "autoclose", "print", "return", "staff"];

// верхня панель закріплена; пункт меню розділу, який зараз на екрані, підсвічено
function useScrollSpy(ids) {
  const [cur, setCur] = useState(null);
  useEffect(() => {
    const spy = () => {
      const line = (document.querySelector(".land-nav")?.offsetHeight || 64) + window.innerHeight * 0.25;
      let c = null;
      ids.forEach((id) => { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= line) c = id; });
      // догорнули до самого низу — підсвічуємо останній розділ
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) c = ids.at(-1);
      setCur(c);
    };
    window.addEventListener("scroll", spy, { passive: true });
    window.addEventListener("resize", spy);
    spy();
    return () => { window.removeEventListener("scroll", spy); window.removeEventListener("resize", spy); };
  }, []); // eslint-disable-line
  return cur;
}

export default function Landing() {
  const { user, openModal } = useApp();
  const site = useSite();
  useSitePage();
  useTitle(C.title);
  useEffect(() => { document.title = C.title; }, []);
  const active = useScrollSpy(C.nav.map(([id]) => id));
  const [months, setMonths] = useState("1");
  const [stores, setStores] = useBusinessStores();
  const plans = site?.plans || [];
  const maxOff = Math.max(0, ...Object.values(site?.periods || {}));
  const trialDays = site?.trial_days || 7;
  const L = site?.legal || {};
  const feat = (k) => C.features.find((f) => f[4] === k);
  const Cta = ({ cls = "btn btn--primary land-btn-lg" }) => (user
    ? <Link className={cls} to="/stores"><span className="ms">open_in_new</span>{C.open}</Link>
    : <Link className={cls} to="/register">{C.try}<span className="ms">arrow_forward</span></Link>);
  return (
    <div className="land">
      <header className="land-nav">
        <div className="land-wrap land-nav__inner">
          <a href="/" className="land-nav__brand" aria-label="EBox"><Brand /></a>
          <nav className="land-nav__links" aria-label={C.title}>
            {C.nav.map(([id, label]) => <a key={id} href={`#${id}`} className={active === id ? "is-active" : undefined}>{label}</a>)}
          </nav>
          <div className="land-nav__actions">
            <button type="button" className="icon-btn" aria-label={t("nav.settings")} title={t("nav.settings")} onClick={() => openModal("settings")}><span className="ms">settings</span></button>
            {user ? <Link className="btn btn--primary" to="/stores"><span className="ms">open_in_new</span>{C.open}</Link> : (
              <>
                <Link className="btn" to="/login">{C.login}</Link>
                <Link className="btn btn--primary land-hide-sm" to="/register">{C.try}</Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* ---------- Перший екран ---------- */}
        <section className="land-hero">
          <div className="land-wrap land-hero__grid">
            <div>
              <a className="land-new" href={C.hero_new[2]}><span className="ms">{C.hero_new[0]}</span><span>{C.hero_new[1]}</span><span className="ms">arrow_forward</span></a>
              <h1 className="land-hero__title">{C.h1} <span className="land-accent">{C.h1_accent}</span></h1>
              <p className="land-hero__lead">{C.lead}</p>
              <div className="land-hero__cta"><Cta /><a className="btn land-btn-lg" href="#pricing">{C.see_plans}</a></div>
              {!user && <p className="land-hero__note"><span className="ms">check_circle</span>{C.hero_note}</p>}
            </div>
            {/* прев'ю програми — з тих самих компонентів, що й сама програма */}
            <div className="land-preview" aria-hidden="true">
              <div className="prro-bar land-preview__bar">
                <span className="prro-bar__text"><span className="ms">lock_open</span>{C.preview.shift}</span>
                <span className="land-preview__store">{C.preview.store}</span>
              </div>
              <DataTable noHead ownAlign label={C.preview.store} rows={C.preview.rows} rowKey={(r) => r[0]} columns={[
                { key: "name", w: "minmax(0, 1fr)", render: ([name]) => <span className="dt-name">{name}</span> },
                { key: "price", w: "6.5rem", end: true, render: ([, price]) => <span className="dt-strong">{price}</span> },
                { key: "qty", w: "5rem", end: true, hide: 26, into: "price", render: ([, , qty]) => <span className="fg-muted">{qty}</span> },
                actColumn(1, () => <div className="act-btns"><span className="icon-btn"><span className="ms">add_shopping_cart</span></span></div>),
              ]} />
              <div className="land-preview__receipt">
                <div className="land-preview__receipt-title">{C.preview.receipt}</div>
                {[0, 2, 1].map((i) => <div key={i} className="land-preview__line"><span>{C.preview.rows[i][0]}</span><span>{C.preview.rows[i][1]}</span></div>)}
                <div className="land-preview__line land-preview__total"><span>{C.preview.total}</span><span>{C.preview.sum}</span></div>
                <span className="ms land-preview__qr">qr_code_2</span>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Коротко в цифрах ---------- */}
        <section className="land-wrap" aria-label={C.facts_label}>
          <ul className="land-facts">
            {C.facts.map(([big, text]) => <li key={text} className="land-fact"><b>{fill(big, { n: trialDays })}</b><span>{text}</span></li>)}
          </ul>
        </section>

        {/* ---------- Для якого магазину ---------- */}
        <section className="land-section land-section--tint" id="for">
          <div className="land-wrap">
            <h2 className="land-h2">{C.aud_title}</h2>
            <p className="land-lead">{C.aud_lead}</p>
            <ul className="land-audience">
              {C.audience.map(([icon, head, text]) => (
                <li key={head} className="land-aud"><span className="tile"><span className="ms">{icon}</span></span>
                  <span><h3 className="land-feature__head">{head}</h3><span className="land-feature__text">{text}</span></span></li>
              ))}
            </ul>
          </div>
        </section>

        {/* ---------- Можливості: шість головних карток і короткий список решти ---------- */}
        <section className="land-section" id="features">
          <div className="land-wrap">
            <h2 className="land-h2">{C.features_title}</h2>
            <p className="land-lead">{C.features_lead}</p>
            <div className="land-features">
              {C.features_main.map(feat).filter(Boolean).map(([icon, head, text, points, mini]) => {
                const Mini = MINIS[mini];
                return (
                  <article key={head} className="land-feature">
                    {Mini && <div className="land-feature__mini" aria-hidden="true"><Mini /></div>}
                    <div className="land-feature__title"><span className="tile"><span className="ms">{icon}</span></span><h3 className="land-feature__head">{head}</h3></div>
                    <p className="land-feature__text">{text}</p>
                    <ul className="land-feature__list">
                      {points.slice(0, 3).map((x) => <li key={x}><span className="ms">check</span>{x}</li>)}
                    </ul>
                  </article>
                );
              })}
            </div>
            <div className="land-more">
              <span className="land-more__label">{C.features_more}</span>
              {MORE.map(feat).filter(Boolean).map(([icon, head, text]) => (
                <span key={head} className="land-more__item" title={text}><span className="ms">{icon}</span>{head}</span>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Продажі онлайн: Prom, Rozetka, Нова пошта — шлях замовлення, можливості, як налаштувати ---------- */}
        <section className="land-section land-section--tint" id="online">
          <div className="land-wrap">
            <div className="land-online__brands">
              {C.online_badges.map(([kind, name]) => (
                <span key={name} className="land-online__brand"><BrandMark kind={kind} />{name}</span>
              ))}
            </div>
            <h2 className="land-h2">{C.online_title}</h2>
            <p className="land-lead">{C.online_lead}</p>
            <ol className="land-flow">
              {C.online_flow.map(([icon, head, text], i) => (
                <li key={head} className="land-flow__step">
                  <span className="land-step__num">{i + 1}</span>
                  <span className="tile"><span className="ms">{icon}</span></span>
                  <h3 className="land-step__head">{head}</h3>
                  <p className="land-feature__text">{text}</p>
                </li>
              ))}
            </ol>
            <div className="land-online__foot">
              <span className="chip chip--accent"><span className="ms">workspace_premium</span>{C.online_plan}</span>
            </div>
            <p className="land-online__note">{C.online_note}</p>
          </div>
        </section>

        {/* ---------- Як почати: чотири кроки ---------- */}
        <section className="land-section" id="start">
          <div className="land-wrap">
            <h2 className="land-h2">{C.start_title}</h2>
            <p className="land-lead">{C.start_lead}</p>
            <ol className="land-flow">
              {C.start_steps.map(([icon, head, text], i) => (
                <li key={head} className="land-flow__step">
                  <span className="land-step__num">{i + 1}</span>
                  <span className="tile"><span className="ms">{icon}</span></span>
                  <h3 className="land-step__head">{head}</h3>
                  <p className="land-feature__text">{text}</p>
                </li>
              ))}
            </ol>
            <div className="land-online__foot"><Cta cls="btn btn--primary" /></div>
          </div>
        </section>

        {/* ---------- Програма для ПК: головні переваги й завантаження для Windows ---------- */}
        <section className="land-section land-section--tint" id="desktop">
          <div className="land-wrap">
            <h2 className="land-h2">{C.desk_title}</h2>
            <p className="land-lead">{C.desk_lead}</p>
            <div className="land-desk">
              <ul className="land-points land-points--2">
                {C.desk_main.map((k) => C.desk_points.find(([icon]) => icon === k)).filter(Boolean).map(([icon, head, text]) => (
                  <li key={head}><span className="tile"><span className="ms">{icon}</span></span><span><b>{head}</b>{text}</span></li>
                ))}
              </ul>
              <DownloadCard site={site} />
            </div>
          </div>
        </section>

        {/* ---------- Тарифи: період оплати, три тарифи («Бізнес» — зі своєю кількістю магазинів), що входить у кожен ---------- */}
        <section className="land-section" id="pricing">
          <div className="land-wrap">
            <div className="land-head-row">
              <div>
                <h2 className="land-h2">{C.pricing_title}</h2>
                <p className="land-lead">{fill(C.pricing_lead, { n: trialDays, off: maxOff })}</p>
              </div>
              <PeriodPick periods={site?.periods || { 1: 0 }} ariaLabel={C.plans_title} value={months} onChange={setMonths} />
            </div>
            <div className="bill-plans">
              {plans.map((p) => (
                <PlanCard key={p.id} p={p} months={months} stores={stores} onStores={setStores}
                  badge={p.popular && <span className="chip chip--accent">{t("bill.popular")}</span>}>
                  {/* безкоштовно — лише «Старт»; інші тарифи — після реєстрації й оплати */}
                  {p.id === site?.trial_plan ? <Cta cls={`btn${p.popular ? " btn--primary" : ""} btn--block mt-auto`} />
                    : <Link className={`btn${p.popular ? " btn--primary" : ""} btn--block mt-auto`} to={user ? "/stores" : "/register"}>{C.choose} «{p.name}»</Link>}
                </PlanCard>
              ))}
            </div>
            <div className="land-more">
              <span className="land-more__label">{C.pricing_every}</span>
              {C.pricing_all.map(([icon, text]) => <span key={text} className="land-more__item"><span className="ms">{icon}</span>{text}</span>)}
            </div>
          </div>
        </section>

        {/* ---------- Питання ---------- */}
        <section className="land-section land-section--tint" id="faq">
          <div className="land-wrap land-narrow">
            <h2 className="land-h2">{C.faq_title}</h2>
            <div className="land-faq">
              {C.faq.map(([q, a]) => (
                <details key={q} className="land-faq__item"><summary>{q}<span className="ms">expand_more</span></summary><p>{a}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section className="land-wrap">
          <div className="land-cta">
            <div className="land-cta__text"><h2 className="land-h2">{C.cta_title}</h2><p className="land-lead">{C.cta_text}</p></div>
            <div className="land-cta__btns"><Cta /></div>
          </div>
        </section>
      </main>

      {/* підвал: контакти, адреса продавця, документи й логотип LiqPay — вимоги LiqPay до сайту мерчанта */}
      <footer className="land-footer">
        <div className="land-wrap land-footer__inner">
          <Brand />
          <span>{C.footer} · © {site?.year || new Date().getFullYear()}</span>
          {L.email && <a className="land-footer__link" href={`mailto:${L.email}`}>{L.email}</a>}
          {L.phone && <a className="land-footer__link" href={`tel:${L.phone.replace(/ /g, "")}`}>{L.phone}</a>}
          {L.address && <span>{L.address}</span>}
          <span className="land-footer__docs">
            {C.info_cards.map(([, head, , , tab]) => <button key={tab} type="button" className="land-footer__link" onClick={() => openModal("info", tab)}>{head}</button>)}
          </span>
          <span className="land-footer__pay"><span className="liqpay-mark">LiqPay</span></span>
        </div>
      </footer>
    </div>
  );
}
