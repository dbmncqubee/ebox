/**
 * Прибирання службових таблиць (власник 2026-12-04: «сервер… должен очень быстро работать… не нужно держать на
 * сервере» зайве). Щогодини (перший раз — через 2 хвилини після запуску):
 *   ops     — позначки «цю зміну вже прийнято» (server/sync.js): повтор тієї самої зміни з пристрою не рахується двічі.
 *             Пристрій повторює зміну, поки сервер її не підтвердить, — 90 днів з запасом для будь-якого «без інтернету».
 *   users   — реєстрація без підтвердження пошти, старша за 24 години (власник 2026-12-09): акаунт видаляється.
 *   invites — посилання для працівника: прострочені й не використані, а також використані — через 30 днів
 *             (у списку запрошень вони й так не показуються).
 * Фото товарів прибирає server/photos.js (startPhotoSweep), звіти про помилки — server/client-errors.js.
 */
import { pool } from './db.js'

const JOBS = [
  ['ops', "DELETE FROM ops WHERE applied_at < now() - interval '90 days'"],
  ['users', "DELETE FROM users WHERE email_verified_at IS NULL AND staff_of IS NULL AND created_at < now() - interval '24 hours'"],
  [
    'invites',
    `DELETE FROM invites WHERE (used_at IS NULL AND expires_at < now() - interval '30 days')
                            OR used_at < now() - interval '30 days'`,
  ],
  // коди й посилання з листів — через добу після кінця строку; записи про листи (тексту там уже немає) — через 30 днів
  ['email_codes', "DELETE FROM email_codes WHERE expires_at < now() - interval '1 day'"],
  ['email_links', "DELETE FROM email_links WHERE expires_at < now() - interval '1 day'"],
  ['mail_outbox', "DELETE FROM mail_outbox WHERE created_at < now() - interval '30 days'"],
  // запити на вихідний, на які відповіли чи дні яких минули, — через 90 днів
  ['day_requests', "DELETE FROM day_requests WHERE last_day < now() - interval '90 days' AND updated_at < now() - interval '90 days'"],
  ['shift_swaps', "DELETE FROM shift_swaps WHERE last_day < now() - interval '90 days' AND updated_at < now() - interval '90 days'"],
  ['shift_notices', "DELETE FROM shift_notices WHERE created_at < now() - interval '30 days'"],
]

export async function housekeep() {
  const done = {}
  for (const [name, sql] of JOBS) done[name] = (await pool.query(sql)).rowCount
  return done
}

export function startHousekeeping() {
  const run = () =>
    housekeep()
      .then((done) => {
        const text = Object.entries(done).filter(([, n]) => n).map(([name, n]) => `${name}: ${n}`).join(', ')
        if (text) console.log(`Прибирання: стерто ${text}`)
      })
      .catch((err) => console.error('Прибирання: не вдалося', err))
  setTimeout(run, 2 * 60 * 1000).unref?.()
  setInterval(run, 60 * 60 * 1000).unref?.()
}
