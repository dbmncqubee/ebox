// Сканер штрихкодів камерою телефона: вікно не закривається після зчитування — сканує далі, поки людина сама не закриє
// (поле артикула — once: одне значення, вікно закривається саме).
// Кожен код — у onCode(code) → { ok, text }: звук удачі / невдачі й підпис унизу. Той самий код удруге (10 однакових
// товарів в інвентаризації) — коли камеру перевели на наступний товар (код на мить зник із кадру) або коли камера тримає
// той самий код півтори секунди (лише документи запасів — repeat; у кошику так легко продати зайве): відводити телефон
// далеко не треба. Скільки разів поспіль зчитано — «×N» у підписі.
// Розпізнавання: вбудований BarcodeDetector (Chrome на Android), інакше ZXing (WebAssembly з нашого ж сайту — iPhone).
// Швидкість і точність: розпізнаємо лише те, що в рамці (а не весь кадр), камера — з безперервним автофокусом і легким
// наближенням (тонкі смуги етикеток не розпливаються), рушій завантажується заздалегідь — поки людина ще не натиснула кнопку.
// Камера — лише на телефоні й планшеті; на ПК (браузер чи програма) її немає ніде — там сканер штрихкодів.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../lib/i18n.js";
import { beep, unlockSound } from "../lib/beep.js";
import { isDesktop } from "../lib/desktop.js";
import { Modal } from "../ui/index.js";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "codabar", "itf", "qr_code", "data_matrix"];
const ZX_FORMATS = ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "Code93", "Codabar", "ITF", "QRCode", "DataMatrix"];
// без надійної контрольної суми шматок іншого коду може «прочитатись» як такий — приймаємо, лише коли двічі поспіль те саме
const WEAK = new Set(["code_39", "code_93", "codabar", "itf", "Code39", "Code93", "Codabar", "ITF"]);
// код зник із кадру (камеру переводять на наступний товар) — той самий зчитується знову; зник = щонайменше GONE_FRAMES кадрів
// поспіль без нього й GONE_MS часу (один пропущений кадр, поки камеру тримають, — ще не «зник»)
const GONE_MS = 200;
const GONE_FRAMES = 3;
const REPEAT_MS = 1500;      // repeat: камера весь час на тому самому коді — ще +1 не раніше, ніж за стільки
const PAUSE_MS = 600;        // після зчитування — коротка пауза, щоб людина встигла перевести камеру
const MAX_W = 1280;          // рамка для розпізнавання — не ширше: тонкі смуги Code 128 ще видно, а кадр розбирається швидко
const ZOOM = 1.5;            // легке наближення (де камера вміє): тримати можна далі — фокус не губиться на дрібній етикетці

// Камера сканує лише на телефоні й планшеті: основний вказівник — палець (pointer: coarse) і наведення немає (hover: none).
// ПК — і з вебкамерою, і ноутбук із сенсорним екраном, і програма для ПК — кнопки камери не має ніде.
// getUserMedia є лише на https / localhost.
const cameraScanAvailable = () => typeof window !== "undefined" && !isDesktop && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
const touchMq = typeof window !== "undefined" ? window.matchMedia?.("(pointer: coarse) and (hover: none)") : null;
const subscribe = (cb) => { touchMq?.addEventListener?.("change", cb); return () => touchMq?.removeEventListener?.("change", cb); };
const canScanNow = () => cameraScanAvailable() && !!touchMq?.matches;
export const useHasCamera = () => useSyncExternalStore(subscribe, canScanNow, () => false);

// той самий артикул / код: без різниці регістру й пробілів; UPC-A (12 цифр) = EAN-13 з нулем попереду
const codeKey = (v) => { const s = String(v ?? "").replace(/\s+/g, "").toLowerCase(); return /^0\d{12}$/.test(s) ? s.slice(1) : s; };
export const sameCode = (a, b) => !!codeKey(a) && codeKey(a) === codeKey(b);

// Кнопка «Сканувати камерою» всередині поля артикула чи пошуку товару (TextField end / SearchInput end).
// На ПК не малюється зовсім. onCode(code) → { ok, text } або нічого (тоді підпис — сам код).
// once (за замовчуванням) — поле приймає одне значення: зчитали — вікно закрилося; once={false} — сканує далі.
// extra(close) — що показати під результатом у вікні камери (сторінка товарів: «До оплати» — одразу в кошик)
export function ScanButton({ onCode, once = true, className = "", extra }) {
  const has = useHasCamera();
  const [open, setOpen] = useState(false);
  if (!has) return null;
  return (
    <>
      <button type="button" className={`icon-btn field-scan ${className}`} aria-label={t("scan.camera")} title={t("scan.camera")}
        onClick={() => { unlockSound(); setOpen(true); }}><span className="ms">barcode_scanner</span></button>
      <CameraScanner open={open} once={once} onClose={() => setOpen(false)}
        onCode={async (code) => (await onCode(code)) || { ok: true, text: code }}>
        {extra?.(() => setOpen(false))}
      </CameraScanner>
    </>
  );
}

// Рушій розпізнавання — один на сторінку: read(canvas) → [{ text, format }] (вбудований бере canvas, ZXing — пікселі)
let engine = null;
function loadEngine() {
  engine ??= (async () => {
    if ("BarcodeDetector" in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = FORMATS.filter((f) => supported.includes(f));
        if (formats.includes("ean_13") && formats.includes("code_128")) {
          const det = new window.BarcodeDetector({ formats });
          return { read: async (img) => (await det.detect(img)).map((b) => ({ text: b.rawValue, format: b.format })) };
        }
      } catch { /* немає — ZXing */ }
    }
    const [{ readBarcodes, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
      import("zxing-wasm/reader"),
      import("zxing-wasm/reader/zxing_reader.wasm?url"),
    ]);
    await prepareZXingModule({ overrides: { locateFile: (p, prefix) => (p.endsWith(".wasm") ? wasmUrl : prefix + p) }, fireImmediately: true });
    // швидко: один код, без інверсії (світле на темному — рідкість); поворот — лише в кожному четвертому кадрі
    const base = { formats: ZX_FORMATS, tryHarder: true, tryInvert: false, tryDownscale: true, maxNumberOfSymbols: 1 };
    const plain = { ...base, tryRotate: false }, rotated = { ...base, tryRotate: true };
    let n = 0;
    return {
      read: async (cv) => (await readBarcodes(cv.getContext("2d").getImageData(0, 0, cv.width, cv.height), ++n % 4 === 0 ? rotated : plain))
        .filter((r) => r.isValid && r.text).map((r) => ({ text: r.text, format: r.format })),
    };
  })().catch((e) => { engine = null; throw e; });
  return engine;
}
// завантажити заздалегідь, коли браузер вільний (iPhone: ZXing ~1 МБ — щоб вікно камери не чекало)
const preload = () => {
  if (engine || !canScanNow()) return;
  const go = () => loadEngine().catch(() => {});
  if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 1500);
};

// Що в рамці: прямокутник у пікселях кадру камери (відео — object-fit: cover, рамка — посередині), із запасом 8%
function frameCrop(v, frame) {
  const vw = v.videoWidth, vh = v.videoHeight;
  const vr = v.getBoundingClientRect(), fr = frame?.getBoundingClientRect();
  if (!vw || !vh || !vr.width || !fr?.width) return { x: 0, y: 0, w: vw, h: vh };
  const k = Math.max(vr.width / vw, vr.height / vh);           // масштаб cover
  const ox = (vw * k - vr.width) / 2, oy = (vh * k - vr.height) / 2;
  const padX = fr.width * 0.08, padY = fr.height * 0.08;
  const x = Math.max(0, (fr.left - vr.left - padX + ox) / k), y = Math.max(0, (fr.top - vr.top - padY + oy) / k);
  const w = Math.min(vw - x, (fr.width + 2 * padX) / k), h = Math.min(vh - y, (fr.height + 2 * padY) / k);
  return w > 32 && h > 32 ? { x, y, w, h } : { x: 0, y: 0, w: vw, h: vh };
}

// Камера: безперервний автофокус і легке наближення — де вона це вміє (Chrome на Android); iPhone фокусується сам
async function tuneCamera(track) {
  const caps = track?.getCapabilities?.() || {};
  const adv = {};
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) adv.focusMode = "continuous";
  if (caps.zoom && caps.zoom.max >= ZOOM) adv.zoom = Math.max(caps.zoom.min || 1, ZOOM);
  if (Object.keys(adv).length) await track.applyConstraints({ advanced: [adv] }).catch(() => {});
  return caps;
}

// children — під результатом (документ «Запасів»: останні скани, «Скасувати», «Готово»)
// once — після першого вдалого зчитування вікно закривається саме (поле артикула: одне значення)
// repeat — камера тримає той самий код: ще +1 кожні REPEAT_MS (рахувати однакові товари в документі запасів)
export function CameraScanner({ open, onClose, onCode, once = false, repeat = false, children }) {
  const video = useRef(null);
  const frame = useRef(null);
  const [state, setState] = useState("starting");   // starting | scanning | error
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);       // { ok, text, code }
  const [torch, setTorch] = useState(null);         // null — ліхтарика немає; true / false
  const stream = useRef(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(preload, []);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true, timer = 0, busy = false, last = { code: "", at: 0 }, resultTimer = 0, weak = { code: "", at: 0 };
    let took = { code: "", at: 0, n: 0 };            // останній прийнятий код: коли й скільки разів поспіль
    let misses = 0;                                   // скільки кадрів поспіль без коду, баченого востаннє
    setState("starting"); setError(""); setResult(null); setTorch(null);
    const canvas = document.createElement("canvas");
    const ctx2d = canvas.getContext("2d", { willReadFrequently: true });

    const stop = () => { stream.current?.getTracks().forEach((tr) => tr.stop()); stream.current = null; };
    (async () => {
      try {
        const ready = loadEngine();                   // рушій — паралельно з камерою, а не після неї
        ready.catch(() => {});
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (!alive) { s.getTracks().forEach((tr) => tr.stop()); return; }
        stream.current = s;
        const v = video.current;
        v.srcObject = s;
        await v.play().catch(() => {});
        const caps = await tuneCamera(s.getVideoTracks()[0]);
        if (caps.torch) setTorch(false);
        const reader = await ready;
        if (!alive) return;
        setState("scanning");
        // кадр → вирізана рамка на canvas (не ширше MAX_W) → рушій
        const grab = () => {
          const c = frameCrop(v, frame.current);
          const k = Math.min(1, MAX_W / c.w);
          canvas.width = Math.round(c.w * k); canvas.height = Math.round(c.h * k);
          ctx2d.drawImage(v, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
          return canvas;
        };
        const tick = async () => {
          if (!alive) return;
          if (!busy && v.readyState >= 2 && v.videoWidth) {
            try {
              const found = (await reader.read(grab())).find((b) => b.text?.trim());
              const now = Date.now();
              let code = found?.text.trim() || "";
              // слабкий формат — лише другий однаковий результат поспіль (перший може бути шматком іншого коду)
              if (code && WEAK.has(found.format)) {
                const twice = weak.code === code && now - weak.at < 800;
                weak = { code, at: now };
                if (!twice) code = "";
              }
              // той самий код, що й щойно: не зникав із кадру й не минуло REPEAT_MS — це той самий товар, не рахуємо
              if (code !== last.code) misses++;
              const gone = misses >= GONE_FRAMES && now - last.at >= GONE_MS;
              const same = !!code && code === last.code && !gone && !(repeat && code === took.code && now - took.at >= REPEAT_MS);
              if (code) { last = { code, at: now }; misses = 0; }   // коли код востаннє був у кадрі
              if (code && !same) {
                busy = true;
                let r;
                try { r = await onCodeRef.current(code); } catch (e) { r = { ok: false, text: e?.message || "" }; }
                if (!alive) return;
                const ok = !!r?.ok;
                beep(ok);
                navigator.vibrate?.(ok ? 40 : [60, 40, 60]);
                if (ok) took = { code, at: Date.now(), n: took.code === code ? took.n + 1 : 1 };
                setResult({ ok, code, text: r?.text || "", n: ok ? took.n : 0 });
                clearTimeout(resultTimer);
                resultTimer = setTimeout(() => alive && setResult(null), 2500);
                // одне значення: мить показуємо «зчитано» — і вікно закривається, далі камера не сканує
                if (once && ok) { setTimeout(() => alive && onCloseRef.current?.(), 450); return; }
                // під час паузи кадри не розбираються — «востаннє бачили» рахуємо від її кінця, інакше той самий код одразу зарахувався б знову
                setTimeout(() => { busy = false; last.at = Date.now(); misses = 0; }, PAUSE_MS);
              }
            } catch { /* кадр не прочитався — наступний */ }
          }
          timer = setTimeout(tick, 40);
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
  }, [open, once, repeat]);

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
          {state === "scanning" && <div ref={frame} className="scan__frame" aria-hidden="true"><span className="scan__line" /></div>}
          {state === "starting" && <p className="scan__note"><span className="ms">photo_camera</span>{t("scan.starting")}</p>}
          {state === "error" && <p className="scan__note scan__note--error"><span className="ms">no_photography</span>{error}</p>}
        </div>
        <p className={`scan__result${result ? (result.ok ? " is-ok" : " is-fail") : ""}`} role="status" aria-live="polite">
          {result ? <><span className="ms">{result.ok ? "check_circle" : "error"}</span><span>{result.text || result.code}</span>
            {result.n > 1 && <b key={result.n} className="scan__times nums">×{result.n}</b>}</>
            : <span>{t(once ? "scan.hint_once" : "scan.hint")}</span>}
        </p>
        {children}
      </div>
    </Modal>
  );
}
