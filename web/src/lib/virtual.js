// Віртуальний список: з тисяч рядків малюємо лише ті, що на екрані (і трохи довкола), а решту замінюють два
// «розпірки» потрібної висоти — гортання й смуга прокрутки такі самі, як у повного списку, але сторінка не гальмує.
// Висота кожного рядка вимірюється, щойно він намальований (назви бувають у кілька рядків); ще не бачені — середня.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// найближчий елемент, що гортається (self — враховуючи сам el)
export const scrollerOf = (el, self = false) => {
  for (let p = self ? el : el?.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
};

// items — масив з id; min — з якої довжини вмикати (короткі списки малюємо повністю)
// Повертає { list, top, bottom, anchor, measure }: list — рядки для показу; top / bottom — висоти розпірок;
// anchor — ref на початок списку (tbody / ul); measure(id) — ref-функція рядка (міряє висоту)
export function useVirtual(items, { estimate = 64, overscan = 600, min = 120 } = {}) {
  const on = items.length > min;
  const anchor = useRef(null);
  const sizes = useRef(new Map());
  const pending = useRef(new Map());                       // щойно намальовані рядки — міряємо разом, в одному кадрі
  const [range, setRange] = useState([0, Math.min(items.length, 30)]);   // до першого виміру — приблизно екран
  const shown = useRef(range);
  const mean = useRef(0);                                  // середня висота: рахується лише коли з'явились нові виміри
  const frame = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // елемент, що гортається (картка таблиці чи вікно), — шукаємо раз: пошук по батьках з getComputedStyle на кожен кадр
  // прокрутки змушував браузер щоразу перераховувати стилі (на вікні Prom — помітні затримки)
  const scroller = useRef(undefined);
  const scrollerNow = () => {
    if (scroller.current === undefined || (scroller.current && !scroller.current.isConnected)) scroller.current = scrollerOf(anchor.current);
    return scroller.current;
  };

  const avg = () => mean.current || estimate;
  const compute = useCallback(() => {
    frame.current = 0;
    if (pending.current.size) {
      for (const [id, row] of pending.current) { const hgt = row.isConnected ? row.getBoundingClientRect().height : 0; if (hgt) sizes.current.set(id, hgt); }
      pending.current.clear();
      let sum = 0;
      for (const v of sizes.current.values()) sum += v;
      mean.current = sizes.current.size ? sum / sizes.current.size : 0;
    }
    const list = itemsRef.current, el = anchor.current;
    if (!el || list.length <= min) return;
    const sc = scrollerNow();
    const listTop = sc ? el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop : el.getBoundingClientRect().top + window.scrollY;
    const viewTop = (sc ? sc.scrollTop : window.scrollY) - listTop;
    const viewH = sc ? sc.clientHeight : window.innerHeight;
    const a = avg(), h = (i) => sizes.current.get(list[i].id) ?? a;
    const around = (margin) => {
      let start = 0, acc = 0;
      while (start < list.length && acc + h(start) < viewTop - margin) { acc += h(start); start++; }
      let end = start;
      while (end < list.length && acc < viewTop + viewH + margin) { acc += h(end); end++; }
      return [start, end];
    };
    // Малюємо із запасом і оновлюємо список лише коли запас майже витрачено: не на кожен ряд, що минув екран, а рідко й пачкою —
    // кадри прокрутки вільні від перемальовування
    const [cur0, cur1] = shown.current, need = around(overscan / 3);
    if (need[0] >= cur0 && need[1] <= cur1 && cur1 <= list.length) return;
    const next = around(overscan);
    shown.current = next;
    setRange((r) => (r[0] === next[0] && r[1] === next[1] ? r : next));
  }, [min]); // eslint-disable-line react-hooks/exhaustive-deps
  const schedule = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(compute); }, [compute]);

  useEffect(() => {
    if (!on) return undefined;
    scroller.current = undefined;
    const sc = scrollerNow();
    const target = sc || window;
    target.addEventListener("scroll", schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    if (sc) ro.observe(sc);
    window.addEventListener("resize", schedule);
    return () => { target.removeEventListener("scroll", schedule); ro.disconnect(); window.removeEventListener("resize", schedule); cancelAnimationFrame(frame.current); frame.current = 0; };
  }, [on, schedule]);
  useLayoutEffect(() => { if (on) compute(); }, [items, on, compute]);

  const measure = useCallback((id) => (el) => {
    if (!el) return;                                      // рядок намальовано заново (змінився) — міряємо знову
    pending.current.set(id, el);
    schedule();
  }, [schedule]);

  if (!on) return { list: items, top: 0, bottom: 0, anchor, measure: null };
  const [start, end] = [Math.min(range[0], items.length), Math.min(range[1], items.length)];
  const a = avg(), h = (i) => sizes.current.get(items[i].id) ?? a;
  let top = 0, bottom = 0;
  for (let i = 0; i < start; i++) top += h(i);
  for (let i = end; i < items.length; i++) bottom += h(i);
  return { list: items.slice(start, end), top, bottom, anchor, measure };
}
