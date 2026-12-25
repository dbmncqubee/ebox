# EBox — пам’ятка для Claude

Каса (ПРРО) + облік товару для магазинів, складів і мереж в Україні. Сайт https://ebox.org.ua і програма для Windows.
Власник пише російською — відповідати російською; інтерфейс, коментарі в коді й коміти — українською.

**Суть продукту — облік товару + продаж.** НЕ робимо: подання форм у ДПС (1-ПРРО, 5-ПРРО, 20-ОПП), звіти для
бухгалтера (книга доходів, декларації, ліміт ФОП, вивантаження в M.E.Doc / BAS), «Фінанси», «Зарплату», банк.
Ціль — бути явно кращими за Checkbox, 1С/BAS, TorgSoft (швидкість, нуль налаштувань, переїзд з них).

## Де що лежить

| Що | Де |
|---|---|
| Інтерфейс (React 19 + Vite, HashRouter, Tailwind v4, shadcn/radix) | `src/` — вхід `main.jsx` → `boot.jsx` → `App.jsx` (усі маршрути) |
| Сторінки | `src/pages/` — каса `sale-page`, товари `store-page`, облік `stock-page` / `stock-doc-page`, чеки `receipts-page`, налаштування мережі `settings-page`, `people-page`, `points-page`, покупці, постачальники, журнал, архів, головна `landing-page`, оферта `legal-page` |
| Базові елементи | `src/components/ui/` (button, input, dialog, table, select, switch…), `segmented.jsx`, `list-box.jsx` (рядки налаштувань), `page.jsx`, `pill.jsx`, `nav-item.js`, `table-frame.js` |
| Частини екранів | `components/store/` (каса, кошик, чек, повернення, термінал), `components/products/`, `components/networks/` (налаштування мережі, ролі, каси), `components/account/` (вікно акаунта: КЕП, принтери, термінали), `components/app/` (ліва панель, меню) |
| Логіка й дані | `src/lib/` — `sync.js` (черга й синхронізація), `device-storage.js` (IndexedDB), `rules.js` (права), `networks.js`, `products.js`, `stock-*.js`, `cash.js`, `shifts.js`, `discounts*.js`, `bonus*.js`, `receipt-*.js` (друк чека), `legal-docs.js` (оферта й політика) |
| Фіскалізація ДПС | `src/lib/fiscal/` (XML чеків і Z-звітів, `xml.js`, `docs.js`), `src/lib/dps-core.js`, `src/lib/prro.js`; сервер — `server/fiscal/`, `server/cash.js`, `server/dps-command.js`, `server/fops.js` (каси й касири з ДПС) |
| Ключ КЕП | лише на сервері: `server/kep.js` (AES-256-GCM, `KEP_SECRET`), підпис — `server/fiscal/signer*.js`. Ключ назад на пристрій НЕ віддається |
| Сервер (Node, без фреймворку) | `server.js` → `server/api.js` (усі маршрути); `auth.js` (вхід), `sync.js` (records/stock), `access.js` (хто що бачить і змінює), `members.js`, `photos.js`, `ereceipt.js`, `db.js` (таблиці створюються самі) |
| Програма для Windows (Electron) | `electron/main.cjs` (оновлення інтерфейсу з `/desktop/web.json`), `preload.cjs`, `setup.html` (установник), `terminal.cjs`; збірка — `build/`, `scripts/patch-portable.cjs`, `make-uninstaller.cjs`, `upload-desktop.cjs` |
| Перевірки | `scripts/*selftest*.mjs`, усі разом — `scripts/release-check.mjs` |
| Документи | `DESIGN.md` (дизайн; довгий, з історією — актуальні правила див. нижче), `SPACING.md` (відступи по екранах), `SYNC.md` (сервер і синхронізація), `PRRO-DPS.md` (протокол ДПС), `PRODUCT.md` (продукт для дизайну) |

## Команди

- Перевірка перед викладкою: `node scripts/release-check.mjs --quick` (14 перевірок, ~35 с). Фіскальні: `node scripts/fiscal-selftest.mjs`, схема — `scripts/fiscal-schema.mjs`.
- Локально: `npm run dev` (Vite), API — `scripts/dev-api-local.mjs`; превʼю — `.claude/launch.json` (не комітити).
- Викладка сайту й сервера («выкладывай»): `node scripts/deploy.mjs` (збирає й підписує інтерфейс тут, `railway up`, чекає й звіряє підпис на сайті), потім `git push origin master`. Голий `railway up` без свіжого підписаного `dist/` Railway не збере (`railpack.json` → `scripts/railway-build-check.cjs`).
- Програма для Windows — **лише коли змінено `electron/`, `build/` чи збірку**: версія в `package.json` (рядок 4) і `package-lock.json` (рядки 3 і 9) → `npm run dist:win` → `git checkout -- build/splash.bmp` → `node scripts/upload-desktop.cjs`. Зміни сайту програма отримує сама.
- **Підпис оновлень** (з 0.1.49): програма ставить установник і інтерфейс лише підписані Ed25519 (`electron/update-sign.cjs` — відкритий ключ). Секретний ключ — `~/.ebox/desktop-sign-key.pem` на комп’ютері власника, НЕ в репозиторії й НЕ на сервері; без нього випустити оновлення неможливо (загубили — програми доведеться перевстановлювати вручну).
- Коміт: `git -c user.name=EBox -c user.email=ebox@localhost commit`, повідомлення українською з цитатою власника, у кінці рядок `Co-Authored-By`.
- Не два збирання одночасно. База продакшну — лише через `railway ssh`. Переносити сервер — тільки з явної згоди.

## Не комітити

`.claude/launch.json`, `build/splash.bmp` (змінюються локально), `.claude/test-account.json`, `.claude/desktop-upload-token`, `.claude/settings.local.json`, `resume/`.

## Правила, які не можна порушувати

- **Сесії не закінчуються**: жодних тайм-аутів і автоматичного виходу — виходить лише сама людина. Єдиний виняток (власник 2026-12-08: «Да, автоматически»): зміна пароля або його відновлення за посиланням з пошти — усі ІНШІ пристрої виходять самі (і стають «невідомими» — там знову потрібен код з пошти), той, де змінили пароль, лишається. Зміна пошти нікого не виводить.
- Без інтернету в магазині EBox не працює; «офлайн» — лише офлайн-режим ДПС (коли не відповідає сервер ДПС).
- Робочий час працівників — за годинами магазину, якщо в людини немає своїх для цього магазину; спільного графіка немає.
- Палітру (`--gs-*` у `src/index.css`) змінює лише власник. Зараз сірі «Індиго» (світла #fafafa + білі картки, темна #09090b + #131316) з акцентом «Бриз» (2026-12-06) — легкий перехід блакитний → синій: #3a8dff → #2457e6 / темна #5aa9ff → #3b6cff (`--gs-accent-grad`); значок — «вихованець» (власник 2026-12-09: «оставь обязательно этого чувачка, будет как питомец программы»; варіант A «як у відео»): квадрат #4cc3ff → #2b63f0, два білі ока з темними зіницями (#0b1a3a) і біла усмішка, той самий усюди (сайт, favicon, листи, програма, трей, установник) — `app-logo.jsx`, `public/favicon.svg`, `electron/*.html`, `scripts/make-icon.cjs` (ico/png і `mail-icon.png`), `make-splash.cjs`.
- Тестові паролі й токени не повторювати в чаті; дані «ФОРСАЖ» — приватні.

## Дизайн — актуальні правила (перекривають старе в DESIGN.md)

1. **Одна висота — 40px** для всіх полів, кнопок, селектів, сегментів, степерів (`h-10`, кнопки-значки `size-10`). Жодних h-9/h-11/h-12. Перевіряти вимірюванням у браузері, не лише класами.
2. **Кнопки без тла в спокої** — тло лише при наведенні. З тлом лише акцентна (`default`: «Додати товар», «Зберегти») і вибраний пункт (вкладка лівої панелі, вибрана «пігулка», вибраний стіл каси). Поля й сегменти — не кнопки, тло мають.
3. **Рамки лише суцільні** (без напівпрозорих), **відступ 12px** від краю картки/вікна з усіх боків.
4. **Рядки без ліній — варіант C** (власник 2026-12-10): у таблицях, списках-зведеннях, кошику, панелях ліній між рядками немає; лише сіра лінія під шапкою таблиці. **Відступ між рядками = відступ від краю** («отступы между елементами должны быть такие самые как от краев»): на сторінці й у вікні — 12px, у випадному списку й у блоці-картці (ListBox) — 8px від краю і 8px між пунктами. Тло наведення / вибраного — заокруглене 12px (`rounded-md`). Таблиця: прозора рамка клітинок 6px згори й знизу (`ui/table.jsx`, не border-spacing — висоту міряє віртуальна прокрутка). Усі стовпці по центру; ліворуч лише «Товар» у «Товарах» і в «Касі».
5. **Налаштування й сторінки — «зведення → підсторінка», поля «A1 Ширше»** (власник 2026-12-09: «не нравится что оно в ряд идет текст и поле», «сперва текст с левой стороны а низу поле»; вибрав A1):
   - у спокої — **зведення**: рядки через тонку лінію «значок · назва · стан · ›»; простий перемикач (увімк./вимк.) — прямо в рядку зведення праворуч;
   - рядок відкриває **підсторінку** зі своєю адресою (у вікні акаунта — підсторінку у вікні), НЕ вікно; угорі — **шлях**, кожен крок натискається: «Магазини й склади › Магазин на Соборній › Каса» (`src/components/breadcrumbs.jsx`);
   - на підсторінці **назва завжди над полем** (зверху ліворуч), пояснення під полем; поля **однією колонкою на всю ширину** (варіант B, з 2026-12-09; на дві половини — ніколи), між рядами полів 24px; **кнопки під полями — праворуч** («Зберегти», «Додати»; власник 2026-12-09: «кнопки … всегда справа»); що відкриває перемикач — рівно під ним, без зсуву вправо. Текст і поле в одному рядку — ніколи;
   - додати щось до списку (ліцензію, ключ) — кнопка «Додати …» вгорі праворуч відкриває **вікно** з полями, на сторінці — одразу весь список рядками;
   - пояснення — коротко, лише головне;
   - рідкісне (винести, видалити) — у «⋯» біля назви сторінки.
6. **Порядок зміни дизайну** (власник 2026-12-06: «предложил мне несколько вариантов дизайнов по скриншотам я выбрал потом тестим их локально только потом внедряем»):
   1) 2–3 різні варіанти + «як зараз» — знімками, кожен і для ПК (1280×800), і для телефона (375×812), усе разом;
   2) власник вибирає;
   3) вибраний — у коді локально (localhost), власник перевіряє сам;
   4) лише після його «так» — викладка на ebox.org.ua. Один непогоджений дизайн одразу на сайт — ніколи.
7. Після зміни інтерфейсу — перевірка агентом `design-reviewer` (`.claude/agents/design-reviewer.md`).

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
