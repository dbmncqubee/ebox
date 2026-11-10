// Пошук зі сканером: поле з лупою (Enter — знайти / додати, Esc — очистити) і набір «мимо» полів — одразу в пошук.
// Телефон і планшет — ще й кнопка камери: штрихкод зчитується камерою (onScan), вікно сканує, поки його не закриють. На ПК камери немає.
import { useEffect } from "react";
import { t } from "../lib/i18n.js";
import { beep } from "../lib/beep.js";
import { SearchInput } from "../ui/index.js";
import { usePhone } from "../lib/phone.js";
import { ScanButton } from "./CameraScanner.jsx";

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
// телефон: коротка підказка — поряд сканер і фільтри, довга обрізалася б «…»
// scanExtra(close) — під результатом у вікні камери (кнопка «До оплати»)
export function SearchBox({ inputRef, onEnter, onEscape, onScan, scanExtra, placeholder, className = "" }) {
  const phone = usePhone();
  placeholder ??= t(phone ? "search.placeholder_short" : "search.placeholder");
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
        end={onScan && <ScanButton once={false} onCode={onScan} extra={scanExtra} />} />
    </>
  );
}
