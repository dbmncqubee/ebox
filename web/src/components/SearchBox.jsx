// Пошук зі сканером: поле з лупою (Enter — знайти / додати, Esc — очистити) і набір «мимо» полів — одразу в пошук.
// Є камера (телефон, планшет, ПК з вебкамерою) — ще й кнопка камери: штрихкод зчитується камерою (onScan), вікно сканує, поки його не закриють.
import { useEffect, useState } from "react";
import { t } from "../lib/i18n.js";
import { beep, unlockSound } from "../lib/beep.js";
import { SearchInput } from "../ui/index.js";
import { CameraScanner, useHasCamera } from "./CameraScanner.jsx";

// Літера/цифра, набрана «мимо» полів, іде в пошук (зручно й для сканера)
export function useTypeToSearch(inputRef) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (document.querySelector("dialog[open]")) return;
      const el = document.activeElement;
      if (el === inputRef.current || el?.matches?.("input:not([type=radio]):not([type=checkbox]), textarea, select, [contenteditable=''], [contenteditable='true']")) return;
      inputRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey, true);
    if (!document.querySelector("dialog[open]")) inputRef.current?.focus({ preventScroll: true });
    return () => document.removeEventListener("keydown", onKey, true);
  }, [inputRef]);
}

// onScan(code) → Promise<{ ok, text }> — код із камери; без onScan кнопки камери немає
export function SearchBox({ inputRef, onEnter, onEscape, onScan, placeholder = t("search.placeholder"), className = "" }) {
  const [camera, setCamera] = useState(false);
  const hasCamera = useHasCamera();
  const canCamera = !!onScan && hasCamera;
  return (
    <>
      <SearchInput className={className} inputRef={inputRef} placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault(); const v = e.currentTarget.value.trim(); e.currentTarget.value = "";
            // сканер (чи введений код): товару немає / немає в наявності — сигнал (onEnter → { ok: false, alert: true })
            Promise.resolve(onEnter(v)).then((r) => { if (r && !r.ok && r.alert) beep(false); }).catch(() => {});
          }
          else if (e.key === "Escape") { if (onEscape(e.currentTarget.value)) { e.stopPropagation(); e.currentTarget.value = ""; } }
        }}
        end={canCamera && (
          <button type="button" className="icon-btn icon-btn--sm search__camera" aria-label={t("scan.camera")} title={t("scan.camera")}
            onClick={() => { unlockSound(); setCamera(true); }}><span className="ms">barcode_scanner</span></button>
        )} />
      {canCamera && <CameraScanner open={camera} onClose={() => setCamera(false)} onCode={onScan} />}
    </>
  );
}
