import { useEffect, useRef, useState } from 'react'
import { CameraOff, Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** Формати штрихкодів у торгівлі (ЕAN/UPC на товарах, Code 128 / 39 / ITF — наші етикетки, склад). */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']
/** Той самий код поспіль — не раніше ніж через стільки мс (камера бачить його в кожному кадрі). */
const REPEAT_MS = 1500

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

/** Задня камера (рішення власника 2026-11-28: вибору камери немає); немає задньої — та, що є. */
async function backCamera() {
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { exact: 'environment' }, ...size } })
  } catch (err) {
    if (err?.name !== 'OverconstrainedError' && err?.name !== 'NotFoundError') throw err
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...size } })
  }
}

/**
 * Сканер штрихкодів камерою (кнопка-камера в полі пошуку товару) — звичайне вікно «Сканування штрихкоду» (власник 2026-12-07):
 * на телефоні на весь екран, на ПК по центру; відео задньої камери блоком з відступом 12px, по центру приціл з лінією,
 * унизу камери — останній відсканований код.
 * continuous — після коду НЕ закривається (каса, документи): той самий код поспіль — не частіше ніж раз на 1,5 с;
 * інакше (сторінка «Товари») — закривається, щоб було видно знайдений товар.
 * bottom(close) — що показати внизу (каса: кнопка «Кошик · N»).
 * Розпізнавання: вбудоване в браузер (BarcodeDetector), де воно є; інакше — бібліотека ZXing (підвантажується лише тут).
 */
export function BarcodeScannerDialog({ open, onOpenChange, onDetected, continuous = false, bottom = null }) {
  const videoRef = useRef(null)
  const [state, setState] = useState('starting') // starting | scanning | error
  const [error, setError] = useState('')
  const [last, setLast] = useState('')
  // обробник — у ref, щоб камера не перезапускалась від кожного перемальовування сторінки
  const onDetectedRef = useRef(onDetected)
  useEffect(() => {
    onDetectedRef.current = onDetected
  })

  useEffect(() => {
    if (!open) return
    let stopped = false
    let stream = null
    let controls = null
    let timer = null
    const seen = { code: '', at: 0 }
    setLast('')

    const stop = () => {
      stopped = true
      clearTimeout(timer)
      controls?.stop()
      stream?.getTracks().forEach((track) => track.stop())
    }
    const found = (text) => {
      const code = String(text ?? '').trim()
      if (stopped || !code) return
      const now = Date.now()
      if (code === seen.code && now - seen.at < REPEAT_MS) return
      seen.code = code
      seen.at = now
      setLast(code)
      if (!continuous) stop()
      onDetectedRef.current(code)
    }

    const start = async () => {
      setState('starting')
      setError('')
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-media')
        stream = await backCamera()
        if (stopped) return stream.getTracks().forEach((track) => track.stop())
        const video = videoRef.current
        const native =
          'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats?.().catch(() => []))?.some((f) => NATIVE_FORMATS.includes(f))

        if (native) {
          video.srcObject = stream
          await video.play().catch(() => {})
          const supported = await window.BarcodeDetector.getSupportedFormats()
          const detector = new window.BarcodeDetector({ formats: NATIVE_FORMATS.filter((f) => supported.includes(f)) })
          setState('scanning')
          const tick = async () => {
            if (stopped) return
            try {
              const [code] = await detector.detect(video)
              if (code?.rawValue) found(code.rawValue)
            } catch {
              // кадр ще не готовий — пробуємо наступний
            }
            if (!stopped) timer = setTimeout(tick, 150)
          }
          tick()
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
          if (stopped) return
          const hints = new Map([
            [
              DecodeHintType.POSSIBLE_FORMATS,
              [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE],
            ],
            [DecodeHintType.TRY_HARDER, true],
          ])
          const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 })
          controls = await reader.decodeFromStream(stream, video, (result) => {
            if (result) found(result.getText())
          })
          if (!stopped) setState('scanning')
        }
      } catch (err) {
        if (stopped) return
        stream?.getTracks().forEach((track) => track.stop())
        setError(cameraError(err))
        setState('error')
      }
    }

    start()
    return stop
  }, [open, continuous])

  const close = () => onOpenChange(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* як усі вікна (власник 2026-12-07: «окно не в стиле сайта… удали текст наведи на штрих-код и добавь название окна»):
          верхня панель з назвою й ×, камера — блоком з відступом 12px, «Кошик» (каса) — у нижній панелі.
          Телефон — на весь екран, камера займає все між панелями; ПК — вікно по центру, камера 4:3.
          Чорне тло, білий приціл і червона лінія в блоці камери — навмисний виняток з палітри (поверх живого зображення) */}
      <DialogContent className="sm:max-w-lg" bodyClassName="max-sm:flex-1">
        <DialogHeader>
          <DialogTitle>Сканування штрихкоду</DialogTitle>
        </DialogHeader>
        <div className="relative min-h-0 overflow-hidden rounded-lg bg-black text-white max-sm:flex-1 sm:aspect-[4/3]">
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
              {state === 'scanning' && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="relative h-1/4 w-[80%] max-w-md rounded-xl shadow-[0_0_0_9999px_rgb(0_0_0/0.45)] ring-2 ring-white">
                    <div className="absolute inset-x-4 top-1/2 h-0.5 -translate-y-1/2 animate-pulse rounded-full bg-red-500" />
                  </div>
                </div>
              )}
            </>
          )}
          {/* останній відсканований код (каса — він уже в кошику, вікно лишається); до першого коду — нічого */}
          <p role="status" aria-live="polite" className="absolute inset-x-3 bottom-3 flex justify-center empty:hidden">
            {last && <span className="max-w-full truncate rounded-full bg-black/60 px-3 py-1.5 text-sm tabular-nums">Відскановано: {last}</span>}
          </p>
        </div>
        {bottom && <DialogFooter className="[&>*]:w-full">{bottom(close)}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
