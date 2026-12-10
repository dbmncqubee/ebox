import { useEffect, useRef, useState } from 'react'
import { Check, CameraOff, Flashlight, FlashlightOff, Loader2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { acceptScan, createConfirmer, NATIVE_FORMATS, QR_ZONE, ZXING_FORMATS, zoneInVideo } from '@/lib/barcode-scan'
import { cn } from '@/lib/utils'

/** Той самий код удруге — лише коли він зник із зони хоча б на стільки мс (тримають над товаром — +1 лише раз;
 *  ще один такий самий — відвели камеру й навели знову). */
const GONE_MS = 800
/** Скільки зеленіють куточки після скану. */
const OK_MS = 700
/** Найбільша ширина вирізаної зони, яку віддаємо розпізнаванню (більше — повільніше, точніше не стає). */
const MAX_CROP = 1280

/** Зрозуміла причина, чому камера не відкрилась. */
function cameraError(err) {
  if (!navigator.mediaDevices?.getUserMedia) return 'Камера недоступна в цьому браузері'
  if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
    return 'Немає дозволу на камеру — дозвольте доступ до камери для цього сайту'
  }
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') return 'Камеру не знайдено'
  if (err?.name === 'NotReadableError') return 'Камера зайнята іншою програмою'
  return 'Не вдалося відкрити камеру'
}

/** Задня камера (рішення власника 2026-11-28: вибору камери немає); немає задньої — та, що є. Full HD: дрібні штрихкоди чіткіші. */
async function backCamera() {
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { exact: 'environment' }, ...size } })
  } catch (err) {
    if (err?.name !== 'OverconstrainedError' && err?.name !== 'NotFoundError') throw err
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...size } })
  }
}

/** Безперервний автофокус, де камера вміє (Android; інакше — як налаштовано в телефоні). */
async function continuousFocus(track) {
  const modes = track.getCapabilities?.()?.focusMode
  if (Array.isArray(modes) && modes.includes('continuous')) {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
  }
}

/**
 * Розпізнавання: вбудоване в браузер (BarcodeDetector — Chrome на Android), інакше ZXing-C++ у WebAssembly (zxing-wasm,
 * iPhone, Windows; файл .wasm — з нашого сайту, підвантажується лише тут). → async detect(canvas) → [{ format, text }].
 */
async function createDecoder() {
  if ('BarcodeDetector' in window) {
    const supported = await window.BarcodeDetector.getSupportedFormats?.().catch(() => [])
    const formats = NATIVE_FORMATS.filter((f) => supported?.includes(f))
    if (formats.includes('ean_13')) {
      const detector = new window.BarcodeDetector({ formats })
      return async (canvas) => (await detector.detect(canvas)).map((c) => ({ format: c.format, text: c.rawValue, gs1: false }))
    }
  }
  const [{ prepareZXingModule, readBarcodes }, { default: wasmUrl }] = await Promise.all([
    import('zxing-wasm/reader'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  await prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) }, fireImmediately: true })
  const options = {
    formats: ZXING_FORMATS,
    tryHarder: true, // зона мала — можна дозволити ретельніший пошук
    tryRotate: false, // штрихкод тримають уздовж рамки
    tryInvert: false,
    maxNumberOfSymbols: 1,
    textMode: 'Plain', // код як є (без «(01)» дужок GS1) — так, як його віддає й браузер
  }
  return async (canvas) => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const results = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), options)
    // GS1 (символ «]C1», «]d2», «]Q3», «]e0») — з нього беремо GTIN товару (lib/barcode-scan.js)
    return results.filter((r) => r.isValid).map((r) => ({ format: r.format, text: r.text, gs1: /^\](C1|d2|Q3|e0)/.test(r.symbologyIdentifier ?? '') }))
  }
}

/**
 * Сканер штрихкодів камерою — одне вікно для всіх кнопок «Сканувати штрихкод камерою» (каса, товари, облік, вікно товару, пошук).
 * Вигляд — варіант A (власник 2026-12-10): назва, ліхтарик (лише якщо камера його має) і × угорі; камера блоком з відступом 12px;
 * по центру — зона з куточками: код шукаємо ЛИШЕ в ній; після скану куточки зеленіють, внизу камери — картка: що знайдено.
 * Швидкість і точність (власник 2026-12-10: «сделай его быстрым почти что мгновенным… убрать ошибочные сканы»):
 * розпізнаємо лише вирізану зону (у кілька разів менше пікселів), усі формати етикеток з перевіркою контрольної цифри,
 * код приймається, коли два кадри поспіль прочитали однаково (lib/barcode-scan.js).
 * continuous — після коду НЕ закривається (каса, документи): той самий код удруге — лише коли він зникав із зони (GONE_MS);
 * інакше — закривається одразу.
 * onDetected(code) може повернути { name, price, note } або { error, name } — це показує картка внизу камери.
 * bottom(close) — що показати внизу (каса: кнопка «Кошик · N»).
 */
/** qr — лише QR-код (підключення телефона до термінала каси): квадратна зона, текст коду як є. */
export function BarcodeScannerDialog({ open, onOpenChange, onDetected, continuous = false, bottom = null, qr = false }) {
  const videoRef = useRef(null)
  const boxRef = useRef(null)
  const trackRef = useRef(null)
  const [state, setState] = useState('starting') // starting | scanning | error
  const [error, setError] = useState('')
  const [result, setResult] = useState(null) // { code, name?, price?, note?, error? }
  const [flash, setFlash] = useState(false) // куточки зелені
  const [torch, setTorch] = useState(null) // null — ліхтарика немає; false / true — вимк. / увімк.
  // обробник — у ref, щоб камера не перезапускалась від кожного перемальовування сторінки
  const onDetectedRef = useRef(onDetected)
  useEffect(() => {
    onDetectedRef.current = onDetected
  })

  useEffect(() => {
    if (!open) return
    let stopped = false
    let stream = null
    let frame = 0
    let flashTimer = 0
    const seen = { code: '', at: 0 }
    const confirmer = createConfirmer()
    const canvas = document.createElement('canvas')
    setResult(null)
    setFlash(false)
    setTorch(null)

    const stop = () => {
      stopped = true
      cancelAnimationFrame(frame)
      clearTimeout(flashTimer)
      stream?.getTracks().forEach((track) => track.stop())
      trackRef.current = null
    }
    const found = (code) => {
      if (stopped) return
      seen.code = code
      seen.at = Date.now()
      navigator.vibrate?.(30)
      if (!continuous) stop()
      const info = onDetectedRef.current(code)
      setResult({ code, ...(info && typeof info === 'object' ? info : {}) })
      setFlash(true)
      clearTimeout(flashTimer)
      flashTimer = setTimeout(() => setFlash(false), OK_MS)
    }

    const start = async () => {
      setState('starting')
      setError('')
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-media')
        // камера й розпізнавання вмикаються одночасно — так вікно готове швидше
        const [camera, detect] = await Promise.all([backCamera(), createDecoder()])
        stream = camera
        if (stopped) return stream.getTracks().forEach((track) => track.stop())
        const track = stream.getVideoTracks()[0]
        trackRef.current = track
        continuousFocus(track)
        if (track.getCapabilities?.()?.torch) setTorch(false)
        const video = videoRef.current
        video.srcObject = stream
        await video.play().catch(() => {})
        setState('scanning')

        let busy = false
        let last = 0
        const tick = async (now) => {
          if (stopped) return
          frame = requestAnimationFrame(tick)
          // не частіше ніж раз на 60 мс і не новий кадр, поки попередній ще розпізнається
          if (busy || now - last < 60 || video.readyState < 2 || !video.videoWidth) return
          const box = boxRef.current
          if (!box) return
          busy = true
          last = now
          try {
            const { sx, sy, sw, sh } = zoneInVideo({ videoWidth: video.videoWidth, videoHeight: video.videoHeight, boxWidth: box.clientWidth, boxHeight: box.clientHeight, ...(qr ? { zone: QR_ZONE } : {}) })
            const k = Math.min(1, MAX_CROP / sw)
            canvas.width = Math.round(sw * k)
            canvas.height = Math.round(sh * k)
            canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
            const codes = await detect(canvas)
            const code = qr
              ? codes.filter((c) => /qr/i.test(c.format)).map((c) => String(c.text ?? '').trim()).find(Boolean)
              : codes.map((c) => acceptScan(c.format, c.text, { gs1: c.gs1 })).find(Boolean)
            if (code && code === seen.code && Date.now() - seen.at < GONE_MS) {
              seen.at = Date.now() // той самий код ще в зоні — не рахуємо вдруге
              confirmer.reset()
            } else if (code && confirmer.push(code)) found(code)
          } catch {
            // кадр ще не готовий — пробуємо наступний
          }
          busy = false
        }
        frame = requestAnimationFrame(tick)
      } catch (err) {
        if (stopped) return
        stream?.getTracks().forEach((track) => track.stop())
        setError(cameraError(err))
        setState('error')
      }
    }

    start()
    return stop
  }, [open, continuous, qr])

  const toggleTorch = async () => {
    const track = trackRef.current
    if (!track || torch == null) return
    const next = !torch
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] })
      setTorch(next)
    } catch {
      setTorch(null) // камера сказала «вмію», але не вмикає — кнопку ховаємо
    }
  }

  const close = () => onOpenChange(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* як усі вікна: верхня панель з назвою, ліхтариком і ×, камера — блоком з відступом 12px, «Кошик» (каса) — у нижній панелі.
          Телефон — на весь екран, камера займає все між панелями; ПК — вікно по центру, камера 4:3.
          Чорне тло, білі куточки й червона лінія в блоці камери — навмисний виняток з палітри (поверх живого зображення) */}
      <DialogContent className="sm:max-w-lg" bodyClassName="max-sm:flex-1">
        <DialogHeader className={cn(torch != null && 'pr-28')}>
          <DialogTitle>{qr ? 'Сканування QR-коду' : 'Сканування штрихкоду'}</DialogTitle>
          {torch != null && (
            // ліхтарик — ліворуч від ×; увімкнений — з тлом (як вибраний пункт), вимкнений — без тла
            <Button
              type="button"
              variant={torch ? 'default' : 'ghost'}
              size="icon"
              className="absolute top-3 right-16"
              aria-label="Ліхтарик"
              aria-pressed={torch}
              onClick={toggleTorch}
            >
              {torch ? <Flashlight aria-hidden="true" /> : <FlashlightOff aria-hidden="true" />}
            </Button>
          )}
        </DialogHeader>
        <div ref={boxRef} className="relative min-h-0 min-w-0 overflow-hidden rounded-lg bg-black text-white max-sm:flex-1 sm:aspect-[4/3]">
          {state === 'error' ? (
            <div role="alert" className="flex size-full flex-col items-center justify-center gap-3 p-3 text-center">
              <CameraOff className="size-8 text-white/70" aria-hidden="true" />
              <p className="text-sm font-medium">{error}</p>
            </div>
          ) : (
            <>
              <video ref={videoRef} muted playsInline autoPlay aria-label="Зображення з камери" className="size-full object-cover" />
              {state === 'starting' && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="size-8 animate-spin text-white/80" aria-hidden="true" />
                  <span className="sr-only">Вмикаємо камеру…</span>
                </div>
              )}
              {state === 'scanning' && <ScanZone ok={flash} square={qr} />}
            </>
          )}
          {/* що відскановано (каса — товар уже в кошику, вікно лишається); до першого коду — нічого */}
          <div role="status" aria-live="polite" className="absolute inset-x-3 bottom-3 empty:hidden">
            {result && <ScanResult result={result} />}
          </div>
        </div>
        {bottom && <DialogFooter className="[&>*]:w-full">{bottom(close)}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}

/** Зона пошуку: 78% ширини, пропорції 2,4 : 1 (як ZONE у lib/barcode-scan.js; square — QR, 64% ширини), затемнення навколо, куточки; ok — зелені. */
function ScanZone({ ok, square = false }) {
  const corner = cn('absolute size-7 border-[3px] transition-colors duration-150', ok ? 'border-gs-green-fg' : 'border-white')
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className={cn('relative rounded-[14px] shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]', square ? 'aspect-square w-[64%]' : 'aspect-[2.4/1] w-[78%]')}>
        <span className={cn(corner, '-top-0.5 -left-0.5 rounded-tl-[14px] border-r-0 border-b-0')} />
        <span className={cn(corner, '-top-0.5 -right-0.5 rounded-tr-[14px] border-b-0 border-l-0')} />
        <span className={cn(corner, '-bottom-0.5 -left-0.5 rounded-bl-[14px] border-t-0 border-r-0')} />
        <span className={cn(corner, '-right-0.5 -bottom-0.5 rounded-br-[14px] border-t-0 border-l-0')} />
        {!ok && !square && <span className="absolute inset-x-3.5 top-1/2 h-0.5 -translate-y-1/2 animate-pulse rounded-full bg-red-500" />}
      </div>
    </div>
  )
}

/** Картка внизу камери: ✓ назва · код · ціна; помилка (не знайдено, немає в наявності) — ✕ червоним. */
function ScanResult({ result }) {
  const bad = Boolean(result.error)
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground">
      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full text-white', bad ? 'bg-gs-red' : 'bg-gs-green')}>
        {bad ? <X className="size-4" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{bad ? result.error : (result.name ?? 'Відскановано')}</span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {[bad ? result.name : null, result.code, bad ? null : result.note].filter(Boolean).join(' · ')}
        </span>
      </span>
      {!bad && result.price && <span className="shrink-0 font-semibold tabular-nums">{result.price}</span>}
    </div>
  )
}
