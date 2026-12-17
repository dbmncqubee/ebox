/**
 * PostgreSQL (Railway): пул з’єднань і таблиці (створюються самі під час запуску). Опис — SYNC.md.
 * Без DATABASE_URL сервер працює як раніше (лише сайт), а /api відповідає 503.
 */
import pg from 'pg'
// ApiError — лише всередині функцій (цикл імпорту з auth.js безпечний)
import { ApiError } from './auth.js'

const url = process.env.DATABASE_URL || ''
// усередині Railway (*.railway.internal) — без TLS; ззовні (публічна адреса) — з TLS
export const ssl = !url || /\.railway\.internal/.test(url) || /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }

export const pool = url ? new pg.Pool({ connectionString: url, ssl, max: 10, idleTimeoutMillis: 30000 }) : null
export const hasDb = Boolean(pool)

const SCHEMA = `
CREATE SEQUENCE IF NOT EXISTS change_seq;

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  user_code     text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  profile       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id             text PRIMARY KEY,
  user_id        text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash     text NOT NULL UNIQUE,
  device         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
-- відомі пристрої (аудит 2026-12-08): секрет пристрою (sha256), з якого вже входили з правильним паролем. Чужі помилки
-- пароля ставлять паузу лише «невідомим» пристроям — власника з його комп’ютера / телефона заблокувати не можна (server/auth.js)
CREATE TABLE IF NOT EXISTS trusted_devices (
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_hash text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, secret_hash)
);
-- відбиток секрету пристрою сеансу (server/auth.js, аудит 2026-12-13): вийшли з сеансу з іншого пристрою — пристрій уже не
-- відомий; «запам’ятати пристрій» — лише старим сеансам без нього (NULL). Сеанси, як і раніше, не закінчуються
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device_hash text;

-- стара модель працівників (акаунти створював власник): kind/employer_id/status/invite_* читає лише перехід
-- server/members.js migrateLegacyStaff; ID-код «XXXX-XXXX-XXXX» більше не потрібен — у нових порожній
ALTER TABLE users ALTER COLUMN user_code DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'owner';
ALTER TABLE users ADD COLUMN IF NOT EXISTS employer_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_expires timestamptz;
CREATE INDEX IF NOT EXISTS users_employer ON users(employer_id);
CREATE INDEX IF NOT EXISTS users_invite ON users(invite_hash);
-- акаунт працівника (рішення власника 2026-12-01): створено за посиланням власника, працює лише в мережі staff_of;
-- звільнили — акаунт видаляється. NULL — власник бізнесу (сам зареєструвався)
ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_of text;

CREATE TABLE IF NOT EXISTS records (
  collection text NOT NULL,
  id         text NOT NULL,
  scopes     text[] NOT NULL,
  data       jsonb,
  deleted    boolean NOT NULL DEFAULT false,
  seq        bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS records_scopes ON records USING gin (scopes);
CREATE INDEX IF NOT EXISTS records_seq ON records(seq);
-- каса: зміни каси (наскрізна нумерація чеків) і чеки мережі (повернення з будь-якого магазину) — без перебору всіх записів
CREATE INDEX IF NOT EXISTS records_registrar ON records (collection, (data->>'registrarId'));
CREATE INDEX IF NOT EXISTS records_network ON records (collection, (data->>'networkId'));
-- мережі людини (власник / учасник) — на кожній синхронізації, «живому» каналі, журналі й запитах працівників
CREATE INDEX IF NOT EXISTS records_net_owner ON records ((data->>'ownerId')) WHERE collection = 'networks';
CREATE INDEX IF NOT EXISTS records_net_members ON records USING gin ((data->'memberIds')) WHERE collection = 'networks';

CREATE TABLE IF NOT EXISTS stock (
  product_id  text NOT NULL,
  location_id text NOT NULL,
  network_id  text NOT NULL,
  qty         numeric NOT NULL DEFAULT 0,
  seq         bigint NOT NULL,
  PRIMARY KEY (product_id, location_id)
);
CREATE INDEX IF NOT EXISTS stock_network_seq ON stock(network_id, seq);

-- ключ КЕП акаунта: відкриті дані + файл і пароль, зашифровані (server/kep.js, KEP_SECRET)
CREATE TABLE IF NOT EXISTS kep_keys (
  user_id    text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  info       jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret     text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- організації власника (рішення власника 2026-12-01, як у Checkbox): один ключ КЕП = одна організація (ФОП чи юрособа),
-- ключ — за РНОКПП / ЄДРПОУ (новий ключ того самого ФОП замінює старий); файл і пароль зашифровані (server/kep.js);
-- payer — дані з кабінету ДПС (назва, коротка назва, тип платника, керівник, група ЄП, ПДВ)
CREATE TABLE IF NOT EXISTS kep_orgs (
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tax_id     text NOT NULL,
  info       jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret     text NOT NULL,
  payer      jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tax_id)
);
-- ключ акаунта старого вигляду (один на акаунт) — перша організація
INSERT INTO kep_orgs (user_id, tax_id, info, secret, updated_at)
  SELECT user_id, COALESCE(NULLIF(info->>'taxId', ''), 'без-коду'), info, secret, updated_at FROM kep_keys
  ON CONFLICT DO NOTHING;
DELETE FROM kep_keys;

-- каса на сервері (server/fiscal): стан ПРРО (нумерація ДПС, офлайн сесія) і офлайн документи до передачі в ДПС
CREATE TABLE IF NOT EXISTS fiscal_registers (
  registrar_id text PRIMARY KEY,
  fiscal       text NOT NULL,
  state        jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fiscal_docs (
  key          text PRIMARY KEY,
  registrar_id text NOT NULL,
  session_id   text NOT NULL,
  n            integer NOT NULL,
  local_num    integer NOT NULL,
  kind         text NOT NULL,
  bytes        bytea NOT NULL,
  xml          text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_docs_registrar ON fiscal_docs(registrar_id, session_id, n);
-- документ каси «відправляється» в ДПС (server/cash-pending.js; власник 2026-12-12: «Налоговая чек приняла, а наша база не записала
-- исправь»): чек, службова операція чи відкриття зміни — до ДПС; local_num — з яким номером пішов; result — відповідь ДПС, поки
-- документ не записано. Запис упав — повтор і наступна дія каси дописують документ за цим записом, а не шлють у ДПС другий
CREATE TABLE IF NOT EXISTS cash_pending (
  kind         text NOT NULL,
  id           text NOT NULL,
  registrar_id text NOT NULL,
  network_id   text NOT NULL,
  body         jsonb NOT NULL,
  local_num    integer,
  offline      boolean,
  planned      jsonb,
  result       jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS cash_pending_registrar ON cash_pending(registrar_id);
CREATE INDEX IF NOT EXISTS fiscal_docs_local ON fiscal_docs(registrar_id, local_num);

-- Z-звіти з ДПС для доходу ФОП — прибрано разом зі сторінкою «ФОП і ліміт» (2026-12-01)
DROP TABLE IF EXISTS dps_zreps;
DROP TABLE IF EXISTS dps_shift_months;

-- запит людини «дозвольте працювати» в мережі (неробочий час / призупинено): один останній на людину й мережу (server/members.js)
CREATE TABLE IF NOT EXISTS staff_requests (
  staff_id    text NOT NULL,
  network_id  text,
  owner_id    text NOT NULL,
  kind        text NOT NULL,
  status      text NOT NULL DEFAULT 'pending',
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
ALTER TABLE staff_requests ADD COLUMN IF NOT EXISTS network_id text;
ALTER TABLE staff_requests DROP CONSTRAINT IF EXISTS staff_requests_pkey;
DELETE FROM staff_requests WHERE network_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS staff_requests_person_net ON staff_requests(staff_id, network_id);

-- одноразові посилання для нового працівника (server/members.js): лише sha256 токена; ПІБ і пошту вписує власник
CREATE TABLE IF NOT EXISTS invites (
  hash        text PRIMARY KEY,
  id          text NOT NULL UNIQUE,
  network_id  text NOT NULL,
  created_by  text NOT NULL,
  store_ids   jsonb NOT NULL DEFAULT '[]'::jsonb,
  preset      text,
  expires_at  timestamptz NOT NULL,
  used_by     text,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invites_network ON invites(network_id);
ALTER TABLE invites ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS last_name text;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS first_name text;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS middle_name text;
-- запрошення листом (власник 2026-12-08): коли востаннє надіслано і скільки разів «Надіслати лист ще раз» (новий токен щоразу)
ALTER TABLE invites ADD COLUMN IF NOT EXISTS mail_at timestamptz;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS resends integer NOT NULL DEFAULT 0;

-- запит ключа касира (власник 2026-12-10, server/cashier-keys.js): лише sha256 посилання; here — старе «Відкрити тут» (більше не діє)
CREATE TABLE IF NOT EXISTS cashier_key_requests (
  hash        text PRIMARY KEY,
  id          text NOT NULL UNIQUE,
  network_id  text NOT NULL,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by  text NOT NULL,
  here        boolean NOT NULL DEFAULT false,
  mail_at     timestamptz,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cashier_key_requests_user ON cashier_key_requests(user_id);
CREATE INDEX IF NOT EXISTS cashier_key_requests_network ON cashier_key_requests(network_id);

-- пошта підтверджена (код активації, посилання запрошення чи відновлення пароля). Акаунти до 2026-12-08 — підтверджені:
-- стовпець додається з DEFAULT now() (заповнює наявні рядки), потім DEFAULT прибирається — нові вписують його самі
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz DEFAULT now();
ALTER TABLE users ALTER COLUMN email_verified_at DROP DEFAULT;
-- номер зміни профілю (ім’я, фото — change_seq, як у records): pull віддає людей, коли хтось із них змінився після since (server/sync.js)
ALTER TABLE users ADD COLUMN IF NOT EXISTS seq bigint NOT NULL DEFAULT 0;

-- коди з листа (server/email-codes.js): активація, вхід з нового пристрою, нова пошта. Квиток (ticket) знає лише пристрій, що
-- почав дію; у базі — sha256 квитка і геш коду, змішаний із квитком (без квитка код з бази не підібрати)
CREATE TABLE IF NOT EXISTS email_codes (
  ticket_hash text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL,
  code_hash   text NOT NULL,
  email       text NOT NULL,
  device_hash text NOT NULL DEFAULT '',
  attempts    integer NOT NULL DEFAULT 0,
  sends       integer NOT NULL DEFAULT 1,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_codes_user ON email_codes(user_id, purpose);
-- зміна пошти (аудит безпеки 2026-12-09): спершу код на СТАРУ пошту (email), нова адреса чекає тут
ALTER TABLE email_codes ADD COLUMN IF NOT EXISTS target text;

-- посилання з листа (одноразові, у базі лише sha256): відновлення пароля (30 хв) і «Це був не я — повернути пошту» (7 днів)
CREATE TABLE IF NOT EXISTS email_links (
  token_hash text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    text NOT NULL,
  old_email  text,
  new_email  text,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_links_user ON email_links(user_id, purpose);

-- черга листів (server/outbox.js): переживає перезапуск; ~60 листів за хвилину (ліміт Resend — 2 за секунду). Після відправки текст
-- листа стирається (там коди й посилання), лишаються адреса, тема й час — для лімітів «листів на адресу» і стану запрошення
CREATE TABLE IF NOT EXISTS mail_outbox (
  id         bigserial PRIMARY KEY,
  to_email   text NOT NULL,
  kind       text NOT NULL,
  ref        text,
  subject    text NOT NULL,
  html       text,
  text       text,
  attempts   integer NOT NULL DEFAULT 0,
  next_at    timestamptz NOT NULL DEFAULT now(),
  drop_at    timestamptz,
  sent_at    timestamptz,
  failed_at  timestamptz,
  error      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_outbox_due ON mail_outbox(next_at) WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX IF NOT EXISTS mail_outbox_to ON mail_outbox(to_email, created_at);
CREATE INDEX IF NOT EXISTS mail_outbox_ref ON mail_outbox(ref);

CREATE TABLE IF NOT EXISTS ops (
  op_id      text PRIMARY KEY,
  user_id    text,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_applied ON ops(applied_at);

-- фото товарів окремими файлами (server/photos.js): id — sha256 вмісту, у товарі — «ph:<id>»
CREATE TABLE IF NOT EXISTS photos (
  id         text PRIMARY KEY,
  mime       text NOT NULL,
  bytes      bytea NOT NULL,
  size       integer NOT NULL,
  owner_id   text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- фото більше немає в жодному товарі (видалили товар / прибрали фото) — з цього часу; стирається через 7 днів
ALTER TABLE photos ADD COLUMN IF NOT EXISTS unused_since timestamptz;
CREATE INDEX IF NOT EXISTS records_product_photos ON records USING gin ((data->'photos')) WHERE collection = 'products';
-- підказка назви за штрихкодом з інших мереж (server/barcode-names.js)
CREATE INDEX IF NOT EXISTS records_product_code ON records ((data->>'code')) WHERE collection = 'products';

-- журнал дій мережі (server/journal.js): складає сервер зі змін, які зберігає; лише додається
CREATE TABLE IF NOT EXISTS journal (
  id         bigserial PRIMARY KEY,
  network_id text NOT NULL,
  store_id   text,
  at         timestamptz NOT NULL DEFAULT now(),
  user_id    text,
  user_name  text,
  kind       text NOT NULL,
  text       text NOT NULL,
  important  boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS journal_network ON journal(network_id, id DESC);
-- що потрібно, щоб бачити запис (server/journal.js need; аудит 2026-12-13): '' — за видом і точкою. Старі записи (NULL) — один раз
-- за видом і текстом, обережно: сума документа обліку — ціни закупівлі, облік без точки — постачальники
ALTER TABLE journal ADD COLUMN IF NOT EXISTS need text;
UPDATE journal SET need = CASE
    WHEN kind = 'money' THEN 'supplierMoney'
    WHEN kind IN ('prices', 'products') AND (text LIKE 'Ціна закупівлі%' OR text LIKE 'Змінив ціну закупівлі%') THEN 'purchase'
    WHEN kind = 'stock' AND store_id IS NULL THEN 'suppliers'
    WHEN kind = 'stock' AND text LIKE '%₴%' THEN 'purchase'
    WHEN kind = 'sale' AND (text LIKE 'Закрив зміну%' OR text LIKE 'Зміну закрито автоматично%') THEN 'revenue'
    ELSE '' END
  WHERE need IS NULL;

-- звіти про помилки з пристроїв (server/client-errors.js): зберігаються 30 днів
CREATE TABLE IF NOT EXISTS client_errors (
  id       bigserial PRIMARY KEY,
  at       timestamptz NOT NULL DEFAULT now(),
  user_id  text,
  kind     text NOT NULL,
  message  text NOT NULL,
  stack    text,
  url      text,
  version  text,
  device   jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS client_errors_user ON client_errors(user_id, at DESC);

-- електронний чек: пошук чека за publicId у змінах (server/ereceipt.js)
-- (2026-12-15) індекс за виразом, а не за collection: інакше база інколи (за статистикою) брала індекс records_network і щопродажу перечитувала всі зміни з
-- сотнями чеків (2 × 24 мс на 400 змінах); вираз — той самий, що в server/receipts.js OLD_RECEIPTS
CREATE INDEX IF NOT EXISTS records_old_receipts ON records USING gin ((CASE WHEN collection IN ('shifts', 'shiftsHistory') THEN data->'receipts' END) jsonb_path_ops)
  WITH (fastupdate = off) WHERE (CASE WHEN collection IN ('shifts', 'shiftsHistory') THEN data->'receipts' END) IS NOT NULL;
DROP INDEX IF EXISTS records_shift_receipts;
-- чеки каси окремими записами (server/receipts.js, з 2026-12-12): пошук за publicId, id чека продажу в поверненні, кошиком, RRN, зміною
CREATE INDEX IF NOT EXISTS records_receipts_data ON records USING gin (data jsonb_path_ops) WHERE collection = 'receipts';
CREATE INDEX IF NOT EXISTS records_receipts_shift ON records ((data->>'shiftId')) WHERE collection = 'receipts';
-- без «списку очікування» (2026-12-15): нові чеки й записи — одразу в індексі, інакше кожен пошук чека й кожна синхронізація
-- перебирали всі ще не розкладені (до 4 МБ), поки не пройде autovacuum
ALTER INDEX records_receipts_data SET (fastupdate = off);
ALTER INDEX records_scopes SET (fastupdate = off);
-- чи вільний номер документа обліку (server/sync.js uniqueDocNumber) — без перебору всіх документів мережі з їхніми рядками
CREATE INDEX IF NOT EXISTS records_doc_number ON records ((data->>'networkId'), (data->>'type'), (data->>'number')) WHERE collection = 'stockDocs';

-- excise_stamps (реєстр проданих марок акцизу, 2026-12-10) більше не ведемо й нові бази її не створюють (власник 2026-12-12:
-- «удали код который ведет отчет по поводу акциз это не наши проблемы что владелец покупает не у надежного поставщика»);
-- у старих базах таблиця лишається як є — EBox її не читає й не пише

-- установник програми для Windows (server/desktop.js): окремо від деплою сайту, шматками по 4 МБ
CREATE TABLE IF NOT EXISTS desktop_releases (
  file        text PRIMARY KEY,
  version     text NOT NULL,
  size        bigint NOT NULL,
  sha512      text NOT NULL,
  chunks      integer NOT NULL,
  status      text NOT NULL DEFAULT 'uploading',
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- підпис випуску ключем Ed25519 з комп’ютера, що випускає (electron/update-sign.cjs); сервер лише зберігає й віддає
ALTER TABLE desktop_releases ADD COLUMN IF NOT EXISTS signature text;
CREATE TABLE IF NOT EXISTS desktop_chunks (
  file text NOT NULL,
  n    integer NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (file, n)
);
`

export async function migrate() {
  if (!pool) return
  await pool.query(SCHEMA)
  // оплати з телефона на термінал каси (server/terminals.js імпортує цей файл — тому динамічно)
  await pool.query((await import('./terminals.js')).TERMINAL_SCHEMA)
  // «Моє робоче місце»
  await pool.query((await import('./workplace.js')).WORKPLACE_SCHEMA)
  // пуш на пристрої й сповіщення працівнику про зміни
  await pool.query((await import('./push.js')).PUSH_SCHEMA)
  await pool.query((await import('./shift-notices.js')).SHIFT_NOTICES_SCHEMA)
  // запити працівників на вихідний
  await pool.query((await import('./day-requests.js')).DAY_REQUESTS_SCHEMA)
  await pool.query((await import('./shift-swaps.js')).SHIFT_SWAPS_SCHEMA)
  // аудит 2026-12-08: id усередині даних мережі = id запису (виправити мережі, де пристрій підмінив data.id); лише мережі —
  // в інших записах id даних навмисно інший (зміна: запис за касою, а id — самої зміни)
  await pool.query(
    `UPDATE records SET data = jsonb_set(data, '{id}', to_jsonb(id)) WHERE collection = 'networks' AND jsonb_typeof(data) = 'object' AND data->>'id' IS DISTINCT FROM id`
  )
}

export const nextSeq = async (client) => Number((await client.query("SELECT nextval('change_seq') AS v")).rows[0].v)

/** Мережа з бази (records) або 404. */
export async function loadNetwork(networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [String(networkId ?? '')])
  if (!rows[0]) throw new ApiError(404, 'Мережу не знайдено', { code: 'NOT_FOUND' })
  // id — з адреси запису, а не з даних (аудит 2026-12-08: дані могли містити id чужої мережі)
  return { ...rows[0].data, id: String(networkId) }
}
