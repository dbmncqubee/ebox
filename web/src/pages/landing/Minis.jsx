// Маленькі приклади на головній під кожною можливістю: ті самі класи й рендери, що в кабінеті (кошик, етикетка, чек…),
// але статичні — лише показують, як це виглядає в EBox.
import { useLayoutEffect, useState } from "react";
import { labelHtml, defaultLabel, defaultWeightLabel, SAMPLE_PRODUCT, SAMPLE_WEIGHED } from "../../lib/label.js";
import { LABEL_CSS, renderReceipt, SAMPLE_RECEIPT } from "@shared/print.js";

const Line = ({ name, meta, qty, sum }) => (
  <div className="mini-line">
    <div className="min-w-0"><b>{name}</b><i>{meta}</i></div>
    <span className="mini-qty">{qty}</span>
    <span className="mini-sum">{sum}</span>
  </div>
);

function Label({ weighed }) {
  const [html, setHtml] = useState("");
  useLayoutEffect(() => {
    setHtml(weighed ? labelHtml(defaultWeightLabel(), { ...SAMPLE_WEIGHED, shop: "Магазин «Ромашка»" })
      : labelHtml(defaultLabel(), { ...SAMPLE_PRODUCT, shop: "Магазин «Ромашка»" }));
  }, [weighed]);
  return <div className="mini-label"><style>{LABEL_CSS}</style><div dangerouslySetInnerHTML={{ __html: html }} /></div>;
}

const RECEIPT = renderReceipt(SAMPLE_RECEIPT);
const BARS = [38, 52, 44, 70, 61, 88, 76];

export const MINIS = {
  sale: () => (
    <div className="mini-card">
      {/* столи кошика — як у вікні кошика: обраний білий, число позицій зеленим кружком */}
      <div className="mini-desks">
        <span className="is-on"><span className="ms">shopping_basket</span>Стіл 1<i>1</i></span>
        <span><span className="ms">shopping_basket</span>Стіл 2<i>3</i></span>
        <span className="mini-desks__add"><span className="ms">add</span></span>
      </div>
      <Line name="Кава мелена «Ранок»" meta="2000000000017" qty="2 шт" sum="378,00 ₴" />
      <span className="mini-btn"><span className="ms">point_of_sale</span>Оплатити 378,00 ₴</span>
    </div>
  ),
  // вигляд товарів: шрифт, колонка з B / I / вирівнюванням, картки
  look: () => (
    <div className="mini-card mini-list">
      <div className="mini-set"><span className="ms">font_download</span><span>Шрифт</span><span className="chip">Montserrat · 15 px</span></div>
      <div className="mini-set"><span className="ms">view_column</span><span>Код товару</span>
        <span className="mini-tools"><span className="ms">format_bold</span><span className="ms is-on">format_italic</span><span className="ms">format_align_left</span><span className="ms is-on">format_align_center</span></span></div>
      <div className="mini-set"><span className="ms">grid_view</span><span>Картки</span><span className="chip">фото 1:1 · 256 px</span></div>
    </div>
  ),
  scale: () => (
    <div className="mini-row">
      <Label weighed />
      <div className="mini-card mini-scan">
        <b>Яблука Голден</b><i>з ваг · етикетка</i>
        <p><span className="ms">scale</span>1,234 кг · 55,53 ₴</p>
      </div>
    </div>
  ),
  excise: () => (
    <div className="mini-card">
      <p className="uktzed-name"><span className="ms">check_circle</span><span><b>Горілка</b> · 2208 60 11 00 · 2 л або менше</span></p>
      <p className="term-status is-ok">Акцизні марки: 2 з 2</p>
      <div className="mini-chips"><span className="chip">AAB123456</span><span className="chip">AAB123457</span></div>
      <div className="mini-total mini-total--sub"><span>Акцизний податок Д 5%</span><b>21,81</b></div>
    </div>
  ),
  receipt: () => <div className="mini-receipt"><div dangerouslySetInnerHTML={{ __html: RECEIPT }} /></div>,
  label: () => <div className="mini-row"><Label /></div>,
  stock: () => (
    <div className="mini-card mini-list">
      {[["input", "Прихід №12", "Опт-Захід · 24 шт", "+3 168,00 ₴", "is-plus"], ["remove_shopping_cart", "Списання №3", "Пошкоджено · 2 шт", "−264,00 ₴", "is-minus"],
        ["fact_check", "Інвентаризація №5", "Нестача 0,4 кг", "−120,00 ₴", "is-minus"]].map(([icon, head, sub, sum, cls]) => (
        <div key={head} className="mini-doc"><span className="tile"><span className="ms">{icon}</span></span><div><b>{head}</b><i>{sub}</i></div><span className={`doc-sum ${cls}`}>{sum}</span></div>
      ))}
    </div>
  ),
  stores: () => (
    <div className="mini-card mini-tree">
      <p><span className="ms">hub</span><b>Мережа «Ромашка»</b><span className="chip">спільний каталог</span></p>
      <p className="is-kid"><span className="ms">storefront</span>Магазин на Садовій<i>126 шт</i></p>
      <p className="is-kid"><span className="ms">storefront</span>Магазин на Лісовій<i>84 шт</i></p>
      <p className="is-kid"><span className="ms">warehouse</span>Склад на Промисловій<i>1 240 шт</i></p>
    </div>
  ),
  bonus: () => (
    <div className="mini-card">
      <div className="mini-doc"><span className="mini-avatar">МК</span><div><b>Марія Коваленко</b><i>+380 50 111 22 33</i></div><span className="chip chip--accent">56,10 ₴</span></div>
      <div className="mini-total mini-total--sub"><span>Нараховано за чек</span><b className="text-green-600 dark:text-green-400">+4,33</b></div>
      <div className="mini-total mini-total--sub"><span>Сплачено бонусами</span><b>20,00</b></div>
    </div>
  ),
  promo: () => (
    <div className="mini-card">
      <p className="mini-name">Кава мелена «Ранок» 250 г</p>
      <p className="mini-price"><span className="promo-badge">−15%</span><b>160,65 ₴</b><s>189,00 ₴</s></p>
      <p className="mini-note"><span className="ms">event</span>з 20.10 до 31.10 — вмикається й вимикається сама</p>
    </div>
  ),
  reports: () => (
    <div className="mini-card">
      <div className="mini-total"><span>Виторг за тиждень</span><b>48 210,50 ₴</b></div>
      <div className="mini-bars">{BARS.map((h, i) => <span key={i} style={{ height: `${h}%` }} className={i === BARS.length - 2 ? "is-top" : ""} />)}</div>
      <div className="mini-days">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"].map((d) => <span key={d}>{d}</span>)}</div>
    </div>
  ),
  recipe: () => (
    <div className="mini-card mini-list">
      <p className="mini-name">Американо з молоком</p>
      {[["Кава в зернах", "18 г", "14,40 ₴"], ["Молоко 2,5%", "100 мл", "4,00 ₴"], ["Цукор", "5 г", "0,15 ₴"]].map(([n, q, c]) => (
        <div key={n} className="mini-ing"><span>{n}</span><i>{q}</i><b>{c}</b></div>
      ))}
      <div className="mini-total mini-total--sub"><span>Собівартість</span><b>18,55 ₴</b></div>
    </div>
  ),
  terminal: () => (
    <div className="land-flow__pay mini-pay">
      <span className="land-flow__pulse"><span className="ms">contactless</span></span>
      <span><b>Оплата на терміналі · 1 249,00 ₴</b><i>Прикладіть картку</i></span>
    </div>
  ),
  autoclose: () => (
    <div className="mini-card">
      <p className="mini-pill"><span className="ms">schedule</span>Щодня о 23:45</p>
      <div className="mini-doc"><span className="tile"><span className="ms">lock_clock</span></span><div><b>Зміну закрито автоматично</b><i>Z-звіт №41 · 2 чеки дослано</i></div></div>
    </div>
  ),
  print: () => (
    <div className="mini-card mini-list">
      <div className="mini-set"><span className="ms">receipt_long</span><span>Чек одразу після продажу</span><span className="mini-switch is-on" /></div>
      <div className="mini-set"><span className="ms">print</span><span>Чеки</span><span className="chip">XPrinter 58</span></div>
      <div className="mini-set"><span className="ms">label</span><span>Етикетки</span><span className="chip">Xprinter 365B</span></div>
    </div>
  ),
  return: () => (
    <div className="mini-card">
      <p className="mini-name">Повернення до чека №128</p>
      <Line name="Кава мелена «Ранок»" meta="1 з 2 шт" qty="1 шт" sum="−189,00 ₴" />
      <p className="mini-note"><span className="ms">credit_card</span>На ту саму картку · товар повернувся на склад</p>
    </div>
  ),
  staff: () => (
    <div className="mini-card">
      <div className="mini-doc"><span className="mini-avatar">ІП</span><div><b>Іван Петренко</b><i>@ivan.kasa · касир</i></div></div>
      <div className="mini-chips">
        {[["Продаж", 1], ["Повернення", 1], ["Знижки", 0], ["Звіти", 0], ["Товари", 1]].map(([n, on]) => (
          <span key={n} className={`chip mini-perm${on ? " is-on" : ""}`}><span className="ms">{on ? "check" : "block"}</span>{n}</span>
        ))}
      </div>
    </div>
  ),
};
