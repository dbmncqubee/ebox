// Генератор файлів дизайн-системи EBox (Claude Design) з коду програми: src/index.css, src/components, DESIGN.md.
// Дизайн 2026-11-19 (DESIGN.md, розділ 0; макети https://claude.ai/artifact/DuGm8WPUcKdzAvpqcZMrJS).
const fs = require('fs')
const path = require('path')
const OUT = path.join(__dirname, 'project')
// компоненти генеруються наново щоразу: прибрані картки зникають і з диска
fs.rmSync(path.join(OUT, 'components'), { recursive: true, force: true })
const write = (p, text) => {
  const f = path.join(OUT, p)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}

/* ---------------- tokens.json ---------------- */
const c = (name, light, dark, usage) => ({ name, value: dark ? { light, dark } : light, usage })
const tokens = {
  name: 'EBox',
  version: 2,
  meta: { source: 'code', repo: 'C:\\EBox (local)', paths: { tokens: ['src/index.css'], docs: ['DESIGN.md'] }, synced: '2026-11-19', design: '2026-11-19' },
  color: {
    themes: [{ id: 'light', name: 'Світла' }, { id: 'dark', name: 'Темна' }],
    tokens: [
      c('background', 'oklch(1 0 0)', 'oklch(0.145 0 0)', 'Тло сторінки й вікна. На ньому — блоки, плитки, картки (surface).'),
      c('foreground', 'oklch(0.145 0 0)', 'oklch(0.985 0 0)', 'Основний текст на background, surface, raised.'),
      c('surface', 'oklch(0.96 0 0)', 'oklch(0.205 0 0)', 'Блок сторінки (Block, ListBox, таблиця), плитка товару в касі, картка-перехід у налаштуваннях і панелі оболонки (ліва панель, смуга планшета, верхня смуга й вкладки телефона, кошик). Клас .surface у коді бере тон сам за глибиною.'),
      c('raised', 'oklch(0.922 0 0)', 'oklch(0.269 0 0)', 'Блок у блоці; картка «де я» (70%); квадрат товару (дві літери) і квадрат місця в списку; тло кнопок і полів усередині surface; наведення на пункт навігації (60%).'),
      c('control', '{surface}', '{surface}', 'Тло кнопки, поля, «пігулки», сегментів, квадрата значка — завжди на тон світліше за те, на чому лежить: на background = surface, у surface = raised, у raised = surface (у коді --control міняється сам).'),
      c('muted-foreground', 'oklch(0.5 0 0)', 'oklch(0.708 0 0)', 'Другорядний текст, підписи, назва групи «Мережа «…»», значки в спокої, невибрані вкладки телефона. Контраст ≥4.5:1 на background, surface і raised в обох темах (WCAG 2.2).'),
      c('primary', 'oklch(0.648 0.2 131.684)', 'oklch(0.648 0.2 131.684)', 'Зелений EBox #65A30D: увімкнений перемикач і галочка, фокус ring, зелений значок у рядку. ВИБРАНЕ й зелена кнопка — action (темніший, для контрасту білого тексту).'),
      c('action', 'oklch(0.54 0.18 131.684)', 'oklch(0.54 0.18 131.684)', 'ЗАЛИВКА всього вибраного (дизайн 2026-11-19): пункт лівої панелі, пункт смуги планшета, вкладка телефона, пункт налаштувань, місце в списку «де я» (разом із шестернею — одна смуга), відкрита сторінка налаштувань на шестерні; квадрат поточного місця; лічильник «у кошику» на плитці; ТЛО зеленої кнопки (головна дія). Білий текст і значок на ньому 4,75:1 (WCAG AA).'),
      c('primary-foreground', 'oklch(1 0 0)', 'oklch(1 0 0)', 'Текст і значки на action / primary (білий).'),
      c('destructive', 'oklch(0.577 0.245 27.325)', 'oklch(0.704 0.191 22.216)', 'Видалити / звільнити / помилка / прострочено. Текст кнопки danger, рамка Alert, лічильник CountBadge, крапка «потребує уваги» біля пункту налаштувань.'),
      c('warning', '#d97706', '#fbbf24', 'Увага без помилки: «Закінчується», «строк скоро», мінімальний залишок. Текст і значок, не тло.'),
      c('success', '#059669', '#34d399', 'Стан «добре» в тексті (знижка застосована, подано). Не дія — для дії action.'),
      c('border', 'oklch(0.922 0 0)', 'oklch(0.269 0 0)', 'Лінії між рядками списку й таблиці, лінія над вкладками телефона, роздільник у лівій панелі, обведення поля «Пошук» у панелі, рамка вікна й спливного списку 1px.'),
      c('accent', 'oklch(0.94 0 0)', 'oklch(0.269 0 0)', 'Наведення й вибраний рядок у списку / таблиці / меню (60% прозорості при наведенні). Не для навігації — там action.'),
      c('ring', '{primary}', '{primary}', 'Обведення фокуса з клавіатури (2px).'),
      c('edge', 'rgba(255,255,255,0)', 'rgba(255,255,255,0.06)', 'Тонка світла РАМКА 1px довкола блоків surface — лише в темній темі (у світлій прозора).'),
      c('overlay', 'rgba(0,0,0,0.5)', 'rgba(0,0,0,0.5)', 'Завіса під вікном і шторкою (+ розмиття 8px).'),
      c('ambient', 'rgba(101,163,13,0.14)', 'rgba(101,163,13,0.24)', 'М’яке розмите світло позаду всього (радіальні плями зелені зліва вгорі й справа внизу). Не тло блоків.'),
      c('brand-mark', '#7ab72b', '#7ab72b', 'Колір значка EBox (квадрат 32 з білою «E»). Лише в лого, не в інтерфейсі.'),
    ],
  },
  type: {
    fonts: [],
    families: {
      sans: '"Inter", "Inter Variable", "Segoe UI Variable Text", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      display: '"Inter", "Inter Variable", "Segoe UI Variable Display", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
      mono: 'ui-monospace, "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace',
      icons: '"Material Symbols Rounded"',
    },
    groups: [
      {
        name: 'Великі числа й назви',
        family: 'display',
        styles: [
          { name: 'text-total', fontSize: '28px', lineHeight: 1, fontWeight: 800, letterSpacing: '-0.03em', sample: '729,00 ₴', usage: 'Підсумкова сума: «Разом», «До сплати», «Решта», «До повернення»; назва сторінки-повідомлення. tabular-nums.' },
          { name: 'text-page-title', fontSize: '24px', lineHeight: '30px', fontWeight: 700, sample: 'Налаштування магазину «Садова»', usage: 'Назва сторінки налаштувань (на телефоні 20px). Єдина сторінка з назвою вгорі.' },
          { name: 'text-2xl', fontSize: '24px', lineHeight: '32px', fontWeight: 600, sample: '5,50 $', usage: 'Показник у плитці (StatTile), ціна в картці товару.' },
          { name: 'text-section', fontSize: '22px', lineHeight: '28px', fontWeight: 600, letterSpacing: '-0.015em', sample: 'Сьогодні', usage: 'Назва розділу сторінки («Почнімо», «Сьогодні»).' },
        ],
      },
      {
        name: 'Назви',
        family: 'sans',
        styles: [
          { name: 'text-xl', fontSize: '20px', lineHeight: '26px', fontWeight: 600, letterSpacing: '-0.025em', sample: 'Каси й термінали', usage: 'Назва вікна, підтвердження, правої панелі, шторки «Де ви працюєте», пункту налаштувань праворуч.' },
          { name: 'text-lg', fontSize: '18px', lineHeight: '28px', fontWeight: 600, sample: '363,00 ₴', usage: 'Проміжна сума.' },
          { name: 'text-action', fontSize: '17px', lineHeight: '24px', fontWeight: 600, sample: 'Оплатити 729,00 ₴', usage: 'Текст головної дії каси (кнопка xl 56px).' },
          { name: 'text-base', fontSize: '16px', lineHeight: '24px', fontWeight: 700, sample: 'Садова', usage: 'Назва поточного місця у верхній смузі телефона.' },
          { name: 'text-nav', fontSize: '15px', lineHeight: '22px', fontWeight: 500, sample: 'Товари', usage: 'Пункт навігації й налаштувань (500), назва місця в картці «де я» й у списку (600), назва й ціна плитки товару (600 / 700), текст кнопки й поля.' },
        ],
      },
      {
        name: 'Інтерфейс',
        family: 'sans',
        styles: [
          { name: 'text-sm', fontSize: '14px', lineHeight: '20px', fontWeight: 400, sample: 'Пошук за артикулом, кодом або назвою', usage: 'Звичайний текст, клітинки таблиці, «пігулка» й сегменти (500), назва блоку (500), підпис під назвою сторінки налаштувань.' },
          { name: 'text-label', fontSize: '14px', lineHeight: 1, fontWeight: 500, sample: 'Назва магазину', usage: 'Підпис над полем (Label).' },
          { name: 'text-small', fontSize: '13px', lineHeight: '18px', fontWeight: 500, sample: 'Сьогодні', usage: 'Дрібні значення.' },
          { name: 'text-xs', fontSize: '12px', lineHeight: '16px', fontWeight: 400, sample: 'Кав’ярні · магазин', usage: 'Опис під назвою (місце, рядок, залишок на плитці) — muted-foreground; назва групи «Мережа «…»», «Без мережі» — 600.' },
          { name: 'text-2xs', fontSize: '11px', lineHeight: '16px', fontWeight: 600, sample: 'Каса', usage: 'Підпис вкладки телефона й пункту смуги планшета.' },
          { name: 'type-overline', fontSize: '11px', lineHeight: 1, fontWeight: 700, letterSpacing: '0.04em', sample: 'КАСА', usage: 'Лише заголовки груп прав у вікні прав учасника. У навігації й налаштуваннях — НЕ вживаємо (там text-xs 600 звичайними літерами).' },
        ],
      },
      {
        name: 'Коди',
        family: 'mono',
        styles: [{ name: 'text-code', fontSize: '13px', lineHeight: '18px', fontWeight: 400, sample: '3374650247001', usage: 'Артикул, код, ID. Порожнє значення — «—» звичайним шрифтом.' }],
      },
    ],
  },
  spacing: {
    note: 'Шкала 4 · 8 · 12 · 16 · 24 · 32; 6 — лише «назва → опис». Відстань задає батько через gap, без margin. Усе в rem (1rem = 16px).',
    tokens: [
      { name: 'space-1', value: '4px', usage: 'Пункти навігації одне під одним; поле картки «де я»; між місцем і шестернею; вкладки телефона між собою; поле сегментів і списку.' },
      { name: 'space-1-5', value: '6px', usage: 'Лише «назва → опис» у плитці й рядку налаштувань.' },
      { name: 'space-2', value: '8px', usage: 'Підпис → поле → помилка; значок → текст у кнопці; «пігулки»; рядки кошика; поле лівої панелі.' },
      { name: 'space-3', value: '12px', usage: 'Плитки товарів у касі між собою; значок → текст у пункті навігації; квадрат → назва в картці місця; рядок списку зверху / знизу.' },
      { name: 'space-4', value: '16px', usage: 'Край блока, вікна, панелі → вміст; блок → блок; поле → поле; кнопки в рядку інструментів і в нижній панелі вікна; квадрат → назва в шапці налаштувань; край сторінки на телефоні.' },
      { name: 'space-6', value: '24px', usage: 'Край сторінки від 768px; шапка сторінки налаштувань → пункти.' },
      { name: 'space-8', value: '32px', usage: 'Розділ сторінки → розділ; пункти налаштувань → вміст пункту.' },
    ],
  },
  radius: {
    note: 'Дизайн 2026-11-19: чотири кроки — 8 дрібне → 12 кнопки й поля → 16 картки, блоки, плитки → 24 вікна й шторки. Кути зі спільним центром: кут рамки = кут елемента + поле. Кнопки й поля — НЕ овальні.',
    tokens: [
      { name: 'radius-sm', value: '8px', usage: 'Дрібне: мітка зі словом (Badge), пункт сегментів, пункт меню й спливного списку.' },
      { name: 'radius-md', value: '10px', usage: 'Квадрат значка 40 (IconBox).' },
      { name: 'radius-lg', value: '12px', usage: 'Кнопка, кнопка-іконка, поле, список вибору, «пігулка», «− N +», смуга сегментів; пункт навігації й налаштувань; вкладка телефона; квадрат місця 40 і квадрат товару 44; шестерня.' },
      { name: 'radius-card', value: '16px', usage: 'Картки, блоки, плитки: картка «де я», рядок місця в списку, пункт смуги планшета, плитка товару в касі, картка-перехід у налаштуваннях, квадрат місця 56 (смуга, шапка налаштувань), картка в панелі, кнопка xl 56.' },
      { name: 'radius-2xl', value: '16px', usage: 'Блок сторінки (Block, ListBox), плитка розділу, таблиця.' },
      { name: 'radius-xl', value: '16px', usage: 'Спливний список і меню, спливне вікно «де я»; квадрат значка 48.' },
      { name: 'radius-window', value: '24px', usage: 'Вікно, підтвердження, спливна панель, шторка телефона (лише верхні кути).' },
      { name: 'radius-full', value: '9999px', usage: 'Лише кружки: аватар, лічильник, лічильник «у кошику» на плитці, перемикач (Switch).' },
    ],
  },
  shadow: {
    note: 'Тінь — лише в того, що спливає над сторінкою. Блоки, плитки, кнопки, поля — без тіні: глибина тоном.',
    tokens: [
      { name: 'shadow-lg', value: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1)', usage: 'Вікно, спливний список, меню, спливне вікно «де я», плашка «лише перегляд», смуга кошика на телефоні.' },
      { name: 'shadow-none', value: 'none', usage: 'Усе інше.' },
    ],
  },
  size: {
    note: 'Дизайн 2026-11-19: кнопки й поля 44, у таблицях і панелях інструментів 36, головна дія каси 56; значок у кнопці 20.',
    tokens: [
      { name: 'size-control', value: '44px', usage: 'Кнопка, кнопка-іконка, поле, список вибору, пункт лівої панелі, шестерня місця, кнопка «Сповіщення» на телефоні.' },
      { name: 'size-control-sm', value: '36px', usage: 'Кнопка й список sm (у таблиці, панелі інструментів), кнопка-іконка в картці (icon-sm), шестерня мережі біля назви групи. На дотиковому екрані — 44.' },
      { name: 'size-pill', value: '40px', usage: '«Пігулка», смуга сегментів, «− N +», пункт меню, поле «Пошук» у лівій панелі. На дотиковому екрані — 44.' },
      { name: 'size-tall', value: '48px', usage: 'Пункт налаштувань; вкладка телефона; рядок «Головна · усі бізнеси» у списку місць; рядок пошуку в панелі.' },
      { name: 'size-place-row', value: '56px', usage: 'Рядок місця у списку «де я» (квадрат 40 + назва + вид).' },
      { name: 'size-action', value: '56px', usage: 'Головна дія каси на всю ширину: «Оплатити», «Провести прихід» (Button size="xl").' },
      { name: 'size-touch', value: '44px', usage: 'Мінімум для дотикового екрана (pointer: coarse).' },
      { name: 'size-icon', value: '20px', usage: 'Значок у кнопці (за замовчуванням), у пошуку панелі, ⇅ у картці «де я».' },
      { name: 'size-icon-nav', value: '18px', usage: 'Значок у пункті лівої панелі й налаштувань, у квадраті 40; у полі пошуку на сторінці — 16.' },
      { name: 'size-icon-lg', value: '24px', usage: 'Значок у смузі планшета, у вкладці телефона, у квадраті 48.' },
      { name: 'size-icon-box', value: '40px', usage: 'Квадрат значка в рядку (IconBox); квадрат місця в картці «де я» й у списку.' },
      { name: 'size-icon-box-lg', value: '48px', usage: 'Квадрат значка в плитці розділу.' },
      { name: 'size-place-mark-lg', value: '56px', usage: 'Квадрат місця в смузі планшета й у шапці налаштувань.' },
      { name: 'size-tile-mark', value: '44px', usage: 'Квадрат фото / двох літер на плитці товару.' },
      { name: 'size-sale-tile', value: '128px', usage: 'Найменша висота плитки товару в касі (від 640px — 144).' },
      { name: 'size-sidebar', value: '256px', usage: 'Ліва панель компʼютера (від 1200px).' },
      { name: 'size-rail', value: '88px', usage: 'Смуга планшета (768–1199px); пункт смуги 72×60.' },
      { name: 'size-settings-nav', value: '256px', usage: 'Колонка пунктів на сторінці налаштувань.' },
      { name: 'size-panel', value: '384px', usage: 'Права панель (кошик, картка товару).' },
    ],
  },
  breakpoint: {
    tokens: [
      { name: 'bp-tablet', value: '768px', usage: 'Від 768 — планшет: смуга 88 замість верхньої смуги й вкладок телефона (use-mobile: телефон — до 768).' },
      { name: 'bp-desktop', value: '1200px', usage: 'Від 1200 — компʼютер: ліва панель 256 з карткою «де я».' },
    ],
  },
  opacity: {
    tokens: [
      { name: 'opacity-disabled', value: '0.5', usage: 'Недоступна кнопка / поле (причина — у підказці Hint); плитка товару без залишку — 0.6.' },
      { name: 'opacity-hover-row', value: '0.6', usage: 'Наведення на рядок: accent з цією прозорістю; на пункт навігації — raised 60%.' },
    ],
  },
  duration: {
    tokens: [
      { name: 'duration-fast', value: '150ms', usage: 'Наведення кнопок і плиток (filter, background-color, color).' },
      { name: 'duration-fade', value: '200ms', usage: 'Зміна пункту налаштувань (поява з прозорості).' },
      { name: 'duration-rise', value: '320ms', usage: 'Поява вікна: підйом 10px з різкістю, cubic-bezier(0.2,0.9,0.25,1).' },
    ],
  },
}
write('tokens.json', JSON.stringify(tokens, null, 2))

/* ---------------- bundle.css: компоненти як у коді (Tailwind-класи переведено в CSS) ---------------- */
const css = `/* EBox — стилі компонентів для прев’ю (переклад класів із src/components; значення — токени tokens.css). Дизайн 2026-11-19. */
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
@import url('https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block');
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:20px;-webkit-font-smoothing:antialiased}
.e-page{padding:16px;display:flex;flex-direction:column;gap:16px;background:var(--background);min-height:100%}
.e-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.e-row-16{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
.e-col{display:flex;flex-direction:column;gap:8px}
.e-cap{font-size:12px;line-height:16px;color:var(--muted-foreground)}
.e-num{font-variant-numeric:tabular-nums}
.e-mono{font-family:var(--font-mono)}
.e-muted{color:var(--muted-foreground)}
.e-grow{flex:1;min-width:0}
.e-trunc{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* Значки — Google Material Symbols Rounded: контурні (FILL 0, вага 450), вибране — залите (FILL 1, 500) */
.ms{font-family:'Material Symbols Rounded';font-weight:normal;font-style:normal;font-size:20px;width:1em;height:1em;line-height:1;letter-spacing:normal;text-transform:none;display:inline-block;overflow:hidden;white-space:nowrap;direction:ltr;flex:none;user-select:none;font-feature-settings:'liga';-webkit-font-smoothing:antialiased;font-variation-settings:'FILL' 0,'wght' 450,'GRAD' 0,'opsz' 24}
.ms-fill,.is-on .ms,[aria-current] .ms{font-variation-settings:'FILL' 1,'wght' 500,'GRAD' 0,'opsz' 24}
.ms-16{font-size:16px}.ms-18{font-size:18px}.ms-24{font-size:24px}.ms-32{font-size:32px}

/* Button: 44 · sm 36 · xl 56 · icon 44 · icon-sm 36; текст 15, значок 20 */
.e-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:var(--size-control);padding:0 16px;border:0;border-radius:var(--radius-lg);font:500 15px/20px var(--font-sans);white-space:nowrap;cursor:pointer;transition:filter var(--duration-fast),background-color var(--duration-fast),color var(--duration-fast);outline:none;color:var(--foreground);background:transparent;flex:none}
.e-btn:focus-visible{box-shadow:0 0 0 2px var(--background),0 0 0 4px var(--ring)}
.e-btn[disabled]{opacity:var(--opacity-disabled);pointer-events:none}
.e-btn--default{background:var(--action);color:var(--primary-foreground);font-weight:600}
.e-btn--default:hover{filter:brightness(1.1)}
.e-btn--secondary,.e-btn--danger{background:var(--control)}
.e-btn--secondary:hover,.e-btn--danger:hover{filter:brightness(.95)}
[data-theme=dark] .e-btn--secondary:hover,[data-theme=dark] .e-btn--danger:hover{filter:brightness(1.25)}
.e-btn--danger{color:var(--destructive)}
.e-btn--destructive{background:var(--destructive);color:#fff;font-weight:600}
.e-btn--quiet{color:var(--muted-foreground)}
.e-btn--quiet:hover{color:var(--foreground)}
.e-btn--link{height:auto;padding:0;color:var(--action)}
[data-theme=dark] .e-btn--link{color:var(--primary)}
.e-btn--link:hover{text-decoration:underline;text-underline-offset:4px}
.e-btn--sm{height:var(--size-control-sm);padding:0 12px;gap:6px}
.e-btn--xl{height:var(--size-action);width:100%;padding:0 24px;border-radius:var(--radius-card);font-size:17px;line-height:24px}
.e-btn--icon{width:var(--size-control);padding:0}
.e-btn--icon-sm{width:var(--size-control-sm);height:var(--size-control-sm);padding:0}
.e-btn.is-on{background:var(--action);color:var(--primary-foreground)}

/* Fields: 44, текст 15 */
.e-label{font:500 14px/1 var(--font-sans)}
.e-label .e-opt{font-weight:400;color:var(--muted-foreground)}
.e-input{display:flex;align-items:center;height:var(--size-control);width:100%;padding:0 12px;border:0;border-radius:var(--radius-lg);background:var(--control);color:var(--foreground);font:400 15px/20px var(--font-sans);outline:none}
.e-input::placeholder{color:var(--muted-foreground)}
.e-input:focus,.e-input.is-focus{box-shadow:0 0 0 2px var(--ring)}
.e-input.is-invalid{box-shadow:0 0 0 2px var(--destructive)}
.e-error{font-size:14px;line-height:20px;color:var(--destructive)}
.e-field{display:flex;flex-direction:column;gap:8px}
.e-addon{display:flex;align-items:stretch;height:var(--size-control);border-radius:var(--radius-lg);background:var(--control);overflow:hidden}
.e-addon input{flex:1;min-width:0;border:0;background:transparent;padding:0 12px;font:400 15px var(--font-sans);color:var(--foreground);outline:none}
.e-addon .e-addon-end{display:flex;align-items:center;gap:4px;padding:0 12px 0 8px;color:var(--muted-foreground);font-size:14px}
.e-addon .e-addon-end:hover{color:var(--foreground)}
.e-search{position:relative;flex:1;min-width:0}
.e-search .ms{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--muted-foreground);font-size:16px}
.e-search .e-input{padding-left:36px}
.e-search--panel .ms{font-size:20px}
.e-search--panel .e-input{height:40px;padding-left:40px;background:transparent;box-shadow:inset 0 0 0 1px var(--border)}
.e-select{justify-content:space-between;gap:8px;cursor:pointer}
.e-menu{display:flex;flex-direction:column;gap:2px;padding:4px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--surface);box-shadow:var(--shadow-lg);min-width:224px}
.e-menu-item{display:flex;align-items:center;gap:8px;min-height:var(--size-pill);padding:8px 12px;border-radius:var(--radius-sm);font-size:14px}
.e-menu-item .ms{font-size:16px;color:var(--muted-foreground)}
.e-menu-item.is-active{background:var(--accent)}
.e-menu-item.is-danger,.e-menu-item.is-danger .ms{color:var(--destructive)}
.e-menu-sep{height:1px;margin:4px -4px;background:var(--border)}

/* Segmented: смуга 40, поле 4, пункт 8 */
.e-seg{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;height:var(--size-pill);padding:4px;border-radius:var(--radius-lg);background:var(--control)}
.e-seg button{display:flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:var(--radius-sm);background:transparent;color:var(--muted-foreground);font:500 14px var(--font-sans);padding:0 12px;cursor:pointer}
.e-seg button .ms{font-size:16px}
.e-seg button.is-on{background:var(--background);color:var(--foreground);font-weight:600}

/* Pill: 40, 12 */
.e-pill{display:inline-flex;align-items:center;gap:6px;height:var(--size-pill);padding:0 16px;border:0;border-radius:var(--radius-lg);background:var(--control);color:var(--foreground);font:500 14px var(--font-sans);white-space:nowrap;cursor:pointer;flex:none}
.e-pill .ms{font-size:16px}
.e-pill.is-on{background:var(--foreground);color:var(--background);font-weight:600}
.e-pill.is-warning{color:var(--warning)}

/* Switch, Checkbox */
.e-switch{width:40px;height:24px;padding:4px;border-radius:var(--radius-full);background:var(--control);display:inline-flex;align-items:center;flex:none}
.e-switch::after{content:"";width:16px;height:16px;border-radius:var(--radius-full);background:var(--muted-foreground)}
.e-switch.is-on{background:var(--primary)}
.e-switch.is-on::after{background:#fff;transform:translateX(16px)}
.e-check{width:16px;height:16px;border-radius:5px;box-shadow:inset 0 0 0 1.5px var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;flex:none}
.e-check .ms{font-size:14px}
.e-check.is-on{background:var(--primary);box-shadow:none;color:#fff}

/* Stepper: 128×40 */
.e-stepper{display:inline-flex;align-items:stretch;width:128px;height:var(--size-pill);border-radius:var(--radius-lg);background:var(--control);overflow:hidden}
.e-stepper button{width:40px;border:0;background:transparent;color:var(--foreground);display:flex;align-items:center;justify-content:center}
.e-stepper span:not(.ms){flex:1;display:flex;align-items:center;justify-content:center;font-weight:500;font-variant-numeric:tabular-nums}

/* Surfaces: 16 */
.e-block{display:flex;flex-direction:column;gap:16px;padding:16px;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge)}
.e-block h3{margin:0;font:500 14px/20px var(--font-sans)}
.e-block .e-block{background:var(--raised)}
.e-list{display:flex;flex-direction:column;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);overflow:hidden}
.e-list > *+*{border-top:1px solid var(--border)}
.e-listrow{display:flex;align-items:center;gap:16px;min-height:64px;padding:12px 16px}
.e-listrow:hover{background:color-mix(in oklab,var(--accent) 60%,transparent)}
.e-text{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
.e-title{font-weight:500}
.e-iconbox{width:var(--size-icon-box);height:var(--size-icon-box);border-radius:var(--radius-md);background:var(--control);color:var(--muted-foreground);display:flex;align-items:center;justify-content:center;flex:none}
.e-iconbox .ms{font-size:18px}
.e-iconbox--lg{width:var(--size-icon-box-lg);height:var(--size-icon-box-lg);border-radius:var(--radius-xl)}
.e-iconbox--lg .ms{font-size:24px}
.e-block .e-iconbox,.e-list .e-iconbox,.e-tile .e-iconbox{background:var(--raised)}
.e-tile{display:flex;align-items:center;gap:16px;padding:16px;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);min-height:80px}
.e-tile .e-title{font:500 15px/22px var(--font-sans)}

/* Table: 16 */
.e-table{border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);overflow:hidden}
.e-table table{width:100%;border-collapse:collapse;font-size:14px}
.e-table th{height:40px;padding:0 16px;text-align:center;font-weight:500;color:var(--muted-foreground);border-bottom:1px solid var(--border)}
.e-table td{height:56px;padding:8px 16px;text-align:center;vertical-align:middle;border-top:1px solid var(--border)}
.e-table tr:first-child td{border-top:0}
.e-table .r{text-align:right}
.e-table tbody tr:hover{background:color-mix(in oklab,var(--accent) 60%,transparent)}

/* Плитки товарів у касі (SaleTiles): 2 → 3 (640) → 4 (1536) стовпці через 12 */
.e-saletiles{display:grid;grid-template-columns:repeat(var(--cols,4),minmax(0,1fr));gap:12px;margin:0;padding:0;list-style:none}
.e-saletiles > li{display:flex;min-width:0}
.e-saletile{position:relative;width:100%;display:flex;flex-direction:column;gap:8px;min-height:var(--size-sale-tile);padding:14px;border:0;border-radius:var(--radius-card);background:var(--surface);color:var(--foreground);text-align:left;font:inherit;cursor:pointer;transition:filter var(--duration-fast)}
.e-saletile:hover{filter:brightness(1.1)}
[data-theme=light] .e-saletile:hover{filter:brightness(.97)}
.e-saletile .e-mark{width:var(--size-tile-mark);height:var(--size-tile-mark);border-radius:var(--radius-lg);background:var(--raised);display:flex;align-items:center;justify-content:center;font:700 14px var(--font-sans)}
.e-saletile .e-sp{flex:1}
.e-saletile .e-name{font:600 15px/1.25 var(--font-sans);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.e-saletile .e-price{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.e-saletile .e-price b{font:700 15px var(--font-sans);font-variant-numeric:tabular-nums}
.e-saletile .e-qty{position:absolute;top:12px;right:12px;min-width:28px;height:28px;padding:0 8px;border-radius:var(--radius-full);background:var(--action);color:#fff;font:700 14px var(--font-sans);display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}
.e-saletile.is-empty{opacity:.6;cursor:default}
.e-saletile.is-empty .e-name{color:var(--muted-foreground)}

/* Dialog: 24 */
.e-overlay{background:var(--overlay);backdrop-filter:blur(8px);padding:24px;display:flex;align-items:center;justify-content:center;min-height:100%}
.e-dialog{width:100%;max-width:512px;border-radius:var(--radius-window);border:1px solid var(--border);background:var(--background);box-shadow:var(--shadow-lg);overflow:hidden;display:flex;flex-direction:column}
.e-dialog-head{display:flex;align-items:center;gap:16px;min-height:76px;padding:16px}
.e-dialog-head h2{flex:1;margin:0;font:600 20px/26px var(--font-sans);letter-spacing:-0.025em}
.e-dialog-body{display:flex;flex-direction:column;gap:16px;padding:0 16px 16px}
.e-dialog-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:16px;padding:12px}
.e-dialog-foot.split{justify-content:space-between}

/* Навігація — пункт (NAV_ITEM): 44, 12, 15/500, значок 18; вибраний — залитий action, білий текст і значок */
.e-shell{display:flex;min-height:100%;background:var(--background)}
.e-navitem{display:flex;align-items:center;gap:12px;height:var(--size-control);padding:0 12px;border-radius:var(--radius-lg);font:500 15px/22px var(--font-sans);color:var(--foreground);flex:none;white-space:nowrap}
.e-navitem .ms{font-size:18px;color:var(--muted-foreground)}
.e-navitem:hover{background:color-mix(in oklab,var(--raised) 60%,transparent)}
.e-navitem.is-on{background:var(--action);color:#fff}
.e-navitem.is-on .ms{color:#fff}
.e-navitem.is-on .e-count{background:#fff;color:var(--action)}
.e-navitem--tall{height:var(--size-tall)}
.e-sidebar{width:var(--size-sidebar);flex:none;display:flex;flex-direction:column;background:var(--surface)}
.e-sidebar-top{display:flex;flex-direction:column;gap:8px;padding:8px}
.e-sidebar-mid{flex:1;display:flex;flex-direction:column;gap:4px;padding:0 8px 8px}
.e-sidebar-bot{display:flex;flex-direction:column;gap:4px;padding:8px}
.e-grouptitle{display:flex;align-items:center;gap:8px;padding:12px 4px 0 12px;font:600 12px/16px var(--font-sans);color:var(--muted-foreground)}
.e-sep{height:1px;background:var(--border);margin:8px 12px}
.e-sep--tight{margin:4px}
.e-avatar{width:36px;height:36px;border-radius:var(--radius-full);background:var(--raised);display:flex;align-items:center;justify-content:center;font-weight:700;flex:none}

/* «Де я» — картка поточного місця: квадрат зеленим → назва → «мережа · вид» → ⇅, поруч шестерня */
.e-placecard{display:flex;align-items:center;gap:4px;padding:4px;border-radius:var(--radius-card);background:color-mix(in oklab,var(--raised) 70%,transparent)}
.e-placecard > .e-pick{flex:1;min-width:0;display:flex;align-items:center;gap:12px;padding:4px;border-radius:var(--radius-lg);text-align:left}
.e-placecard > .e-pick:hover{background:var(--raised)}
.e-pmark{width:var(--size-icon-box);height:var(--size-icon-box);border-radius:var(--radius-lg);background:var(--raised);color:var(--foreground);display:flex;align-items:center;justify-content:center;font:700 14px var(--font-sans);flex:none}
.e-pmark .ms{font-size:22px;color:var(--muted-foreground)}
.e-pmark.is-accent{background:var(--action);color:#fff}
.e-pmark.is-accent .ms{color:#fff}
.e-pname{display:flex;flex-direction:column;min-width:0;flex:1}
.e-pname b{font:600 15px/22px var(--font-sans);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.e-pname > span{font-size:12px;line-height:16px;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.e-gear{color:var(--muted-foreground)}
.e-gear:hover{color:var(--foreground)}
.e-gear.is-on{background:var(--action);color:#fff}

/* Список місць (спливне вікно / шторка «Де ви працюєте») */
.e-popover{width:320px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--surface);box-shadow:var(--shadow-lg);display:flex;flex-direction:column;gap:4px}
.e-placerow{display:flex;align-items:center;gap:4px;padding-right:4px;border-radius:var(--radius-card)}
.e-placerow > .e-pick{flex:1;min-width:0;display:flex;align-items:center;gap:12px;min-height:var(--size-place-row);padding:6px 8px;border-radius:var(--radius-card)}
.e-placerow:not(.is-on) > .e-pick:hover{background:color-mix(in oklab,var(--raised) 60%,transparent)}
.e-placerow.is-on{background:var(--action);color:#fff}
.e-placerow.is-on .e-pmark{background:rgba(255,255,255,.2);color:#fff}
.e-placerow.is-on .e-pmark .ms{color:#fff}
.e-placerow.is-on .e-pname > span{color:rgba(255,255,255,.85)}
.e-placerow.is-on .e-gear{background:rgba(255,255,255,.15);color:#fff}
.e-listtitle{padding:12px 8px 4px;font:600 12px/16px var(--font-sans);color:var(--muted-foreground)}
.e-listfoot{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;padding-top:12px;border-top:1px solid var(--border)}

/* Планшет — смуга 88: кнопка місця 56 → пункти 72×60 (значок 24 над підписом 11) */
.e-rail{width:var(--size-rail);flex:none;display:flex;flex-direction:column;align-items:center;gap:4px;padding:12px 8px;background:var(--surface)}
.e-railplace{width:72px;display:flex;flex-direction:column;align-items:center;gap:4px;padding:4px 0 6px;margin-bottom:8px;border-radius:var(--radius-card)}
.e-railplace .e-pmark{width:56px;height:56px;border-radius:var(--radius-card);font-size:16px}
.e-railitem{position:relative;width:72px;height:60px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;border-radius:var(--radius-card);color:var(--muted-foreground);flex:none}
.e-railitem .ms{font-size:24px}
.e-railitem:hover{background:color-mix(in oklab,var(--raised) 60%,transparent);color:var(--foreground)}
.e-railitem.is-on{background:var(--action);color:#fff}
.e-lbl{font:600 11px/1.2 var(--font-sans);max-width:100%;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}
.e-railbtn{position:relative;width:48px;height:48px;border-radius:var(--radius-card);display:flex;align-items:center;justify-content:center;color:var(--foreground)}
.e-railbtn .ms{font-size:24px}
.e-dot{position:absolute;top:10px;right:10px;width:10px;height:10px;border-radius:var(--radius-full);background:var(--destructive);box-shadow:0 0 0 2px var(--surface)}

/* Телефон — верхня смуга («де я» + сповіщення) і нижні вкладки: до 4 розділів + «Ще», прямокутні 48, 12 */
.e-phone{width:390px;height:844px;display:flex;flex-direction:column;background:var(--background);overflow:hidden;position:relative;border:1px solid var(--border);border-radius:24px}
.e-topbar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--surface)}
.e-topbar .e-pick{flex:1;min-width:0;display:flex;align-items:center;gap:12px;min-height:48px;padding:0 4px;border-radius:var(--radius-card)}
.e-topbar .e-pname b{font:700 16px/24px var(--font-sans);display:flex;align-items:center;gap:4px}
.e-topbar .e-pname b .ms{font-size:18px;color:var(--muted-foreground)}
.e-topbar .e-btn{border-radius:var(--radius-card);position:relative}
.e-tabbar{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;padding:6px 6px 8px;border-top:1px solid var(--border);background:var(--surface)}
.e-tab{position:relative;height:var(--size-tall);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border-radius:var(--radius-lg);color:var(--muted-foreground);min-width:0}
.e-tab .ms{font-size:24px}
.e-tab.is-on{background:var(--action);color:#fff}
.e-cartbar{margin:0 16px 8px;height:56px;border-radius:var(--radius-2xl);background:var(--action);color:#fff;display:flex;align-items:center;gap:12px;padding:0 16px;box-shadow:var(--shadow-lg);font-weight:600}

/* Сторінка налаштувань: шапка (квадрат 56 + назва 24 + підпис) → пункти 256 (48, вибраний залитий) → вміст */
.e-settings{flex:1;min-width:0;display:flex;flex-direction:column;gap:24px;padding:24px}
.e-settings-head{display:flex;align-items:center;gap:16px}
.e-settings-head .e-pmark{width:56px;height:56px;border-radius:var(--radius-card);font-size:18px}
.e-settings-head .e-pmark .ms{font-size:28px}
.e-settings-head h1{margin:0;font:700 24px/30px var(--font-sans)}
.e-settings-body{display:flex;gap:32px;min-width:0}
.e-settings-nav{width:var(--size-settings-nav);flex:none;display:flex;flex-direction:column;gap:4px}
.e-settings-main{flex:1;min-width:0;max-width:768px;display:flex;flex-direction:column;gap:16px}
.e-settings-main h2{margin:0;font:600 20px/26px var(--font-sans)}
.e-linkcard{display:flex;align-items:center;gap:12px;margin-top:16px;padding:12px;border-radius:var(--radius-card);background:var(--surface)}
.e-linkcard .e-iconbox{border-radius:var(--radius-lg);background:var(--raised)}
.e-linkcard .e-iconbox .ms{font-size:22px}
.e-alertdot{width:8px;height:8px;border-radius:var(--radius-full);background:var(--destructive);flex:none}

/* Badges */
.e-badge{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:var(--radius-sm);font-size:12px;font-weight:600;background:var(--raised);color:var(--foreground)}
.e-badge--default{background:var(--primary);color:#fff}
.e-badge--outline{background:transparent;box-shadow:inset 0 0 0 1px var(--border)}
.e-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:var(--radius-full);background:var(--destructive);color:#fff;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}

/* Alerts */
.e-alert{display:flex;gap:12px;padding:12px 16px;border-radius:var(--radius-lg);border:1px solid color-mix(in oklab,var(--destructive) 50%,transparent);color:var(--destructive)}
.e-alert.is-warning{border-color:color-mix(in oklab,var(--warning) 50%,transparent);color:var(--warning)}
.e-notice{display:flex;align-items:center;gap:12px;padding:8px 8px 8px 16px;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);box-shadow:var(--shadow-lg);max-width:640px}

/* Cart */
.e-panel{width:var(--size-panel);flex:none;display:flex;flex-direction:column;gap:16px;padding:16px;background:var(--surface)}
.e-cartline{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:var(--radius-card);background:var(--raised);border:1px solid var(--edge)}
.e-cartline .e-name{font-weight:600;flex:1}
.e-panel .e-btn--secondary,.e-panel .e-input,.e-panel .e-seg,.e-panel .e-stepper{background:var(--raised)}
.e-cartline .e-btn--secondary,.e-cartline .e-stepper{background:var(--surface)}
.e-total{font:800 28px/1 var(--font-display);letter-spacing:-0.03em;font-variant-numeric:tabular-nums}
.e-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:32px 16px;text-align:center;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge)}
.e-empty > .ms{font-size:32px;color:var(--muted-foreground)}

/* Значки — таблиця */
.e-icons{display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px}
.e-icon{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:var(--radius-lg);background:var(--surface)}
.e-icon .ms{font-size:24px}
.e-icon span:last-child{display:flex;flex-direction:column;font-size:13px;line-height:16px;min-width:0}
.e-icon small{font-size:11px;color:var(--muted-foreground);font-family:var(--font-mono);overflow:hidden;text-overflow:ellipsis}
`
write('components/bundle.css', css)

/* ---------------- значки: Material Symbols Rounded (src/components/icons.jsx) ---------------- */
// шрифти підключаємо й у кожному прев’ю: @import у bundle.css діє, лише коли він стоїть першим у стилях сторінки
const FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block">'
const ic = (symbol, cls = '') => `<span class="ms${cls ? ' ' + cls : ''}" aria-hidden="true">${symbol}</span>`

/* ---------------- спільні шматки оболонки ---------------- */
const placeCard = (gearOn = false) =>
  `<div class="e-placecard"><div class="e-pick" role="button" aria-label="Де я: Садова. Змінити місце"><span class="e-pmark is-accent">СА</span><span class="e-pname"><b>Садова</b><span>Кав’ярні · магазин</span></span>${ic('unfold_more', 'e-muted')}</div><button class="e-btn e-btn--quiet e-btn--icon e-gear${gearOn ? ' is-on' : ''}" aria-label="Налаштування магазину «Садова»"${gearOn ? ' aria-current="page"' : ''}>${ic('settings')}</button></div>`
const navItem = (icon, label, on = false, end = '') =>
  `<div class="e-navitem${on ? ' is-on' : ''}"${on ? ' aria-current="page"' : ''}>${ic(icon)}<span class="e-grow e-trunc">${label}</span>${end}</div>`
const sidebar = (active = 'sale', gearOn = false) => `<nav class="e-sidebar" aria-label="Навігація">
<div class="e-sidebar-top">${placeCard(gearOn)}<div class="e-row" style="flex-wrap:nowrap;gap:4px"><div class="e-search e-search--panel">${ic('search')}<input class="e-input" placeholder="Пошук"></div><button class="e-btn e-btn--quiet e-btn--icon" aria-label="Синхронізовано">${ic('cloud')}</button></div></div>
<div class="e-sidebar-mid">
${navItem('grid_view', 'Огляд', active === 'home')}
${navItem('shopping_cart', 'Каса', active === 'sale')}
${navItem('receipt_long', 'Чеки', active === 'receipts')}
${navItem('inventory_2', 'Товари', active === 'products')}
${navItem('assignment', 'Облік', active === 'stock', '<span class="e-count">2</span>')}
<div class="e-grouptitle"><span class="e-grow e-trunc">Мережа «Кав’ярні»</span><button class="e-btn e-btn--quiet e-btn--icon-sm e-gear" aria-label="Налаштування мережі «Кав’ярні»">${ic('settings')}</button></div>
${navItem('grid_view', 'Огляд мережі')}
${navItem('group', 'Покупці')}
<div class="e-sep"></div>
${navItem('home', 'Головна')}
${navItem('history', 'Журнал')}
</div>
<div class="e-sidebar-bot">${navItem('notifications', 'Сповіщення', false, '<span class="e-count">3</span>')}${navItem('lock', 'Заблокувати')}<div class="e-sep e-sep--tight"></div><div class="e-navitem" style="height:52px;padding:0 8px"><span class="e-avatar">ОВ</span><span class="e-pname"><b style="font-size:14px">Олег Власник</b><span>Власник</span></span>${ic('unfold_more')}</div></div>
</nav>`
const railItem = (icon, label, on = false) => `<div class="e-railitem${on ? ' is-on' : ''}"${on ? ' aria-current="page"' : ''}>${ic(icon)}<span class="e-lbl">${label}</span></div>`
const rail = () => `<nav class="e-rail" aria-label="Навігація">
<div class="e-railplace" role="button" aria-label="Садова. Змінити місце"><span class="e-pmark is-accent">СА</span><span class="e-lbl">Садова</span></div>
${railItem('grid_view', 'Огляд')}${railItem('shopping_cart', 'Каса', true)}${railItem('receipt_long', 'Чеки')}${railItem('inventory_2', 'Товари')}${railItem('assignment', 'Облік')}${railItem('group', 'Покупці')}${railItem('history', 'Журнал')}
<span style="flex:1"></span>
<span class="e-railbtn" role="button" aria-label="Сповіщення: 3">${ic('notifications')}<i class="e-dot"></i></span>
<span class="e-avatar" style="width:40px;height:40px;margin-top:4px">ОВ</span>
</nav>`
const tab = (icon, label, on = false) => `<div class="e-tab${on ? ' is-on' : ''}"${on ? ' aria-current="page"' : ''}>${ic(icon)}<span class="e-lbl">${label}</span></div>`
const topbar = (sub = 'Каса') =>
  `<header class="e-topbar"><div class="e-pick" role="button" aria-label="Де я: Садова. Змінити місце"><span class="e-pmark is-accent">СА</span><span class="e-pname"><b><span class="e-trunc">Садова</span>${ic('unfold_more')}</b><span>${sub}</span></span></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сповіщення: 3">${ic('notifications')}<i class="e-dot" style="top:9px;right:9px"></i></button></header>`
const tabbar = (active = 'sale') =>
  `<nav class="e-tabbar" aria-label="Розділи">${tab('shopping_cart', 'Каса', active === 'sale')}${tab('receipt_long', 'Чеки', active === 'receipts')}${tab('inventory_2', 'Товари', active === 'products')}${tab('assignment', 'Облік', active === 'stock')}${tab('more_horiz', 'Ще', active === 'more')}</nav>`
const PRODUCTS = [
  ['Капучино 300 мл', '65,00 ₴', '∞', 2],
  ['Лате 350 мл', '70,00 ₴', '∞'],
  ['Американо', '50,00 ₴', '∞'],
  ['Флет-уайт', '75,00 ₴', '∞'],
  ['Круасан', '55,00 ₴', '12 шт', 1],
  ['Чизкейк', '95,00 ₴', '4 шт'],
  ['Сік апельсиновий 0,3 л', '60,00 ₴', '18 шт'],
  ['Тістечко «Наполеон»', '80,00 ₴', '0 шт', 0, true],
]
const tiles = (n = 8, cols = 4) =>
  `<ul class="e-saletiles" aria-label="Товари" style="--cols:${cols}">${PRODUCTS.slice(0, n)
    .map(([name, price, stock, qty, empty]) => `<li><button class="e-saletile${empty ? ' is-empty' : ''}"${empty ? ' disabled' : ''}><span class="e-mark" aria-hidden="true">${name.slice(0, 2).toUpperCase()}</span><span class="e-sp"></span><span class="e-name">${name}</span><span class="e-price"><b>${price}</b><span class="e-cap e-num">${stock}</span></span>${qty ? `<span class="e-qty" aria-label="У кошику: ${qty}">${qty}</span>` : ''}</button></li>`)
    .join('')}</ul>`
const pills = (on = 'Усі') => `<div class="e-row" style="flex-wrap:nowrap;overflow:hidden">${['Усі', 'Кава', 'Чай', 'Випічка', 'Напої'].map((p) => `<button class="e-pill${p === on ? ' is-on' : ''}">${p}</button>`).join('')}</div>`
const cart = (compact = false) => `<aside class="e-panel" aria-label="Кошик"${compact ? ' style="width:320px"' : ''}><div class="e-row" style="justify-content:space-between"><b style="font-size:20px;letter-spacing:-0.025em">Кошик</b><button class="e-btn e-btn--secondary e-btn--sm"><i style="width:8px;height:8px;border-radius:50%;background:var(--primary)"></i>Зміна №12</button></div>
<div class="e-cartline"><div class="e-row" style="flex-wrap:nowrap;align-items:flex-start"><span class="e-name">Капучино 300 мл</span><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Знижка">${ic('percent')}</button><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">${ic('close')}</button></div><span class="e-cap e-num">65,00 ₴ × 2 шт</span><div class="e-row" style="justify-content:space-between"><div class="e-stepper"><button aria-label="Менше">${ic('remove')}</button><span>2</span><button aria-label="Більше">${ic('add')}</button></div><b class="e-num">130,00 ₴</b></div></div>
<div class="e-cartline"><div class="e-row" style="flex-wrap:nowrap;align-items:flex-start"><span class="e-name">Круасан</span><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Знижка">${ic('percent')}</button><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">${ic('close')}</button></div><span class="e-cap e-num">55,00 ₴ × 1 шт</span><div class="e-row" style="justify-content:space-between"><div class="e-stepper"><button aria-label="Менше">${ic('remove')}</button><span>1</span><button aria-label="Більше">${ic('add')}</button></div><b class="e-num">55,00 ₴</b></div></div>
<span style="flex:1"></span>
<div class="e-row" style="justify-content:space-between;align-items:baseline"><span class="e-muted">Разом</span><span class="e-total">185,00 ₴</span></div>
<button class="e-btn e-btn--link" style="align-self:flex-start">Знижка на чек</button>
<div class="e-seg"><button class="is-on">${ic('payments')}Готівка</button><button>${ic('credit_card')}Картка</button><button>Змішана</button></div>
<button class="e-btn e-btn--default e-btn--xl">Оплатити 185,00 ₴</button></aside>`

/* ---------------- компоненти ---------------- */
const comps = []
const comp = (name, group, height, readme, body) => comps.push({ name, group, height, readme, body })
const doc = (body) => `<div class="e-page">${body}</div>`

comp('Button', 'Дії', 300, `# Button

Одна кнопка на всю програму (\`src/components/ui/button.jsx\`): свого вигляду кнопкам у сторінках НЕ пишемо — лише \`variant\` і \`size\`. Форма — прямокутник із заокругленням \`radius-lg\` 12px, тло суцільне (без прозорості й розмиття), висота \`size-control\` **44px**, текст 15/500, значок 20 (дизайн 2026-11-19).

| variant | Коли | Вигляд |
|---|---|---|
| \`default\` | **головна дія** екрана / вікна / кроку — ОДНА: «Оплатити», «Зберегти», «Додати товар», «Прихід» | \`action\` (темніший зелений), білий текст 600 — 4,75:1 |
| \`secondary\` | усі інші дії: «Excel», «Групи», «Повернення», «Друкувати», ×, «⋯», «Сповіщення» на телефоні | тло \`control\` |
| \`danger\` | видалити / звільнити / відключити / вийти в вікні, панелі, рядку | тло \`control\`, текст \`destructive\` |
| \`destructive\` | кнопка підтвердження у вікні «Видалити …?» | тло \`destructive\`, білий текст |
| \`quiet\` | значок без тла: шестерня місця й мережі, «×» «Прибрати» і «%» «Знижка» в картці кошика, хмара синхронізації | без тла, \`muted-foreground\` → \`foreground\` при наведенні; відкрита сторінка налаштувань — шестерня залита \`action\` |
| \`bare\` | лише ВСЕРЕДИНІ елемента з тлом: око в полі пароля, «− / +» лічильника | без тла, наведення — тло \`control\` |
| \`link\` | дія в рядку тексту: «Знижка на чек», «Використати всі», «Забули ПІН-код?» | текст \`action\` (у темній — \`primary\`), підкреслення при наведенні |

| size | Розмір |
|---|---|
| за замовчуванням | **44px**, поля 16px |
| \`sm\` | **36px** — у таблиці, панелі інструментів, поруч із «пігулками» (дотиковий екран — 44) |
| \`xl\` | **56px** на всю ширину, \`radius-card\` 16px, 17px — головна дія каси («Оплатити», «Провести прихід») |
| \`icon\` | 44×44 — завжди з \`aria-label\` і підказкою \`Hint\` |
| \`icon-sm\` | 36×36 — кнопка-іконка в картці (рядок кошика), шестерня мережі; на дотиковому екрані ціль натискання 48 |

- Значок 20px ліворуч, проміжок 8px, текст — дієслово в інфінітиві («Зберегти»).
- Наведення: сірі — трохи світліше (\`brightness .95\`, темна тема \`1.25\`), зелена — \`1.1\`. Натискання НЕ змінює розмір.
- Фокус з клавіатури: обведення \`ring\` 2px з відступом 2px.
- Недоступна — \`opacity-disabled\`, причина — у підказці.
- Головна (зелена) — остання праворуч у рядку інструментів і в нижній панелі вікна.`,
doc(`<div class="e-row">
<button class="e-btn e-btn--default">${ic('add')}Додати товар</button>
<button class="e-btn e-btn--secondary">${ic('undo')}Повернення</button>
<button class="e-btn e-btn--danger">${ic('delete')}Видалити</button>
<button class="e-btn e-btn--destructive">Видалити</button>
</div>
<div class="e-row">
<button class="e-btn e-btn--secondary e-btn--icon" aria-label="Ще дії">${ic('more_horiz')}</button>
<button class="e-btn e-btn--quiet e-btn--icon" aria-label="Налаштування">${ic('settings')}</button>
<button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">${ic('close')}</button>
<button class="e-btn e-btn--secondary e-btn--sm">${ic('table_view')}Excel</button>
<button class="e-btn e-btn--link">Знижка на чек</button>
<button class="e-btn e-btn--default" disabled>Зберегти</button>
</div>
<div style="max-width:360px"><button class="e-btn e-btn--default e-btn--xl">Оплатити 729,00 ₴</button></div>`))

comp('Input', 'Поля', 230, `# Input

Поле з підписом і помилкою (\`FormField\` + \`Input\`): підпис \`text-label\` → поле **44px** → помилка \`text-sm destructive\` через 8px (\`space-2\`). Тло \`control\`, заокруглення \`radius-lg\` 12, текст 15px від краю 12px, без рамки; фокус — \`ring\` 2px; помилка — обведення \`destructive\`.

- Необов’язкове поле — сіре «(необов’язково)» після підпису; зірочок немає.
- Числа — \`inputMode="decimal"\`, кома й крапка приймаються обидві.
- Пари коротких полів («Прізвище / Ім’я», «Ціна закупівлі / продажу») — дві колонки від 640px через 16px.
- На сторінці налаштувань кнопки форми стоять ПІД полями, не в окремій панелі.`,
doc(`<div class="e-field"><span class="e-label">Назва магазину</span><input class="e-input" value="Садова"></div>
<div class="e-field"><span class="e-label">Адреса <span class="e-opt">(необов’язково)</span></span><input class="e-input is-focus" placeholder="вул. Садова, 1"></div>
<div class="e-field"><span class="e-label" style="color:var(--destructive)">Назва товару</span><input class="e-input is-invalid" placeholder="Наприклад: Молоко 2,5% 900 г"><span class="e-error">Введіть назву товару</span></div>`))

comp('AddonField', 'Поля', 130, `# AddonField

Поле зі знаком, одиницею, валютою чи дією всередині (\`AddonField\` + \`AddonInput\` / \`AddonSelect\` / \`AddonText\` / \`AddonButton\`): «₴ UAH ⌄», «%», «шт», «генерувати артикул». Одне тло \`control\` на все поле (44px); частина праворуч — \`muted-foreground\`, при наведенні \`foreground\` (без власного тла); вибір у полі — на всю висоту, стрілка \`expand_more\` по центру.`,
doc(`<div class="e-row" style="flex-wrap:nowrap"><div class="e-field" style="flex:1"><span class="e-label">Ціна продажу</span><div class="e-addon"><input value="5,50"><span class="e-addon-end">$ USD ${ic('expand_more', 'ms-18')}</span></div></div>
<div class="e-field" style="flex:1"><span class="e-label">Мінімальний залишок</span><div class="e-addon"><input value="2"><span class="e-addon-end">шт</span></div></div></div>`))

comp('SearchField', 'Поля', 150, `# SearchField

Пошук у рядку інструментів (\`src/components/store/store-header.jsx\`): займає ВСЕ вільне місце (\`flex: 1\`) до кнопок праворуч; лупа 16px ліворуч за 12px (поверх поля), ✕ праворуч, коли введено. Набір на клавіатурі й сканер штрихкодів пишуть одразу в це поле; кожен скан замінює вміст і шукає лише свій код.

- **Камера-сканер — лише на дотикових пристроях** (\`pointer: coarse\`: телефон, планшет) — кнопка-іконка 44 праворуч від поля. На компʼютері кнопки камери НЕМАЄ: ручний сканер пише прямо в поле (рішення власника 2026-11-19).
- На телефоні поле — на всю ширину.
- Пошук «усюди» (розділи, місця, товари) — окреме поле «Пошук» у лівій панелі компʼютера (40px, прозоре з обведенням \`border\`, лупа 20).`,
doc(`<span class="e-cap">Компʼютер</span><div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Пошук за артикулом, кодом або назвою"></div><button class="e-btn e-btn--secondary">${ic('undo')}Повернення</button></div>
<span class="e-cap">Телефон і планшет — з камерою</span><div class="e-row" style="flex-wrap:nowrap;max-width:420px"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Знайти товар"></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканувати камерою">${ic('barcode_scanner')}</button></div>`))

comp('Select', 'Вибір', 250, `# Select

Вибір ЗНАЧЕННЯ зі списку (від 5 варіантів або довгі назви): група, валюта, одиниця, касир, крок заокруглення. Поле як \`Input\` (44px, sm 36; \`control\`, \`radius-lg\`) зі стрілкою \`expand_more\` праворуч; список — \`surface\` напівпрозорий, рамка \`border\`, \`radius-xl\` 16px, поле 4px, тінь \`shadow-lg\`; пункти від 40px, \`radius-sm\` 8, вибраний — тло \`accent\` і галочка; довгий текст переноситься.

Для ДІЙ (а не значень) — \`DropdownMenu\` за «⋯»: та сама будова, небезпечна дія — остання, червона, після лінії.`,
doc(`<div class="e-row" style="align-items:flex-start;gap:16px"><div class="e-col" style="width:240px"><div class="e-input e-select">До 10 ₴ ${ic('expand_more', 'e-muted')}</div><div class="e-menu"><div class="e-menu-item">Не заокруглювати</div><div class="e-menu-item">До 1 ₴</div><div class="e-menu-item is-active">До 10 ₴ <span style="margin-left:auto">${ic('check')}</span></div></div></div>
<div class="e-menu" style="width:240px"><div class="e-menu-item">${ic('edit')}Змінити</div><div class="e-menu-item">${ic('add')}Додати підгрупу</div><div class="e-menu-sep"></div><div class="e-menu-item is-danger">${ic('delete')}Видалити</div></div></div>`))

comp('Segmented', 'Вибір', 120, `# Segmented

2–4 взаємовиключні варіанти, що міняють режим тут і зараз: «Готівка / Картка / Змішана», «Відсоток / Сума», «Вгору / До найближчого / Вниз», столи кошика. Смуга 40px (дотиковий екран — 44) \`control\` (\`radius-lg\` 12), поле 4px, вибраний пункт — тло \`background\` (\`radius-sm\` 8), 600; інші — \`muted-foreground\`. Підписи короткі (1–2 слова, можна значок 16). Тіні в пункту немає.`,
doc(`<div class="e-seg" style="max-width:420px"><button class="is-on">${ic('payments')}Готівка</button><button>${ic('credit_card')}Картка</button><button>Змішана</button></div>
<div class="e-seg" style="max-width:420px"><button class="is-on">Стіл 1 · 2</button><button>Стіл 2</button><button>Стіл 3</button></div>`))

comp('Pill', 'Вибір', 120, `# Pill

«Пігулка» — фільтр списку або швидке значення (\`src/components/pill.jsx\`): 40px (дотиковий екран — 44), \`radius-lg\` 12, 14px 500. Вибрана — \`foreground\` на \`background\` навпаки (600); \`tone="warning"\` — жовтий текст («Закінчується · 3»). \`PillRow\` — ряд через 8px; не вміщається — гортається вбік, правий край м’яко зникає; \`wrap\` — переносити (у вікні).

Де: «Каса» (групи над плитками), «Чеки» (період, вид), «Товари» («Закінчується»), «Покупці», вікно знижки (5 · 10 · 15 %).`,
doc(`<div class="e-row"><button class="e-pill is-on">Сьогодні</button><button class="e-pill">Вчора</button><button class="e-pill">7 днів</button><button class="e-pill">30 днів</button><button class="e-pill">Усі</button></div>
<div class="e-row"><button class="e-pill is-warning">${ic('warning')}Закінчується · 2</button><button class="e-pill">5%</button><button class="e-pill is-on">10%</button></div>`))

comp('Switch', 'Вибір', 170, `# Switch / SwitchRow

Увімкнути / вимкнути, що діє ОДРАЗУ (налаштування). \`Switch\` 40×24, кружок 16, поле 4px; увімкнено — \`primary\` з білим кружком. \`SwitchRow\` (\`src/components/list-box.jsx\`) — рядок списку: назва → перемикач праворуч (натискається назва), під ним через 16px — що відкривається, коли увімкнено.`,
doc(`<div class="e-list"><div class="e-listrow"><div class="e-text"><span class="e-title">Знижки на касі</span></div><span class="e-switch is-on"></span></div><div class="e-listrow"><div class="e-text"><span class="e-title">Максимальна знижка</span></div><span class="e-switch"></span></div><div class="e-listrow"><div class="e-text"><span class="e-title">Не нижче ціни закупівлі</span></div><span class="e-switch"></span></div></div>`))

comp('Checkbox', 'Вибір', 90, `# Checkbox

Вибір рядків таблиці для дії над кількома; згода у формі. 16×16, заокруглення 5px, прозора з сірою рамкою 1,5px (видно й на виділеному рядку); вибрано — \`primary\` з білою галочкою; «частково» — з рисочкою. Ціль натискання 40px. **Вибір у навігації й списку місць — НЕ галочкою, а заливкою \`action\`.**`,
doc(`<div class="e-row-16"><span class="e-check"></span><span class="e-check is-on">${ic('check')}</span><span class="e-check is-on">${ic('remove')}</span></div>`))

comp('QuantityStepper', 'Вибір', 90, `# QuantityStepper

Кількість «− N +» (\`src/components/quantity-stepper.jsx\`): поле 128×40 (дотиковий екран — 144×44), \`control\`, \`radius-lg\`; кнопки «−» / «+» без тла (\`bare\`) по краях, число по центру — його можна ВВЕСТИ (кг, л, м — з комою; шт, уп — цілі; не більше, ніж є). Одиниця — сірим за полем.`,
doc(`<div class="e-row"><div class="e-stepper"><button aria-label="Менше">${ic('remove')}</button><span>3</span><button aria-label="Більше">${ic('add')}</button></div><span class="e-muted">шт</span></div>`))

comp('Block', 'Поверхні', 160, `# Block

Блок сторінки чи пункту налаштувань (\`src/components/list-box.jsx\`): тло \`surface\`, \`radius-2xl\` **16px**, поле 16px, усередині 16px між частинами; у темній темі — рамка \`edge\` 1px. Назва — \`h3\` 14px 500, дії — праворуч від назви. Блок у блоці — тон \`raised\`. Без тіней, без власних рамок.`,
doc(`<section class="e-block"><div class="e-row" style="justify-content:space-between"><h3>Продажі за даними ДПС</h3><span class="e-cap">усі ваші каси, Z-звіти ДПС</span></div><div class="e-muted">Дані ДПС зараз не отримати: Помилка сервера. Спробуйте ще раз.</div></section>`))

comp('ListBox', 'Поверхні', 220, `# ListBox / ListRow

Список однорідних рядків (налаштування, учасники, валюти, каси, «Почнімо»): \`surface\`, \`radius-2xl\` 16, лінії \`border\` між рядками, тло наведення не виходить за кути. \`ListRow\`: 12 × 16 поля, щонайменше 64px — квадрат значка 40 (\`IconBox\`) → назва 14/500 + опис 12 \`muted-foreground\` (4px) → праворуч сума, мітка, «⋯» або \`chevron_right\`. Рядок, що натискається, — увесь.`,
doc(`<div class="e-list"><div class="e-listrow"><span class="e-iconbox">${ic('point_of_sale')}</span><div class="e-text"><span class="e-title">Каса 1 · ПРРО 4000000099</span><span class="e-cap">бойовий режим · автозакриття 23:00</span></div><span class="e-badge">Працює</span>${ic('chevron_right', 'e-muted')}</div><div class="e-listrow"><span class="e-iconbox" style="color:var(--primary)">${ic('person')}</span><div class="e-text"><span class="e-title">Ірина Продавчиня</span><span class="e-cap">Запит від працівника</span></div><span class="e-badge e-badge--default">Просить дозволу</span><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Дії">${ic('more_horiz')}</button></div></div>`))

comp('IconBox', 'Поверхні', 100, `# IconBox

Квадрат зі значком: 40px (\`radius-md\` 10, значок 18) у рядку, \`lg\` 48px (\`radius-xl\` 16, значок 24) у плитці розділу; тло \`control\`. \`tone\`: сірий (за замовчуванням), \`primary\`, \`warning\`, \`danger\`, \`success\`. Значок — контурний Material Symbols Rounded.`,
doc(`<div class="e-row-16"><span class="e-iconbox">${ic('inventory_2')}</span><span class="e-iconbox" style="color:var(--primary)">${ic('check')}</span><span class="e-iconbox" style="color:var(--warning)">${ic('warning')}</span><span class="e-iconbox" style="color:var(--destructive)">${ic('delete')}</span><span class="e-iconbox e-iconbox--lg">${ic('shopping_cart')}</span></div>`))

comp('FolderTile', 'Поверхні', 210, `# FolderTile / FolderGrid

Плитка переходу до розділу й показник «Сьогодні» на сторінці «Огляд» (\`src/components/folder-tile.jsx\`): \`surface\`, \`radius-2xl\` 16, поле 16, квадрат 48 → назва 15/500 + опис 13 (\`space-1-5\` 6px) → олівець / лічильник праворуч. \`tone="warning"\` — тривога. \`AddTile\` («Створити…») — пунктир, останньою. Сітка ОДНА на всіх сторінках: 1 → 2 (від 640px) → 4 (від 1280px) колонки через 16px — без «сироти» 3 + 1.`,
doc(`<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px"><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('payments')}</span><div class="e-text" style="gap:6px"><span class="e-title">Виручка</span><span class="e-muted e-num" style="font-size:13px">4 820,00 ₴ · 63 чеки</span></div></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg" style="color:var(--warning)">${ic('warning')}</span><div class="e-text" style="gap:6px"><span class="e-title">Закінчуються 3 товари</span><span class="e-muted" style="font-size:13px">Садова</span></div></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('shopping_cart')}</span><span class="e-title">Каса</span></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('inventory_2')}</span><span class="e-title">Товари</span></div></div>`))

comp('Table', 'Дані', 300, `# Table (TABLE_FRAME)

Список, який порівнюють і сортують (Товари, Облік, Чеки, Покупці, Журнал). **У касі — не таблиця, а плитки (SaleTiles).** Рамка — \`surface\`, \`radius-2xl\` 16, рамка \`edge\` у темній темі — однакова по ВСЬОМУ краю й на всіх кутах. Шапка 40px прилипає, текст \`muted-foreground\` 500, лінія \`border\` під нею. Шапка й уміст УСІХ таблиць — по центру стовпця й по середині рядка (рішення власника 2026-11-18), числа \`tabular-nums\`; назва — перший текстовий стовпець; порожній стовпець не показуємо; порожнє значення — «—». Рядок натискається весь (права панель); наведення — \`accent\` 60%. Кнопки в панелі інструментів таблиці — \`sm\` 36.

- Вузька рамка (відкрито панель, телефон) — другорядні стовпці ховаються (артикул, код, група, закупівля), головні (назва, ціна, кількість) — ніколи.
- Сортування — натиск на заголовок: числа більші → менші → звичайний порядок; кнопки «Скинути» немає.`,
doc(`<div class="e-table"><table><thead><tr><th><span class="e-check"></span></th><th>Назва</th><th>Артикул</th><th class="r">Ціна</th><th class="r">Кількість</th></tr></thead><tbody>
<tr><td><span class="e-check"></span></td><td style="font-weight:500">МОТОРНА ОЛИВА MOTUL 5100 10W-30</td><td class="e-mono e-muted">3374650247001</td><td class="r e-num"><b>121,00 ₴</b></td><td class="r e-num">4 шт</td></tr>
<tr><td><span class="e-check is-on">${ic('check')}</span></td><td style="font-weight:500">ПРОКЛАДКИ ДВИГУНА 156F</td><td class="e-mono e-muted">2000000055763</td><td class="r e-num"><b>230,00 ₴</b><div class="e-cap">5,00 $</div></td><td class="r e-num">10 шт</td></tr>
<tr><td><span class="e-check"></span></td><td style="font-weight:500">ХЛІБ</td><td class="e-muted">—</td><td class="r e-num"><b>32,37 ₴</b></td><td class="r e-num" style="color:var(--warning)">0 шт<div class="e-cap">мін. 1</div></td></tr>
</tbody></table></div>`))

comp('SaleTiles', 'Дані', 360, `# SaleTiles (плитки товарів у касі)

Товари в касі — ПЛИТКАМИ на всіх екранах (\`SaleTiles\` у \`src/pages/sale-page.jsx\`; таблиці в касі більше немає): сітка 2 → 3 (від 640px) → 4 (від 1536px) стовпці через 12px, над нею — пошук і «пігулки» груп.

- Плитка — \`surface\`, \`radius-card\` 16, поле 14, від 128px (від 640px — 144): квадрат 44 (\`radius-lg\` 12) — фото або дві перші літери на \`raised\` → вільне місце → назва 15/600 (до двох рядків) → ціна 15/700 ліворуч і залишок 12 \`muted-foreground\` праворуч.
- Натиск — товар у кошик; у кошику — лічильник праворуч угорі: кружок 28 \`action\` з білим числом.
- Немає залишку — плитка недоступна (60%), назва сіра.
- Наведення — трохи світліше (\`brightness 1.1\`).`,
doc(tiles(8, 4)))

comp('Dialog', 'Вікна', 380, `# Dialog

Вікно (\`src/components/ui/dialog.jsx\`): створити / змінити ОДИН об’єкт, коротка дія з полями. **Налаштувань у вікнах більше немає — це сторінки (SettingsPage)**; лишилось лише вікно прав учасника. Тло \`background\`, рамка \`border\` 1px, \`radius-window\` **24px** (кнопки нижньої панелі за 12px від краю: 12 + 12 — кути зі спільним центром), тінь \`shadow-lg\`; завіса \`overlay\` + розмиття 8px; поява — \`duration-rise\` (підйом 10px).

- Назва \`text-xl\` (дія іменником: «Створення товару») + × праворуч (\`quiet\`, \`icon\`).
- Вміст: поле 16, між частинами 16; прокручується лише він.
- Нижня панель \`DialogFooter\` — ОДИН рядок, кнопки через 16: головна — остання праворуч; \`split\` — ще дія ліворуч («Видалити» \`danger\`). «Скасувати» немає — × або Esc.
- Ширини: \`sm:max-w-md\` (мале), \`-lg\` (звичайне), \`-2xl\` (форма у дві колонки), \`-3xl\` (з переглядом поруч). Телефон — на весь екран.`,
`<div class="e-overlay"><div class="e-dialog"><div class="e-dialog-head"><h2>Нова група</h2><button class="e-btn e-btn--quiet e-btn--icon" aria-label="Закрити">${ic('close')}</button></div><div class="e-dialog-body"><div class="e-field"><span class="e-label">Назва</span><input class="e-input" value="Випічка"></div><div class="e-field"><span class="e-label">Знижка на касі</span><div class="e-seg"><button class="is-on">Як вище</button><button>Заборонено</button><button>Обмежити</button></div></div></div><div class="e-dialog-foot split"><button class="e-btn e-btn--danger">${ic('delete')}Видалити</button><button class="e-btn e-btn--default">Зберегти</button></div></div></div>`)

comp('AlertDialog', 'Вікна', 260, `# AlertDialog

Підтвердження незворотної дії або питання «так / ні»: назва-питання («Видалити товар «…»?», назви в лапках-ялинках) → опис наслідків → «Скасувати» (\`secondary\`) і дія (\`destructive\` для видалення). Видалення важливого (магазин, мережа) — з введенням назви. Інших вікон поверх вікна не відкриваємо — це єдиний виняток.`,
`<div class="e-overlay"><div class="e-dialog" style="max-width:420px"><div class="e-dialog-head"><h2>Звільнити Ірину П.?</h2></div><div class="e-dialog-body"><span class="e-muted">Працівниця одразу вийде з усіх пристроїв і більше не зможе увійти. Її ім’я в чеках і звітах лишиться.</span></div><div class="e-dialog-foot"><button class="e-btn e-btn--secondary">Скасувати</button><button class="e-btn e-btn--destructive">Звільнити</button></div></div></div>`)

comp('SidePanel', 'Вікна', 640, `# SidePanel (кошик, картка товару)

Права панель: компʼютер — колонка \`size-panel\` 384px, тло \`surface\` (напівпрозоре з розмиттям); планшет — виїжджає праворуч; телефон — шторка знизу (\`radius-window\` 24 угорі, «ручка» 40×4), відкривається зеленою смугою «Кошик · N · сума» над вкладками.

Кошик: «Кошик» \`text-xl\` + кнопка зміни (\`sm\`: «● Зміна №…» з меню касових дій) → столи (\`Segmented\`) + «Очистити» → картки рядків (\`radius-card\` 16, тло \`raised\`, поле 12, через 8): назва 600 → «ціна × кількість» \`text-xs\` → «− N +» і сума праворуч; праворуч угорі «%» «Знижка» й «×» «Прибрати» (\`quiet\` \`icon-sm\`). Низ: «Разом» і \`text-total\` → «Знижка на чек» (\`link\`) → «Номер телефону» → спосіб оплати (\`Segmented\`) → «Оплатити …» (\`xl\` 56).`,
`<div style="display:flex;justify-content:flex-end;min-height:100%;background:var(--background)">${cart()}</div>`)

comp('Navigation', 'Навігація', 900, `# Navigation — ліва панель компʼютера (SectionPanel)

Навігація залежить від ШИРИНИ (\`src/components/app/app-nav.jsx\`, \`hooks/use-mobile.js\`): **компʼютер від 1200px** — ця панель \`size-sidebar\` 256px; **планшет 768–1199** — смуга 88px (NavigationRail); **телефон до 768** — верхня смуга й нижні вкладки (NavigationPhone). Висувної лівої панелі на телефоні більше немає. Тло панелі — \`surface\` напівпрозоре з розмиттям.

Будова зверху вниз:
1. **Картка «де я»** (PlaceCard) — ОДИН перемикач місця: \`radius-card\` 16, тло \`raised\` 70%, поле 4 → кнопка: квадрат місця 40 залитий \`action\` (дві літери магазину; мережа — \`domain\`, склад — \`warehouse\`) → назва 15/600 і «мережа · вид» 12 → ⇅ \`unfold_more\` 20; поруч **шестерня** \`settings\` (\`quiet\` 44) — налаштування цього магазину / складу (відкрита сторінка — шестерня залита \`action\`). Натиск на картку — список місць (PlacePicker).
2. Поле **«Пошук»** (40px, прозоре з обведенням \`border\`, лупа 20) — розділи, місця, товари; поруч хмара синхронізації.
3. **Розділи на постійних місцях:** Огляд · Каса · Чеки · Товари · Облік (склад — Огляд · Товари · Облік; окремий магазин — + Покупці). Лічильник нових документів — праворуч у пункті.
4. Група **«Мережа «…»»** (12/600 \`muted-foreground\`, звичайними літерами) з **шестернею мережі** (\`quiet\` \`icon-sm\` 36) → Огляд мережі, Покупці.
5. Лінія → **Головна**, **Журнал**.
6. Унизу (на місці): **Сповіщення** (лічильник), **Заблокувати** (спільний компʼютер), лінія, профіль (аватар 36, ім’я, ⇅ — меню з «Мій акаунт», «Цей пристрій», іншими профілями й «Вийти»).

Пункт (\`NAV_ITEM\`, \`src/components/nav-item.js\`) — той самий і на сторінках налаштувань: **44px**, \`radius-lg\` 12, \`text-nav\` 15/500, значок 18 контурний \`muted-foreground\`; наведення — \`raised\` 60%; **вибраний — увесь пункт залитий \`action\`, білий текст і ЗАЛИТИЙ значок** (лічильник на ньому — білий із зеленим числом). Галочок вибору немає.

Вибрали інше місце — лишаєтесь у тому самому розділі; немає його там — огляд місця. Поза місцем (Головна, Журнал) панель показує останнє місце.`,
`<div class="e-shell">${sidebar('sale')}</div>`)

comp('PlacePicker', 'Навігація', 640, `# PlacePicker — список місць («де я»)

Відкривається карткою «де я» (компʼютер, планшет — спливне вікно 320px праворуч від панелі, \`radius-xl\` 16, тінь \`shadow-lg\`; телефон — шторка знизу «Де ви працюєте», \`radius-window\` 24 угорі). Усі місця людини деревом:

- **«Головна · усі бізнеси»** (пункт 48px, \`home\`) → групи **«Мережа «…»»** (12/600 \`muted-foreground\`): «Огляд мережі», далі її точки → **«Без мережі»** (окремі магазини й склади) → внизу через лінію **«Створити»** (меню: магазин, склад, мережа) і **«Архів»** — дві кнопки \`secondary\` у два стовпці.
- Рядок місця — ОДНА смуга від 56px, \`radius-card\` 16: квадрат 40 (\`raised\`; дві літери, \`domain\` для мережі, \`warehouse\` для складу) → назва 15/600 + вид 12 → **шестерня** його налаштувань (\`quiet\` 44).
- **Вибране місце — уся смуга залита \`action\` разом із шестернею** (квадрат — білий 20%, шестерня — білий 15%, підпис — білий 85%). Галочок немає.
- Наведення — \`raised\` 60%.`,
`<div style="padding:16px;background:var(--background);min-height:100%"><div class="e-popover" role="dialog" aria-label="Де ви працюєте">
${navItem('home', 'Головна · усі бізнеси', false).replace('e-navitem', 'e-navitem e-navitem--tall')}
<div class="e-listtitle">Мережа «Кав’ярні»</div>
<div class="e-placerow"><div class="e-pick"><span class="e-pmark">${ic('domain')}</span><span class="e-pname"><b>Огляд мережі</b><span>3 точки</span></span></div><button class="e-btn e-btn--quiet e-btn--icon e-gear" aria-label="Налаштування «Кав’ярні»">${ic('settings')}</button></div>
<div class="e-placerow is-on"><div class="e-pick" aria-current="true"><span class="e-pmark">СА</span><span class="e-pname"><b>Садова</b><span>Магазин</span></span></div><button class="e-btn e-btn--quiet e-btn--icon e-gear" aria-label="Налаштування «Садова»">${ic('settings')}</button></div>
<div class="e-placerow"><div class="e-pick"><span class="e-pmark">ЦЕ</span><span class="e-pname"><b>Центр</b><span>Магазин</span></span></div><button class="e-btn e-btn--quiet e-btn--icon e-gear" aria-label="Налаштування «Центр»">${ic('settings')}</button></div>
<div class="e-placerow"><div class="e-pick"><span class="e-pmark">${ic('warehouse')}</span><span class="e-pname"><b>Центральний склад</b><span>Склад</span></span></div><button class="e-btn e-btn--quiet e-btn--icon e-gear" aria-label="Налаштування «Центральний склад»">${ic('settings')}</button></div>
<div class="e-listtitle">Без мережі</div>
<div class="e-placerow"><div class="e-pick"><span class="e-pmark">АВ</span><span class="e-pname"><b>Автозапчастини</b><span>Магазин</span></span></div><button class="e-btn e-btn--quiet e-btn--icon e-gear" aria-label="Налаштування «Автозапчастини»">${ic('settings')}</button></div>
<div class="e-listfoot"><button class="e-btn e-btn--secondary">${ic('add')}Створити</button><button class="e-btn e-btn--secondary">${ic('archive')}Архів</button></div>
</div></div>`)

comp('NavigationRail', 'Навігація', 760, `# NavigationRail — смуга планшета (CompactPanel)

Планшет **768–1199px**: смуга \`size-rail\` 88px, тло \`surface\` напівпрозоре.

- Угорі — **кнопка місця**: квадрат 56 (\`radius-card\` 16) залитий \`action\` + назва 11/600 під ним; натиск — той самий список місць (PlacePicker) із шестернями.
- Розділи значками з підписами: пункт **72×60**, \`radius-card\` 16, значок 24 над підписом \`text-2xs\` 11/600; спокійний — \`muted-foreground\`, наведення — \`raised\` 60%; **вибраний — залитий \`action\`, білий, значок залитий**. Порядок: розділи місця → Покупці мережі → Журнал. Лічильник — у куті пункту.
- Унизу — «Сповіщення» (48, червона крапка) і профіль (аватар 40).`,
`<div class="e-shell" style="min-height:740px">${rail()}<div style="flex:1"></div></div>`)

comp('NavigationPhone', 'Навігація', 880, `# NavigationPhone — телефон (PhoneTopBar + MobileTabBar)

Телефон **до 768px**. Висувної панелі немає.

- **Верхня смуга** \`PhoneTopBar\` (тло \`surface\` напівпрозоре, прилипає): кнопка «де я» — квадрат 40 \`action\` → назва місця 16/700 + ⇅ → під нею розділ 12 \`muted-foreground\`; праворуч «Сповіщення» (\`secondary\` \`icon\` 44, \`radius-card\` 16, червона крапка). Натиск на місце — шторка «Де ви працюєте» (PlacePicker).
- **Нижні вкладки** \`MobileTabBar\`: до 4 розділів місця (Каса, Чеки, Товари, Облік) + **«Ще»** (\`more_horiz\`). Вкладка — **ПРЯМОКУТНИК на всю клітинку**, 48px, \`radius-lg\` 12, значок 24 над підписом 11/600, між вкладками 4; лінія \`border\` над смугою. **Вибрана — уся залита \`action\`**, білий підпис і залитий значок.
- **«Ще»** (\`/more\`) — профіль → плитки решти розділів (Головна, Огляд, Покупці, Журнал, Архів) → «Налаштування» ОКРЕМИМИ пунктами, кожен — свій екран: магазин / склад (лише він), мережа (спільне), «Мій акаунт», «Цей пристрій».
- У касі над вкладками — зелена смуга кошика 56px (\`radius-2xl\`, \`shadow-lg\`): «Кошик · N · сума» → шторка кошика.`,
`<div style="padding:16px;background:var(--background);display:flex;justify-content:center"><div class="e-phone">${topbar()}<div style="flex:1;padding:12px 16px;display:flex;flex-direction:column;gap:12px;overflow:hidden"><div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Знайти товар"></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканувати камерою">${ic('barcode_scanner')}</button></div>${pills()}${tiles(6, 2)}</div><div class="e-cartbar">${ic('shopping_cart')}<span class="e-grow">Кошик · 3</span><span class="e-num">185,00 ₴</span></div>${tabbar('sale')}</div></div>`)

const settingsBody = (tabOn = 'terminals') => {
  const T = [['general', 'tune', 'Загальні'], ['links', 'warehouse', 'Склади'], ['terminals', 'point_of_sale', 'Каси й термінали'], ['people', 'group', 'Хто тут працює']]
  return `<main class="e-settings"><header class="e-settings-head"><span class="e-pmark is-accent">СА</span><div class="e-col" style="gap:2px"><h1>Налаштування магазину «Садова»</h1><span class="e-muted">Лише ця точка · мережа «Кав’ярні»</span></div></header>
<div class="e-settings-body"><nav class="e-settings-nav" aria-label="Пункти налаштувань">${T.map(([id, icon, label]) => `<div class="e-navitem e-navitem--tall${id === tabOn ? ' is-on' : ''}"${id === tabOn ? ' aria-current="page"' : ''}>${ic(icon)}<span class="e-grow e-trunc">${label}</span>${id === 'terminals' && id !== tabOn ? '<span class="e-alertdot" aria-label="Потребує уваги"></span>' : ''}</div>`).join('')}
<div class="e-linkcard"><span class="e-iconbox">${ic('domain')}</span><span class="e-text" style="gap:2px"><b style="font:600 15px/22px var(--font-sans)">Мережа «Кав’ярні»</b><span class="e-cap">Команда, каси ФОП, валюти, знижки, бонуси, друк — спільне для всіх 3 точок</span></span>${ic('chevron_right', 'e-muted')}</div></nav>
<div class="e-settings-main"><h2>Каси й термінали</h2><div class="e-list"><div class="e-listrow"><span class="e-iconbox">${ic('point_of_sale')}</span><div class="e-text"><span class="e-title">Каса 1 · ПРРО 4000000099</span><span class="e-cap">бойовий режим · автозакриття 23:00</span></div><span class="e-badge">Працює</span>${ic('chevron_right', 'e-muted')}</div><div class="e-listrow"><span class="e-iconbox">${ic('contactless')}</span><div class="e-text"><span class="e-title">Термінал ПриватБанк</span><span class="e-cap">мережа · 192.168.0.40</span></div><span class="e-badge e-badge--outline">Підключено</span>${ic('chevron_right', 'e-muted')}</div></div><div class="e-row"><button class="e-btn e-btn--secondary">${ic('add')}Підключити термінал</button></div></div></div></main>`
}

comp('SettingsPage', 'Навігація', 640, `# SettingsPage — налаштування сторінками

**У кожного обʼєкта свої налаштування, СТОРІНКАМИ** (\`src/pages/settings-page.jsx\`; «одне спільне місце» власник відхилив 2026-11-19; вікон налаштувань мережі / точки / акаунта більше немає):

| Чиї | Звідки | Адреса | Пункти |
|---|---|---|---|
| магазин / склад | шестерня в картці «де я» й у списку місць | \`…/stores/:id/settings/:tab\` | Загальні · Склади (у складу — Магазини) · Каси й термінали · Хто тут працює; окремий магазин без мережі — увесь його бізнес тут |
| мережа | шестерня біля «Мережа «…»» у панелі, у списку місць | \`/networks/:id/settings/:tab\` | Загальні · Команда · ФОП і каси · Валюти · Заокруглення · Знижки · Бонуси · Друк; внизу — «Магазини й склади» (переходи в налаштування кожної точки) |
| «Мій акаунт» | меню профілю | \`/account/:tab\` | Профіль · Безпека · Ключ КЕП |
| «Цей пристрій» | меню профілю | \`/device/:tab\` | Вигляд · Звук · Принтери · Система · Про програму |

Будова: угорі — **чиє це**: квадрат 56 (\`radius-card\` 16) залитий \`action\` → «Налаштування магазину «…»» \`text-page-title\` 24/700 → підпис 14 \`muted-foreground\` («Лише ця точка · мережа «…»», «Спільне для всіх N точок») → через 24 ліворуч **пункти** (колонка 256, пункт \`NAV_ITEM\` 48px, **вибраний залитий \`action\`**, червона крапка — «потребує уваги»; у точки під пунктами — картка-перехід «Мережа «…»» \`surface\` \`radius-card\`) → через 32 праворуч **вміст пункту** (до 768px): назва \`text-xl\` → блоки й списки з кнопками ПІД полями на своєму місці. Вкладки-перемикачі зберігаються одразу; форма — кнопкою «Зберегти».

Телефон: спершу список пунктів (з \`chevron_right\`), натиснули — вміст пункту з «‹ Назад» (44, \`control\`) замість квадрата.`,
`<div class="e-shell" style="min-height:620px">${settingsBody()}</div>`)

comp('EmptyState', 'Стани', 190, `# EmptyState

Порожньо: значок 32 \`muted-foreground\` → «…поки немає» / «Нічого не знайдено» (14/500) → дія (кнопки 44 через 8, головна перша). У блоці — \`surface\`; \`plain\` — без блоку (кошик порожній); у таблиці — \`EmptyTableRow\` по центру ВИДИМОЇ частини рамки. Немає тупиків: кожне «порожньо / не можна» має кнопку, що робити.`,
doc(`<div class="e-empty">${ic('inventory_2')}<b style="font-weight:500">Товарів поки немає</b><div class="e-row" style="justify-content:center;margin-top:8px"><button class="e-btn e-btn--default">Завантажити з Excel</button><button class="e-btn e-btn--secondary">Шаблон</button></div></div>`))

comp('Badge', 'Стани', 100, `# Badge / CountBadge

\`Badge\` — мітка зі словом: 20px, \`radius-sm\` 8 (прямокутник, не овал), 12/600: \`secondary\` («Працівник», «Власник»), \`outline\` («Призупинено», «Чекає входу»), \`default\` зелена («Просить дозволу»), \`destructive\`. \`CountBadge\` — лічильник: червоний кружок \`destructive\` від 20px, 99+; на залитому пункті навігації — білий із зеленим числом; \`dot\` — лише крапка (смуга планшета, «Сповіщення» на телефоні).`,
doc(`<div class="e-row"><span class="e-badge">Працівник</span><span class="e-badge e-badge--outline">Призупинено</span><span class="e-badge e-badge--default">Просить дозволу</span><span class="e-badge" style="background:var(--destructive);color:#fff">Тест</span><span class="e-count">1</span><span class="e-count">12</span><span style="width:160px">${navItem('assignment', 'Облік', true, '<span class="e-count">2</span>')}</span></div>`))

comp('Alert', 'Стани', 230, `# Alert / Notice / плашка «лише перегляд»

- Помилка поля — під полем \`text-sm destructive\`.
- Помилка / попередження блоку чи пункту налаштувань — \`Alert\` угорі вмісту: рамка \`destructive\` / \`warning\` 50%, \`radius-lg\` — ЄДИНІ блоки з рамкою.
- Подія, що сталася («Збережено», «Чек надруковано», «Немає зв’язку») — \`NoticeHost\`: спливає внизу по центру, зникає за 5 с.
- Працівник у режимі «лише перегляд» — плашка внизу по центру (\`surface\`, \`radius-2xl\`, \`shadow-lg\`): значок → «Роботу призупинено — лише перегляд · …» → головна кнопка «Надіслати запит»; після — «Запит надіслано — чекаємо відповіді власника» з крутилкою.
- Пояснень «що це таке» в інтерфейсі немає.`,
doc(`<div class="e-alert">${ic('error')}<span>Не вдалося зберегти. Спробуйте ще раз.</span></div><div class="e-alert is-warning">${ic('warning')}<span>Обрив зв’язку, коли сума вже на терміналі — перевірте чек термінала.</span></div><div class="e-notice">${ic('pause_circle', 'e-muted')}<span><b style="font-weight:500">Роботу призупинено — лише перегляд</b><span class="e-muted"> · Зверніться до власника</span></span><button class="e-btn e-btn--default">${ic('send')}Надіслати запит</button></div>`))

const ICONS = [
  ['home', 'Головна', 'House'], ['grid_view', 'Огляд', 'LayoutGrid'], ['shopping_cart', 'Каса', 'ShoppingCart'], ['receipt_long', 'Чеки', 'Receipt'],
  ['inventory_2', 'Товари', 'Package'], ['assignment', 'Облік', 'ClipboardList'], ['group', 'Покупці', 'Users'], ['history', 'Журнал', 'History'],
  ['archive', 'Архів', 'Archive'], ['notifications', 'Сповіщення', 'Bell'], ['lock', 'Заблокувати', 'Lock'], ['more_horiz', 'Ще', 'MoreHorizontal'],
  ['domain', 'Мережа', 'Building2'], ['storefront', 'Магазин', 'Store'], ['warehouse', 'Склад', 'Warehouse'], ['settings', 'Налаштування', 'Settings'],
  ['tune', 'Загальні', 'Settings2'], ['unfold_more', 'Змінити місце', 'ChevronsUpDown'], ['search', 'Пошук', 'Search'], ['barcode_scanner', 'Сканер', 'ScanBarcode'],
  ['add', 'Додати', 'Plus'], ['edit', 'Змінити', 'Pencil'], ['delete', 'Видалити', 'Trash2'], ['close', 'Закрити', 'X'],
  ['undo', 'Повернення', 'Undo2'], ['print', 'Друк', 'Printer'], ['table_view', 'Excel', 'FileSpreadsheet'], ['percent', 'Знижка', 'BadgePercent'],
  ['redeem', 'Бонуси', 'Gift'], ['account_tree', 'Групи', 'FolderTree'], ['warning', 'Важливе', 'TriangleAlert'], ['account_balance', 'Декларація', 'Landmark'],
  ['payments', 'Готівка', 'Banknote'], ['credit_card', 'Картка', 'CreditCard'], ['person', 'Профіль', 'UserRound'], ['desktop_windows', 'Цей пристрій', 'Monitor'],
]
comp('Icons', 'Значки', 520, `# Icons — Google Material Symbols Rounded

Усі значки — **Google Material Symbols Rounded** (\`src/components/icons.jsx\`; шрифт лежить у програмі — пакет \`material-symbols\`, працює без інтернету). Кожен значок — \`<svg>\` з одним символом шрифту: розмір і колір — як у звичайного значка (\`size-*\`, \`currentColor\`).

- **Контурні** (\`FILL 0\`, вага 450) скрізь; **вибраний пункт — залитий** (\`FILL 1\`, вага 500): \`aria-current\`, \`data-state=active|on\`, клас \`.ms-on\`.
- Імпорт — з \`@/components/icons\`, імена експортів ті самі, що були в lucide (\`ShoppingCart\` → \`shopping_cart\`); новий символ — \`<Symbol name="point_of_sale" />\`.
- Розміри: 20 у кнопці, 16 у полі пошуку, «пігулці», сегментах і пункті меню, 18 у пункті навігації й квадраті 40, 24 у смузі планшета, вкладці телефона й квадраті 48, 32 у порожньому стані.
- Та сама річ — той самий значок скрізь (таблиця нижче: символ · що · ім’я в коді).`,
doc(`<div class="e-row-16"><span class="e-row">${ic('shopping_cart', 'ms-24')}<span class="e-cap">контурний</span></span><span class="e-row">${ic('shopping_cart', 'ms-24 ms-fill')}<span class="e-cap">вибраний — залитий</span></span></div><div class="e-icons">${ICONS.map(([s, l, n]) => `<div class="e-icon">${ic(s)}<span>${l}<small>${n} · ${s}</small></span></div>`).join('')}</div>`))

comp('ScreenSale', 'Екрани', 960, `# Екран «Каса» — компʼютер (від 1200px)

Ліва панель 256 (картка «де я» з шестернею → пошук → розділи, «Каса» залита) → колонка товарів: пошук на всю ширину (без камери: сканер штрихкодів пише в поле) і «Повернення» → «пігулки» груп → **плитки** 4 в ряд (SaleTiles) → кошик 384 праворуч, головна дія «Оплатити …» 56px внизу. Дивіться Navigation, SaleTiles, SidePanel.`,
`<div class="e-shell" style="height:940px">${sidebar('sale')}<main style="flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;padding:16px 24px;overflow:hidden"><div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Пошук за артикулом, кодом або назвою"></div><button class="e-btn e-btn--secondary">${ic('undo')}Повернення</button></div>${pills()}${tiles(8, 4)}</main>${cart()}</div>`)

comp('ScreenTablet', 'Екрани', 880, `# Екран «Каса» — планшет (768–1199px)

Смуга 88 (кнопка місця 56 → розділи 72×60, «Каса» залита) → пошук і камера (дотиковий екран) → «пігулки» → плитки 3 в ряд → кошик праворуч.`,
`<div class="e-shell" style="height:860px">${rail()}<main style="flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;padding:16px 24px;overflow:hidden"><div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Знайти товар"></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканувати камерою">${ic('barcode_scanner')}</button></div>${pills()}${tiles(6, 3)}</main>${cart(true)}</div>`)

comp('ScreenPhone', 'Екрани', 900, `# Екран «Каса» — телефон (до 768px)

Верхня смуга «де я» + «Сповіщення» → пошук на всю ширину з камерою → «пігулки» груп → плитки 2 в ряд → зелена смуга кошика 56 над вкладками → нижні вкладки (Каса · Чеки · Товари · Облік · Ще), вибрана залита. Вікна — на весь екран, права панель — шторка знизу.`,
`<div style="padding:16px;background:var(--background);display:flex;justify-content:center"><div class="e-phone">${topbar()}<div style="flex:1;padding:12px 16px;display:flex;flex-direction:column;gap:12px;overflow:hidden"><div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Знайти товар"></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканувати камерою">${ic('barcode_scanner')}</button></div>${pills()}${tiles(6, 2)}</div><div class="e-cartbar">${ic('shopping_cart')}<span class="e-grow">Кошик · 3</span><span class="e-num">185,00 ₴</span></div>${tabbar('sale')}</div></div>`)

comp('ScreenSettings', 'Екрани', 960, `# Екран «Налаштування магазину» — компʼютер

Ліва панель (шестерня в картці «де я» залита — відкрито налаштування цього магазину) → сторінка налаштувань: квадрат 56 + «Налаштування магазину «Садова»» + підпис → пункти (вибраний залитий) і картка-перехід «Мережа «…»» → вміст пункту з кнопкою під списком. Дивіться SettingsPage.`,
`<div class="e-shell" style="height:940px">${sidebar('', true)}${settingsBody()}</div>`)

for (const cm of comps) {
  write(`components/${cm.name}/README.md`, cm.readme + '\n')
  write(`components/${cm.name}/preview.html`, `<!-- @dsCard group="${cm.group}" height=${cm.height} -->\n${FONTS}\n${cm.body}\n`)
}

/* ---------------- README і розділи ---------------- */
const readme = `# EBox

EBox — програма для магазинів, складів і мереж в Україні: каса (ПРРО), товари, облік, чеки, покупці й податкова. Цей дизайн-проєкт — **еталон вигляду програми**: кожна кнопка, поле, панель, відступ, колір і текст. Перед будь-якою зміною інтерфейсу звіряйтеся з ним; у коді те саме — \`C:\\EBox\\DESIGN.md\` (розділ 0 — головний) і \`src/index.css\`.

**Дизайн 2026-11-19** — усе зроблено наново (найкраще з Apple, Google, Microsoft і кас); зі старого лишились **лише кольори й світла / темна теми**. Затверджені макети: https://claude.ai/artifact/DuGm8WPUcKdzAvpqcZMrJS.

## Принципи

1. **Один стиль скрізь.** Те саме завдання — той самий компонент. Своїх класів кнопкам, «пігулкам», блокам, рядкам у сторінках не пишемо: лише компонент і його \`variant\` / \`size\`.
2. **Просто.** Кожен екран відповідає на одне питання й має ОДНУ головну дію (зелена \`action\`). Решта дій — сірі (\`control\`).
3. **«Де я» — один перемикач місця** вгорі навігації; розділи (Огляд · Каса · Чеки · Товари · Облік) — завжди на тих самих місцях.
4. **Вибране — залите.** Вибраний пункт, вкладка, місце — увесь залитий \`action\`, білий текст і залитий значок. Галочок вибору немає.
5. **Налаштування — у кожного обʼєкта свої, сторінками** (магазин / склад, мережа, «Мій акаунт», «Цей пристрій»), відкриваються шестернею біля самого обʼєкта.
6. **Навігація за шириною:** телефон (до 768) — верхня смуга + 4 вкладки й «Ще»; планшет (768–1199) — смуга 88; компʼютер (від 1200) — панель 256. Угорі сторінки навігації немає; назва вгорі — лише на сторінках налаштувань.
7. **Розміри:** кнопки й поля 44 (у таблицях і панелях інструментів 36), головна дія каси 56, пункти навігації 44, значок у кнопці 20.
8. **Заокруглення:** 8 дрібне → 12 кнопки й поля → 16 картки, блоки, плитки → 24 вікна й шторки. Кнопки й поля — НЕ овальні.
9. **Глибина — тоном, не тінню.** Вміст (блоки, плитки, таблиці) — непрозорий \`surface\` / \`raised\`; панелі оболонки й спливні списки — напівпрозорі з розмиттям; позаду — м’яке світло \`ambient\`. Тінь — лише в того, що спливає.
10. **Кольори тем не змінюються** без рішення власника: сірі + зелений + сигнальні \`destructive\`, \`warning\`, \`success\`.
11. **Без підказок-пояснень і без гарячих клавіш.** На сторінках — лише назви дій, дані, помилки. Увесь текст — українською.

## Кольори

- Тло сторінки — \`background\`; блок, плитка, панель — \`surface\`; блок у блоці, картка «де я», квадрат товару — \`raised\`; тло кнопки й поля — \`control\` (завжди на тон світліше за те, на чому лежить).
- Текст — \`foreground\`; другорядний — \`muted-foreground\`.
- **Зелений \`action\` (заливка):** головна дія (одна на екран) і ВСЕ вибране — пункт панелі, смуги, вкладка телефона, пункт налаштувань, місце в списку разом із шестернею; квадрат поточного місця; лічильник «у кошику». Білий текст на ньому 4,75:1.
- **Зелений \`primary\`:** увімкнений перемикач і галочка, фокус \`ring\`, зелений значок у рядку. Не для прикрас.
- **Червоний \`destructive\` — лише:** видалити / звільнити / відключити, помилка, прострочено, лічильник сповіщень, крапка «потребує уваги».
- **Жовтий \`warning\` — лише:** увага без помилки (закінчується, строк скоро). **\`success\`** — стан «добре» в тексті.
- Лінії між рядками — \`border\`; наведення й вибраний рядок таблиці — \`accent\`.
- Тема — «Вигляд» у «Цей пристрій»: як у системі / світла / темна. Перевіряти в обох.

## Текст

Шрифт — **Inter** (\`@fontsource-variable/inter\`, лежить у програмі) → системний. Коди — моноширинний. Усі числа, суми, дати — \`tabular-nums\`. Ролі (див. Typography): \`text-total\` 28/800 — підсумкова сума; \`text-page-title\` 24/700 — назва сторінки налаштувань; \`text-section\` 22 — назва розділу сторінки; \`text-xl\` 20 — назва вікна, панелі, пункту налаштувань; \`text-action\` 17 — «Оплатити»; \`text-nav\` 15 — пункт навігації, кнопка, поле, назва плитки й місця; \`text-sm\` 14 — усе звичайне; \`text-xs\` 12 — описи й назви груп («Мережа «…»» 600); \`text-2xs\` 11/600 — підписи вкладок телефона й смуги планшета.

Тексти: кнопка — дієслово в інфінітиві («Зберегти», «Додати товар»); назва вікна — дія іменником («Створення товару»); сторінка налаштувань — «Налаштування магазину «Назва»»; підтвердження — питання («Видалити магазин «Назва»?», лапки-ялинки); порожньо — «…поки немає» / «Нічого не знайдено»; помилка — що сталося + що зробити («Не вдалося зберегти. Спробуйте ще раз.»). Апостроф ’, тире —, три крапки …; гроші \`1 234,50 ₴\`, дата \`14.11.26\`, час \`20:41\`. Необов’язкове поле — «(необов’язково)», зірочок немає.

## Відступи, розміри, заокруглення

- Край сторінки → вміст 16 (телефон), 24 (від 768px); край блока, вікна, панелі → вміст 16; блок → блок 16; плитки товарів 12; розділ → розділ 32; підпис → поле 8; кнопки в рядку 16 (у ряду «пігулок» 8); пункти навігації 4.
- Відстань задає батько (\`gap\`), зовнішніх \`margin\` немає.
- Розміри: кнопка / поле / пункт навігації 44; \`sm\` 36; «пігулка», сегменти, «− N +» 40; пункт налаштувань і вкладка телефона 48; рядок місця 56; головна дія каси 56; на дотиковому екрані все — від 44.
- Заокруглення: 8 (мітка, пункт сегментів і меню) · 12 (кнопка, поле, «пігулка», пункт навігації, вкладка телефона, квадрат місця 40) · 16 (блок, плитка, таблиця, картка «де я», рядок місця, пункт смуги, меню) · 24 (вікно, шторка). Кружки — лише аватар, лічильник, перемикач.
- Тінь \`shadow-lg\` — лише в того, що спливає.

## Значки

**Google Material Symbols Rounded** (\`src/components/icons.jsx\`, шрифт у програмі): контурні, **вибраний пункт — залитий** (FILL 1). 20 у кнопці, 16 у полі пошуку й «пігулці», 18 у пункті навігації й квадраті 40, 24 у смузі планшета, вкладці телефона й квадраті 48, 32 у порожньому стані. Та сама річ — той самий значок: Головна \`home\`, Огляд \`grid_view\`, Каса \`shopping_cart\`, Чеки \`receipt_long\`, Товари \`inventory_2\`, Облік \`assignment\`, Покупці \`group\`, Журнал \`history\`, Архів \`archive\`, Сповіщення \`notifications\`, мережа \`domain\`, магазин \`storefront\`, склад \`warehouse\`, налаштування \`settings\`, змінити місце \`unfold_more\`, пошук \`search\`, сканер \`barcode_scanner\`, ще \`more_horiz\`, видалити \`delete\`, закрити \`close\` (повна таблиця — компонент Icons). Лого — зелений квадрат 32 (\`brand-mark\`, заокруглення 9) з білою «E» лініями (група Logos).

## Стани й рух

Наведення: кнопки й плитки трохи світліше; рядки — \`accent\` 60%; пункти навігації — \`raised\` 60%. Натискання НЕ змінює розмір. Фокус — \`ring\` 2px. **Вибране: пункт навігації, вкладка, місце, пункт налаштувань — залиті \`action\` з білим текстом і залитим значком**; «пігулка» — \`foreground\` на \`background\`; сегмент — \`background\`; рядок таблиці — \`accent\`. Недоступне — \`opacity-disabled\` + причина в підказці. Йде робота — крутилка в кнопці й «…ємо…» («Зберігаємо…»). Рух: кнопки 150 мс; вікно — підйом 10px за 320 мс; пункт налаштувань — поява за 200 мс; «Зменшити рух» у системі — без руху.

## Адаптивність

| Ширина | Навігація | Що ще |
|---|---|---|
| до 768px (телефон) | верхня смуга («де я» + сповіщення), нижні вкладки: до 4 розділів + «Ще» | плитки в касі 2 в ряд; вікна на весь екран; права панель — шторка; налаштування — список → пункт; камера-сканер |
| 768–1199px (планшет) | смуга 88px: кнопка місця 56, розділи значками з підписами | плитки 3 в ряд; права панель — колонкою; камера-сканер на дотиковому екрані |
| від 1200px (компʼютер) | панель 256px: картка «де я» + шестерня, пошук, розділи, група мережі, Головна, Журнал | плитки 3–4 в ряд; без камери — сканер штрихкодів пише в пошук |

Таблиця з відкритою панеллю ніколи не обрізається: другорядні стовпці ховаються. Перевіряти на 390, 820, 1280, 1440px і масштабі 150%.

## Як користуватися

Розділи далі: **Що брати в якому випадку** (дерево рішень), **Екрани** (будова кожного екрана й рішення власника). Компоненти — у Components (кожен з описом і живим прев’ю в обох темах), серед них оболонка: Navigation, PlacePicker, NavigationRail, NavigationPhone, SettingsPage, і екрани Каси для трьох ширин. Токени — Colors, Typography, Spacing, Radius, Size. Група Screens — скріншоти СТАРОГО дизайну (до 2026-11-19), лише для історії.
`
write('README.md', readme)

write('decisions.md', `# Що брати в якому випадку

## Де показати

| Ситуація | Що | Приклад |
|---|---|---|
| Розділ місця, куди ходять щодня | сторінка — пункт навігації на постійному місці | Огляд, Каса, Чеки, Товари, Облік |
| Змінити місце (магазин, склад, мережу) | картка «де я» → список місць (PlacePicker) | Садова → Центр |
| Подробиці вибраного рядка, сторінку видно поруч | права панель SidePanel | товар, чек, документ, покупець |
| Створити / змінити ОДИН об’єкт; коротка дія з полями | вікно Dialog | новий товар, група, знижка, працівник |
| Налаштування обʼєкта | **сторінка налаштувань цього обʼєкта** (SettingsPage) — шестерня біля нього | магазин, склад, мережа, «Мій акаунт», «Цей пристрій» |
| Права учасника | вікно прав учасника (єдине вікно з групами) | «Учасник» |
| 2–4 вигляди одного вмісту | Segmented угорі вмісту | валюти / криптовалюти |
| Незворотна дія або «так / ні» | AlertDialog | «Видалити товар «…»?» |
| Документ / фото на весь екран | FullscreenView / ReceiptPreview | чек, Z-звіт |
| Вибір дати | календар біля поля (телефон — шторка) | свій період |
| Подія, що сталася | NoticeHost, без вікна | «Збережено» |

Вікно не відкриває інше вікно поверх себе (крім підтвердження). Після оплати вікна немає — результат у кошику. Налаштувань у вікнах немає.

## Де шестерня

| Чиї налаштування | Шестерня |
|---|---|
| поточний магазин / склад | у картці «де я» (панель компʼютера); у списку місць біля кожного місця; на телефоні — «Ще» → «Магазин «…»» |
| мережа | біля назви групи «Мережа «…»» у панелі; у списку місць біля «Огляд мережі»; на телефоні — «Ще» → «Мережа «…»» |
| мій акаунт, цей пристрій | меню профілю (аватар унизу панелі); на телефоні — «Ще» |

Відкрита сторінка налаштувань — її шестерня залита \`action\`.

## Пункти чи ні

- Пункти ліворуч (колонка 256) — лише сторінки налаштувань; на телефоні — список пунктів, натиснули — вміст.
- Сегменти — 2–4 рівноправні вигляди одного вмісту.
- «Пігулки» — фільтр списку (відбирає рядки й плитки, будову не міняє).
- Інакше — без вкладок: усе на одному екрані блоками зверху вниз.

## Яка кнопка і де

| Місце | Порядок |
|---|---|
| Рядок інструментів сторінки | пошук ліворуч на все вільне місце → (камера — лише дотиковий екран) → фільтри → дії \`secondary\` → головна \`default\` — ОСТАННЯ праворуч; не вміщається — рядком нижче |
| Панель інструментів таблиці | кнопки \`sm\` 36 |
| Нижня панель вікна | ліворуч \`danger\` / допоміжне, праворуч головна |
| Пункт налаштувань | кнопки ПІД полями / списком, на своєму місці |
| Нижня панель правої панелі | ліворуч «Видалити», праворуч кнопки-іконки (друк, змінити — зелена) |
| Рядок списку | праворуч одна кнопка-іконка «⋯» (меню дій) або \`chevron_right\` |
| Картка в панелі | праворуч угорі кнопки-іконки 36 (\`quiet\`) у полі картки |
| Порожній стан | по центру під написом, головна перша |
| Головна дія, що завершує роботу | \`xl\` 56 на всю ширину внизу |

Головна (зелена) на екрані — одна. Небезпечна — \`danger\`, завжди з підтвердженням.

## Як вибирати значення

| Що | Компонент |
|---|---|
| увімкнено / вимкнено, діє одразу | Switch (SwitchRow) |
| 2–4 короткі варіанти, міняють режим | Segmented |
| 2–8 фільтрів списку або швидкі значення | Pill у PillRow |
| 5+ варіантів, довгі назви, мало місця | Select |
| кілька рядків для однієї дії | Checkbox → блок «Вибрано N» з діями |
| дії, а не значення | DropdownMenu за «⋯» |
| пункт навігації, місце, вкладка | заливка \`action\` (НЕ галочка) |
| довгий список (товари, люди) | пошук із результатами |
| число з одиницею / валютою | AddonField |
| дата | поле + календар |

## Коли зберігати

- Перемикачі, списки, сегменти в налаштуваннях — одразу, без кнопки; помилка — Alert угорі пункту.
- Форма (як «Загальні» чи вікно) — кнопкою «Зберегти» / «Створити» / «Додати»; під час збереження — «Зберігаємо…».

## Як повідомити

Помилка в полі — під полем. Не вдалося зберегти / отримати — Alert у тому ж блоці з «Спробуйте ще раз». Подія — NoticeHost. Небезпечне — AlertDialog. Пояснень «що це таке» — немає.
`)

write('screens.md', `# Екрани

Дизайн 2026-11-19. Живі прев’ю — компоненти ScreenSale (компʼютер), ScreenTablet, ScreenPhone, ScreenSettings; оболонка — Navigation, PlacePicker, NavigationRail, NavigationPhone, SettingsPage.

## Оболонка

- **Компʼютер (від 1200px):** ліва панель 256 — картка «де я» (квадрат місця зеленим → назва → «мережа · вид» → ⇅) і шестерня налаштувань місця → «Пошук» і хмара синхронізації → Огляд · Каса · Чеки · Товари · Облік → «Мережа «…»» з шестернею мережі (Огляд мережі, Покупці) → лінія → Головна, Журнал → унизу Сповіщення, Заблокувати, профіль.
- **Планшет (768–1199):** смуга 88 — кнопка місця 56 → ті самі розділи значками з підписами (72×60) → Сповіщення, профіль.
- **Телефон (до 768):** верхня смуга — «де я» (назва 16/700, розділ під нею) і «Сповіщення»; унизу — до 4 вкладок розділів + «Ще». Вибрана вкладка — прямокутник, залитий зеленим.
- Вибраний розділ скрізь — залитий \`action\`, значок залитий.

## Каса

Пошук на всю ширину (компʼютер — без камери, сканер штрихкодів пише в поле; телефон і планшет — кнопка камери) і «Повернення» → «пігулки» груп → **плитки товарів** (2 → 3 → 4 в ряд): квадрат фото / двох літер → назва → ціна й залишок; у кошику — зелений лічильник на плитці. Кошик праворуч (384; планшет — вужчий): «Кошик» → «● Зміна №…» → столи → картки рядків → «Разом» → «Знижка на чек» → «Номер телефону» → спосіб оплати → «Оплатити …» 56. Після оплати вікна немає: у кошику — зелене коло з галочкою, «Чек №… проведено», «Решта» 28px, «Друкувати» / «Відкрити чек» / «Е-чек». Телефон: зелена смуга «Кошик · N · сума» над вкладками → шторка кошика.

## Огляд місця й «Головна»

«Огляд» — перший розділ місця: «Почнімо» (кроки до першого чека; перший незроблений — зелена кнопка) → «Сьогодні» (тривоги: «Закінчуються N товарів») → плитки розділів (FolderTile, 4 в ряд від 1280px). «Головна» — усі бізнеси людини разом. Назви сторінки вгорі немає.

## Товари

Пошук → «Усі групи» → «Закінчується · N» (жовта «пігулка») → «Групи», «Excel ⌄», «Додати товар» (головна, остання). Таблиця: ☐ → Назва → Артикул → Код → Група → Закупівля → Ціна → Кількість. Нижче мінімуму — кількість жовтим і «мін. N». Вибрали галочками — блок «Вибрано N товарів»: «Група» · «Етикетки» · «Видалити» → ×. Рядок → права панель картки товару.

## Чеки

Пошук (по всіх часах) → «пігулки» періоду «Сьогодні · Вчора · 7 днів · 30 днів · Усі» → вид «Усі події · Продажі · Повернення · Готівка · Картка» → підсумок рядком → таблиця подій (дата, час, подія, каса, від імені касира, хто провів, номер, оплата, сума).

## Облік

Документи складу (прихід, списання, переміщення, інвентаризація) таблицею; лічильник нових документів — у пункті «Облік» навігації. Головна дія документа — «Провести …» (\`xl\` 56).

## Покупці

Розділ мережі (група «Мережа «…»» у панелі) або окремого магазину. Пошук → «Excel ⌄» → «Додати покупця» (головна) → «пігулки» Усі · З бонусами · Зі знижкою · Не купували 60 днів · Без покупок → таблиця: Покупець · Телефон · Знижка · Бонуси · Покупок · Сума покупок · Остання покупка. Рядок → права панель. Знижка покупця діє на касі сама.

## Журнал

Хто, коли й що зробив (записи складає сервер). Пошук → «Усі місця» → «Усі люди» → «пігулки» виду (Усе · Важливе · Каса · Ціни · Товари · Облік · Покупці · Налаштування) → таблиця: значок дії (квадрат 40; важливе — жовтим) · Коли · Хто · Що · Де. Нові зверху по 100 → «Показати ще».

## Налаштування

Сторінки, у кожного обʼєкта свої (див. SettingsPage): магазин / склад — Загальні · Склади · Каси й термінали · Хто тут працює (+ перехід «Мережа «…»»); мережа — Загальні · Команда · ФОП і каси · Валюти · Заокруглення · Знижки · Бонуси · Друк (+ «Магазини й склади»); «Мій акаунт» — Профіль · Безпека · Ключ КЕП; «Цей пристрій» — Вигляд · Звук · Принтери · Система · Про програму. Угорі — квадрат 56 зеленим, «Налаштування магазину «…»» 24/700, підпис; ліворуч пункти (вибраний залитий), праворуч вміст із кнопками під полями. Телефон — список пунктів → пункт із «‹».

## Ще (телефон)

Профіль → плитки решти розділів (Головна, Огляд, Покупці, Журнал, Архів) → «Налаштування» окремими пунктами: «Магазин «…»», «Мережа «…»», «Мій акаунт», «Цей пристрій».

## Електронний чек

Після оплати — «Е-чек» поруч із «Друкувати» / «Відкрити чек»; у «Чеках» — кнопка-іконка в панелі чека. Вікно: QR на білому тлі → посилання + «Скопіювати» → Viber · Telegram · Пошта · SMS · «Поділитися». Сторінка покупця без входу: чек як надрукований по центру → «Друкувати / зберегти PDF».

## Звіти

Сторінку «Звіти» приховано 2026-11-19 (рішення власника): у меню й за адресою її немає; код лишається в git.

## Працівник «лише перегляд»

Неробочий час або призупинено: програма відкрита, змінювати нічого не можна. Внизу по центру — плашка з «Надіслати запит»; власник бачить запит у «Сповіщеннях», на аватарі (лічильник) і в меню профілів, у «Команді» мережі — мітку «Просить дозволу»; «Дозволити» / «Відхилити».
`)

write('assets/Logos/README.md', '# Logos\n\nЗначок EBox: зелений (`brand-mark` #7ab72b) заокруглений квадрат 32 (заокруглення 9) з білою «E» з трьох ліній (товщина 2,5, заокруглені кінці). Той самий — у favicon, на робочому столі, в панелі завдань і треї. Не перефарбовувати, не розтягувати; на темному й світлому тлі — однаковий.\n')
write('assets/Screens/README.md', '# Screens\n\n**Старий дизайн (до 2026-11-19) — лише для історії, НЕ еталон.** Скріншоти справжньої програми листопада 2026 (1440×900 і телефон 390×844): ліва панель з деревом місць, значки lucide, кнопки 40px. Новий вигляд — живі прев’ю в Components: ScreenSale, ScreenTablet, ScreenPhone, ScreenSettings.\n')
console.log('components', comps.length)

/* ---------------- обкладинка ---------------- */
write('components/Cover/preview.html', `<!-- @dsCard height=300 -->
<div class="cv">
<!-- derivation:
 blocks: action (240×168, radius-card 16) · surface (168×120, radius-card 16) · raised (120×72, radius-lg 12) · brand-mark (96×96, radius-card 16) · warning (48×48, radius-lg 12) — блоки кратні space-6 (24)
 arrangement: модульна сітка праворуч від x=480, крок 24 (space-6); зелений блок — як залитий вибраний пункт; ряди «кнопок» 44 з радіусом 12
 pattern row: «geometric, modular, dense UI → tiles cut by the radius tokens» — EBox це щільний POS-інтерфейс із плиток і кнопок 44px
 steps/radii: space-2 8, space-6 24, size-control 44; radius-lg 12, radius-card 16, radius-window 24 -->
<svg viewBox="0 0 960 300" width="960" height="300" aria-hidden="true">
<rect class="g" x="0" y="0" width="960" height="300"/>
<rect class="b-pri" x="504" y="24" width="240" height="168" rx="16"/>
<rect class="b-sur" x="768" y="24" width="168" height="120" rx="16"/>
<rect class="b-ras" x="768" y="168" width="120" height="72" rx="12"/>
<rect class="b-brand" x="504" y="216" width="96" height="96" rx="16"/>
<rect class="b-warn" x="912" y="168" width="48" height="48" rx="12"/>
<g class="t">
<rect x="624" y="216" width="44" height="44" rx="12"/><rect x="676" y="216" width="44" height="44" rx="12"/><rect x="728" y="216" width="44" height="44" rx="12"/>
<rect x="624" y="268" width="96" height="44" rx="12"/><rect x="728" y="268" width="44" height="44" rx="12"/><rect x="780" y="268" width="44" height="44" rx="12"/><rect x="832" y="268" width="104" height="44" rx="12"/>
<rect x="528" y="48" width="44" height="44" rx="12" class="on"/><rect x="580" y="48" width="44" height="44" rx="12" class="on"/>
<rect x="792" y="48" width="120" height="44" rx="12"/><rect x="792" y="100" width="88" height="24" rx="8"/>
</g>
</svg>
<div class="txt"><div class="name">EBox</div><div class="tag">Каса, товари, облік і покупці для магазинів і мереж</div></div>
</div>
<style>
.cv{position:relative;width:960px;height:300px;background:var(--background);overflow:hidden;font-family:var(--font-display)}
.cv svg{position:absolute;inset:0}
.g{fill:var(--background)}
.b-pri{fill:var(--action)}
.b-sur{fill:var(--surface)}
.b-ras{fill:var(--raised)}
.b-brand{fill:var(--brand-mark)}
.b-warn{fill:var(--warning)}
.t rect{fill:var(--raised)}
.t rect.on{fill:var(--primary-foreground);opacity:.9}
.txt{position:absolute;left:48px;bottom:40px;max-width:420px}
.name{font-size:120px;line-height:.92;font-weight:800;letter-spacing:-0.04em;color:var(--foreground)}
.tag{margin-top:16px;font-family:var(--font-sans);font-size:14px;color:var(--muted-foreground)}
</style>
`)

/* ---------------- індекс ---------------- */
const now = new Date().toISOString()
const asset = (name, id, size, type) => ({ name, blob: id, size, type })
const index = {
  v: 3,
  layout: 'files',
  // маркер створення — як прочитано з дизайн-системи, не міняється
  createdOnFiles: { v: 1, at: '2026-11-18T08:38:45.374Z' },
  title: 'EBox',
  namespace: 'EBox',
  libraries: [],
  sections: {},
  groups: ['Logos', 'Screens'],
  assetGroups: {
    Logos: { name: 'Logos', tile: 'm', order: ['ebox-mark.svg'], files: { 'ebox-mark.svg': asset('ebox-mark.svg', 'a9914da363af27305c3e732ded631536', 255, 'image/svg+xml') } },
    Screens: {
      name: 'Screens',
      tile: 'l',
      order: ['screen-sale-dark.png', 'screen-sale-light.png', 'screen-products-dark.png', 'screen-home-dark.png', 'screen-home-light.png', 'screen-receipts-dark.png', 'screen-reports-dark.png', 'screen-settings-dark.png', 'screen-phone-sale.png', 'screen-phone-products.png'],
      files: {
        'screen-home-dark.png': asset('screen-home-dark.png', '9461619f562c9d66ecb6dffe95a0778f', 136883, 'image/png'),
        'screen-home-light.png': asset('screen-home-light.png', '7e58a5c573d50388d91a7e176a4fae15', 148083, 'image/png'),
        'screen-sale-dark.png': asset('screen-sale-dark.png', 'e964d9b895e3a6f10aa4c163651c9229', 199645, 'image/png'),
        'screen-sale-light.png': asset('screen-sale-light.png', '3c7a7c9a150f821774b971446572b00c', 202617, 'image/png'),
        'screen-products-dark.png': asset('screen-products-dark.png', 'af8ee3e71faee6bc89ce35c254d89b1b', 180389, 'image/png'),
        'screen-receipts-dark.png': asset('screen-receipts-dark.png', '14b65bee1e0626f226879b6f89628766', 110279, 'image/png'),
        'screen-reports-dark.png': asset('screen-reports-dark.png', 'df783d4fc9180d110005bcec98ba6a2d', 121609, 'image/png'),
        'screen-settings-dark.png': asset('screen-settings-dark.png', 'e6f78e72953e89cb16f578a5288940f5', 97687, 'image/png'),
        'screen-phone-sale.png': asset('screen-phone-sale.png', '6d5c982f40f74cb979a641a1f32b2668', 84218, 'image/png'),
        'screen-phone-products.png': asset('screen-phone-products.png', 'fae22d53b98fd200fa49f25192d47da1', 69657, 'image/png'),
      },
    },
  },
  blobs: {},
  docs: { sections: [] },
  lastChange: { by: 'Claude', at: now, via: 'Claude Code', note: 'Дизайн 2026-11-19: навігація «де я» за шириною, налаштування сторінками, Material Symbols Rounded, Inter, розміри 44/36/56, заокруглення 8/12/16/24, вибране залите акцентом, плитки в касі' },
}
write('design-system.json', JSON.stringify(index, null, 2))
console.log('index ok')
