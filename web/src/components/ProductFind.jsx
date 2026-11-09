// Пошук товару з випадним списком — склад виробу (картка товару) і рядки документа «Запасів».
// Запит — із затримкою після введення; застарілу відповідь (людина вже пише далі) ігноруємо;
// клік поза полем закриває список; стрілки обирають рядок, Escape — закриває список.
import { useEffect, useRef, useState } from "react";
import { qty as fmtQty } from "../lib/format.js";
import { useTopLayer } from "../lib/toplayer.js";

// fetchList(text) → Promise<[товар]>
export function useProductFind(fetchList) {
  const [found, setFound] = useState(null);
  const [active, setActive] = useState(0);
  const seq = useRef(0), timer = useRef(null), box = useRef(null), lastQ = useRef("");
  const find = async (text) => {
    const my = ++seq.current;
    lastQ.current = text.trim();
    if (!lastQ.current) { setFound(null); return []; }
    const items = await fetchList(text);
    if (my !== seq.current) return [];
    setFound(items); setActive(0);
    return items;
  };
  const findLater = (text) => { clearTimeout(timer.current); timer.current = setTimeout(() => find(text), 200); };
  const close = () => { clearTimeout(timer.current); ++seq.current; setFound(null); };
  // Enter: уже показаний список того самого запиту (fresh — тоді діє обраний стрілками рядок) або шукаємо зараз
  const listNow = async (text) => {
    clearTimeout(timer.current);
    const fresh = !!found && lastQ.current === text.trim();
    return { list: fresh ? found : await find(text), fresh };
  };
  // стрілки й Escape; → true, якщо клавішу оброблено
  const navKey = (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found?.length) {
      e.preventDefault();
      setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
      return true;
    }
    if (e.key === "Escape" && found) { e.stopPropagation(); e.preventDefault(); setFound(null); return true; }
    return false;
  };
  useEffect(() => {
    const onDoc = (e) => { if (!box.current?.contains(e.target)) setFound(null); };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, []);
  return { found, active, box, find, findLater, close, listNow, navKey };
}

// Рядки знайденого: назва, артикул і залишок; children — додаткові рядки (нічого не знайдено, створити товар).
// Список — у верхньому шарі (поверх таблиць і вікон); onLost — закрити, коли сторінку гортають
// hideQty — без залишку (інвентаризація «наосліп»)
export function FindResults({ found, active, onPick, onLost, children, hideQty = false }) {
  const list = useRef(null);
  // рівно під полем пошуку й тієї самої ширини
  useTopLayer(list, () => list.current?.parentElement?.querySelector(":scope > .search"), true, onLost, [found.length], 288);
  return (
    <ul ref={list} className="doc-results">
      {found.map((p, i) => (
        <li key={p.id}><button type="button" className={`doc-result${i === active ? " is-active" : ""}`} onClick={() => onPick(p)}>
          <span><b>{p.name}</b><br /><i>{p.sku}</i></span>{!hideQty && <i>{fmtQty(p.qty)} {p.unit}</i>}</button></li>
      ))}
      {children}
    </ul>
  );
}
