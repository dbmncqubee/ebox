import { useEffect, useRef, useState } from 'react'
import { CameraOff, Loader2, X } from 'lucide-react'

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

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
 * Сканер штрихкодів камерою (кнопка-камера в полі пошуку товару) — НА ВЕСЬ ЕКРАН (рішення власника 2026-11-28):
 * відео задньої камери на чорному тлі, по центру приціл з лінією, угорі — × і останній відсканований код.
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
      <DialogContent
        bare
        className="safe-inset fixed inset-0 z-50 flex h-dvh max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col rounded-none bg-black! text-white sm:top-0 sm:left-0 sm:h-dvh sm:max-h-none sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none"
      >
        <DialogTitle className="sr-only">Сканування штрихкоду</DialogTitle>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {state === 'error' ? (
            <div role="alert" className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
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
                  <div className="relative h-1/4 w-[80%] max-w-md rounded-xl shadow-[0_0_0_9999px_rgb(0_0_0/0.45)] ring-2 ring-white/90">
                    <div className="absolute inset-x-4 top-1/2 h-0.5 -translate-y-1/2 animate-pulse rounded-full bg-red-500" />
                  </div>
                </div>
              )}
            </>
          )}
          {/* угорі: останній код (каса — відскановане йде в кошик, вікно лишається) і закрити */}
          <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
            <p role="status" aria-live="polite" className="min-w-0 rounded-md bg-black/55 px-3 py-2 font-mono text-sm">
              {last ? `Відскановано: ${last}` : 'Наведіть камеру на штрихкод'}
            </p>
            <button type="button" aria-label="Закрити сканер" onClick={close} className="grid size-10 shrink-0 place-items-center rounded-full bg-black/55 text-white outline-none hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-white [&_svg]:size-5">
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
        {bottom && <div className="safe-bottom shrink-0 p-3">{bottom(close)}</div>}
      </DialogContent>
    </Dialog>
  )
}
