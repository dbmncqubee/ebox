// Сканер штрихкодів камерою телефона: вікно не закривається після зчитування — сканує далі, поки людина сама не закриє.
// Кожен код — у onCode(code) → { ok, text }: звук удачі / невдачі й підпис унизу. Той самий код удруге —
// лише коли він зник із кадру хоч на секунду (відвели камеру й навели знову): поки камера на ньому, товар не додається знову.
// Розпізнавання: вбудований BarcodeDetector (Chrome на Android), інакше ZXing (WebAssembly з нашого ж сайту — iPhone).
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { beep } from "../lib/beep.js";
import { Modal } from "../ui/index.js";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "codabar", "itf", "qr_code", "data_matrix"];
const GONE_MS = 1000;        // стільки коду не має бути в кадрі, щоб той самий код зчитався знову
const PAUSE_MS = 700;        // після зчитування — коротка пауза, щоб людина встигла перевести камеру

// Камера доступна: є getUserMedia (лише на https / localhost) — телефон, планшет або ПК з вебкамерою
const cameraScanAvailable = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
// Чи є в пристрою камера: список пристроїв без дозволу дає тип (videoinput), хоч і без назв. Підключили / відключили
// вебкамеру — кнопка з'являється / зникає сама. Телефон, який список не віддає, — кнопку показуємо (камера в нього є).
export function useHasCamera() {
  const [has, setHas] = useState(() => cameraScanAvailable() && !!window.matchMedia?.("(pointer: coarse)").matches);
  useEffect(() => {
    if (!cameraScanAvailable()) return undefined;
    const md = navigator.mediaDevices;
    const check = () => md.enumerateDevices?.().then((l) => setHas((l || []).some((d) => d.kind === "videoinput") || !!window.matchMedia?.("(pointer: coarse)").matches)).catch(() => {});
    check();
    md.addEventListener?.("devicechange", check);
    return () => md.removeEventListener?.("devicechange", check);
  }, []);
  return has;
}

async function makeDetector() {
  if ("BarcodeDetector" in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      const formats = FORMATS.filter((f) => supported.includes(f));
      if (formats.includes("ean_13")) return new window.BarcodeDetector({ formats });
    } catch { /* немає — ZXing */ }
  }
  const [{ BarcodeDetector, setZXingModuleOverrides }, { default: wasmUrl }] = await Promise.all([
    import("barcode-detector/ponyfill"),
    import("zxing-wasm/reader/zxing_reader.wasm?url"),
  ]);
  setZXingModuleOverrides({ locateFile: (p, prefix) => (p.endsWith(".wasm") ? wasmUrl : prefix + p) });
  return new BarcodeDetector({ formats: FORMATS });
}

// children — під результатом (документ «Запасів»: останні скани, «Скасувати», «Готово»)
export function CameraScanner({ open, onClose, onCode, children }) {
  const video = useRef(null);
  const [state, setState] = useState("starting");   // starting | scanning | error
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);       // { ok, text, code }
  const [torch, setTorch] = useState(null);         // null — ліхтарика немає; true / false
  const stream = useRef(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!open) return undefined;
    let alive = true, timer = 0, busy = false, last = { code: "", at: 0 }, resultTimer = 0;
    setState("starting"); setError(""); setResult(null); setTorch(null);

    const stop = () => { stream.current?.getTracks().forEach((tr) => tr.stop()); stream.current = null; };
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (!alive) { s.getTracks().forEach((tr) => tr.stop()); return; }
        stream.current = s;
        const v = video.current;
        v.srcObject = s;
        await v.play().catch(() => {});
        const track = s.getVideoTracks()[0];
        if (track?.getCapabilities?.().torch) setTorch(false);
        const detector = await makeDetector();
        if (!alive) return;
        setState("scanning");
        const tick = async () => {
          if (!alive) return;
          if (!busy && v.readyState >= 2) {
            try {
              const found = await detector.detect(v);
              const code = found.find((b) => b.rawValue)?.rawValue?.trim();
              const now = Date.now();
              const repeat = !!code && code === last.code && now - last.at < GONE_MS;
              if (code) last = { code, at: now };            // коли код востаннє був у кадрі
              if (code && !repeat) {
                busy = true;
                let r;
                try { r = await onCodeRef.current(code); } catch (e) { r = { ok: false, text: e?.message || "" }; }
                if (!alive) return;
                const ok = !!r?.ok;
                beep(ok);
                setResult({ ok, code, text: r?.text || "" });
                clearTimeout(resultTimer);
                resultTimer = setTimeout(() => alive && setResult(null), 2500);
                setTimeout(() => { busy = false; last.at = Date.now(); }, PAUSE_MS);
              }
            } catch { /* кадр не прочитався — наступний */ }
          }
          timer = setTimeout(tick, 120);
        };
        tick();
      } catch (e) {
        if (!alive) return;
        setState("error");
        setError(e?.name === "NotAllowedError" || e?.name === "SecurityError" ? t("scan.no_access")
          : e?.name === "NotFoundError" || e?.name === "OverconstrainedError" ? t("scan.no_camera")
          : t("scan.error", { reason: e?.message || e?.name || "" }));
      }
    })();
    return () => { alive = false; clearTimeout(timer); clearTimeout(resultTimer); stop(); };
  }, [open]);

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torch;
    try { await track.applyConstraints({ advanced: [{ torch: next }] }); setTorch(next); } catch { setTorch(null); }
  };

  return (
    <Modal open={open} onClose={onClose} id="camera-scanner" className="scan-modal" title={t("scan.title")}
      headerActions={torch !== null && (
        <button type="button" className={`icon-btn${torch ? " is-on" : ""}`} aria-label={t("scan.torch")} title={t("scan.torch")} aria-pressed={torch}
          onClick={toggleTorch}><span className="ms">{torch ? "flashlight_off" : "flashlight_on"}</span></button>
      )}>
      <div className="scan">
        <div className="scan__view">
          <video ref={video} className="scan__video" playsInline muted autoPlay />
          {state === "scanning" && <div className="scan__frame" aria-hidden="true"><span className="scan__line" /></div>}
          {state === "starting" && <p className="scan__note"><span className="ms">photo_camera</span>{t("scan.starting")}</p>}
          {state === "error" && <p className="scan__note scan__note--error"><span className="ms">no_photography</span>{error}</p>}
        </div>
        <p className={`scan__result${result ? (result.ok ? " is-ok" : " is-fail") : ""}`} role="status" aria-live="polite">
          {result ? <><span className="ms">{result.ok ? "check_circle" : "error"}</span><span>{result.text || result.code}</span></>
            : <span>{t("scan.hint")}</span>}
        </p>
        {children}
      </div>
    </Modal>
  );
}
