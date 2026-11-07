// Характеристики товару — як на Prom і Rozetka: підрозділ («Розміри в упаковці») і в ньому рядки «назва — значення».
// Назви й значення з інших товарів мережі підказуються (спершу — з тієї самої категорії), щоб писалися однаково: на майданчиках це фільтри.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { scrollerOf } from "../../lib/virtual.js";
import { Suggest } from "../../ui/index.js";

const isHead = (r) => !Array.isArray(r);
// кінець підрозділу, що починається в рядку i: наступний заголовок або кінець списку
const blockEnd = (list, i) => { let j = i + 1; while (j < list.length && !isHead(list[j])) j++; return j; };
// Сусід, з яким міняємось місцями: [початок, кінець) у списку. Рядок — сусідній рядок чи заголовок (так переходить в інший підрозділ);
// заголовок рухається разом зі своїми рядками й міняється лише з іншим підрозділом: рядки без підрозділу завжди зверху
const neighbour = (list, i, by) => {
  if (!isHead(list[i])) { const to = i + by; return to < 0 || to >= list.length ? null : [to, to + 1]; }
  if (by > 0) { const from = blockEnd(list, i); return from >= list.length ? null : [from, blockEnd(list, from)]; }
  let from = i - 1;
  while (from >= 0 && !isHead(list[from])) from--;
  return from < 0 ? null : [from, i];
};
// Новий порядок і нове місце рядка i (або null — далі нікуди)
const shifted = (list, i, by) => {
  const n = neighbour(list, i, by);
  if (!n) return null;
  const end = isHead(list[i]) ? blockEnd(list, i) : i + 1;
  if (by < 0) return [[...list.slice(0, n[0]), ...list.slice(i, end), ...list.slice(n[0], i), ...list.slice(end)], n[0]];
  return [[...list.slice(0, i), ...list.slice(n[0], n[1]), ...list.slice(i, end), ...list.slice(n[1])], i + (n[1] - n[0])];
};
// У базі підрозділ — третій елемент рядка; тут — окремий рядок-заголовок { section }, щоб його можна було додати порожнім і перейменувати
const parse = (v) => {
  let list;
  try { list = JSON.parse(v || "[]"); } catch { return []; }
  if (!Array.isArray(list)) return [];
  let cur = "";
  return list.flatMap((r) => {
    if (isHead(r) || r.length < 3) return [r];
    const line = [r[0], r[1]];
    if (r[2] === cur) return [line];
    cur = r[2];
    return [{ section: r[2] }, line];
  });
};

// value — JSON-рядок (як поле картки), onChange отримує такий самий рядок
export function ParamsEditor({ storeId, category, value, onChange, error, reloadKey }) {
  const rows = parse(value);
  const [hints, setHints] = useState([]);
  const [sections, setSections] = useState([]);
  useEffect(() => {
    let live = true;
    api.get(api.url(`/api/stores/${storeId}/products/param-names`, { cat: category || "" })).then((d) => { if (live && d.ok) { setHints(d.names); setSections(d.sections || []); } });
    return () => { live = false; };
  }, [storeId, category, reloadKey]);
  const low = (s) => String(s || "").trim().toLocaleLowerCase("uk");
  // Підказки назв для рядка: те, що вже вживали в цьому підрозділі (нового підрозділу ще ніхто не заповнював — усі назви), крім уже вписаних у ньому
  const namesFor = (i) => {
    let head = i;
    while (head >= 0 && !isHead(rows[head])) head--;
    const section = head < 0 ? "" : low(rows[head].section);
    const own = hints.filter((h) => h.sections?.includes(section));
    const from = head + 1, to = head < 0 ? endOf(-1) : endOf(head);
    const used = new Set(rows.slice(from, to).filter((r, j) => from + j !== i).map((r) => low(r[0])));
    return (own.length ? own : hints).filter((h) => !used.has(low(h.name)));
  };
  const put = (list) => onChange(JSON.stringify(list));
  const setCell = (i, k, v) => put(rows.map((r, j) => (j === i ? (k ? [r[0], v] : [v, r[1]]) : r)));
  const valuesOf = (name) => hints.find((h) => h.name.toLocaleLowerCase("uk") === String(name || "").trim().toLocaleLowerCase("uk"))?.values || [];
  const endOf = (i) => blockEnd(rows, i);
  // перетягування за ⠿ (як у конструкторі чека); стрілки ↑↓ на ⠿ — те саме з клавіатури
  const listRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const live = useRef({ rows, waiting: false, focus: null, input: null });
  live.current.rows = rows;
  useEffect(() => {
    live.current.waiting = false;
    if (live.current.focus !== null) { listRef.current?.querySelectorAll("[data-param-grip]")[live.current.focus]?.focus(); live.current.focus = null; }
    if (live.current.input !== null) { listRef.current?.querySelectorAll("[data-param-row]")[live.current.input]?.querySelector("input")?.focus(); live.current.input = null; }
  }, [value]);
  // нові рядки в місце at; курсор — у перше поле першого з них
  const insert = (at, ...items) => { live.current.input = at; put([...rows.slice(0, at), ...items, ...rows.slice(at)]); };
  const addSection = () => insert(rows.length, { section: "" }, ["", ""]);
  const shift = (i, by) => {
    const next = shifted(live.current.rows, i, by);
    if (!next) return null;
    live.current.waiting = true;
    put(next[0]);
    return next[1];
  };
  const startDrag = (e, start) => {
    if (e.button > 0) return;
    e.preventDefault();
    setDrag(start);
    let cur = start;
    const box = scrollerOf(listRef.current);
    const onMove = (ev) => {
      const y = ev.clientY;
      if (box) { const b = box.getBoundingClientRect(); if (y < b.top + 48) box.scrollTop -= 12; else if (y > b.bottom - 48) box.scrollTop += 12; }
      if (live.current.waiting) return;      // чекаємо, поки новий порядок з'явиться на екрані
      const els = [...listRef.current.querySelectorAll("[data-param-row]")];
      const middle = ([from, to]) => (els[from].getBoundingClientRect().top + els[to - 1].getBoundingClientRect().bottom) / 2;
      const up = neighbour(live.current.rows, cur, -1), down = neighbour(live.current.rows, cur, 1);
      const by = up && y < middle(up) ? -1 : down && y > middle(down) ? 1 : 0;
      if (!by) return;
      cur = shift(cur, by);
      setDrag(cur);
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  };
  const dragged = (i) => drag !== null && drag < rows.length && (i === drag || (isHead(rows[drag]) && i > drag && i < endOf(drag)));
  const grip = (i) => (
    <button type="button" className="colcfg__grip" data-param-grip aria-label={t("param.drag")} title={t("param.drag")}
      onPointerDown={(e) => startDrag(e, i)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const to = shift(i, e.key === "ArrowUp" ? -1 : 1);
        if (to !== null) live.current.focus = to;
      }}>
      <span className="ms">drag_indicator</span>
    </button>
  );
  // ще нічого немає: пояснення й одна кнопка, як у розділі «Варіанти»
  if (!rows.length) {
    return (
      <div className="variants-empty" data-product-params>
        <span className="tile"><span className="ms">list_alt</span></span>
        <b>{t("param.empty_title")}</b>
        <p>{t("param.empty_text")}</p>
        <button type="button" className="btn" onClick={addSection} data-param-section-add><span className="ms">add</span>{t("param.add_section")}</button>
      </div>
    );
  }
  return (
    <div className={`field params${error ? " field--invalid" : ""}`} data-product-params>
      <span className="field__label">{t("param.title")}</span>
      {rows.length > 0 && (
        <ul className="params__list" ref={listRef}>
          {rows.map((r, i) => (isHead(r) ? (
            <li key={i} data-param-row className={`params__section${dragged(i) ? " is-drag" : ""}`}>
              {grip(i)}
              <Suggest type="text" value={r.section} maxLength={120} placeholder={t("param.section_ph")} aria-label={t("param.section")}
                options={sections} onChange={(v) => put(rows.map((x, j) => (j === i ? { section: v } : x)))} />
              <button type="button" className="icon-btn" title={t("param.add_in_section")} aria-label={t("param.add_in_section")} data-param-add-in
                onClick={() => insert(endOf(i), ["", ""])}><span className="ms">add</span></button>
              <button type="button" className="icon-btn" title={t("param.remove_section")} aria-label={t("param.remove_section")}
                onClick={() => put([...rows.slice(0, i), ...rows.slice(endOf(i))])}><span className="ms">close</span></button>
            </li>
          ) : (
            <li key={i} data-param-row className={`params__row${dragged(i) ? " is-drag" : ""}`}>
              {grip(i)}
              <Suggest type="text" value={r[0]} maxLength={120} placeholder={t("param.name")} aria-label={t("param.name")}
                options={namesFor(i).map((h) => h.name)} onChange={(v) => setCell(i, 0, v)} />
              <Suggest type="text" value={r[1]} maxLength={500} placeholder={t("param.value")} aria-label={t("param.value")}
                options={valuesOf(r[0])} onChange={(v) => setCell(i, 1, v)} />
              <button type="button" className="icon-btn" title={t("param.remove")} aria-label={t("param.remove")} onClick={() => put(rows.filter((_, j) => j !== i))}>
                <span className="ms">close</span></button>
            </li>
          )))}
        </ul>
      )}
      <div className="params__actions">
        <button type="button" className="btn btn--text" onClick={addSection} data-param-section-add>
          <span className="ms">segment</span>{t("param.add_section")}</button>
      </div>
      {error && <p className="field__error">{error}</p>}
    </div>
  );
}
