import { useEffect, useState, useSyncExternalStore } from 'react'
import { Archive, HardDrive, ImageDown, Loader2 } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { IconBox, ListBox } from '@/components/list-box'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  clearDevicePhotos,
  getOfflinePhotos,
  getPhotoCacheSnapshot,
  photoCounts,
  photoStorageInfo,
  setOfflinePhotos,
  subscribeOfflinePhotos,
  subscribePhotoCache,
} from '@/lib/photos'

const number = new Intl.NumberFormat('uk-UA')
/** Байти → «58 МБ» / «820 КБ». */
function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${number.format(Math.round((bytes / 1024 / 1024) * 10) / 10)} МБ`
  return `${number.format(Math.max(0, Math.round(bytes / 1024)))} КБ`
}

/**
 * Вкладка «Без інтернету» (група «Цей пристрій», і на сайті, і в програмі; рішення власника 2026-12-02): «Фото товарів».
 * Картка з двох рядків: перемикач «Фото товарів без інтернету» (за замовчуванням увімкнено; діє одразу, без «Зберегти») →
 * що зараз на пристрої: «На пристрої: N фото · МБ» / вимкнено — «В архіві: N фото · МБ»; поки стискаємо, дістаємо з архіву
 * чи завантажуємо — це й скільки вже; праворуч — «Видалити» (з підтвердженням): прибрати фото з пристрою, і архів теж
 * (увімкнено — після синхронізації завантажаться знову самі; рішення власника 2026-12-02). Як це працює — lib/photos.js (розділ «налаштування»).
 */
export function OfflinePhotos() {
  const on = useSyncExternalStore(subscribeOfflinePhotos, getOfflinePhotos, getOfflinePhotos)
  const cache = useSyncExternalStore(subscribePhotoCache, getPhotoCacheSnapshot, getPhotoCacheSnapshot)
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [cleared, setCleared] = useState(0) // після «Видалити» — перерахувати місце

  // скільки фото й місця: відкрили вкладку — одразу (пораховане береться з пам’яті); далі — коли щось змінилось у сховищі,
  // не частіше ніж раз на 0,5 с
  const changeKey = `${cleared}:${on}:${cache.local}:${cache.work?.kind ?? ''}:${Math.floor((cache.work?.done ?? 0) / 200)}:${cache.loading}`
  const shownOnce = info !== null
  useEffect(() => {
    let alive = true
    const timer = setTimeout(
      () => {
        photoStorageInfo().then((next) => alive && setInfo(next))
      },
      shownOnce ? 500 : 0
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [changeKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const work = cache.work
  let icon = on ? HardDrive : Archive
  let title = ''
  let note = ''
  let canClear = false
  if (work) {
    icon = Loader2
    title = `${work.kind === 'archive' ? 'Стискаємо в архів' : 'Дістаємо з архіву'}: ${number.format(work.done)} з ${number.format(work.total)}…`
    note = work.kind === 'archive' ? 'Фото не видаляються — лише стискаються' : 'Далі звіримо з товарами: нові фото завантажимо, застарілі приберемо'
  } else if (on && cache.loading) {
    icon = Loader2
    title = `Завантажуємо фото: ${number.format(cache.local)} з ${number.format(cache.total)}…`
    note = 'Після цього їх видно й без інтернету'
  } else {
    // скільки фото — одразу з пам’яті; місце — щойно пораховано (рахується раз у фоні після запуску, lib/photos.js)
    const counts = photoCounts()
    const shown = info ? (on ? info.local : info.archive) : { count: on ? counts.local : counts.archive, bytes: null }
    canClear = info ? info.local.count + info.archive.count > 0 : counts.local + counts.archive > 0
    title = `${on ? 'На пристрої' : 'В архіві'}: ${number.format(shown.count)} фото · ${shown.bytes == null ? 'рахуємо місце…' : formatSize(shown.bytes)}`
    note = on
      ? 'Нові фото завантажуються самі після синхронізації'
      : shown.count
        ? 'Стиснуто й сховано, не видаляється. Увімкніть — фото повернуться й звіряться з товарами'
        : 'Фото показуються з сервера. Увімкніть — завантажаться на пристрій'
  }

  return (
    <section aria-labelledby="offline-photos" className="flex flex-col gap-3">
      <h3 id="offline-photos" className="text-sm font-medium">
        Фото товарів
      </h3>
      <ListBox>
        <div className="flex items-center gap-3 px-3 py-3">
          <IconBox icon={ImageDown} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor="offline-photos-switch" className="text-sm font-medium">
              Фото товарів без інтернету
            </Label>
            <span className="text-xs text-muted-foreground">
              Фото зберігаються на цьому пристрої — зникне інтернет, у Товарах і Касі їх видно далі
            </span>
          </div>
          <Switch
            id="offline-photos-switch"
            checked={on}
            onCheckedChange={(next) => {
              setError('')
              try {
                setOfflinePhotos(next)
              } catch (err) {
                setError(err.message)
              }
            }}
          />
        </div>
        {title && (
          <div className="flex items-center gap-3 px-3 py-3" role="status">
            <IconBox icon={icon} className={icon === Loader2 ? '[&_svg]:animate-spin' : undefined} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium tabular-nums">{title}</span>
              <span className="text-xs text-muted-foreground">{note}</span>
            </div>
            {canClear && (
              <ConfirmDeleteButton
                label="Видалити"
                title="Видалити фото товарів з цього пристрою?"
                description={
                  on
                    ? 'Звільнить місце на пристрої. Фото товарів без інтернету увімкнено — після синхронізації вони завантажаться знову самі. Щоб не завантажувались, вимкніть перемикач. Фото, які ще не відправлено на сервер, лишаться.'
                    : 'Звільнить місце на пристрої: архів зникне, фото показуватимуться з сервера. Фото, які ще не відправлено на сервер, лишаться.'
                }
                errorMessage="Не вдалося видалити фото. Спробуйте ще раз."
                onDelete={async () => {
                  await clearDevicePhotos()
                  setCleared((n) => n + 1)
                }}
              />
            )}
          </div>
        )}
      </ListBox>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
