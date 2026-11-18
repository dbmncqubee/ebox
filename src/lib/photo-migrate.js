/**
 * Старі фото товарів (data-URL у записі товару) → окремі файли «ph:…» (lib/photos.js).
 * Робить пристрій ВЛАСНИКА мережі (не працівника) після першої вдалої синхронізації, раз на запуск для профілю:
 * товари мережі переписуються з посиланнями замість байтів — записи стають у сотні разів легшими.
 * Однакове фото на двох пристроях дає той самий id (sha256), тож одночасний перехід нічого не дублює.
 */
import { getCurrentUser } from '@/lib/auth'
import { getNetworksSnapshot } from '@/lib/networks'
import { migrateLegacyPhotos } from '@/lib/products'
import { getSyncSnapshot, subscribeSync } from '@/lib/sync'

const done = new Set()
let running = false

async function run() {
  const user = getCurrentUser()
  const sync = getSyncSnapshot()
  if (!user || running || done.has(user.id) || !sync.lastSyncAt || !sync.online) return
  running = true
  try {
    const own = getNetworksSnapshot()
      .filter((n) => n.ownerId === user.id)
      .map((n) => n.id)
    if (own.length) await migrateLegacyPhotos(own)
    done.add(user.id)
  } catch {
    // не вийшло (немає сховища) — спробуємо під час наступного запуску
  } finally {
    running = false
  }
}

export function startPhotoMigration() {
  if (typeof window === 'undefined') return
  subscribeSync(() => setTimeout(run, 2000))
}
