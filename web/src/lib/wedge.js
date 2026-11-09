// Сканер-«клавіатура» (пістолет, ТЗД Zebra / Sunmi, сканер у програмі для ПК): він «друкує» код дуже швидко й натискає Enter.
// Курсор не в полі вводу (на телефоні поле не тримаємо у фокусі, щоб не вискакувала екранна клавіатура) — такий швидкий
// набір із Enter у кінці вважаємо сканом і віддаємо в onScan(code). Звичайний набір людиною (повільніший) не чіпаємо.
import { useEffect, useRef } from "react";

const GAP_MS = 60;     // між символами сканера — кілька мілісекунд; людина друкує повільніше
const MIN_LEN = 4;     // коротше — не штрихкод

export function useWedge(onScan, enabled = true) {
  const ref = useRef(onScan);
  ref.current = onScan;
  useEffect(() => {
    if (!enabled) return undefined;
    let buf = "", last = 0;
    const onKey = (e) => {
      const el = e.target;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;   // у полі — його власна обробка
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      if (now - last > GAP_MS) buf = "";
      last = now;
      if (e.key === "Enter") {
        if (buf.length >= MIN_LEN) { e.preventDefault(); e.stopPropagation(); ref.current?.(buf); }
        buf = "";
      } else if (e.key.length === 1) buf += e.key;
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
