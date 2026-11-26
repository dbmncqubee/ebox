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

-- працівники власника (server/staff.js): вид акаунта, роботодавець, стан, одноразове посилання (лише sha256)
-- ID-код «XXXX-XXXX-XXXX» більше не потрібен (працівників додає власник посиланням): у нових — порожній
ALTER TABLE users ALTER COLUMN user_code DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'owner';
ALTER TABLE users ADD COLUMN IF NOT EXISTS employer_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_expires timestamptz;
CREATE INDEX IF NOT EXISTS users_employer ON users(employer_id);
CREATE INDEX IF NOT EXISTS users_invite ON users(invite_hash);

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

-- Z-звіти ПРРО платника з фіскального сервера ДПС (server/prro-income.js): дохід для декларації з УСІХ кас ФОП
-- (EBox, термінали банків тощо). Закрита зміна не змінюється — читаємо з ДПС один раз.
CREATE TABLE IF NOT EXISTS dps_zreps (
  registrar  text NOT NULL,
  shift_id   bigint NOT NULL,
  tin        text NOT NULL,
  znum       text,
  zdate      date,
  realiz     numeric NOT NULL DEFAULT 0,
  ret        numeric NOT NULL DEFAULT 0,
  testing    boolean NOT NULL DEFAULT false,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (registrar, shift_id)
);
CREATE INDEX IF NOT EXISTS dps_zreps_tin ON dps_zreps(tin, zdate);
-- готівка / картка (чисті, продажі − повернення); NULL — прочитано до появи цих полів (перечитати)
ALTER TABLE dps_zreps ADD COLUMN IF NOT EXISTS cash numeric;
ALTER TABLE dps_zreps ADD COLUMN IF NOT EXISTS card numeric;
ALTER TABLE dps_zreps ADD COLUMN IF NOT EXISTS ver integer NOT NULL DEFAULT 1;
-- виписки банків — ВІДКЛАДЕНО (рішення власника 2026-11-19): модуль server/bank.js не підключений; таблиці
-- з можливими токенами банку прибираємо (створює їх сам модуль — BANK_SCHEMA, коли його знову підключать)
DROP TABLE IF EXISTS bank_rules;
DROP TABLE IF EXISTS bank_tx;
DROP TABLE IF EXISTS bank_links;
-- списки змін каси за минулі місяці (усі закриті — більше не зміняться): ym «рік-місяць» (0 — 31 грудня попереднього)
CREATE TABLE IF NOT EXISTS dps_shift_months (
  tin       text NOT NULL,
  registrar text NOT NULL,
  ym        text NOT NULL,
  shifts    jsonb NOT NULL,
  PRIMARY KEY (tin, registrar, ym)
);

-- запит працівника «дозвольте працювати» (неробочий час / призупинено): один останній на працівника (server/staff.js)
CREATE TABLE IF NOT EXISTS staff_requests (
  staff_id    text PRIMARY KEY,
  owner_id    text NOT NULL,
  kind        text NOT NULL,
  status      text NOT NULL DEFAULT 'pending',
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);

CREATE TABLE IF NOT EXISTS ops (
  op_id      text PRIMARY KEY,
  user_id    text,
  applied_at timestamptz NOT NULL DEFAULT now()
);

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
CREATE INDEX IF NOT EXISTS records_shift_receipts ON records USING gin ((data->'receipts') jsonb_path_ops) WHERE collection IN ('shifts', 'shiftsHistory');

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
CREATE TABLE IF NOT EXISTS desktop_chunks (
  file text NOT NULL,
  n    integer NOT NULL,
  data bytea NOT NULL,
  PRIMARY KEY (file, n)
);

-- ключі API інтернет-магазину (server/shop.js): лише sha256 ключа, повний ключ показується один раз
CREATE TABLE IF NOT EXISTS shop_keys (
  id           text PRIMARY KEY,
  network_id   text NOT NULL,
  name         text NOT NULL,
  rights       text NOT NULL DEFAULT 'catalog',
  key_hash     text NOT NULL UNIQUE,
  hint         text NOT NULL,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS shop_keys_network ON shop_keys(network_id);
ALTER TABLE shop_keys ADD COLUMN IF NOT EXISTS key_enc text;
-- ключі «Сайт і API» (server/shop-api.js): sha256 для перевірки, key_enc — зашифрований (показати власнику ще раз)
CREATE TABLE IF NOT EXISTS api_keys (
  id           text PRIMARY KEY,
  network_id   text NOT NULL,
  name         text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  key_enc      text,
  hint         text NOT NULL,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_network ON api_keys(network_id);

-- ключ API Нової пошти мережі (server/novaposhta.js): зашифрований (KEP_SECRET), сайту не видно
CREATE TABLE IF NOT EXISTS np_keys (
  network_id text PRIMARY KEY,
  key_enc    text NOT NULL,
  hint       text NOT NULL,
  checked_at timestamptz,
  updated_by text
);

`

export async function migrate() {
  if (!pool) return
  await pool.query(SCHEMA)
  // оплати з телефона на термінал каси (server/terminals.js імпортує цей файл — тому динамічно)
  await pool.query((await import('./terminals.js')).TERMINAL_SCHEMA)
  // «Моє робоче місце»
  await pool.query((await import('./workplace.js')).WORKPLACE_SCHEMA)
}

export const nextSeq = async (client) => Number((await client.query("SELECT nextval('change_seq') AS v")).rows[0].v)

/** Мережа з бази (records) або 404. */
export async function loadNetwork(networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [String(networkId ?? '')])
  if (!rows[0]) throw new ApiError(404, 'Мережу не знайдено', { code: 'NOT_FOUND' })
  return rows[0].data
}
