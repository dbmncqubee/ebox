// Налаштування магазину → «API»: ключі для свого інтернет-магазину (та інших програм) і довідка — як отримати товари,
// ціни, акції, залишки, фото й характеристики. Сервер — server/src/routes/publicApi.js (/api/v1), ключі — apiTokens.js.
import { useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { EmptyNote, PrefGroup, Segmented } from "../../../ui/index.js";
import { DataTable } from "../../../ui/DataTable.jsx";
import { useReconnect } from "../../../lib/net.js";

export function ApiTab({ storeId }) {
  const [view, setView] = useState("keys");
  const [base, setBase] = useState("https://ebox.org.ua/api/v1");
  return (
    <div className="api-tab">
      <Segmented name="api-view" value={view} onChange={setView} className="api-tab__switch" ariaLabel="API"
        options={[{ value: "keys", icon: "key", label: "Ключі" }, { value: "docs", icon: "menu_book", label: "Довідка API" }]} />
      {view === "keys" ? <Keys storeId={storeId} onBase={setBase} onDocs={() => setView("docs")} /> : <Docs base={base} />}
    </div>
  );
}

// ---------- Ключі: створити (показується один раз), список, видалити ----------
function Keys({ storeId, onBase, onDocs }) {
  const { toast, confirm, closeConfirm, withBusy } = useApp();
  const [list, setList] = useState(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState({});         // щойно створені ключі: id → сам ключ (решту підтягуємо з сервера)
  const url = `/api/stores/${storeId}/api-tokens`;
  const load = () => api.get(url).then((d) => { if (d.ok) { setList(d.tokens); onBase(d.base); } else setError(d.error || ""); });
  useEffect(() => { load(); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  useReconnect(load);
  const add = async () => {
    setError("");
    if (!name.trim()) { setError("Вкажіть назву ключа — наприклад, «Сайт магазину»"); return; }
    const d = await withBusy(() => api.post(url, { name }));
    if (!d.ok) { setError(d.errors?.name?.[0] || d.error || ""); return; }
    toast(d.message, "success");
    setFresh((m) => ({ ...m, [d.item.id]: d.token }));
    setList((l) => [d.item, ...(l || [])]);
    setName("");
  };
  const remove = (k) => confirm({
    title: "Видалити ключ?", icon: "key_off", okLabel: t("btn.delete"),
    text: `Ключ «${k.name}» перестане працювати одразу: сайт чи програма з ним більше не отримає дані.`,
    async onOk() {
      const d = await withBusy(() => api.post(`${url}/${k.id}/delete`));
      closeConfirm();
      if (d.ok) { toast(d.message, "success"); setList((l) => l.filter((x) => x.id !== k.id)); }
      else toast(d.error, "error");
    },
  });
  return (
    <>
      <PrefGroup title="Ключі API" boxed={false}
        hint="Ключ дає програмі доступ до товарів цього магазину (назви, ціни й акції, залишки, фото, характеристики, категорії), бонусів покупців і замовлень з власного сайту. Змінити чи видалити товари через API не можна.">
        <div className="field">
          <label className="field__label" htmlFor="api-key-name">Назва нового ключа</label>
          <div className="input-row">
            <input className="field__input min-w-0 flex-1" id="api-key-name" autoComplete="off" maxLength={80} placeholder="Наприклад, «Сайт магазину»"
              value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); } }} />
            <button type="button" className="btn btn--primary input-row__btn" data-api-add onClick={add}><span className="ms">add</span>Створити ключ</button>
          </div>
          <p className="field__error">{error}</p>
        </div>
      </PrefGroup>
      {list && !list.length && <EmptyNote icon="key" box>Ключів ще немає. Створіть ключ і передайте його розробнику сайту разом з <button type="button" className="link" onClick={onDocs}>довідкою API</button>.</EmptyNote>}
      {list && list.length > 0 && (
        <ul className="api-keys" data-sub="list">
          {list.map((k) => (
            <li key={k.id} className="api-key">
              <div className="api-key__head"><span className="ms">key</span><b>{k.name}</b></div>
              <KeyField name={k.name} prefix={k.prefix} stored={k.stored || !!fresh[k.id]} token={fresh[k.id]}
                load={() => api.get(`${url}/${k.id}/reveal`)} onDelete={() => remove(k)} />
              <p className="api-key__meta">
                {k.stored || fresh[k.id] ? null : <span className="api-key__old"><span className="ms">warning</span>Ключ створено до оновлення — його вже не показати. Створіть новий і видаліть цей.</span>}
                <span>Створено {k.created} · {k.used ? `останній запит ${k.used} · запитів: ${k.requests}` : "ще не використовувався"}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="api-tab__note"><span className="ms">shield</span>Ключ — як пароль: зберігайте його лише на сервері сайту, не вставляйте в JavaScript сторінки (його побачить кожен відвідувач). Для кожного сайту чи програми — свій ключ: тоді один можна видалити, не зачіпаючи інші.</p>
    </>
  );
}

// ---------- Ключ у списку: схований крапками; в один ряд «Скопіювати», око «Показати» й «Видалити».
// Сам ключ підтягуємо з сервера при першій потребі; ключ, створений до шифрування (stored = false), — лише видалити ----------
function KeyField({ name, prefix, stored, token: initial, load, onDelete }) {
  const { toast } = useApp();
  const [token, setToken] = useState(initial || null);
  const [shown, setShown] = useState(false);
  const get = async () => {
    if (token) return token;
    const d = await load();
    if (!d.ok) { toast(d.error, "error"); return null; }
    setToken(d.token);
    return d.token;
  };
  const copy = async () => {
    const v = await get();
    if (!v) return;
    try { await navigator.clipboard.writeText(v); toast("Ключ скопійовано", "success", 1500); } catch { setShown(true); }
  };
  const toggle = async () => { if (shown) setShown(false); else if (await get()) setShown(true); };
  return (
    <div className="api-code api-key__value">
      <pre><code>{!stored ? `${prefix}…` : shown && token ? token : "ebox_" + "•".repeat(40)}</code></pre>
      <div className="api-code__tools">
        {stored && (
          <>
            <button type="button" className="icon-btn icon-btn--sm" title="Скопіювати" aria-label={`Скопіювати ключ «${name}»`} onClick={copy}><span className="ms">content_copy</span></button>
            <button type="button" className="icon-btn icon-btn--sm" title={shown ? "Сховати" : "Показати"} aria-label={shown ? "Сховати ключ" : "Показати ключ"}
              aria-pressed={shown} onClick={toggle}><span className="ms">{shown ? "visibility_off" : "visibility"}</span></button>
          </>
        )}
        <button type="button" className="icon-btn icon-btn--sm api-code__del" title="Видалити ключ" aria-label={`Видалити ключ «${name}»`} onClick={onDelete}><span className="ms">delete</span></button>
      </div>
    </div>
  );
}

// ---------- Блок коду з кнопкою «Скопіювати» ----------
function Code({ text, label, lang }) {
  const { toast } = useApp();
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast("Скопійовано", "success", 1500); } catch { /* текст видно й так */ } };
  return (
    <div className="api-code">
      {lang && <span className="api-code__lang">{lang}</span>}
      <pre><code>{text}</code></pre>
      <div className="api-code__tools">
        <button type="button" className="icon-btn icon-btn--sm" title="Скопіювати" aria-label={`Скопіювати: ${label || lang || ""}`} onClick={copy}><span className="ms">content_copy</span></button>
      </div>
    </div>
  );
}

// ---------- Довідка ----------
const PRODUCT_EXAMPLE = `{
  "ok": true,
  "item": {
    "id": 128,
    "sku": "4820000000017",
    "code": "KV-250",
    "name": "Кава мелена 250 г",
    "description": "Арабіка 100%, середнє обсмаження",
    "unit": "pcs",
    "unit_name": "шт",
    "category": { "id": 7, "name": "Мелена", "path": "Кава й чай / Мелена" },
    "categories": [{ "id": 7, "name": "Мелена", "path": "Кава й чай / Мелена" }, { "id": 12, "name": "Акції", "path": "Акції" }],
    "price": 170.10,
    "old_price": 189.00,
    "currency": "UAH",
    "quantity": 22,
    "reserved": 2,
    "in_stock": true,
    "promo": { "price": 170.10, "percent": 10, "from": "2026-11-01", "to": "2026-11-30" },
    "base_price": { "amount": 189.00, "currency": "UAH" },
    "market_price": null,
    "warehouses": [{ "id": 3, "name": "Магазин на Подолі", "quantity": 24 }],
    "photos": ["https://ebox.org.ua/media/images/128/a1b2c3.jpg"],
    "params": [{ "name": "Вага", "value": "250 г" }, { "name": "Обсмаження", "value": "середнє" }],
    "variant": {
      "group_id": 4,
      "name": "Кава мелена",
      "options": [{ "name": "Вага", "values": ["250 г", "500 г"], "photos": false, "price": true }],
      "values": [{ "name": "Вага", "value": "250 г" }]
    },
    "uktzed": null,
    "excise": false,
    "is_recipe": false,
    "created_at": "2026-09-14T08:20:11.000Z"
  }
}`;
const LIST_EXAMPLE = `{
  "ok": true,
  "items": [ { "id": 128, "sku": "4820000000017", "name": "Кава мелена 250 г", "price": 170.10, … } ],
  "total": 1342,
  "page": 1,
  "limit": 100,
  "pages": 14
}`;
const STOCK_EXAMPLE = `{
  "ok": true,
  "items": [
    { "id": 128, "sku": "4820000000017", "code": "KV-250", "quantity": 22, "in_stock": true, "price": 170.10, "old_price": 189.00 },
    { "id": 129, "sku": "4820000000024", "code": null, "quantity": 0, "in_stock": false, "price": 95.00, "old_price": null }
  ],
  "total": 1342, "page": 1, "limit": 1000, "pages": 2
}`;
const BALANCE_EXAMPLE = `{ "ok": true, "enabled": true, "phone": "0671234567", "found": true, "name": "Петренко Іван", "balance": 429.85 }`;
const CALC_EXAMPLE = `{
  "ok": true,
  "bonus_enabled": true,
  "customer": { "found": true, "name": "Петренко Іван", "balance": 429.85 },
  "items": [ { "id": 128, "sku": "4820000000017", "name": "Кава мелена 250 г", "qty": 2, "price": 170.10, "sum": 340.20 } ],
  "total": 340.20,
  "bonus": { "balance": 429.85, "max_spend": 340.20, "spend": 100, "earn": 17.01 },
  "due": 240.20
}`;
const ORDER_EXAMPLE = `{
  "ok": true,
  "created": true,
  "order": {
    "id": 57, "external_id": "100245", "status": "new",
    "items": [ { "id": 128, "name": "Кава мелена 250 г", "qty": 2, "price": 170.10, "sum": 340.20 } ],
    "total": 340.20, "discount": 0, "due": 240.20,
    "bonus": { "spent": 100, "refunded": false, "earned": 0, "expected": 17.01 },
    "delivery": { "ttn": null, "status": null, "eta": null },
    "payment": { "name": "Оплата при отриманні", "status": "" }
  }
}`;
const ERROR_EXAMPLE = `{
  "ok": false,
  "error": { "code": "bad_request", "message": "limit — від 1 до 500.", "field": "limit" }
}`;

const FIELDS = [
  ["id", "число", "Номер товару в EBox — не змінюється, за ним зручно зберігати зв'язок на сайті"],
  ["sku", "рядок", "Артикул / штрихкод"],
  ["code", "рядок або null", "Свій код товару (якщо вказано в картці)"],
  ["name, description", "рядок", "Назва й опис"],
  ["unit, unit_name", "рядок", "Одиниця: pcs / kg / g / l … і її назва («шт», «кг»)"],
  ["category", "об'єкт або null", "Основна категорія: id, назва й повний шлях («Кава й чай / Мелена»)"],
  ["categories", "масив", "Усі категорії товару: основна першою, далі додаткові. Фільтр category_id знаходить товар у кожній із них"],
  ["price", "число, ₴", "Ціна продажу зараз — з акцією, якщо вона діє"],
  ["old_price", "число або null", "Ціна до акції (перекреслена на сайті); null — акції немає"],
  ["promo", "об'єкт або null", "Акція: ціна, знижка у %, дати з / до (null — без обмеження)"],
  ["base_price", "об'єкт", "Ціна з картки у своїй валюті (₴ або $) — price уже в гривнях за курсом магазину"],
  ["market_price", "число або null", "Додаткова ціна для майданчиків, ₴ (якщо задана)"],
  ["quantity", "число", "Можна продати: залишок складів магазину мінус відкладене замовленнями; виріб — скільки можна зробити"],
  ["reserved", "число", "Відкладено замовленнями з Prom / Rozetka"],
  ["in_stock", "так / ні", "Чи є в наявності (quantity > 0)"],
  ["warehouses", "масив", "Залишок на кожному складі магазину: id, назва, кількість"],
  ["photos", "масив", "Повні адреси фото, перше — головне. Варіант без своїх фото отримує фото варіанта з тими самими значеннями властивостей, що впливають на фото"],
  ["params", "масив", "Характеристики: name — назва, value — значення, group — підрозділ («Розміри в упаковці»; лише якщо заданий)"],
  ["variant", "об'єкт або null", "Варіант моделі (колір, розмір…); null — звичайний товар. Кожен варіант — окремий товар зі своїм id, артикулом і залишком. group_id і name — модель; options — її властивості: values, а також photos і price — чи залежать від властивості фото й ціна; values — значення цього товару. Варіанти однієї моделі мають той самий group_id"],
  ["uktzed, excise", "рядок, так / ні", "Код УКТЗЕД і чи підакцизний товар"],
  ["is_recipe", "так / ні", "Виріб за техкартою (кава, піца…): залишку немає — рахується з інгредієнтів"],
  ["created_at", "дата ISO 8601", "Коли товар додано в EBox"],
];
const ERRORS = [
  ["400", "bad_request", "Невірний параметр — у полі field його назва"],
  ["401", "unauthorized", "Немає ключа, ключ невірний або видалений"],
  ["402", "payment_required", "Підписку магазину не сплачено"],
  ["404", "not_found", "Немає такого товару, замовлення чи методу"],
  ["400", "bonus_not_enough", "У покупця менше бонусів, ніж bonus_spend"],
  ["400", "bonus_above_total", "Бонусами — більше за суму замовлення"],
  ["400", "bonus_disabled", "Бонусна програма мережі вимкнена"],
  ["409", "conflict", "Замовлення вже в роботі — скасувати його може лише магазин"],
  ["429", "rate_limited", "Понад 300 запитів на хвилину — зачекайте (заголовок Retry-After, секунди)"],
  ["500", "server_error", "Збій на сервері — повторіть запит трохи згодом"],
];
const ENDPOINTS = (b) => [
  { id: "products", path: "/products", title: "Список товарів", text: "Товари магазину сторінками, у порядку id. Усі поля товару — як у «Поля товару» нижче.",
    params: [["page", "Сторінка, з 1 (за замовчуванням 1)"], ["limit", "Товарів на сторінці: 1–500 (за замовчуванням 100)"],
      ["q", "Пошук: назва, артикул, код"], ["category_id", "Категорія разом з її підкатегоріями"], ["sku", "Точний артикул / штрихкод"],
      ["code", "Точний свій код товару"], ["ids", "До 500 id через кому: 128,129,130"], ["in_stock", "1 — лише ті, що є в наявності"]],
    example: `curl "${b}/products?page=1&limit=100" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`, response: LIST_EXAMPLE },
  { id: "product", path: "/products/{id}", alt: "/products/sku/{артикул}", title: "Один товар", text: "Товар за id або за артикулом (штрихкодом). Немає — 404.",
    example: `curl "${b}/products/sku/4820000000017" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`, response: PRODUCT_EXAMPLE },
  { id: "stock", path: "/stock", title: "Залишки й ціни", text: "Коротко й швидко — до 5000 товарів за запит: id, артикул, код, кількість, наявність, ціна й ціна до акції. Для частої синхронізації сайту.",
    params: [["page", "Сторінка, з 1"], ["limit", "1–5000 (за замовчуванням 1000)"], ["ids, sku, code, category_id, q, in_stock", "Ті самі фільтри, що в /products"]],
    example: `curl "${b}/stock?limit=5000" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`, response: STOCK_EXAMPLE },
  { id: "categories", path: "/categories", title: "Категорії", text: "Дерево категорій одним списком: батько, потім його підкатегорії. Поля: id, name, parent_id (null — верхній рівень), path, depth, products — товарів у самій категорії.",
    example: `curl "${b}/categories" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"` },
  { id: "changes", path: "/changes", title: "Миттєве оновлення сайту",
    text: "«Довгий» запит: тримайте його відкритим — EBox відповідає одразу, щойно в магазині щось змінилось (товар, ціна, залишок, категорія, продаж, замовлення), інакше через wait секунд. Змінилась version — перечитайте /products і /categories. Перший запит — без since.",
    params: [["since", "version з попередньої відповіді"], ["wait", "Скільки чекати зміну, с: 0–30 (за замовчуванням 25)"]],
    example: `curl "${b}/changes?since=lx3k9a.17&wait=25" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`,
    response: `{ "ok": true, "version": "lx3k9a.18", "changed": true }` },
  { id: "store", path: "/store", title: "Магазин", text: "Назва й адреса магазину ключа, курс долара магазину, склади й ліміти API.",
    example: `curl "${b}/store" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"` },
  // --- доставка (Нова пошта магазину) ---
  { id: "delivery", path: "/delivery", title: "Доставка й оплата", group: "Доставка",
    text: "Чи підключено Нову пошту до магазину в EBox і її умови: payer — хто платить за доставку (Recipient — покупець, Sender — магазин), cod — накладений платіж (none — лише передоплата, money — грошовий переказ, control — контроль оплати). pickup — адреса магазину для самовивозу. Показуйте покупцю лише доступні способи оплати.",
    example: `curl "${b}/delivery" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`,
    response: `{ "ok": true, "novaposhta": { "connected": true, "payer": "Recipient", "cod": "money" }, "pickup": { "address": "Київ, вул. Хрещатик, 1" } }` },
  { id: "np-cities", path: "/delivery/np/cities", alt: "/delivery/np/warehouses", title: "Міста й відділення Нової пошти",
    text: "Пошук через ключ Нової пошти магазину — сайту свій ключ не потрібен. Місто: ref, name, area. Відділення / поштомат: ref, name, number, postomat. ref міста й відділення передавайте в замовлення (delivery.city_ref, delivery.warehouse_ref) — EBox створить ТТН саме туди.",
    params: [["q", "Пошук: назва міста (від 2 літер) / номер чи адреса відділення"], ["city_ref", "Лише /warehouses: ref міста з /delivery/np/cities"]],
    example: `curl "${b}/delivery/np/cities?q=Київ" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"` },
  // --- бонуси й замовлення власного сайту ---
  { id: "bonus-program", path: "/bonus/program", title: "Бонусна програма", group: "Бонуси покупців",
    text: "Правила бонусної програми мережі: enabled, mode (percent — % від суми, fixed — сума за замовлення), value, min_total, max_per_order (0 — без стелі), rate (1 бонус = 1 ₴).",
    example: `curl "${b}/bonus/program" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"` },
  { id: "bonus-balance", path: "/bonus/balance", alt: "/bonus/history", title: "Баланс і історія бонусів покупця",
    text: "Рахунок клієнта — за телефоном, той самий, що в касі. Показуйте його лише покупцю, який увійшов на сайт зі своїм номером.",
    params: [["phone", "Телефон: 0671234567 або +380671234567"], ["limit", "Лише /bonus/history: записів, до 200 (за замовчуванням 50)"]],
    example: `curl "${b}/bonus/balance?phone=0671234567" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"`, response: BALANCE_EXAMPLE },
  { id: "bonus-calc", method: "POST", path: "/bonus/calc", title: "Розрахунок кошика з бонусами",
    text: "Ціни EBox (з акціями), сума, скільки бонусів є, скільки можна списати, скільки спишеться й скільки нарахується — за тими самими правилами, що в касі. Нічого не змінює.",
    params: [["items", "Масив {id, qty} — id товару EBox і кількість"], ["phone", "Телефон покупця (для балансу й списання)"], ["bonus_spend", "Скільки бонусів списати (не більше за баланс і суму)"]],
    example: `curl -X POST "${b}/bonus/calc" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ" -H "Content-Type: application/json" \\\n  -d '{"items":[{"id":128,"qty":2}],"phone":"0671234567","bonus_spend":100}'`, response: CALC_EXAMPLE },
  { id: "orders-create", method: "POST", path: "/orders", title: "Нове замовлення з сайту", group: "Замовлення сайту",
    text: "Замовлення з'являється в «Замовленнях» як «Сайт №…»: товар відкладено в магазині ключа, бонуси (bonus_spend) списано одразу. Обробка — як замовлень Prom: прийняти, ТТН, відправити, виконати. Після «Виконано» бонуси нараховуються клієнту; скасували — списані повертаються. Той самий external_id вдруге не створює дубль.",
    params: [["external_id", "Номер замовлення на сайті (до 40 знаків), обов'язково"], ["customer", "{name, phone, email?} — ім'я й телефон обов'язкові"],
      ["items", "Масив {id, qty}; ціни бере EBox"], ["bonus_spend", "Скільки бонусів списати"], ["discount", "Знижка сайту в ₴ (промокод) — зменшує суму до сплати"],
      ["delivery", "{name, provider: \"nova_poshta\", type: warehouse | courier | pickup, city, city_ref, warehouse, warehouse_ref, address}"],
      ["payment", "{name, status: \"paid\" | \"pending\"} — оплачене не отримає накладений платіж"], ["comment", "Коментар покупця"]],
    example: `curl -X POST "${b}/orders" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ" -H "Content-Type: application/json" \\\n  -d '{"external_id":"100245","customer":{"name":"Петренко Іван","phone":"0671234567"},\n       "items":[{"id":128,"qty":2}],"bonus_spend":100,\n       "delivery":{"provider":"nova_poshta","type":"warehouse","city":"Київ","warehouse":"Відділення №5"},\n       "payment":{"name":"Оплата при отриманні"}}'`, response: ORDER_EXAMPLE },
  { id: "orders-get", path: "/orders/{id}", alt: "/orders?external_id={номер}", title: "Стан замовлення",
    text: "status: new → accepted → shipped → done (або canceled); ТТН і стан посилки; delivery.received_on — день, коли покупець отримав товар, delivery.return_until — останній день для повернення (14 днів від отримання); бонуси: spent — списано, earned — нараховано, expected — нарахується після виконання.",
    example: `curl "${b}/orders?external_id=100245" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ"` },
  { id: "orders-paid", method: "POST", path: "/orders/{id}/paid", title: "Оплачено на сайті",
    text: "Покупець оплатив карткою після створення замовлення — EBox позначає оплату й не створює накладений платіж у ТТН.",
    params: [["amount", "Сума оплати, ₴ (необов'язково)"], ["transaction_id", "Номер транзакції (необов'язково)"]],
    example: `curl -X POST "${b}/orders/57/paid" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ" -H "Content-Type: application/json" -d '{"transaction_id":"2304567"}'` },
  { id: "orders-cancel", method: "POST", path: "/orders/{id}/cancel", title: "Скасування покупцем",
    text: "Лише нове замовлення (ще не прийняте) — інакше 409. Резерв знімається, списані бонуси повертаються.",
    params: [["reason", "Причина (необов'язково)"]],
    example: `curl -X POST "${b}/orders/57/cancel" \\\n  -H "Authorization: Bearer ВАШ_КЛЮЧ" -H "Content-Type: application/json" -d '{"reason":"передумав"}'` },
];
const JS_EXAMPLE = (b) => `// Node.js 18+ — на сервері сайту (ключ — у змінній оточення, не в коді сторінки)
const EBOX = "${b}";
const KEY = process.env.EBOX_API_KEY;

async function ebox(path) {
  const r = await fetch(EBOX + path, { headers: { Authorization: "Bearer " + KEY } });
  const d = await r.json();
  if (!d.ok) throw new Error(d.error.code + ": " + d.error.message);
  return d;
}

// увесь каталог — сторінками по 500
async function allProducts() {
  const out = [];
  for (let page = 1; ; page++) {
    const d = await ebox("/products?limit=500&page=" + page);
    out.push(...d.items);
    if (page >= d.pages) return out;
  }
}`;
const PHP_EXAMPLE = (b) => `<?php
// PHP 7.4+ (WordPress / WooCommerce, OpenCart тощо)
function ebox($path) {
    $ch = curl_init("${b}" . $path);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => ["Authorization: Bearer " . getenv("EBOX_API_KEY")],
        CURLOPT_TIMEOUT => 30,
    ]);
    $d = json_decode(curl_exec($ch), true);
    curl_close($ch);
    if (empty($d["ok"])) throw new Exception($d["error"]["message"] ?? "EBox API");
    return $d;
}

// залишки й ціни всіх товарів
$stock = ebox("/stock?limit=5000")["items"];
foreach ($stock as $p) {
    // оновіть товар на сайті за артикулом $p["sku"]: ціна $p["price"], кількість $p["quantity"]
}`;

function Docs({ base }) {
  const [lang, setLang] = useState("js");
  return (
    <div className="api-doc">
      <section className="api-doc__intro">
        <h3 className="api-doc__h">Як це працює</h3>
        <p>API віддає товари цього магазину для вашого інтернет-магазину, 1С, телеграм-бота чи будь-якої іншої програми. Ваш сайт надсилає запит із ключем — EBox відповідає даними у форматі JSON. Для свого інтернет-магазину є й бонуси покупців та замовлення: вони приходять у «Замовлення» як «Сайт №…».</p>
        <ol className="api-steps">
          <li><span className="api-steps__n">1</span><span><b>Створіть ключ</b> у вкладці «Ключі» й збережіть його в налаштуваннях сайту.</span></li>
          <li><span className="api-steps__n">2</span><span><b>Раз на добу</b> (вночі) забирайте каталог: <code>/products</code> — назви, описи, фото, характеристики, категорії.</span></li>
          <li><span className="api-steps__n">3</span><span><b>Кожні 5–15 хвилин</b> оновлюйте залишки й ціни: <code>/stock</code> — швидко, до 5000 товарів одним запитом.</span></li>
          <li><span className="api-steps__n">4</span><span><b>Замовлення й бонуси</b>: кошик — <code>/bonus/calc</code>, оформлення — <code>POST /orders</code>, стан — <code>/orders/{"{id}"}</code> щохвилини.</span></li>
        </ol>
      </section>

      <section className="api-doc__intro">
        <h3 className="api-doc__h">Адреса й ключ</h3>
        <dl className="api-kv">
          <dt>Адреса API</dt><dd><Code text={base} label="Адреса API" /></dd>
          <dt>Ключ</dt><dd>У кожному запиті — заголовок <code>Authorization: Bearer ВАШ_КЛЮЧ</code> (або <code>X-Api-Key: ВАШ_КЛЮЧ</code>).</dd>
          <dt>Формат</dt><dd>GET — читання, POST — бонуси й замовлення (тіло JSON, <code>Content-Type: application/json</code>). Відповіді — JSON у UTF-8. Успіх — <code>"ok": true</code>, помилка — <code>"ok": false</code> і <code>error</code>.</dd>
          <dt>Ціни</dt><dd>У гривнях (₴) за курсом магазину, з акцією, якщо вона діє. Кількість — з урахуванням відкладеного замовленнями.</dd>
          <dt>Ліміт</dt><dd>300 запитів на хвилину на один ключ.</dd>
        </dl>
      </section>

      <h3 className="api-doc__h">Методи</h3>
      {ENDPOINTS(base).map((e) => (
        <section key={e.id} className="api-ep" id={`api-${e.id}`}>
          {e.group && <h3 className="api-doc__h">{e.group}</h3>}
          <div className="api-ep__head">
            <span className="api-ep__method">{e.method || "GET"}</span>
            <code className="api-ep__path">{e.path}</code>
            {e.alt && <><span className="fg-muted">або</span><code className="api-ep__path">{e.alt}</code></>}
          </div>
          <h4 className="api-ep__title">{e.title}</h4>
          <p className="api-ep__text">{e.text}</p>
          {e.params && (
            <DataTable flat label={`Параметри ${e.path}`} rows={e.params} rowKey={(r) => r[0]} columns={[
              { key: "p", head: "Параметр", w: "minmax(0, 14rem)", render: (r) => <code>{r[0]}</code> },
              { key: "d", head: "Що означає", w: "minmax(0, 1fr)", render: (r) => r[1] },
            ]} />
          )}
          <Code text={e.example} label={`Приклад ${e.path}`} lang="curl" />
          {e.response && (
            <details className="api-ep__resp">
              <summary><span className="ms">data_object</span>Приклад відповіді<span className="ms">expand_more</span></summary>
              <Code text={e.response} label="Приклад відповіді" lang="json" />
            </details>
          )}
        </section>
      ))}

      <h3 className="api-doc__h">Поля товару</h3>
      <DataTable flat label="Поля товару" rows={FIELDS} rowKey={(r) => r[0]} columns={[
        { key: "f", head: "Поле", w: "minmax(0, 11rem)", render: (r) => <code>{r[0]}</code> },
        { key: "t", head: "Тип", w: "minmax(0, 9rem)", render: (r) => r[1] },
        { key: "d", head: "Що означає", w: "minmax(0, 1fr)", render: (r) => r[2] },
      ]} />

      <h3 className="api-doc__h">Помилки</h3>
      <DataTable flat label="Помилки API" rows={ERRORS} rowKey={(r) => r[1]} columns={[
        { key: "s", head: "HTTP", w: "5rem", render: (r) => <b className="nums">{r[0]}</b> },
        { key: "c", head: "code", w: "minmax(0, 11rem)", render: (r) => <code>{r[1]}</code> },
        { key: "d", head: "Коли", w: "minmax(0, 1fr)", render: (r) => r[2] },
      ]} />
      <Code text={ERROR_EXAMPLE} label="Приклад помилки" lang="json" />

      <h3 className="api-doc__h">Приклади коду</h3>
      <Segmented name="api-lang" value={lang} onChange={setLang} ariaLabel="Мова прикладу"
        options={[{ value: "js", label: "JavaScript" }, { value: "php", label: "PHP" }]} />
      <Code text={lang === "js" ? JS_EXAMPLE(base) : PHP_EXAMPLE(base)} label="Приклад коду" lang={lang === "js" ? "javascript" : "php"} />
      <p className="api-tab__note"><span className="ms">tips_and_updates</span>Зберігайте на сайті id товару з EBox — за ним найпростіше оновлювати ціни й залишки. Фото завантажуйте до себе раз (адреса змінюється, коли фото замінюють) — не вантажте їх з EBox на кожну сторінку.</p>
    </div>
  );
}
