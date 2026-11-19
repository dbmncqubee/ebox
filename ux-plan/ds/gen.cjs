// Генератор файлів дизайн-системи EBox (Claude Design) з коду програми: src/index.css, src/components, DESIGN.md.
const fs = require('fs')
const path = require('path')
const OUT = path.join(__dirname, 'project')
const write = (p, text) => {
  const f = path.join(OUT, p)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
const B = {
  mark: '/_blob/a9914da363af27305c3e732ded631536',
  homeDark: '/_blob/9461619f562c9d66ecb6dffe95a0778f',
  homeLight: '/_blob/7e58a5c573d50388d91a7e176a4fae15',
  saleDark: '/_blob/e964d9b895e3a6f10aa4c163651c9229',
  saleLight: '/_blob/3c7a7c9a150f821774b971446572b00c',
  products: '/_blob/af8ee3e71faee6bc89ce35c254d89b1b',
  receipts: '/_blob/14b65bee1e0626f226879b6f89628766',
  reports: '/_blob/df783d4fc9180d110005bcec98ba6a2d',
  settings: '/_blob/e6f78e72953e89cb16f578a5288940f5',
  phoneSale: '/_blob/6d5c982f40f74cb979a641a1f32b2668',
  phoneProducts: '/_blob/fae22d53b98fd200fa49f25192d47da1',
}

/* ---------------- tokens.json ---------------- */
const c = (name, light, dark, usage) => ({ name, value: dark ? { light, dark } : light, usage })
const tokens = {
  name: 'EBox',
  version: 1,
  meta: { source: 'code', repo: 'C:\\EBox (local)', paths: { tokens: ['src/index.css'], docs: ['DESIGN.md'] }, synced: '2026-11-18' },
  color: {
    themes: [{ id: 'light', name: 'Світла' }, { id: 'dark', name: 'Темна' }],
    tokens: [
      c('background', 'oklch(1 0 0)', 'oklch(0.145 0 0)', 'Тло сторінки й вікна. На ньому — блоки (surface).'),
      c('foreground', 'oklch(0.145 0 0)', 'oklch(0.985 0 0)', 'Основний текст на background, surface, raised.'),
      c('surface', 'oklch(0.96 0 0)', 'oklch(0.205 0 0)', 'Блок сторінки (Block, ListBox, таблиця, плитка) і панелі оболонки (ліва панель, кошик). Клас .surface у коді бере тон сам за глибиною.'),
      c('raised', 'oklch(0.922 0 0)', 'oklch(0.269 0 0)', 'Блок у блоці; вибраний пункт навігації; тло кнопок і полів усередині surface.'),
      c('control', '{surface}', '{surface}', 'Тло кнопки, поля, «пігулки», сегментів, квадрата значка — завжди на тон світліше за те, на чому лежить: на background = surface, у surface = raised, у raised = surface (у коді --control міняється сам).'),
      c('muted-foreground', 'oklch(0.5 0 0)', 'oklch(0.708 0 0)', 'Другорядний текст, підписи, значки в спокої. Контраст ≥4.5:1 на background, surface і raised в обох темах (WCAG 2.2).'),
      c('primary', 'oklch(0.648 0.2 131.684)', 'oklch(0.648 0.2 131.684)', 'Зелений EBox #65A30D: вибране, «увімкнено», зелений значок вибраного пункту, фокус, лічильник у кошику. Тло зеленої КНОПКИ — action (темніший, для контрасту тексту).'),
      c('action', 'oklch(0.54 0.18 131.684)', 'oklch(0.54 0.18 131.684)', 'ТЛО зеленої кнопки (головна дія) і зелене посилання у світлій темі: білий текст на ньому 4,75:1 (WCAG AA).'),
      c('primary-foreground', 'oklch(1 0 0)', 'oklch(1 0 0)', 'Текст і значки на primary (див. примітку до primary про контраст).'),
      c('destructive', 'oklch(0.577 0.245 27.325)', 'oklch(0.704 0.191 22.216)', 'Видалити / звільнити / помилка / прострочено. Текст кнопки danger, рамка Alert, лічильник CountBadge.'),
      c('warning', '#d97706', '#fbbf24', 'Увага без помилки: «Закінчується», «строк скоро», мінімальний залишок. Текст і значок, не тло.'),
      c('success', '#059669', '#34d399', 'Стан «добре» в тексті (знижка застосована, подано). Не дія — для дії primary.'),
      c('border', 'oklch(0.922 0 0)', 'oklch(0.269 0 0)', 'Лінії між рядками списку й таблиці (divide-y), лінія під шапкою таблиці, рамка вікна 1px.'),
      c('accent', 'oklch(0.94 0 0)', 'oklch(0.269 0 0)', 'Наведення й вибраний рядок у списку / таблиці (60% прозорості при наведенні).'),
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
      sans: '"Segoe UI Variable Text", "Segoe UI Variable", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      display: '"Segoe UI Variable Display", "Segoe UI Variable", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
      mono: 'ui-monospace, "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace',
    },
    groups: [
      {
        name: 'Великі числа й назви',
        family: 'display',
        styles: [
          { name: 'text-total', fontSize: '28px', lineHeight: 1, fontWeight: 800, letterSpacing: '-0.03em', sample: '729,00 ₴', usage: 'Підсумкова сума: «Разом», «До сплати», «Решта», «До повернення»; назва сторінки-повідомлення. tabular-nums.' },
          { name: 'text-2xl', fontSize: '24px', lineHeight: '32px', fontWeight: 600, sample: '5,50 $', usage: 'Показник у плитці (StatTile), ціна в картці товару.' },
          { name: 'text-section', fontSize: '22px', lineHeight: '28px', fontWeight: 600, letterSpacing: '-0.015em', sample: 'Сьогодні', usage: 'Назва розділу сторінки («Почнімо», «Сьогодні», «Мережі»).' },
        ],
      },
      {
        name: 'Назви',
        family: 'sans',
        styles: [
          { name: 'text-xl', fontSize: '20px', lineHeight: '26px', fontWeight: 600, letterSpacing: '-0.025em', sample: 'Налаштування магазину', usage: 'Назва вікна, підтвердження, правої панелі.' },
          { name: 'text-lg', fontSize: '18px', lineHeight: '28px', fontWeight: 600, sample: '363,00 ₴', usage: 'Проміжна сума.' },
          { name: 'text-action', fontSize: '17px', lineHeight: '24px', fontWeight: 600, sample: 'Оплатити 729,00 ₴', usage: 'Текст головної дії екрана (кнопка xl).' },
          { name: 'text-nav', fontSize: '15px', lineHeight: '22px', fontWeight: 500, sample: 'Товари', usage: 'Пункт лівої панелі й вкладка налаштувань; назва плитки декларації.' },
        ],
      },
      {
        name: 'Інтерфейс',
        family: 'sans',
        styles: [
          { name: 'text-sm', fontSize: '14px', lineHeight: '20px', fontWeight: 400, sample: 'Пошук за артикулом, кодом або назвою', usage: 'Звичайний текст, кнопки (500), поля, клітинки таблиці, назва блоку (500).' },
          { name: 'text-label', fontSize: '14px', lineHeight: 1, fontWeight: 500, sample: 'Назва магазину', usage: 'Підпис над полем (Label).' },
          { name: 'text-small', fontSize: '13px', lineHeight: '18px', fontWeight: 500, sample: 'Сьогодні', usage: 'Підпис під назвою сторінки; дрібні значення.' },
          { name: 'text-xs', fontSize: '12px', lineHeight: '16px', fontWeight: 400, sample: 'Магазин · 18.11.26, 09:37', usage: 'Опис під назвою в рядку, примітка (muted-foreground).' },
          { name: 'type-overline', fontSize: '11px', lineHeight: 1, fontWeight: 700, letterSpacing: '0.04em', sample: 'ВАШІ МІСЦЯ', usage: 'Заголовок групи (ліва панель, налаштування, меню місць): ВЕЛИКИМИ, muted-foreground.' },
          { name: 'text-2xs', fontSize: '11px', lineHeight: '16px', fontWeight: 600, sample: 'Каса', usage: 'Підпис нижньої вкладки телефона, вузької панелі.' },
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
      { name: 'space-1', value: '4px', usage: 'Назва → дрібний підпис; пункти меню одне під одним; поле сегментів і списку.' },
      { name: 'space-1-5', value: '6px', usage: 'Лише «назва → опис» у плитці й рядку налаштувань.' },
      { name: 'space-2', value: '8px', usage: 'Підпис → поле → помилка; значок → текст у кнопці; «пігулки»; рядки кошика; плитки товарів.' },
      { name: 'space-3', value: '12px', usage: 'Рядок списку зверху / знизу; поле картки в панелі; текст у полі від краю.' },
      { name: 'space-4', value: '16px', usage: 'Край блока, вікна, панелі → вміст; блок → блок; поле → поле; кнопки в рядку інструментів і нижній панелі вікна; край сторінки до 1024px.' },
      { name: 'space-6', value: '24px', usage: 'Край сторінки від 1024px.' },
      { name: 'space-8', value: '32px', usage: 'Розділ сторінки → розділ («Почнімо» → «Сьогодні» → плитки).' },
    ],
  },
  radius: {
    note: 'Кути зі спільним центром: кут рамки = кут елемента + поле (меню 12 + 4 → 16; сегменти 8 + 4 → 12). Кнопки й поля — НЕ овальні.',
    tokens: [
      { name: 'radius-sm', value: '8px', usage: 'Мітка зі словом (Badge); пункт сегментів.' },
      { name: 'radius-md', value: '10px', usage: 'Квадрат значка 40.' },
      { name: 'radius-lg', value: '12px', usage: 'Кнопка, кнопка-іконка, поле, список вибору, «пігулка», плитка періоду, «− N +», смуга сегментів, пункт меню; пункт навігації (ліва панель, вкладки налаштувань) і «Вийти з акаунта».' },
      { name: 'radius-card', value: '12px', usage: 'Усі блоки й панелі заокруглені як кнопки — 12px (рішення власника 2026-11-18). Картка всередині панелі (рядок кошика, документа); кнопка xl 52px.' },
      { name: 'radius-xl', value: '12px', usage: 'Усі блоки й панелі заокруглені як кнопки — 12px (рішення власника 2026-11-18). Спливний список і меню; квадрат значка 48.' },
      { name: 'radius-2xl', value: '12px', usage: 'Усі блоки й панелі заокруглені як кнопки — 12px (рішення власника 2026-11-18). Блок сторінки, плитка, таблиця.' },
      { name: 'radius-window', value: '20px', usage: 'Вікно, підтвердження, спливна панель, шторка телефона (лише верхні кути). Кути зі спільним центром: кнопка в куті 12 + поле 8.' },
      { name: 'radius-full', value: '9999px', usage: 'Лише кружки: аватар, лічильник, кружок «У кошик», перемикач (Switch).' },
    ],
  },
  shadow: {
    note: 'Тінь — лише в того, що спливає над сторінкою. Блоки, кнопки, поля — без тіні.',
    tokens: [
      { name: 'shadow-lg', value: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1)', usage: 'Вікно, спливний список, меню, плашка «лише перегляд», плашка кошика на телефоні.' },
      { name: 'shadow-none', value: 'none', usage: 'Усе інше.' },
    ],
  },
  size: {
    note: 'Розміри елементів. 40px — усе, що натискають; сенсорний екран — від 44px.',
    tokens: [
      { name: 'size-control', value: '40px', usage: 'Кнопка, кнопка-іконка, поле, список вибору, сегменти, «пігулка», плитка періоду, пункт меню й навігації.' },
      { name: 'size-control-sm', value: '32px', usage: 'Кнопка-іконка в картці (рядок кошика), «+» біля заголовка групи, кружок «У кошик».' },
      { name: 'size-touch', value: '44px', usage: 'Мінімум для сенсорного екрана (pointer: coarse).' },
      { name: 'size-action', value: '52px', usage: 'Головна дія екрана на всю ширину: «Оплатити», «Провести прихід»; плашка кошика на телефоні 56.' },
      { name: 'size-icon-box', value: '40px', usage: 'Квадрат значка в рядку (IconBox); значок усередині 18.' },
      { name: 'size-icon-box-lg', value: '48px', usage: 'Квадрат значка в плитці; значок 24.' },
      { name: 'size-sidebar', value: '256px', usage: 'Ліва панель від 1280px.' },
      { name: 'size-rail', value: '88px', usage: 'Вузька панель 1024–1279px.' },
      { name: 'size-panel', value: '384px', usage: 'Права панель (кошик, картка товару).' },
      { name: 'size-tabbar', value: '52px', usage: 'Нижня вкладка телефона.' },
    ],
  },
  opacity: {
    tokens: [
      { name: 'opacity-disabled', value: '0.5', usage: 'Недоступна кнопка / поле (причина — у підказці Hint).' },
      { name: 'opacity-hover-row', value: '0.6', usage: 'Наведення на рядок: accent з цією прозорістю.' },
    ],
  },
  duration: {
    tokens: [
      { name: 'duration-fast', value: '150ms', usage: 'Наведення кнопок (filter, background-color, color).' },
      { name: 'duration-fade', value: '200ms', usage: 'Зміна вкладки налаштувань (поява з прозорості).' },
      { name: 'duration-rise', value: '320ms', usage: 'Поява вікна: підйом 10px з різкістю, cubic-bezier(0.2,0.9,0.25,1).' },
    ],
  },
}
write('tokens.json', JSON.stringify(tokens, null, 2))

/* ---------------- bundle.css: компоненти як у коді (Tailwind-класи переведено в CSS) ---------------- */
const css = `/* EBox — стилі компонентів для прев’ю (переклад класів із src/components; значення — токени tokens.css) */
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:20px;-webkit-font-smoothing:antialiased}
.e-page{padding:16px;display:flex;flex-direction:column;gap:16px;background:var(--background);min-height:100%}
.e-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.e-row-16{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
.e-col{display:flex;flex-direction:column;gap:8px}
.e-cap{font-size:12px;line-height:16px;color:var(--muted-foreground)}
.e-ico{width:16px;height:16px;flex:none;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.e-ico-18{width:18px;height:18px}
.e-num{font-variant-numeric:tabular-nums}
.e-mono{font-family:var(--font-mono)}
.e-muted{color:var(--muted-foreground)}

/* Button */
.e-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:var(--size-control);padding:0 16px;border:0;border-radius:var(--radius-lg);font:500 14px/20px var(--font-sans);white-space:nowrap;cursor:pointer;transition:filter var(--duration-fast),background-color var(--duration-fast),color var(--duration-fast);outline:none;color:var(--foreground);background:transparent}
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
.e-btn--xl{height:var(--size-action);width:100%;border-radius:var(--radius-card);font-size:17px;line-height:24px}
.e-btn--icon{width:var(--size-control);padding:0}
.e-btn--icon-sm{width:var(--size-control-sm);height:var(--size-control-sm);padding:0}

/* Fields */
.e-label{font:500 14px/1 var(--font-sans)}
.e-label .e-opt{font-weight:400;color:var(--muted-foreground)}
.e-input{display:flex;align-items:center;height:var(--size-control);width:100%;padding:0 12px;border:0;border-radius:var(--radius-lg);background:var(--control);color:var(--foreground);font:400 14px/20px var(--font-sans);outline:none}
.e-input::placeholder{color:var(--muted-foreground)}
.e-input:focus,.e-input.is-focus{box-shadow:0 0 0 2px var(--ring)}
.e-input.is-invalid{box-shadow:0 0 0 2px var(--destructive)}
.e-error{font-size:14px;line-height:20px;color:var(--destructive)}
.e-field{display:flex;flex-direction:column;gap:8px}
.e-addon{display:flex;align-items:stretch;height:var(--size-control);border-radius:var(--radius-lg);background:var(--control);overflow:hidden}
.e-addon input{flex:1;min-width:0;border:0;background:transparent;padding:0 12px;font:400 14px var(--font-sans);color:var(--foreground);outline:none}
.e-addon .e-addon-end{display:flex;align-items:center;gap:4px;padding:0 12px 0 8px;color:var(--muted-foreground);font-size:14px}
.e-addon .e-addon-end:hover{color:var(--foreground)}
.e-search{position:relative;flex:1;min-width:256px}
.e-search .e-ico{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--muted-foreground)}
.e-search .e-input{padding-left:36px}
.e-select{justify-content:space-between;gap:8px;cursor:pointer}
.e-menu{display:flex;flex-direction:column;gap:2px;padding:4px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--surface);box-shadow:var(--shadow-lg);min-width:224px}
.e-menu-item{display:flex;align-items:center;gap:8px;min-height:var(--size-control);padding:8px 12px;border-radius:var(--radius-sm);font-size:14px}
.e-menu-item.is-active{background:var(--accent)}
.e-menu-item.is-danger{color:var(--destructive)}
.e-menu-sep{height:1px;margin:4px -4px;background:var(--border)}

/* Segmented */
.e-seg{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;height:var(--size-control);padding:4px;border-radius:var(--radius-lg);background:var(--control)}
.e-seg button{display:flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:var(--radius-sm);background:transparent;color:var(--muted-foreground);font:500 14px var(--font-sans);padding:0 12px;cursor:pointer}
.e-seg button.is-on{background:var(--background);color:var(--foreground);font-weight:600}

/* Pill */
.e-pill{display:inline-flex;align-items:center;gap:6px;height:var(--size-control);padding:0 16px;border:0;border-radius:var(--radius-lg);background:var(--control);color:var(--foreground);font:500 14px var(--font-sans);white-space:nowrap;cursor:pointer}
.e-pill.is-on{background:var(--foreground);color:var(--background);font-weight:600}
.e-pill.is-warning{color:var(--warning)}

/* Switch, Checkbox */
.e-switch{width:40px;height:24px;padding:4px;border-radius:var(--radius-full);background:var(--control);display:inline-flex;align-items:center;flex:none}
.e-switch::after{content:"";width:16px;height:16px;border-radius:var(--radius-full);background:var(--muted-foreground)}
.e-switch.is-on{background:var(--primary)}
.e-switch.is-on::after{background:#fff;transform:translateX(16px)}
.e-check{width:16px;height:16px;border-radius:5px;box-shadow:inset 0 0 0 1.5px var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;flex:none}
.e-check.is-on{background:var(--primary);box-shadow:none;color:#fff}

/* Stepper */
.e-stepper{display:inline-flex;align-items:stretch;width:128px;height:var(--size-control);border-radius:var(--radius-lg);background:var(--control);overflow:hidden}
.e-stepper button{width:40px;border:0;background:transparent;color:var(--foreground);display:flex;align-items:center;justify-content:center}
.e-stepper span{flex:1;display:flex;align-items:center;justify-content:center;font-weight:500;font-variant-numeric:tabular-nums}

/* Surfaces */
.e-block{display:flex;flex-direction:column;gap:16px;padding:16px;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge)}
.e-block h3{margin:0;font:500 14px/20px var(--font-sans)}
.e-block .e-block{background:var(--raised)}
.e-list{display:flex;flex-direction:column;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);overflow:hidden}
.e-list > *+*{border-top:1px solid var(--border)}
.e-listrow{display:flex;align-items:center;gap:16px;min-height:64px;padding:12px 16px}
.e-listrow:hover{background:color-mix(in oklab,var(--accent) 60%,transparent)}
.e-listrow .e-text{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
.e-listrow .e-title{font-weight:500}
.e-iconbox{width:var(--size-icon-box);height:var(--size-icon-box);border-radius:var(--radius-md);background:var(--control);color:var(--muted-foreground);display:flex;align-items:center;justify-content:center;flex:none}
.e-iconbox--lg{width:var(--size-icon-box-lg);height:var(--size-icon-box-lg);border-radius:var(--radius-xl)}
.e-iconbox--lg .e-ico{width:24px;height:24px}
.e-surface .e-iconbox,.e-block .e-iconbox,.e-list .e-iconbox,.e-tile .e-iconbox{background:var(--raised)}
.e-tile{display:flex;align-items:center;gap:16px;padding:16px;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);min-height:80px}
.e-tile .e-title{font:500 15px/22px var(--font-sans)}

/* Table */
.e-table{border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge);overflow:hidden}
.e-table table{width:100%;border-collapse:collapse;font-size:14px}
.e-table th{height:40px;padding:0 16px;text-align:center;font-weight:500;color:var(--muted-foreground);border-bottom:1px solid var(--border)}
.e-table td{height:56px;padding:8px 16px;text-align:center;vertical-align:middle;border-top:1px solid var(--border)}
.e-table tr:first-child td{border-top:0}
.e-table .r{text-align:right}
.e-table tbody tr:hover{background:color-mix(in oklab,var(--accent) 60%,transparent)}
.e-addcircle{width:32px;height:32px;border-radius:var(--radius-full);background:var(--control);color:var(--primary);display:inline-flex;align-items:center;justify-content:center;font-weight:600}
.e-addcircle.is-on{background:var(--primary);color:#fff}

/* Dialog */
.e-overlay{background:var(--overlay);backdrop-filter:blur(8px);padding:24px;display:flex;align-items:center;justify-content:center;min-height:100%}
.e-dialog{width:100%;max-width:512px;border-radius:var(--radius-window);border:1px solid var(--border);background:var(--background);box-shadow:var(--shadow-lg);overflow:hidden;display:flex;flex-direction:column}
.e-dialog-head{display:flex;align-items:center;gap:16px;min-height:72px;padding:16px 16px 16px 16px}
.e-dialog-head h2{flex:1;margin:0;font:600 20px/26px var(--font-sans);letter-spacing:-0.025em}
.e-dialog-body{display:flex;flex-direction:column;gap:16px;padding:0 16px 16px}
.e-dialog-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:16px;padding:8px}
.e-dialog-foot.split{justify-content:space-between}

/* Navigation */
.e-sidebar{width:var(--size-sidebar);display:flex;flex-direction:column;gap:4px;padding:8px;background:var(--surface);border-radius:0}
.e-nav{display:flex;align-items:center;gap:12px;height:var(--size-control);padding:0 12px;border-radius:var(--radius-lg);font:500 15px/22px var(--font-sans);color:var(--foreground)}
.e-nav .e-ico{width:18px;height:18px;color:var(--muted-foreground)}
.e-nav.is-on{background:var(--raised)}
.e-nav.is-on .e-ico{color:var(--primary)}
.e-overline{font-size:11px;line-height:1;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted-foreground)}
.e-sep{height:1px;background:var(--border);margin:8px 12px 0}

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
.e-panel{width:var(--size-panel);display:flex;flex-direction:column;gap:16px;padding:16px;background:var(--surface)}
.e-cartline{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:var(--radius-card);background:var(--raised);border:1px solid var(--edge)}
.e-cartline .e-name{font-weight:600;flex:1}
.e-panel .e-btn--secondary,.e-panel .e-input,.e-panel .e-seg,.e-panel .e-stepper{background:var(--raised)}
.e-cartline .e-btn--secondary,.e-cartline .e-stepper{background:var(--surface)}
.e-total{font:800 28px/1 var(--font-display);letter-spacing:-0.03em;font-variant-numeric:tabular-nums}
.e-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:32px 16px;text-align:center;border-radius:var(--radius-2xl);background:var(--surface);border:1px solid var(--edge)}
.e-empty .e-ico{width:32px;height:32px;color:var(--muted-foreground)}
`
write('components/bundle.css', css)

/* ---------------- іконки (lucide, лінія 1.6) ---------------- */
const P = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12M3.29 7 12 12l8.71-5"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  chart: '<path d="M3 3v18h18M18 17V9M13 17V5M8 17v-3"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4M2 7h20"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  percent: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m15 9-6 6M9 9h.01M15 15h.01"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M8 7v10M12 7v10M17 7v10"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  pause: '<circle cx="12" cy="12" r="10"/><path d="M10 15V9M14 15V9"/>',
  printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  sliders: '<path d="M10 5H3M12 19H3M14 3v4M16 17v4M21 12h-9M21 19h-5M21 5h-7M8 10v4M8 12H3"/>',
  user: '<path d="M2 21a8 8 0 0 1 13.292-6"/><circle cx="10" cy="8" r="5"/><path d="m16 19 2 2 4-4"/>',
  cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
}
const ic = (n, cls = '') => `<svg class="e-ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`

/* ---------------- компоненти ---------------- */
const comps = []
const comp = (name, group, height, readme, body, subtitle = '') => comps.push({ name, group, height, readme, body, subtitle })
const doc = (body) => `<div class="e-page">${body}</div>`

comp('Button', 'Дії', 300, `# Button

Одна кнопка на всю програму (\`src/components/ui/button.jsx\`): свого вигляду кнопкам у сторінках НЕ пишемо — лише \`variant\` і \`size\`. Форма — прямокутник із заокругленням \`radius-lg\` 12px, тло суцільне (без прозорості й розмиття), висота \`size-control\` 40px.

| variant | Коли | Вигляд |
|---|---|---|
| \`default\` | **головна дія** екрана / вікна / кроку — ОДНА: «Оплатити», «Зберегти», «Додати товар», «Прихід» | \`action\` (темніший зелений), білий текст 600 — 4,75:1 |
| \`secondary\` | усі інші дії: «Excel», «Групи», «Повернення», «Друкувати», «Сховати», ×, «⋯», хмара синхронізації | тло \`control\` |
| \`danger\` | видалити / звільнити / відключити / вийти в вікні, панелі, рядку | тло \`control\`, текст \`destructive\` |
| \`destructive\` | кнопка підтвердження у вікні «Видалити …?» | тло \`destructive\`, білий текст |
| \`quiet\` | маленький значок-дія 32px: «+» біля «Ваші місця», «×» «Прибрати» і «%» «Знижка» в картці кошика / документа | без тла, \`muted-foreground\` → \`foreground\` при наведенні |
| \`bare\` | лише ВСЕРЕДИНІ елемента з тлом: око в полі пароля, «− / +» лічильника | без тла, наведення — тло \`control\` |
| \`link\` | дія в рядку тексту: «Знижка на чек», «Використати всі», «Забули ПІН-код?» | текст \`primary\`, підкреслення при наведенні |

| size | Розмір |
|---|---|
| за замовчуванням | 40px, поля 16px |
| \`sm\` | 32px (поруч із «пігулками», тісний рядок) |
| \`xl\` | 52px на всю ширину, \`radius-card\` 12px, 17px — головна дія, що завершує роботу («Оплатити», «Провести прихід») |
| \`icon\` | 40×40 — завжди з \`aria-label\` і підказкою \`Hint\` |
| \`icon-sm\` | 32×32 — кнопка-іконка в картці (рядок кошика) — завжди \`quiet\`, без тла |

- Значок 16px ліворуч, проміжок 8px, текст — дієслово в інфінітиві («Зберегти»).
- Наведення: сірі — трохи світліше (\`brightness .95\`, темна тема \`1.25\`), зелена — \`1.1\`. Натискання НЕ змінює розмір.
- Фокус з клавіатури: обведення \`ring\` 2px з відступом 2px.
- Недоступна — \`opacity-disabled\`, причина — у підказці.
- Головна (зелена) — остання праворуч у рядку інструментів і в нижній панелі вікна.
- Примітка: білий текст на \`primary\` має контраст ≈3:1 (позначено в токенах) — тому текст зеленої кнопки напівжирний.`,
doc(`<div class="e-row">
<button class="e-btn e-btn--default">${ic('plus')}Додати товар</button>
<button class="e-btn e-btn--secondary">${ic('undo')}Повернення</button>
<button class="e-btn e-btn--danger">${ic('trash')}Видалити</button>
<button class="e-btn e-btn--destructive">Видалити</button>
</div>
<div class="e-row">
<button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканер">${ic('scan')}</button>
<button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">${ic('x')}</button>
<button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Створити">${ic('plus')}</button>
<button class="e-btn e-btn--secondary e-btn--sm">Сховати</button>
<button class="e-btn e-btn--link">Знижка на чек</button>
<button class="e-btn e-btn--default" disabled>Зберегти</button>
</div>
<div style="max-width:360px"><button class="e-btn e-btn--default e-btn--xl">Оплатити 729,00 ₴</button></div>`))

comp('Input', 'Поля', 210, `# Input

Поле з підписом і помилкою (\`FormField\` + \`Input\`): підпис \`text-label\` → поле 40px → помилка \`text-sm destructive\` через 8px (\`space-2\`). Тло \`control\`, заокруглення \`radius-lg\`, текст від краю 12px, без рамки; фокус — \`ring\` 2px; помилка — обведення \`destructive\`.

- Необов’язкове поле — сіре «(необов’язково)» після підпису; зірочок немає.
- Числа — \`inputMode="decimal"\`, кома й крапка приймаються обидві.
- Пари коротких полів («Прізвище / Ім’я», «Ціна закупівлі / продажу») — дві колонки від 640px через 16px.`,
doc(`<div class="e-field"><span class="e-label">Назва магазину</span><input class="e-input" value="Магазин 1"></div>
<div class="e-field"><span class="e-label">Адреса <span class="e-opt">(необов’язково)</span></span><input class="e-input is-focus" placeholder="вул. Садова, 1"></div>
<div class="e-field"><span class="e-label" style="color:var(--destructive)">Назва товару</span><input class="e-input is-invalid" placeholder="Наприклад: Молоко 2,5% 900 г"><span class="e-error">Введіть назву товару</span></div>`))

comp('AddonField', 'Поля', 130, `# AddonField

Поле зі знаком, одиницею, валютою чи дією всередині (\`AddonField\` + \`AddonInput\` / \`AddonSelect\` / \`AddonText\` / \`AddonButton\`): «₴ UAH ⌄», «%», «шт», «генерувати артикул». Одне тло \`control\` на все поле; частина праворуч — \`muted-foreground\`, при наведенні \`foreground\` (без власного тла); вибір у полі — на всю висоту 40px, стрілка по центру.`,
doc(`<div class="e-row" style="flex-wrap:nowrap"><div class="e-field" style="flex:1"><span class="e-label">Ціна продажу</span><div class="e-addon"><input value="5,50"><span class="e-addon-end">$ USD ${ic('chevron')}</span></div></div>
<div class="e-field" style="flex:1"><span class="e-label">Мінімальний залишок</span><div class="e-addon"><input value="2"><span class="e-addon-end">шт</span></div></div></div>`))

comp('SearchField', 'Поля', 90, `# SearchField

Пошук у рядку інструментів (\`src/components/store/store-header.jsx\`): займає ВСЕ вільне місце (\`flex: 1\`, від 256px) до кнопок праворуч; лупа 16px ліворуч за 12px (поверх поля), ✕ праворуч, коли введено. Поряд — кнопка-іконка сканера 40px (\`secondary\`). На телефоні — на всю ширину.`,
doc(`<div class="e-row" style="flex-wrap:nowrap"><div class="e-search">${ic('search')}<input class="e-input" placeholder="Пошук за артикулом, кодом або назвою"></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Сканувати">${ic('scan')}</button><button class="e-btn e-btn--secondary">${ic('undo')}Повернення</button></div>`))

comp('Select', 'Вибір', 250, `# Select

Вибір ЗНАЧЕННЯ зі списку (від 5 варіантів або довгі назви): група, валюта, одиниця, касир, крок заокруглення. Поле як \`Input\` (40px, \`control\`, \`radius-lg\`) зі стрілкою праворуч; список — \`surface\`, рамка \`border\`, \`radius-xl\` 16px, поле 4px, тінь \`shadow-lg\`; пункти 40px, \`radius-lg\` (12 + 4 = 16 — спільний центр), вибраний — тло \`accent\` і галочка; довгий текст переноситься.

Для ДІЙ (а не значень) — \`DropdownMenu\` за «⋯»: та сама будова, небезпечна дія — остання, червона, після лінії.`,
doc(`<div class="e-row" style="align-items:flex-start;gap:16px"><div class="e-col" style="width:240px"><div class="e-input e-select">До 10 ₴ ${ic('chevron', 'e-muted')}</div><div class="e-menu"><div class="e-menu-item">Не заокруглювати</div><div class="e-menu-item">До 1 ₴</div><div class="e-menu-item is-active">До 10 ₴ <span style="margin-left:auto">${ic('check')}</span></div></div></div>
<div class="e-menu" style="width:240px"><div class="e-menu-item">${ic('pencil')}Змінити</div><div class="e-menu-item">${ic('plus')}Додати підгрупу</div><div class="e-menu-sep"></div><div class="e-menu-item is-danger">${ic('trash')}Видалити</div></div></div>`))

comp('Segmented', 'Вибір', 120, `# Segmented

2–4 взаємовиключні варіанти, що міняють режим тут і зараз: «Готівка / Картка / Змішана», «Відсоток / Сума», «Вгору / До найближчого / Вниз», столи кошика. Смуга 40px \`control\` (\`radius-lg\` 12), поле 4px, вибраний пункт — тло \`background\` (\`radius-sm\` 8 = 12 − 4), 600; інші — \`muted-foreground\`. Підписи короткі (1–2 слова, можна значок). Тіні в пункту немає.`,
doc(`<div class="e-seg" style="max-width:420px"><button class="is-on">${ic('cash')}Готівка</button><button>${ic('card')}Картка</button><button>Змішана</button></div>
<div class="e-seg" style="max-width:420px"><button class="is-on">Стіл 1 · 2</button><button>Стіл 2</button><button>Стіл 3</button></div>`))

comp('Pill', 'Вибір', 120, `# Pill

«Пігулка» — фільтр списку або швидке значення (\`src/components/pill.jsx\`): 40px і \`radius-lg\` 12 — як кнопки (в одному ряду з кнопками однакова висота й форма), 14px 500. Вибрана — \`foreground\` на \`background\` навпаки (600); \`tone="warning"\` — жовтий текст («Закінчується · 3»). \`PillRow\` — ряд через 8px; не вміщається — гортається вбік, правий край м’яко зникає; \`wrap\` — переносити (у вікні).

Де: «Чеки» (період, вид), «Каса» (групи), «Звіти» (вид періоду), «Товари» («Закінчується»), вікно знижки (5 · 10 · 15 %).`,
doc(`<div class="e-row"><button class="e-pill is-on">Сьогодні</button><button class="e-pill">Вчора</button><button class="e-pill">7 днів</button><button class="e-pill">30 днів</button><button class="e-pill">Усі</button></div>
<div class="e-row"><button class="e-pill is-warning">${ic('alert')}Закінчується · 2</button><button class="e-pill">5%</button><button class="e-pill is-on">10%</button></div>`))

comp('Switch', 'Вибір', 170, `# Switch / SwitchRow

Увімкнути / вимкнути, що діє ОДРАЗУ (налаштування). \`Switch\` 40×24, кружок 16, поле 4px; увімкнено — \`primary\` з білим кружком. \`SwitchRow\` (\`src/components/list-box.jsx\`) — рядок списку: назва → перемикач праворуч (рядок 40px, натискається назва), під ним через 16px — що відкривається, коли увімкнено.`,
doc(`<div class="e-list"><div class="e-listrow"><div class="e-text"><span class="e-title">Знижки на касі</span></div><span class="e-switch is-on"></span></div><div class="e-listrow"><div class="e-text"><span class="e-title">Максимальна знижка</span></div><span class="e-switch"></span></div><div class="e-listrow"><div class="e-text"><span class="e-title">Не нижче ціни закупівлі</span></div><span class="e-switch"></span></div></div>`))

comp('Checkbox', 'Вибір', 90, `# Checkbox

Вибір рядків таблиці для дії над кількома; згода у формі. 16×16, заокруглення 5px, прозора з сірою рамкою 1,5px (видно й на виділеному рядку); вибрано — \`primary\` з білою галочкою; «частково» — з рисочкою. Ціль натискання 40px.`,
doc(`<div class="e-row-16"><span class="e-check"></span><span class="e-check is-on"><svg class="e-ico" style="width:12px;height:12px;stroke-width:3" viewBox="0 0 24 24">${P.check}</svg></span><span class="e-check is-on"><svg class="e-ico" style="width:12px;height:12px;stroke-width:3" viewBox="0 0 24 24">${P.minus}</svg></span></div>`))

comp('QuantityStepper', 'Вибір', 90, `# QuantityStepper

Кількість «− N +» (\`src/components/quantity-stepper.jsx\`): поле 128×40, \`control\`, \`radius-lg\`; кнопки «−» / «+» без тла (\`bare\`) по краях, число по центру — його можна ВВЕСТИ (кг, л, м — з комою; шт, уп — цілі; не більше, ніж є). Одиниця — сірим за полем.`,
doc(`<div class="e-row"><div class="e-stepper"><button aria-label="Менше">${ic('minus')}</button><span>3</span><button aria-label="Більше">${ic('plus')}</button></div><span class="e-muted">шт</span></div>`))

comp('Block', 'Поверхні', 160, `# Block

Блок сторінки чи вкладки (\`src/components/list-box.jsx\`): тло \`surface\`, \`radius-2xl\` 12px, поле 16px, усередині 16px між частинами; у темній темі — рамка \`edge\` 1px. Назва — \`h3\` 14px 500, дії — праворуч від назви. Блок у блоці — тон \`raised\`. Без тіней, без власних рамок.`,
doc(`<section class="e-block"><div class="e-row" style="justify-content:space-between"><h3>Продажі за даними ДПС</h3><span class="e-cap">усі ваші каси, Z-звіти ДПС</span></div><div class="e-muted">Дані ДПС зараз не отримати: Помилка сервера. Спробуйте ще раз.</div></section>`))

comp('ListBox', 'Поверхні', 220, `# ListBox / ListRow

Список однорідних рядків (налаштування, учасники, валюти, каси, «Почнімо»): \`surface\`, \`radius-2xl\`, лінії \`border\` між рядками, тло наведення не виходить за кути. \`ListRow\`: 12 × 16 поля, щонайменше 64px — квадрат значка 40 (\`IconBox\`) → назва 14/500 + опис 12 \`muted-foreground\` (4px) → праворуч сума, мітка, «⋯» або ›. Рядок, що натискається, — увесь.`,
doc(`<div class="e-list"><div class="e-listrow"><span class="e-iconbox">${ic('store', 'e-ico-18')}</span><div class="e-text"><span class="e-title">Магазин 1</span><span class="e-cap">вул. Садова, 1</span></div><span class="e-badge">Власник</span></div><div class="e-listrow"><span class="e-iconbox" style="color:var(--primary)">${ic('user', 'e-ico-18')}</span><div class="e-text"><span class="e-title">Працівник І.</span><span class="e-cap">Запит від працівника</span></div><span class="e-badge e-badge--default">Просить дозволу</span><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Дії">${ic('more')}</button></div></div>`))

comp('IconBox', 'Поверхні', 100, `# IconBox

Квадрат зі значком: 40px (\`radius-md\` 10, значок 18) у рядку, \`lg\` 48px (\`radius-xl\` 12, значок 24) у плитці; тло \`control\`. \`tone\`: сірий (за замовчуванням), \`primary\`, \`warning\`, \`danger\`, \`success\`.`,
doc(`<div class="e-row-16"><span class="e-iconbox">${ic('package', 'e-ico-18')}</span><span class="e-iconbox" style="color:var(--primary)">${ic('check', 'e-ico-18')}</span><span class="e-iconbox" style="color:var(--warning)">${ic('alert', 'e-ico-18')}</span><span class="e-iconbox" style="color:var(--destructive)">${ic('trash', 'e-ico-18')}</span><span class="e-iconbox e-iconbox--lg">${ic('cart')}</span></div>`))

comp('FolderTile', 'Поверхні', 210, `# FolderTile / FolderGrid

Плитка переходу до місця чи розділу й показник «Сьогодні» (\`src/components/folder-tile.jsx\`): \`surface\`, \`radius-2xl\`, поле 16, квадрат 48 → назва 15/500 + опис 13 (\`space-1-5\` 6px) → олівець / лічильник праворуч. \`tone="warning"\` — тривога. \`AddTile\` («Створити…») — пунктир, останньою. Сітка ОДНА на всіх сторінках: 1 → 2 (від 640px) → 4 (від 1280px) колонки через 16px — без «сироти» 3 + 1.`,
doc(`<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px"><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('store')}</span><div class="e-text e-col" style="gap:6px"><span class="e-title">Виручка</span><span class="e-muted e-num" style="font-size:13px">0,00 ₴ · 0 чеків</span></div></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg" style="color:var(--warning)">${ic('alert')}</span><div class="e-text e-col" style="gap:6px"><span class="e-title">Закінчуються 3 товари</span><span class="e-muted" style="font-size:13px">Магазин 1</span></div></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('cart')}</span><span class="e-title">Каса</span></div><div class="e-tile"><span class="e-iconbox e-iconbox--lg">${ic('package')}</span><span class="e-title">Товари</span></div></div>`))

comp('Table', 'Дані', 300, `# Table (TABLE_FRAME)

Список, який порівнюють і сортують (Товари, Облік, Чеки, Каса на ПК). Рамка — \`surface\`, \`radius-2xl\`, рамка \`edge\` у темній темі — однакова по ВСЬОМУ краю й на всіх кутах (рамка, не тінь: шапка, що прилипає, її не накриває). Шапка 40px прилипає, текст \`muted-foreground\` 500, лінія \`border\` під нею. Шапка й уміст УСІХ таблиць — по центру стовпця й по середині рядка (рішення власника 2026-11-18), числа \`tabular-nums\`; назва — перший текстовий стовпець; порожній стовпець не показуємо; порожнє значення — «—». Рядок натискається весь (права панель); наведення — \`accent\` 60%.

- Вузька рамка (відкрито кошик / панель, телефон) — другорядні стовпці ховаються (артикул < 40rem, код, група, закупівля), головні (назва, ціна, кількість, «У кошик») — ніколи.
- Сортування — натиск на заголовок: числа більші → менші → звичайний порядок; кнопки «Скинути» немає.
- Каса на ПК: останній стовпець — кружок 32 «+» (\`control\`, зелений «+»), у кошику — зелений кружок із кількістю; немає залишку — рядок недоступний.`,
doc(`<div class="e-table"><table><thead><tr><th>Назва</th><th>Артикул</th><th class="r">Ціна</th><th class="r">Залишок</th><th style="width:64px"></th></tr></thead><tbody>
<tr><td style="font-weight:500">МОТОРНА ОЛИВА MOTUL 5100 10W-30</td><td class="e-mono e-muted">3374650247001</td><td class="r e-num"><b>121,00 ₴</b></td><td class="r e-num">4 шт</td><td><span class="e-addcircle is-on">3</span></td></tr>
<tr><td style="font-weight:500">ПРОКЛАДКИ ДВИГУНА 156F</td><td class="e-mono e-muted">2000000055763</td><td class="r e-num"><b>230,00 ₴</b><div class="e-cap">5,00 $</div></td><td class="r e-num">10 шт</td><td><span class="e-addcircle">${ic('plus')}</span></td></tr>
<tr><td style="font-weight:500">ХЛІБ</td><td class="e-muted">—</td><td class="r e-num"><b>32,37 ₴</b></td><td class="r e-num" style="color:var(--warning)">0 шт<div class="e-cap">мін. 1</div></td><td><span class="e-addcircle" style="opacity:.4">${ic('plus')}</span></td></tr>
</tbody></table></div>`))

comp('Dialog', 'Вікна', 380, `# Dialog

Вікно (\`src/components/ui/dialog.jsx\`): створити / змінити один об’єкт, коротка дія з полями. Тло \`background\`, рамка \`border\` 1px, \`radius-window\` 20px (кнопки нижньої панелі за 8px від краю: 12 + 8 — кути зі спільним центром), тінь \`shadow-lg\`; завіса \`overlay\` + розмиття 8px; поява — \`duration-rise\` (підйом 10px).

- Назва \`text-xl\` (дія іменником: «Створення товару») + × праворуч (\`secondary\`, \`icon\`).
- Вміст: поле 16, між частинами 16; прокручується лише він.
- Нижня панель \`DialogFooter\` — ОДИН рядок, кнопки через 16: головна — остання праворуч; \`split\` — ще дія ліворуч («Видалити» \`danger\`, «Скинути», перемикач «Друкувати етикетку»). «Скасувати» немає — × або Esc. Без ліній між частинами.
- Ширини: \`sm:max-w-md\` (мале), \`-lg\` (звичайне), \`-2xl\` (форма у дві колонки), \`-3xl\` (з переглядом поруч), \`-4xl\` (налаштування). Телефон — на весь екран.`,
`<div class="e-overlay"><div class="e-dialog"><div class="e-dialog-head"><h2>Нова група</h2><button class="e-btn e-btn--quiet e-btn--icon" aria-label="Закрити">${ic('x')}</button></div><div class="e-dialog-body"><div class="e-field"><span class="e-label">Назва</span><input class="e-input" value="Оливи"></div><div class="e-field"><span class="e-label">Знижка на касі</span><div class="e-seg"><button class="is-on">Як вище</button><button>Заборонено</button><button>Обмежити</button></div></div></div><div class="e-dialog-foot split"><button class="e-btn e-btn--danger">${ic('trash')}Видалити</button><button class="e-btn e-btn--default">Зберегти</button></div></div></div>`)

comp('AlertDialog', 'Вікна', 260, `# AlertDialog

Підтвердження незворотної дії або питання «так / ні»: назва-питання («Видалити товар «…»?», назви в лапках-ялинках) → опис наслідків → «Скасувати» (\`secondary\`) і дія (\`destructive\` для видалення). Видалення важливого (магазин, мережа) — з введенням назви. Інших вікон поверх вікна не відкриваємо — це єдиний виняток.`,
`<div class="e-overlay"><div class="e-dialog" style="max-width:420px"><div class="e-dialog-head"><h2>Звільнити Працівник І.?</h2></div><div class="e-dialog-body"><span class="e-muted">Працівник одразу вийде з усіх пристроїв і більше не зможе увійти. Його ім’я в чеках і звітах лишиться.</span></div><div class="e-dialog-foot"><button class="e-btn e-btn--secondary">Скасувати</button><button class="e-btn e-btn--destructive">Звільнити</button></div></div></div>`)

comp('Navigation', 'Навігація', 420, `# Navigation (ліва панель, NAV_ITEM)

Ліва панель від 1280px — \`size-sidebar\` 256px, тло \`surface\` (напівпрозоре з розмиттям). Порядок: «Пошук» 40px і хмара синхронізації → «Головна», «Журнал» (лічильник нових важливих), «Архів» (сторінку «Звіти» приховано 2026-11-19) → лінія → «ВАШІ МІСЦЯ» (\`type-overline\`) і «+» (\`quiet\`) → місця деревом (під відкритим магазином з відступом і лінією ліворуч — Каса, Чеки, Товари, Облік) → внизу «Сповіщення» (лічильник), «Налаштування», профіль (аватар 36, лічильник запитів). Усе до лінії — на місці; під лінією до низу — гортається (без смуги прокрутки), пункти 40px ніколи не стискаються.

Пункт (\`src/components/nav-item.js\`) — той самий і у вкладках вікна налаштувань: 40px, \`radius-lg\` 12, \`text-nav\` 15/500, значок 18 \`muted-foreground\`; наведення — \`raised\` 60%; вибраний — тло \`raised\` і ЗЕЛЕНИЙ значок. Між лінією й назвою групи й між назвою і першим місцем — однаково (≈14px).

- 1024–1279px — вузька панель \`size-rail\` 88px (значки з підписами \`text-2xs\`).
- До 1024px — нижні вкладки \`size-tabbar\` 52px (до 4 розділів + «Меню»), угорі сторінки навігації немає ніколи.`,
`<div style="display:flex;min-height:100%;background:var(--background)"><nav class="e-sidebar"><div class="e-search" style="min-width:0;flex:none">${ic('search')}<input class="e-input" placeholder="Пошук"></div><div class="e-nav">${ic('house')}Головна</div><div class="e-nav">${ic('history')}Журнал<span class="e-count" style="margin-left:auto">2</span></div><div class="e-nav">${ic('archive')}Архів</div><div class="e-sep"></div><div class="e-row" style="justify-content:space-between;height:32px;padding-left:12px"><span class="e-overline">Ваші місця</span><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Створити">${ic('plus')}</button></div><div class="e-nav" style="height:44px"><span class="e-iconbox" style="width:28px;height:28px;font-size:11px;font-weight:700;border-radius:8px">М1</span><span>Магазин 1</span><button class="e-btn e-btn--quiet e-btn--icon-sm" style="margin-left:auto" aria-label="Налаштування магазину «Магазин 1»">${ic('gear')}</button></div><div style="margin-left:20px;padding-left:8px;border-left:1px solid var(--border);display:flex;flex-direction:column;gap:4px"><div class="e-nav is-on">${ic('cart')}Каса</div><div class="e-nav">${ic('receipt')}Чеки</div><div class="e-nav">${ic('package')}Товари</div><div class="e-nav">${ic('clipboard')}Облік</div></div><div class="e-nav" style="margin-top:12px">${ic('bell')}Сповіщення<span class="e-count" style="margin-left:auto">1</span></div></nav></div>`)

comp('SidePanel', 'Вікна', 560, `# SidePanel (кошик, картка товару)

Права панель: ПК — колонка \`size-panel\` 384px, тло \`surface\` (напівпрозоре з розмиттям); 640–1023px — виїжджає праворуч; телефон — шторка знизу (\`radius-window\` угорі, «ручка» 40×4). Назва \`text-xl\` + дії праворуч → під нею рядок (столи) → вміст (16 від столів) → низ.

Кошик: столи (\`Segmented\`) + «Очистити» (\`icon\` \`secondary\`) → картки рядків (\`radius-card\` 14, тло \`raised\`, поле 12, через 8): назва 600 → артикул \`text-code\` → «ціна × кількість» \`text-xs\` → «− N +» і сума праворуч; праворуч угорі «%» «Знижка» й «×» «Прибрати» (\`quiet\` \`icon-sm\` — без тла, сірі, світлішають при наведенні). Низ: «Разом» і \`text-total\` по одній лінії тексту → «Знижка на чек» (\`link\`) → «Номер телефону» («+38» і номер одним шрифтом) → спосіб оплати (\`Segmented\`) → «Оплатити …» (\`xl\`).`,
`<div style="display:flex;justify-content:flex-end;min-height:100%;background:var(--background)"><aside class="e-panel"><div class="e-row" style="justify-content:space-between"><b style="font-size:20px;letter-spacing:-0.025em">Кошик</b><button class="e-btn e-btn--secondary">● Зміна закрита</button></div><div class="e-row" style="flex-wrap:nowrap"><div class="e-seg" style="flex:1"><button class="is-on">Стіл 1 · 2</button><button>Стіл 2</button><button>Стіл 3</button></div><button class="e-btn e-btn--secondary e-btn--icon" aria-label="Очистити">${ic('trash')}</button></div><div class="e-cartline"><div class="e-row" style="flex-wrap:nowrap;align-items:flex-start"><span class="e-name">МОТОРНА ОЛИВА MOTUL 5100 10W-31 4T (1 л)</span><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Знижка">${ic('percent')}</button><button class="e-btn e-btn--quiet e-btn--icon-sm" aria-label="Прибрати">${ic('x')}</button></div><span class="e-mono e-cap">3374650247001</span><span class="e-cap e-num">121,00 ₴ × 3 шт</span><div class="e-row" style="justify-content:space-between"><div class="e-row"><div class="e-stepper"><button>${ic('minus')}</button><span>3</span><button>${ic('plus')}</button></div><span class="e-muted">шт</span></div><b class="e-num">363,00 ₴</b></div></div><div class="e-row" style="justify-content:space-between;align-items:baseline;margin-top:8px"><span class="e-muted">Разом</span><span class="e-total">363,00 ₴</span></div><button class="e-btn e-btn--link" style="align-self:flex-start">Знижка на чек</button><div class="e-field"><span class="e-label">Номер телефону</span><div class="e-input"><span class="e-muted">+38&nbsp;</span><span class="e-muted">067 123 45 67</span></div></div><div class="e-seg"><button class="is-on">${ic('cash')}Готівка</button><button>${ic('card')}Картка</button><button>Змішана</button></div><button class="e-btn e-btn--default e-btn--xl">Оплатити 363,00 ₴</button></aside></div>`)

comp('EmptyState', 'Стани', 190, `# EmptyState

Порожньо: значок 32 \`muted-foreground\` → «…поки немає» / «Нічого не знайдено» (14/500) → дія (кнопки 40 через 8, головна перша). У блоці — \`surface\`; \`plain\` — без блоку; у таблиці — \`EmptyTableRow\` по центру ВИДИМОЇ частини рамки. Немає тупиків: кожне «порожньо / не можна» має кнопку, що робити.`,
doc(`<div class="e-empty">${ic('package')}<b style="font-weight:500">Товарів поки немає</b><div class="e-row" style="justify-content:center;margin-top:8px"><button class="e-btn e-btn--default">Завантажити з Excel</button><button class="e-btn e-btn--secondary">Шаблон</button></div></div>`))

comp('Badge', 'Стани', 100, `# Badge / CountBadge

\`Badge\` — мітка зі словом: 20px, \`radius-sm\` 8 (прямокутник, не овал), 12/600: \`secondary\` («Працівник», «Власник»), \`outline\` («Призупинено», «Чекає входу»), \`default\` зелена («Просить дозволу»), \`destructive\`. \`CountBadge\` — лічильник: червоний кружок \`destructive\` від 20px, 99+; \`dot\` — лише крапка (вузька панель); на аватарі профілю — 18px у куті.`,
doc(`<div class="e-row"><span class="e-badge">Працівник</span><span class="e-badge e-badge--outline">Призупинено</span><span class="e-badge e-badge--default">Просить дозволу</span><span class="e-badge" style="background:var(--destructive);color:#fff">Тест</span><span class="e-count">1</span><span class="e-count">12</span></div>`))

comp('Alert', 'Стани', 230, `# Alert / Notice / плашка «лише перегляд»

- Помилка поля — під полем \`text-sm destructive\`.
- Помилка / попередження блоку чи вікна — \`Alert\` угорі вмісту: рамка \`destructive\` / \`warning\` 50%, \`radius-lg\` — ЄДИНІ блоки з рамкою.
- Подія, що сталася («Збережено», «Чек надруковано», «Немає зв’язку») — \`NoticeHost\`: спливає внизу по центру, зникає за 5 с.
- Працівник у режимі «лише перегляд» — плашка внизу по центру (\`surface\`, \`radius-2xl\`, \`shadow-lg\`): значок → «Роботу призупинено — лише перегляд · …» → головна кнопка «Надіслати запит»; після — «Запит надіслано — чекаємо відповіді власника» з крутилкою.
- Пояснень «що це таке» в інтерфейсі немає.`,
doc(`<div class="e-alert">${ic('alert')}<span>Не вдалося зберегти. Спробуйте ще раз.</span></div><div class="e-alert is-warning">${ic('alert')}<span>Обрив зв’язку, коли сума вже на терміналі — перевірте чек термінала.</span></div><div class="e-notice">${ic('pause', 'e-muted')}<span><b style="font-weight:500">Роботу призупинено — лише перегляд</b><span class="e-muted"> · Зверніться до власника</span></span><button class="e-btn e-btn--default">${ic('send')}Надіслати запит</button></div>`))

const pageCard = (name, group, height, readme, img, alt) =>
  comp(name, group, height, readme, `<div style="padding:16px;background:var(--background);min-height:100%"><img src="${img}" alt="${alt}" style="width:100%;border-radius:16px;border:1px solid var(--border);display:block"></div>`)

pageCard('ScreenSale', 'Екрани', 640, `# Екран «Каса» (ПК)

Ліва панель 256 → таблиця товарів (пошук на всю вільну ширину, сканер, «Повернення») → кошик 384 праворуч. Головна дія — «Оплатити …» 52px внизу кошика. Дивіться SidePanel і Table.`, B.saleDark, 'Каса, темна тема')
pageCard('ScreenProducts', 'Екрани', 640, `# Екран «Товари»

Рядок інструментів: пошук (усе вільне місце) → сканер → «Групи» · «Excel ⌄» (secondary) → «Додати товар» (default, остання праворуч). Таблиця з галочками й сортуванням; вибраний рядок — права панель картки товару (ціна 24px, «Тут» — залишок, дані, «Залишки»), унизу «Видалити» ліворуч і друк / змінити праворуч.`, B.products, 'Товари з відкритою карткою')
pageCard('ScreenHome', 'Екрани', 640, `# Сторінка магазину / «Головна»

Праворуч угорі «Налаштування магазину» → «Почнімо» (\`text-section\`, кроки списком, перший незроблений — зелена кнопка) → 32px → «Сьогодні» (плитки) → плитки розділів (4 в ряд від 1280px). Назви сторінки вгорі немає.`, B.homeDark, 'Сторінка магазину')
pageCard('ScreenSettings', 'Екрани', 640, `# Вікно налаштувань (SettingsLayout)

Вікно з вкладками ліворуч (≥4 розділи): панель вкладок \`surface\` з пошуком, групами (\`type-overline\`) і пунктами NAV_ITEM; «Видалити магазин» (\`danger\`) унизу панелі. Над пошуком — чиє вікно (2026-11-19): квадрат 32 зі значком → назва і сірий вид («Мережа · усі точки», «Магазин · Кав’ярні»), щоб вікна мережі й точки не плутати. Мережа й точка — різні вікна: у мережі спільне для всіх точок і переходи «Магазини й склади», у точці — лише вона («Загальні», «Склади», «Працівники», «Каси й термінали») і перехід «Мережа». Відкриваються шестернею в рядку місця лівої панелі (видно при наведенні, у відкритого місця й на дотикових екранах завжди; правий клік — те саме), кнопкою на сторінці місця й олівцем на плитці. Праворуч — назва вкладки \`text-xl\` + ×, вміст. Вкладки налаштувань зберігаються одразу; форма (як «Загальні») — кнопкою «Зберегти».`, B.settings, 'Налаштування магазину')
pageCard('ScreenPhone', 'Екрани', 900, `# Телефон

Нижні вкладки (52px) замість лівої панелі; пошук і кнопки — одним рядом на всю ширину; товари плитками (від 72px) з ціною й кружком «У кошик»; плашка кошика 56px над вкладками (\`radius-2xl\`, \`shadow-lg\`). Вікна — на весь екран, права панель — шторка знизу.`, B.phoneSale, 'Каса на телефоні')

for (const cm of comps) {
  write(`components/${cm.name}/README.md`, cm.readme + '\n')
  write(`components/${cm.name}/preview.html`, `<!-- @dsCard group="${cm.group}" height=${cm.height} -->\n${cm.body}\n`)
}

/* ---------------- README і розділи ---------------- */
const readme = `# EBox

EBox — програма для магазинів, складів і мереж в Україні: каса (ПРРО), товари, облік, чеки, звіти й податкова. Цей дизайн-проєкт — **еталон вигляду програми**: кожна кнопка, поле, вікно, відступ, колір і текст. Перед будь-якою зміною інтерфейсу звіряйтеся з ним; у коді те саме — \`C:\\EBox\\DESIGN.md\` і \`src/index.css\`.

![Каса](${B.saleDark})

## Принципи

1. **Один стиль скрізь.** Те саме завдання — той самий компонент. Своїх класів кнопкам, «пігулкам», блокам, рядкам у сторінках не пишемо: лише компонент і його \`variant\` / \`size\`.
2. **Просто.** Кожен екран відповідає на одне питання й має ОДНУ головну дію (\`primary\`). Решта дій — сірі (\`control\`).
3. **Два шари.** Вміст (блоки, таблиці, документи) — непрозорий, відділений тоном \`surface\` / \`raised\` (у темній темі ще рамка \`edge\` 1px). Панелі оболонки (ліва панель, кошик, нижні вкладки) і спливні списки — напівпрозорі з розмиттям. Позаду всього — м’яке розмите світло \`ambient\`. Кнопки й поля — суцільні, без прозорості.
4. **Кольори тем не змінюються** без рішення власника: сірі + зелений \`primary\` + сигнальні \`destructive\`, \`warning\`, \`success\`.
5. **40px — усе, що натискають** (\`size-control\`): кнопки, поля, «пігулки», сегменти, пункти меню; сенсорний екран — від 44px; головна дія — 52px.
6. **Кнопки й поля — прямокутники з заокругленням 12px** (\`radius-lg\`), НЕ овальні.
7. **Розміри — у rem**, у px лише лінії, рамки й обведення фокуса. Відступи лише 4 · 8 · 12 · 16 · 24 · 32.
8. **Без підказок-пояснень.** На сторінках і у вікнах — лише назви дій, дані, помилки.
9. **Одна дія — одна кнопка.** Кнопок без тла немає (крім пунктів навігації, \`quiet\`-значка й кнопок усередині поля).
10. **Навігація — ліворуч (ПК, планшет) або внизу (телефон).** Угорі сторінки її немає; назви сторінки вгорі немає.
11. **Увесь текст — українською.** Налаштовуване замість жорсткого: правила на функцію, а не ролі.

## Кольори

- Тло сторінки — \`background\`; блок — \`surface\`; блок у блоці — \`raised\`; тло кнопки й поля — \`control\` (завжди на тон світліше за те, на чому лежить).
- Текст — \`foreground\`; другорядний — \`muted-foreground\`.
- **Зелений \`primary\` — лише:** головна дія (одна на екран), вибране (плитка періоду, день, лічильник у кошику), увімкнений перемикач / галочка, значок вибраного пункту меню, фокус \`ring\`. Не для прикрас.
- **Червоний \`destructive\` — лише:** видалити / звільнити / відключити, помилка, прострочено, лічильник сповіщень.
- **Жовтий \`warning\` — лише:** увага без помилки (закінчується, строк скоро). **\`success\`** — стан «добре» в тексті.
- Лінії між рядками — \`border\`; наведення й вибраний рядок — \`accent\`.
- Тема — «Вигляд»: системна / світла / темна. Перевіряти в обох.

## Текст

Шрифт — **Segoe UI Variable** (Windows 11) → системний; великі числа й назви від 24px — оптичний розмір Display. Коди — моноширинний. Усі числа, суми, дати — \`tabular-nums\`. Ролі (див. Typography): \`text-total\` 28/800 — підсумкова сума; \`text-section\` 22 — назва розділу сторінки; \`text-xl\` 20 — назва вікна й панелі; \`text-nav\` 15 — пункт навігації; \`text-sm\` 14 — усе звичайне; \`text-small\` 13; \`text-xs\` 12 — описи; \`type-overline\` 11 ВЕЛИКИМИ — заголовок групи.

Тексти: кнопка — дієслово в інфінітиві («Зберегти», «Додати товар»); назва вікна — дія іменником («Створення товару»); підтвердження — питання («Видалити магазин «Назва»?», лапки-ялинки); порожньо — «…поки немає» / «Нічого не знайдено»; помилка — що сталося + що зробити («Не вдалося зберегти. Спробуйте ще раз.»). Апостроф ’, тире —, три крапки …; гроші \`1 234,50 ₴\`, дата \`14.11.26\`, час \`20:41\`. Необов’язкове поле — «(необов’язково)», зірочок немає.

## Відступи, розміри, заокруглення

- Край сторінки → вміст 16 (до 1024px), 24 (від 1024px); край блока, вікна, панелі → вміст 16; блок → блок 16; розділ → розділ 32; підпис → поле 8; кнопки в рядку 16 (у ряду «пігулок» 8).
- Відстань задає батько (\`gap\`), зовнішніх \`margin\` немає.
- Заокруглення: кнопка / поле 12 (\`radius-lg\`), пункт навігації 10, картка в панелі 14, меню 16, блок / плитка / таблиця 20, вікно 24, кружки — лише аватар, лічильник, перемикач, «У кошик». Кути зі спільним центром.
- Тінь \`shadow-lg\` — лише в того, що спливає.

## Значки

lucide, лінія 1,6, 16px у кнопці й полі, 18 у пункті навігації й квадраті 40, 24 у плитці, 32 у порожньому стані. Та сама річ — той самий значок: Головна \`House\`, мережа \`Building2\`, магазин \`Store\`, склад \`Warehouse\`, Товари \`Package\`, Каса \`ShoppingCart\`, Облік \`ClipboardList\`, Чеки \`Receipt\`, Звіти \`BarChart3\`, Журнал \`History\`, Покупці \`Users\`, бонуси \`Gift\`, важливе \`TriangleAlert\` (жовтий), Архів \`Archive\`, декларація \`Landmark\`, групи \`FolderTree\`, знижка \`BadgePercent\`, видалити \`Trash2\`, закрити \`X\`, ще дії \`MoreHorizontal\`, налаштування місця \`Settings2\`, пошук \`Search\`, сканер \`ScanBarcode\`, повернення \`Undo2\`, друк \`Printer\`, Excel \`FileSpreadsheet\`. Лого — зелений квадрат 32 (\`brand-mark\`, заокруглення 9) з білою «E» лініями (група Logos).

## Стани й рух

Наведення: кнопки, «пігулки», плитки трохи світліше; рядки — \`accent\` 60%; пункти навігації — \`raised\` 60%. Натискання НЕ змінює розмір. Фокус — \`ring\` 2px. Вибране: пункт — \`raised\` + зелений значок; «пігулка» — \`foreground\` на \`background\`; день / плитка періоду — \`primary\`; рядок — \`accent\`. Недоступне — \`opacity-disabled\` + причина в підказці. Йде робота — крутилка в кнопці й «…ємо…» («Зберігаємо…»). Рух: кнопки 150 мс; вікно — підйом 10px за 320 мс; вкладка — поява за 200 мс; «Зменшити рух» у системі — без руху.

## Адаптивність

| Ширина | Що |
|---|---|
| до 640px | нижні вкладки; вікна на весь екран; права панель — шторка; товари плитками в одну колонку |
| 640–1023px | нижні вкладки; плитки у дві колонки; права панель виїжджає праворуч |
| 1024–1279px | вузька панель 88px; права панель — колонкою; поля сторінки 24px |
| від 1280px | ліва панель 256px |

Таблиця з відкритою панеллю ніколи не обрізається: другорядні стовпці ховаються. Перевіряти на 390, 820, 1280, 1366px і масштабі 150%.

## Як користуватися

Розділи далі: **Що брати в якому випадку** (дерево рішень), **Екрани** (будова кожного екрана й рішення власника). Компоненти — у Components (кожен з описом і живим прев’ю); токени — Colors, Typography, Spacing. Скріншоти справжньої програми — група Screens.
`
write('README.md', readme)

write('decisions.md', `# Що брати в якому випадку

## Де показати

| Ситуація | Що | Приклад |
|---|---|---|
| Розділ, куди ходять щодня, з довгим списком | сторінка (пункт лівої панелі) | Каса, Чеки, Товари, Облік, Звіти |
| Подробиці вибраного рядка, сторінку видно поруч | права панель SidePanel | товар, чек, документ |
| Створити / змінити один об’єкт; коротка дія з полями | вікно Dialog | новий товар, група, знижка, працівник |
| Налаштування об’єкта з ≥4 незалежними розділами | вікно з вкладками ліворуч (SettingsLayout) | налаштування магазину, акаунта, «Учасник» |
| 2–4 вигляди одного вмісту у вікні | Segmented угорі вмісту | «Учасник»: магазини; валюти / криптовалюти |
| Незворотна дія або «так / ні» | AlertDialog | «Видалити товар «…»?» |
| Документ / фото на весь екран | FullscreenView / ReceiptPreview | чек, Z-звіт |
| Вибір дати | календар біля поля (телефон — шторка) | свій період |
| Подія, що сталася | NoticeHost, без вікна | «Збережено» |

Вікно не відкриває інше вікно поверх себе (крім підтвердження). Після оплати вікна немає — результат у кошику.

## Вкладки чи ні

- Вкладки ліворуч — лише вікна налаштувань із ≥4 розділами (групи — \`type-overline\`).
- Сегменти — 2–4 рівноправні вигляди одного вмісту.
- «Пігулки» — фільтр списку (відбирає рядки, будову не міняє).
- Інакше — без вкладок: усе на одному екрані блоками зверху вниз.

## Яка кнопка і де

| Місце | Порядок |
|---|---|
| Рядок інструментів сторінки | пошук ліворуч на все вільне місце → фільтри → дії \`secondary\` → головна \`default\` — ОСТАННЯ праворуч; не вміщається — рядком нижче |
| Нижня панель вікна | ліворуч \`danger\` / допоміжне, праворуч головна |
| Нижня панель правої панелі | ліворуч «Видалити», праворуч кнопки-іконки (друк, змінити — зелена) |
| Рядок списку | праворуч одна кнопка-іконка «⋯» (меню дій) або › |
| Картка в панелі | праворуч угорі кнопки-іконки 32 у полі картки |
| Порожній стан | по центру під написом, головна перша |
| Головна дія, що завершує роботу | \`xl\` 52 на всю ширину внизу |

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
| довгий список (товари, люди) | пошук із результатами |
| число з одиницею / валютою | AddonField |
| дата | поле + календар |

## Коли зберігати

- Вкладки налаштувань (перемикачі, списки, сегменти) — одразу, без кнопки; помилка — Alert угорі вкладки.
- Форма у вікні — кнопкою «Зберегти» / «Створити» / «Додати»; під час збереження — «Зберігаємо…».

## Як повідомити

Помилка в полі — під полем. Не вдалося зберегти / отримати — Alert у тому ж блоці з «Спробуйте ще раз». Подія — NoticeHost. Небезпечне — AlertDialog. Пояснень «що це таке» — немає.
`)

write('screens.md', `# Екрани

## Каса (ПК)

![Каса](${B.saleDark})

Ліва панель → таблиця товарів (фото 40 · Назва · Артикул · Код · Ціна (у валюті — нижче сірим) · Залишок · кружок «+» 32) → кошик 384. Шапка кошика: «Кошик» → кнопка зміни («Зміна закрита» — сіра крапка; зміна відкривається сама з першим чеком). Столи «Стіл 1 · N» + «Очистити». Картки рядків; низ: «Разом» → «Знижка на чек» → «Номер телефону» (видно завжди) → спосіб оплати (останній на пристрої) → «Отримано від покупця» і «Решта» (готівка) → «Оплатити …». Після оплати вікна немає: у кошику — зелене коло з галочкою, «Чек №… проведено», «Решта» 28px, «Друкувати» / «Відкрити чек».

![Каса, світла тема](${B.saleLight})

## Товари

![Товари](${B.products})

Пошук → «Усі групи» → «Закінчується · N» (жовта «пігулка») → «Групи», «Excel», «Додати товар». Таблиця: ☐ → Назва → Артикул → Код → Група → Закупівля → Ціна → Кількість. Нижче мінімуму — кількість жовтим і «мін. N». Вибрали галочками — блок «Вибрано N товарів»: «Група» · «Етикетки» · «Видалити» → ×.

## Сторінка магазину й «Головна»

![Сторінка магазину](${B.homeDark})

«Налаштування магазину» праворуч угорі → «Почнімо» (5 кроків до першого чека) → «Сьогодні» (лише тривоги: «Закінчуються N товарів»; плиток виручки немає) → плитки розділів. На «Головній» — ті самі розділи для всіх місць.

![Світла тема](${B.homeLight})

## Чеки

![Чеки](${B.receipts})

Пошук (по всіх часах) → «пігулки» періоду «Сьогодні · Вчора · 7 днів · 30 днів · Усі» → другим рядком вид «Усі події · Продажі · Повернення · Готівка · Картка» → підсумок рядком → таблиця подій (дата, час, подія, каса, від імені касира, хто провів, номер, оплата, сума).

## Звіти

![Звіти](${B.reports})

Угорі — «пігулки» виду періоду (День · Тиждень · Місяць · Квартал · Рік · Свій період) навпроти «Декларація» і «Документ»; під ними стрічка періодів (40px, вибраний — зелений, майбутні приглушені; закріплена напівпрозора смуга). Плитки показників по три зі зміною до попереднього періоду (зелене ↑ / червоне ↓). Нижче — «Оплата», «Каси», «Знижки», «Продавці», «Групи товарів», «Товари» (з прибутком і ABC: A зелена, B, C сіра), «Реєстр Z-звітів», «Рух товару» (на початок · прихід · продано · списано · інше · на кінець).

## Електронний чек

Після оплати — «Е-чек» поруч із «Друкувати» / «Відкрити чек»; у «Чеках» — кнопка-іконка в панелі чека. Вікно: QR на білому тлі → посилання + «Скопіювати» → Viber · Telegram · Пошта · SMS · «Поділитися». Сторінка покупця без входу: чек як надрукований по центру → «Друкувати / зберегти PDF».

## Журнал

Хто, коли й що зробив (записи складає сервер). Пошук → «Усі місця» → «Усі люди» → «пігулки» виду (Усе · Важливе · Каса · Ціни · Товари · Облік · Покупці · Налаштування) → таблиця: значок дії першим стовпцем (квадрат 40: створення зеленим, видалення, зміна, ціна, повернення…; важливе — жовтим) · Коли (дата, під нею час) · Хто · Що · Де. Нові зверху по 100 → «Показати ще».

## Покупці

Сторінка в кожній мережі (ліва панель: під мережею першим рядком «Покупці», далі її точки; плитка на сторінці мережі) і в окремому магазині («Продажі»: Каса → Чеки → Покупці); база покупців своя в кожного бізнесу. Пошук → «Excel ⌄» → «Додати покупця» (головна) → «пігулки» Усі · З бонусами · Зі знижкою · Не купували 60 днів · Без покупок → таблиця: Покупець · Телефон · Знижка · Бонуси · Покупок · Сума покупок · Остання покупка. Рядок → права панель: плашки «Бонуси» / «Покупок» → дані (зокрема «Знижка покупця») → «Покупки»; низ — «Видалити», «Змінити». Бонуси вручну не змінюються. Знижка покупця діє на касі сама (рядок «Знижка покупця · N%») і може бути більшою за обмеження магазину.

## Налаштування

![Налаштування](${B.settings})

Одне вікно з вкладками ліворуч: «Магазин» (Загальні, Склади, Команда), «Каса й оплата» (Каси й термінали, Валюти, Заокруглення), «Продажі» (Знижки, Бонуси, Друк). Налаштування акаунта — «Обліковий запис» (Профіль, Безпека, Ключ КЕП) → «Програма» → «Цей пристрій». Налаштувань магазинів, складів і мереж у налаштуваннях акаунта НЕМАЄ — лише з самого місця.

## Телефон

![Каса на телефоні](${B.phoneSale}) ![Товари на телефоні](${B.phoneProducts})

## Працівник «лише перегляд»

Неробочий час або призупинено: програма відкрита, змінювати нічого не можна. Внизу по центру — плашка з «Надіслати запит»; власник бачить запит у «Сповіщеннях», на аватарі (лічильник) і в меню профілів («Запит від працівника»), у «Команді» — мітку «Просить дозволу»; «Дозволити» / «Відхилити».
`)

write('assets/Logos/README.md', '# Logos\n\nЗначок EBox: зелений (`brand-mark` #7ab72b) заокруглений квадрат 32 (заокруглення 9) з білою «E» з трьох ліній (товщина 2,5, заокруглені кінці). Той самий — у favicon, на робочому столі, в панелі завдань і треї. Не перефарбовувати, не розтягувати; на темному й світлому тлі — однаковий.\n')
write('assets/Screens/README.md', '# Screens\n\nСкріншоти справжньої програми (листопад 2026, 1440×900 і телефон 390×844), темна й світла теми. Еталон: як має виглядати готовий екран.\n')
console.log('components', comps.length)

/* ---------------- обкладинка ---------------- */
write('components/Cover/preview.html', `<!-- @dsCard height=300 -->
<div class="cv">
<!-- derivation:
 blocks: primary (240×168, radius-2xl) · surface (168×120, radius-2xl) · raised (120×72, radius-lg) · brand-mark (96×96, radius-xl) · warning (48×48, radius-lg) — блоки = space-6 (24) кратні
 arrangement: модульна сітка праворуч від x=480, крок 24 (space-6), один зелений блок два-завширшки — як плитки й кнопки програми
 pattern row: «geometric, modular, dense UI → tiles cut by the radius tokens» — EBox це щільний POS-інтерфейс з плиток і кнопок 40px
 steps/radii: space-2 8, space-6 24, size-control 40; radius-lg 12, radius-xl 16, radius-2xl 20 -->
<svg viewBox="0 0 960 300" width="960" height="300" aria-hidden="true">
<rect class="g" x="0" y="0" width="960" height="300"/>
<rect class="b-pri" x="504" y="24" width="240" height="168" rx="20"/>
<rect class="b-sur" x="768" y="24" width="168" height="120" rx="20"/>
<rect class="b-ras" x="768" y="168" width="120" height="72" rx="12"/>
<rect class="b-brand" x="504" y="216" width="96" height="96" rx="16"/>
<rect class="b-warn" x="912" y="168" width="48" height="48" rx="12"/>
<g class="t">
<rect x="624" y="216" width="40" height="40" rx="12"/><rect x="672" y="216" width="40" height="40" rx="12"/><rect x="720" y="216" width="40" height="40" rx="12"/>
<rect x="624" y="264" width="88" height="40" rx="12"/><rect x="720" y="264" width="40" height="40" rx="12"/><rect x="768" y="264" width="40" height="40" rx="12"/><rect x="816" y="264" width="120" height="40" rx="12"/>
<rect x="528" y="48" width="40" height="40" rx="12" class="on"/><rect x="576" y="48" width="40" height="40" rx="12" class="on"/>
<rect x="792" y="48" width="120" height="40" rx="12"/><rect x="792" y="96" width="88" height="24" rx="8"/>
</g>
</svg>
<div class="txt"><div class="name">EBox</div><div class="tag">Каса, товари, облік і звіти для магазинів і мереж</div></div>
</div>
<style>
.cv{position:relative;width:960px;height:300px;background:var(--background);overflow:hidden;font-family:var(--font-display)}
.cv svg{position:absolute;inset:0}
.g{fill:var(--background)}
.b-pri{fill:var(--primary)}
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
  createdOnFiles: { v: 1, at: now },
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
  lastChange: { by: 'Claude', at: now, via: 'Claude Code', note: 'Дизайн-система EBox з коду програми (src/index.css, компоненти, DESIGN.md) і скріншотів' },
}
write('design-system.json', JSON.stringify(index, null, 2))
console.log('index ok')
