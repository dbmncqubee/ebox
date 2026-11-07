# Розгортання EBox на Railway (Node.js + MySQL)

> EBox запускається **лише на Railway** — локального запуску й інших хостингів немає.
> Для ~50 одночасних користувачів вистачає 1 vCPU / 1 ГБ RAM.

Сервер EBox — один процес Node.js: віддає сайт (зібраний React з `server/public/`), API, ПРРО, LiqPay і файли
програми для ПК (`/download/desktop/`). Таблиці MySQL створюються самі під час першого запуску.

---

## Railway

Railway лише ставить залежності сервера й запускає його (налаштування вже в `railway.json` і `package.json` у корені).
Сайт уже зібраний у `server/public` — на Railway не збирається, тож `railway up` проходить за хвилину-дві, а не за
десять: завантажуються лише `server/` і `shared/` (див. `.railwayignore`).
Покрокова інструкція з нуля — у відповіді в чаті та нижче коротко:

1. railway.com → увійти → **New Project → Empty Project**.
2. На полотні проєкту **Create → Database → MySQL**.
3. **Create → Empty Service**, назвати `ebox`.
4. На комп'ютері: `npm i -g @railway/cli`, `railway login`, у папці `ebox-js`: `railway link` (проєкт → сервіс `ebox`),
   потім `railway up` — код завантажується, Railway ставить залежності сервера й запускає.
5. Сервіс `ebox` → **Variables → Raw Editor** — змінні (зразок нижче).
6. Сервіс `ebox` → правою кнопкою / **Create → Volume**, точка монтування `/data` (фото товарів і програма для ПК).
7. Сервіс `ebox` → **Settings → Networking → Custom Domain**: додайте `ebox.org.ua` і `www.ebox.org.ua` → записи DNS.
   Основна адреса — без www; www сервер сам переадресовує на `https://ebox.org.ua`. Для домену без www (корінь)
   потрібен DNS із CNAME-flattening / ALIAS — найпростіше безкоштовний Cloudflare (DNS only, сіра хмарка).
   **Обидва домени — лише на ОДНОМУ сервісі.** Якщо `www.ebox.org.ua` висить на іншому (старому) сервісі, а
   `ebox.org.ua` — на новому, сервіси переадресовують один на одного → `ERR_TOO_MANY_REDIRECTS` у програмі для ПК.

```
DATABASE_URL=${{MySQL.MYSQL_URL}}
STORAGE_DIR=/data
PUBLIC_URL=https://ebox.org.ua
SECRET_KEY=…
PRRO_SECRET=…
DESKTOP_UPLOAD_TOKEN=…
SUPPORT_EMAIL=…
LIQPAY_PUBLIC_KEY=…
LIQPAY_PRIVATE_KEY=…
```
Ключі: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
**`PRRO_SECRET` збережіть окремо** — ним зашифровано ПІБ, телефони, ключі КЕП і дані карток.

Автопродовження підписок працює в самому сервері (щодня о 06:00 за Києвом) — окремий cron не потрібен.
Так само в сервері працюють продажі онлайн: обмін з Prom / Rozetka щохвилини й перевірка посилок Нової пошти
кожні 5 хвилин. Додаткових змінних не треба — токени, логіни й ключі API кожен магазин вписує сам у
«Продажі онлайн» (зберігаються зашифрованими `PRRO_SECRET`). Для вигрузки товарів на Prom важливо, щоб `PUBLIC_URL`
був справжньою адресою сайту з https — Prom сам завантажує з неї файл товарів і фото.
Оновлення сайту: змінили код у `web/` → `npm run build:web` (збирає сайт у `server/public`) → `railway up`.
Змінили лише сервер — одразу `railway up`.

---

## Програма EBox для Windows: збірка й публікація

Інсталятор збирається **на вашому комп'ютері з Windows** однією командою і сам завантажується на сервер:

```powershell
cd ebox-js\desktop
npm install                                   # перший раз
$env:EBOX_UPLOAD_TOKEN="той самий DESKTOP_UPLOAD_TOKEN, що на сервері"
npm run release                               # зібрати dist\EBox-Setup-<версія>.exe і опублікувати
```

Сервер приймає файли частинами, звіряє контрольну суму й лише тоді підміняє версію. Після цього:
- на головній сторінці кнопка «Завантажити для Windows» віддає нову версію;
- встановлені програми самі знаходять оновлення (`/download/desktop/latest.yml`) і оновлюються.

Наступна версія: підніміть `version` у `desktop/package.json` (1.0.1 → 1.0.2) і знову `npm run release`.
Уже зібраний інсталятор можна лише завантажити: `npm run upload`.

---

## Службові команди

На самому сервері Railway (`railway ssh` у папці `ebox-js`, сервіс `ebox`):

```bash
cd server
npm run grant-lifetime -- <логін>     # безстроковий повний доступ без оплати
npm run revoke-lifetime -- <логін>
npm run billing-renew                 # автопродовження підписок (сервер і так робить це щодня о 06:00)
```
