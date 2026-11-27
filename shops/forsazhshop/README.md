# forsazhshop

Інтернет-магазин на товарах EBox (API: https://ebox.org.ua/#/api). Окремий проєкт Railway `forsazhshop`
(сервіс `forsazhshop` + `Postgres`, EU West), адреса https://forsazhshop-production.up.railway.app.

**Своїх даних у магазину немає** (рішення власника 2026-11-26): товари, замовлення, покупці, бонуси — у програмі EBox.
Магазин лише показує їх і надсилає замовлення через API.

- `server.js` — сервер (Node, без фреймворку): сторінки, `/api/catalog`, `/api/events` (зміни наживо в браузер), вхід, улюблені,
  замовлення → `POST /api/v1/orders` EBox (у програмі — сторінка «Замовлення»), стан замовлень → `GET /api/v1/orders/<id>`.
- `ebox.js` — копія каталогу в пам’яті: `/catalog` на старті → `/stream` (SSE) → після обриву `/changes` → на `resync` знову `/catalog`.
- Вхід — підписаний cookie (`SESSION_SECRET`), без бази. `sms.js` — ЗАГЛУШКА коду входу: приймає лише 111111.
- Покупець — «Покупці» EBox (POST /api/v1/customer, /customer/save, /customer/history, /customer/favorites, /customer/addresses): ім’я, прізвище, пошта, бонуси, улюблені, адреси, замовлення й покупки в магазині. Новому покупцю після входу — крок «Як вас звати?».
- Оформлення: самовивіз або доставка (збережена адреса → `addressId`, нова — зберігається в профіль), оплата лише при отриманні, списання бонусів (`bonusSpend`).
- `public/` — сайт (звичайний JS, стиль EBox / Geist).

Змінні на Railway: `EBOX_API_KEY` (ключ мережі з «Сайт і API»), `SESSION_SECRET`. Своєї бази немає.
В EBox мають бути ввімкнені «Сайт і API» → «API працює» і «Приймати замовлення з сайту».

Розробка: `npm run dev` — імітація API EBox (`dev/mock-ebox.mjs`: каталог, замовлення, покупці) + магазин на http://localhost:8788.

Викладка (з цієї папки; `--path-as-root` обов’язково — інакше бере корінь репозиторію EBox, де `shops` виключено):

    railway up . --path-as-root --service forsazhshop --ci
