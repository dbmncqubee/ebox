// /design — живий довідник дизайну EBox: кожен елемент тут — справжній компонент і справжні класи (web/src/ui, web/src/styles),
// тож змінили CSS — змінилась і ця сторінка. Правила й числа — DESIGN.md. Відкривається без входу (світла / темна тема — кнопкою).
import { useState } from "react";
import { applyTheme } from "../../app/state.jsx";
import { Brand, Empty, EmptyNote, PrefGroup, PrefRow, PrefSwitch, Progress, Segmented, Select, Spinner, Switch, TextField, SearchInput } from "../../ui/index.js";

const SPACE = [4, 8, 12, 16, 24, 32, 48, 64];
// значення заокруглень не пишемо руками — показуємо те, що реально дає CSS (RadiusTile читає computed style)
const RADII = [["rounded-lg", "вкладене: кнопка в полі, варіант сегментів, бейдж"], ["rounded-xl", "усе, що натискається: кнопка, поле, пункт меню"], ["rounded-2xl", "панель у картці, список-коробка"], ["rounded-(--radius-card)", "картка"], ["rounded-3xl", "вікно"]];
function RadiusTile({ cls, what }) {
  const [px, setPx] = useState("");
  return (
    <div ref={(el) => { if (el && !px) setPx(getComputedStyle(el).borderTopLeftRadius); }} className={`dsg__radius ${cls}`}>
      <b>{px}</b><Spec>{cls}</Spec><span className="fg-muted text-xs">{what}</span>
    </div>
  );
}
const COLORS = [["--bg", "фон сторінки"], ["--surface", "картка, вікно"], ["--inset", "вкладена панель"], ["--field", "поле"], ["--btn", "звичайна кнопка"], ["--fg", "основний текст"], ["--fg-soft", "абзаци"], ["--fg-muted", "підписи"], ["--hairline", "тонка рамка"], ["--accent", "головна дія"], ["--accent-brand", "бренд"], ["--accent-soft", "обране"], ["--danger", "небезпека"], ["--warning", "попередження"], ["--bonus", "бонуси"]];
const TONES = ["accent", "green", "red", "amber", "blue", "gray"];
const TYPE = [["Заголовок сторінки", "page-header__title", "28px · bold"], ["Заголовок вікна", "modal__title", "18px · semibold"], ["Розділ у вікні", "section-title", "16px · semibold"], ["Назва рядка / картки", "title-sm", "14px · semibold"], ["Основний текст", "text-sm fg", "14px · regular"], ["Абзац", "text-sm fg-soft", "14px · regular"], ["Підпис", "text-xs fg-muted", "12px · regular"], ["Група в навігації", "eyebrow", "12px · UPPERCASE"]];

function Section({ id, title, hint, children }) {
  return (
    <section id={id} className="dsg__sec">
      <h2 className="dsg__h2">{title}</h2>
      {hint && <p className="dsg__hint">{hint}</p>}
      {children}
    </section>
  );
}
const Spec = ({ children }) => <code className="dsg__spec">{children}</code>;

export default function Design() {
  const [seg, setSeg] = useState("table");
  const [sel, setSel] = useState("a");
  const [on, setOn] = useState(true);
  const [txt, setTxt] = useState("");
  const nav = [["tokens", "Значення"], ["type", "Текст"], ["buttons", "Кнопки"], ["fields", "Поля"], ["choice", "Вибір"], ["lists", "Списки й групи"], ["boxes", "Коробки"], ["status", "Стани"], ["layout", "Розкладка"]];
  return (
    <div className="dsg">
      <header className="dsg__top surface">
        <Brand />
        <b className="title-sm">Дизайн EBox</b>
        <span className="fg-muted text-sm max-sm:hidden">живий довідник — правила в DESIGN.md</span>
        <span className="ml-auto flex gap-2">
          <button type="button" className="icon-btn" title="Світла тема" aria-label="Світла тема" onClick={() => applyTheme("light")}><span className="ms">light_mode</span></button>
          <button type="button" className="icon-btn" title="Темна тема" aria-label="Темна тема" onClick={() => applyTheme("dark")}><span className="ms">dark_mode</span></button>
        </span>
      </header>
      <nav className="dsg__nav" aria-label="Розділи">{nav.map(([id, l]) => <a key={id} className="link-chip" href={`#${id}`}>{l}</a>)}</nav>

      <Section id="tokens" title="Значення" hint="Одна шкала на сайт, кабінет, програму для ПК і сайт магазину. Звідки — shared/design/tokens.css.">
        <h3 className="section-title">Відступи — крок 4px</h3>
        <div className="dsg__row">{SPACE.map((s) => <div key={s} className="dsg__space"><span style={{ width: s, height: s }} /><Spec>{s}</Spec></div>)}</div>
        <h3 className="section-title">Заокруглення</h3>
        <div className="dsg__grid">{RADII.map(([c, w]) => <RadiusTile key={c} cls={c} what={w} />)}</div>
        <h3 className="section-title">Кольори — лише ролі</h3>
        <div className="dsg__grid">{COLORS.map(([v, w]) => <div key={v} className="dsg__color"><span style={{ background: `var(${v})` }} /><div><Spec>{v}</Spec><span className="fg-muted text-xs">{w}</span></div></div>)}</div>
      </Section>

      <Section id="type" title="Текст" hint="Inter. Регістр — як у реченні: велика лише перша літера. Кнопка — дієслово.">
        <div className="card dsg__card">{TYPE.map(([l, c, s]) => <div key={c} className="dsg__type"><span className={c}>{l}</span><Spec>{c} · {s}</Spec></div>)}</div>
      </Section>

      <Section id="buttons" title="Кнопки" hint="Одна висота на всіх пристроях: усе, що натискається, — 48px, радіус 12px, текст 16px. Одна головна (зелена) на вікно чи панель — остання праворуч. Кнопка-іконка — з title й aria-label.">
        <div className="dsg__row">
          <button type="button" className="btn btn--primary"><span className="ms">add</span>Головна дія</button>
          <button type="button" className="btn"><span className="ms">print</span>Звичайна</button>
          <button type="button" className="btn btn--danger"><span className="ms">delete</span>Видалити</button>
          <button type="button" className="btn btn--text">Текстова</button>
          <button type="button" className="btn" disabled>Недоступна</button>
          <button type="button" className="icon-btn" title="Редагувати" aria-label="Редагувати"><span className="ms">edit</span></button>
          <button type="button" className="icon-btn icon-btn--danger" title="Видалити" aria-label="Видалити"><span className="ms">delete</span></button>
        </div>
        <p className="dsg__hint">40px — лише всередині поля чи рядка тексту: <button type="button" className="icon-btn icon-btn--sm" aria-label="Копіювати" title="Копіювати"><span className="ms">content_copy</span></button> <span className="chip">чіп</span></p>
      </Section>

      <Section id="fields" title="Поля" hint="Підпис над полем, підказка й помилка — під ним. Висота 48px, текст 16px — на ПК, планшеті й телефоні однаково.">
        <div className="dsg__grid dsg__grid--form">
          <TextField label="Назва" value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Наприклад, Олива 5W-30" hint="Підказка під полем" />
          <TextField label="Ціна" value="" onChange={() => {}} error="Вкажіть ціну" />
          <div className="field"><span className="field__label">Пошук</span><SearchInput placeholder="Пошук за назвою або артикулом" /></div>
          <div className="field"><span className="field__label">Вибір</span><Select value={sel} onChange={setSel} full ariaLabel="Вибір" options={[{ value: "a", label: "Перший варіант" }, { value: "b", label: "Другий варіант" }]} /></div>
        </div>
      </Section>

      <Section id="choice" title="Вибір" hint="Сегменти — 2–4 варіанти, що виключають один одного. Перемикач — дія одразу, без «Зберегти».">
        <div className="dsg__row">
          <Segmented name="dsg-seg" value={seg} onChange={setSeg} ariaLabel="Вигляд" options={[{ value: "table", label: "Таблиця", icon: "table_rows" }, { value: "cards", label: "Картки", icon: "grid_view" }]} />
          <Segmented name="dsg-seg2" value={seg} onChange={setSeg} className="segmented--icons" ariaLabel="Вигляд" options={[{ value: "table", icon: "table_rows", title: "Таблиця", aria: "Таблиця" }, { value: "cards", icon: "grid_view", title: "Картки", aria: "Картки" }]} />
          <Switch checked={on} onChange={setOn}>Перемикач</Switch>
        </div>
      </Section>

      <Section id="lists" title="Списки й групи" hint="Група налаштувань: заголовок, рядки в одній рамці. Рядок: значок 40px · текст · керування праворуч, мін. висота 56px.">
        <PrefGroup title="Друк" hint="Пояснення групи — одне речення.">
          <PrefSwitch icon="print" title="Одразу на принтер" sub="Без вікна друку" checked={on} onChange={setOn} />
          <PrefRow icon="receipt_long" title="Чековий принтер" sub="POS-80"><button type="button" className="btn">Пробний друк</button></PrefRow>
          <PrefRow icon="contract" title="Рядок-посилання" sub="Відкриває вікно" onClick={() => {}} />
        </PrefGroup>
      </Section>

      <Section id="boxes" title="Коробки" hint="Лише три вигляди всередині вікна чи картки: row (рядок-об'єкт), panel (сіра панель), note (повідомлення).">
        <div className="dsg__grid">
          <div className="card dsg__card"><b className="title-sm">Картка</b><p className="text-sm fg-soft">surface: біла, тонка рамка, ледь помітна тінь.</p></div>
          <div className="row-box dsg__box"><b className="title-sm">row</b><span className="text-sm fg-muted">рядок-об'єкт, p-3</span></div>
          <div className="inset-box dsg__box"><b className="title-sm">panel</b><span className="text-sm fg-muted">інформаційна панель, p-4</span></div>
          <p className="note">note — пояснення чи підказка всередині вікна.</p>
          <p className="alert">alert — помилка, яку треба виправити.</p>
        </div>
      </Section>

      <Section id="status" title="Стани" hint="Статус — бейдж із тоном. Колір лише підсилює текст, не замінює його.">
        <div className="dsg__row">{TONES.map((tn) => <span key={tn} className={`dsg__badge tone-${tn}`}>{tn}</span>)}</div>
        <div className="dsg__grid">
          <div className="card dsg__card"><Empty icon="inventory_2" title="Порожній список" sm /></div>
          <div className="card dsg__card dsg__stack"><EmptyNote icon="search_off">Нічого не знайдено</EmptyNote><Progress value={60} /><span className="flex items-center gap-2 text-sm fg-muted"><Spinner sm /> Завантаження…</span></div>
        </div>
      </Section>

      <Section id="layout" title="Розкладка" hint="Панель сторінки: головна дія ліворуч · пошук по центру (фільтри — значком у полі) · решта праворуч. Один відступ скрізь: від краю, між блоками, усередині вікон і карток — 12px (телефон — 16px); у смузі з кнопками — однаковий з усіх боків. Телефон < 768 — шапка й каса внизу; планшет 768–1023 — бічна панель смугою значків, пошук другим рядом; ПК ≥ 1024 — повна бічна панель 312px. До 1024 усі вікна — на весь екран.">
        <pre className="dsg__pre">{`┌ бічна ┐ ┌ [Головна дія]      [   Пошук   ] [фільтри]      [вигляд] [каса] [кошик] ┐
│ панель│ │ смуга зміни: ● стан · текст                                [Дія]       │
│       │ │ таблиця / картки — своя прокрутка, шапка закріплена                    │
└───────┘ └────────────────────────────────────────────────────────────────────────┘
Планшет (768–1023px): смуга значків 72px · [Головна дія] … [вигляд] [кошик]
                     [ Пошук на всю ширину ]
Телефон (<768px): [▦] Назва розділу / магазин     [⋯] [+]
                  [ Пошук на всю ширину   сканер фільтри ]
                  [ вкладки на всю ширину ]
                  … каса внизу: [Зміна · у касі] [До оплати · сума]`}</pre>
      </Section>
    </div>
  );
}
