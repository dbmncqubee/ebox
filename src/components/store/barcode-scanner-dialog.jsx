import { useEffect, useRef, useState } from 'react'
import { CameraOff, Loader2 } from '@/components/icons'

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** Формати штрихкодів у торгівлі (ЕAN/UPC на товарах, Code 128 / 39 / ITF — наші етикетки, склад). */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']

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

/**
 * Вікно «Сканування штрихкоду» (кнопка-камера в полі пошуку товару).
 * Відео з камери (задня на телефоні) 4:3 на чорному тлі, по центру рамка-приціл з лінією;
 * кілька камер — під відео вибір «Камера» (40px). Знайшли код — вікно закривається, код іде в onDetected.
 * Розпізнавання: вбудоване в браузер (BarcodeDetector), де воно є; інакше — бібліотека ZXing
 * (підвантажується лише тут). Помилка камери — іконка й причина замість відео.
 */
export function BarcodeScannerDialog({ open, onOpenChange, onDetected }) {
  const videoRef = useRef(null)
  const [cameras, setCameras] = useState([])
  const [cameraId, setCameraId] = useState('')
  const [state, setState] = useState('starting') // starting | scanning | error
  const [error, setError] = useState('')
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

    const stop = () => {
      stopped = true
      clearTimeout(timer)
      controls?.stop()
      stream?.getTracks().forEach((track) => track.stop())
    }
    const found = (text) => {
      if (stopped || !text) return
      stop()
      onDetectedRef.current(String(text).trim())
    }

    const start = async () => {
      setState('starting')
      setError('')
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-media')
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: cameraId
            ? { deviceId: { exact: cameraId } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        })
        if (stopped) return stream.getTracks().forEach((track) => track.stop())
        // список камер видно лише після дозволу
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
        if (!stopped) setCameras(devices)

        const video = videoRef.current
        const native =
          'BarcodeDetector' in window &&
          (await window.BarcodeDetector.getSupportedFormats?.().catch(() => []))?.some((f) =>
            NATIVE_FORMATS.includes(f)
          )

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
              if (code?.rawValue) return found(code.rawValue)
            } catch {
              // кадр ще не готовий — пробуємо наступний
            }
            timer = setTimeout(tick, 150)
          }
          tick()
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import('@zxing/browser'),
            import('@zxing/library'),
          ])
          if (stopped) return
          const hints = new Map([
            [
              DecodeHintType.POSSIBLE_FORMATS,
              [
                BarcodeFormat.EAN_13,
                BarcodeFormat.EAN_8,
                BarcodeFormat.UPC_A,
                BarcodeFormat.UPC_E,
                BarcodeFormat.CODE_128,
                BarcodeFormat.CODE_39,
                BarcodeFormat.ITF,
                BarcodeFormat.QR_CODE,
              ],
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
  }, [open, cameraId])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Сканування штрихкоду</DialogTitle>
        </DialogHeader>

        {/* відео 4:3 → рамка-приціл по центру (70% ширини, 40% висоти) з лінією */}
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-black">
          {state === 'error' ? (
            <div role="alert" className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center">
              <CameraOff className="size-8 text-white/70" aria-hidden="true" />
              <p className="text-sm font-medium text-white">{error}</p>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                aria-label="Зображення з камери"
                className="size-full object-cover"
              />
              {state === 'starting' && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="size-8 animate-spin text-white/80" aria-hidden="true" />
                  <span className="sr-only">Вмикаємо камеру…</span>
                </div>
              )}
              {state === 'scanning' && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="relative h-2/5 w-[70%] rounded-lg shadow-[0_0_0_9999px_rgb(0_0_0/0.45)] ring-2 ring-white/90">
                    <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse rounded-full bg-red-500" />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* кілька камер — вибір під відео (підпис → список 8px, 40px) */}
        {cameras.length > 1 && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="scanner-camera">Камера</Label>
            <Select value={cameraId || cameras[0]?.deviceId} onValueChange={setCameraId}>
              <SelectTrigger id="scanner-camera" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {cameras.map((camera, index) => (
                  <SelectItem key={camera.deviceId || index} value={camera.deviceId || String(index)}>
                    {camera.label || `Камера ${index + 1}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
