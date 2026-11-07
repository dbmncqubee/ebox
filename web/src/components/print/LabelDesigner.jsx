// Конструктор етикетки: полотно в мм, елементи перетягуються й тягнуться за кути, прилипають до сітки й до країв
// інших елементів (видно напрямні). Ліворуч — додати елемент і шари, праворуч — властивості обраного (або етикетки).
// Ctrl+Z / Ctrl+Y — скасувати / повторити, Ctrl+D — дублювати, Delete — видалити, стрілки — зсув 0,5 мм (Shift — 5 мм).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../lib/i18n.js";
import { EmptyNote, Modal } from "../../ui/index.js";
import { LABEL_CSS, LABEL_TYPES, newId, newLabelElement, normalizeLabel, renderLabel } from "@shared/print.js";
import { PX_MM, autoLayout, defaultLabel, defaultWeightLabel, fitLabel, labelData, SAMPLE_PRODUCT, SAMPLE_WEIGHED } from "../../lib/label.js";
import { useDesignerSave } from "../../lib/printTemplates.js";
import { round2 as r2 } from "../../lib/format.js";
import { LabelProps, ElementProps } from "./LabelProps.jsx";
import { useFont } from "../../lib/fonts.js";
import { useApp } from "../../app/state.jsx";

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const SNAP = 0.8;                         // поріг прилипання до напрямних, мм

// target = { template?, sample?, weighed? } | null — шаблон (з id) для редагування або без нього (новий);
// weighed — вагова етикетка (новий шаблон починається зі стандартної вагової: вага, ціна за кг, сума, штрихкод з вагою)
export default function LabelDesigner({ target, storeId, shop, onClose, onSaved }) {
  const open = !!target;
  const [tpl, setTpl] = useState(null);
  const [sel, setSel] = useState(null);
  const [zoom, setZoom] = useState(null);            // px на мм; null — вписати в полотно
  const [fitZoom, setFitZoom] = useState(4);
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState([]);
  const [live, setLive] = useState({});              // автовирівнювання: де елементи стоять насправді (мм)
  const [, rerender] = useState(0);
  const tplRef = useRef(null); tplRef.current = tpl;
  const liveRef = useRef({}); liveRef.current = live;
  const hist = useRef({ past: [], future: [], key: null, at: 0 });
  const { dirty, save: saveTpl, tryClose } = useDesignerSave(storeId, onClose);
  const stage = useRef(null), paper = useRef(null), root = useRef(null);
  // у прикладі — і вага з сумою, щоб елементи «Вага» й «Сума» було видно (на звичайному цінник вони порожні й зникають)
  const base = target?.sample || (target?.weighed ? SAMPLE_WEIGHED : SAMPLE_PRODUCT);
  const sample = { ...labelData(base, shop), ...(base.weight ? {} : { weight: 1.234, total: Math.round(1.234 * (parseFloat(base.price) || 0) * 100) / 100 }) };
  const z = zoom || fitZoom;

  useEffect(() => {
    if (!open) return;
    setTpl(normalizeLabel(target.template || (target.weighed ? defaultWeightLabel(58, 40, t("print.std_weight")) : defaultLabel(58, 40, t("print.std_label")))));
    setSel(null); setZoom(null); setGuides([]);
    hist.current = { past: [], future: [], key: null, at: 0 };
    dirty.current = false;
  }, [open, target, dirty]);

  // --- історія змін ---
  const push = (prev, key) => {
    const h = hist.current, now = Date.now();
    // кілька змін одного поля поспіль (набір цифр) — один крок скасування
    if (!(key && h.key === key && now - h.at < 800)) h.past.push(prev);
    if (h.past.length > 100) h.past.shift();
    h.future = []; h.key = key; h.at = now;
    dirty.current = true;
  };
  const change = (fn, key) => {
    const prev = tplRef.current;
    const next = structuredClone(prev);
    fn(next);
    const norm = normalizeLabel(next);
    push(prev, key);
    setTpl(norm);
  };
  const changeEl = (id, patch, key) => change((n) => { const e = n.els.find((x) => x.id === id); if (e) Object.assign(e, typeof patch === "function" ? patch(e) : patch); }, key && `${id}:${key}`);
  const undo = () => { const h = hist.current; if (!h.past.length) return; h.future.push(tplRef.current); setTpl(h.past.pop()); h.key = null; dirty.current = true; rerender((x) => x + 1); };
  const redo = () => { const h = hist.current; if (!h.future.length) return; h.past.push(tplRef.current); setTpl(h.future.pop()); h.key = null; dirty.current = true; rerender((x) => x + 1); };

  // шрифт етикетки (Google) завантажився — полотно малюється ще раз: текст підганяється вже справжнім шрифтом
  useFont(tpl?.font);
  // --- полотно: масштаб «вписати» й сама етикетка (той самий HTML, що піде на друк) ---
  useLayoutEffect(() => {
    if (!open || !tpl || !stage.current) return undefined;
    // розмір без transform: під час появи вікна (scale .95) getBoundingClientRect дав би менший масштаб
    const fitNow = () => {
      const { offsetWidth: w, offsetHeight: h } = stage.current;
      setFitZoom(Math.max(1.5, Math.min(40, (w - 96) / tpl.w, (h - 96) / tpl.h)));
    };
    fitNow();
    const ro = new ResizeObserver(fitNow);
    ro.observe(stage.current);
    return () => ro.disconnect();
  }, [open, tpl?.w, tpl?.h]); // eslint-disable-line react-hooks/exhaustive-deps
  // новий розмір етикетки — полотно знову вписує її цілком (а не лишає старий ручний масштаб)
  useEffect(() => { setZoom(null); }, [tpl?.w, tpl?.h]);
  // після кожного малювання: розкладка залежить від DOM (setLive — лише коли рамки справді змінились)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!tpl || !paper.current) return;
    paper.current.innerHTML = renderLabel(tpl, sample);
    fitLabel(paper.current);
    autoLayout(paper.current);
    // рамки виділення — там, де елементи опинилися після автовирівнювання
    const next = {};
    if (tpl.auto) {
      paper.current.querySelectorAll(".lb-e[data-id]").forEach((e) => {
        next[e.dataset.id] = { y: e.offsetTop / PX_MM, h: e.offsetHeight / PX_MM };
      });
    }
    if (JSON.stringify(next) !== JSON.stringify(live)) setLive(next);
  });

  // --- перетягування й зміна розміру ---
  const startDrag = (e, id, mode) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    root.current?.focus({ preventScroll: true });
    setSel(id);
    const start = tplRef.current;
    const raw = start.els.find((x) => x.id === id);
    const at = start.auto ? liveRef.current[id] : null;
    const el0 = at ? { ...raw, y: at.y, h: at.h } : raw;
    const others = start.els.filter((x) => x.id !== id);
    const sx = e.clientX, sy = e.clientY;
    const W = start.w, H = start.h, pad = start.pad ?? 1.5;
    let moved = false;
    // напрямні: краї, поле від краю й середина етикетки та краї й середина інших елементів
    const vx = [0, pad, W / 2, W - pad, W, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
    const hy = [0, pad, H / 2, H - pad, H, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
    const near = (vals, list) => {
      let best = null;
      for (const v of vals) for (const g of list) { const d = g - v.at; if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, g }; }
      return best;
    };
    const grid = (v, ev) => (snap && !ev.altKey ? Math.round(v * 2) / 2 : v);
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z;
      let { x, y, w, h } = el0;
      const g = [];
      if (mode === "move") {
        x = grid(el0.x + dx, ev); y = grid(el0.y + dy, ev);
        if (!ev.altKey) {
          const bx = near([{ at: x }, { at: x + w / 2 }, { at: x + w }], vx); if (bx) { x += bx.d; g.push({ v: bx.g }); }
          const by = near([{ at: y }, { at: y + h / 2 }, { at: y + h }], hy); if (by) { y += by.d; g.push({ h: by.g }); }
        }
      } else {
        const minW = 1, minH = el0.type === "line" ? 0.1 : 1;
        if (mode.includes("e")) w = Math.max(minW, grid(el0.x + el0.w + dx, ev) - x);
        if (mode.includes("s")) h = Math.max(minH, grid(el0.y + el0.h + dy, ev) - y);
        if (mode.includes("w")) { const nx = Math.min(grid(el0.x + dx, ev), el0.x + el0.w - minW); w = el0.x + el0.w - nx; x = nx; }
        if (mode.includes("n")) { const ny = Math.min(grid(el0.y + dy, ev), el0.y + el0.h - minH); h = el0.y + el0.h - ny; y = ny; }
        if (!ev.altKey) {
          if (mode.includes("e")) { const b = near([{ at: x + w }], vx); if (b) { w += b.d; g.push({ v: b.g }); } }
          if (mode.includes("w")) { const b = near([{ at: x }], vx); if (b) { x += b.d; w -= b.d; g.push({ v: b.g }); } }
          if (mode.includes("s")) { const b = near([{ at: y + h }], hy); if (b) { h += b.d; g.push({ h: b.g }); } }
          if (mode.includes("n")) { const b = near([{ at: y }], hy); if (b) { y += b.d; h -= b.d; g.push({ h: b.g }); } }
        }
      }
      // елемент не виходить за етикетку: переміщення — упирається в край, зміна розміру — обрізається краєм
      if (mode === "move") {
        x = Math.min(Math.max(0, x), Math.max(0, W - w));
        y = Math.min(Math.max(0, y), Math.max(0, H - h));
      } else {
        if (x < 0) { w += x; x = 0; }
        if (y < 0) { h += y; y = 0; }
        w = Math.min(w, W - x); h = Math.min(h, H - y);
      }
      setGuides(g);
      setTpl((cur) => ({ ...cur, els: cur.els.map((it) => (it.id === id ? { ...it, x: r2(x), y: r2(y), w: r2(w), h: r2(h) } : it)) }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setGuides([]);
      if (moved) { push(start); setTpl((cur) => normalizeLabel(cur)); }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- дії з елементами ---
  const selected = tpl?.els.find((x) => x.id === sel) || null;
  // новий елемент — у вільне місце під нижнім (якщо влазить), інакше посередині етикетки
  const add = (type) => {
    const cur = tplRef.current, pad = cur.pad ?? 1.5;
    const el = newLabelElement(type, cur);
    const bottom = Math.max(0, ...cur.els.map((x) => x.y + x.h));
    if (cur.els.length && bottom + 1 + el.h <= cur.h - pad) el.y = r2(bottom + 1);
    change((n) => { n.els.push(el); });
    setSel(el.id);
  };
  // вирівняти обраний елемент на етикетці (з урахуванням поля від краю) або розтягнути на всю ширину
  const alignTo = (how) => {
    if (!selected) return;
    const { w: W, h: H } = tplRef.current, pad = tplRef.current.pad ?? 1.5;
    const at = {
      l: { x: pad }, c: { x: (W - selected.w) / 2 }, r: { x: W - pad - selected.w },
      t: { y: pad }, m: { y: (H - selected.h) / 2 }, b: { y: H - pad - selected.h },
      fill: { x: pad, w: W - pad * 2 },
    }[how];
    changeEl(selected.id, Object.fromEntries(Object.entries(at).map(([k, v]) => [k, r2(Math.max(0, v))])));
  };
  const remove = (id = sel) => { if (!id) return; change((n) => { n.els = n.els.filter((x) => x.id !== id); }); setSel(null); };
  const duplicate = (id = sel) => {
    const src = tplRef.current.els.find((x) => x.id === id);
    if (!src) return;
    const copy = { ...structuredClone(src), id: newId(), x: src.x + 2, y: src.y + 2 };
    change((n) => { n.els.push(copy); });
    setSel(copy.id);
  };
  const reorder = (id, dir) => change((n) => {
    const i = n.els.findIndex((x) => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= n.els.length) return;
    [n.els[i], n.els[j]] = [n.els[j], n.els[i]];
  });

  const onKey = (e) => {
    if (e.target.closest("input, textarea, select, [contenteditable]")) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (!selected) return;
    if (mod && k === "d") { e.preventDefault(); duplicate(); return; }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setSel(null); return; }
    const step = e.shiftKey ? 5 : 0.5;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) {
      e.preventDefault();
      const { w: W, h: H } = tplRef.current;
      changeEl(selected.id, (el) => ({ x: r2(Math.min(Math.max(0, el.x + d[0]), Math.max(0, W - el.w))), y: r2(Math.min(Math.max(0, el.y + d[1]), Math.max(0, H - el.h))) }), "nudge");
    }
  };

  // Ctrl + коліщатко над полотном — масштаб (слухач не пасивний, щоб сторінка не масштабувалась разом)
  const zRef = useRef(z); zRef.current = z;
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(Math.max(1.5, Math.min(40, zRef.current * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [open, !!tpl]); // eslint-disable-line react-hooks/exhaustive-deps

  // «Як за замовчуванням»: стандартний цінник (чи вагова етикетка) того самого розміру; назва шаблону лишається.
  // Можна скасувати Ctrl+Z, збережеться — лише кнопкою «Зберегти»
  const { confirm, closeConfirm } = useApp();
  const resetLabel = () => confirm({
    title: t("lbd.reset_title"), text: t("lbd.reset_text"), okLabel: t("pcol.reset"), icon: "restart_alt",
    onOk() {
      closeConfirm();
      const cur = tplRef.current;
      const std = (target?.weighed ? defaultWeightLabel : defaultLabel)(cur.w, cur.h, cur.name);
      change((n) => { Object.assign(n, std, { name: cur.name }); });
      setSel(null);
    },
  });

  // --- збереження й закриття ---
  const save = async () => {
    const d = await saveTpl("labels", { id: target?.template?.id || null, data: tplRef.current, weighed: !!target?.weighed });
    if (!d) return;
    onSaved?.(d.id);
    onClose();
  };

  const h = hist.current;
  return (
    <Modal open={open} onClose={tryClose} id="label-designer" className="modal--designer" title={t("lbd.title")} sub={tpl ? `${tpl.name} · ${t("print.size", { w: tpl.w, h: tpl.h })}` : ""}
      selfScroll
      headerActions={(
        <>
          <button type="button" className="icon-btn" title={t("lbd.undo")} aria-label={t("lbd.undo")} disabled={!h.past.length} onClick={undo}><span className="ms">undo</span></button>
          <button type="button" className="icon-btn" title={t("lbd.redo")} aria-label={t("lbd.redo")} disabled={!h.future.length} onClick={redo}><span className="ms">redo</span></button>
        </>
      )}
      footer={(
        <>
          <button type="button" className="btn btn--text" onClick={resetLabel} disabled={!tpl}><span className="ms">restart_alt</span>{t("pcol.reset")}</button>
          <p className="lbd__hint"><span className="ms">info</span>{t("lbd.hint")}</p>
          <button type="button" className="btn" onClick={tryClose}>{t("btn.cancel")}</button>
          <button type="button" className="btn btn--primary" onClick={save}><span className="ms">save</span>{t("btn.save_short")}</button>
        </>
      )}>
      {tpl && (
        <div className="lbd" ref={root} tabIndex={-1} data-autofocus onKeyDown={onKey}>
          {/* ліворуч: додати елемент і шари */}
          <aside className="lbd__side">
            <p className="side-nav__group">{t("lbd.add")}</p>
            <div className="lbd__add">
              {Object.entries(LABEL_TYPES).map(([type, d]) => (
                <button key={type} type="button" className="lbd__add-btn" onClick={() => add(type)}>
                  <span className="ms">{d.icon}</span><span>{t("lbd.t." + type)}</span>
                </button>
              ))}
            </div>
            <p className="side-nav__group">{t("lbd.layers")}</p>
            {tpl.els.length ? (
              <ul className="lbd__layers">
                {[...tpl.els].reverse().map((el) => (
                  <li key={el.id}>
                    <button type="button" className="lbd__layer" aria-pressed={el.id === sel} onClick={() => setSel(el.id)}>
                      <span className="ms">{LABEL_TYPES[el.type].icon}</span>
                      <span className="lbd__layer-name">{t("lbd.t." + el.type)}</span>
                      {el.type === "text" && el.text && <span className="lbd__layer-text">{el.text}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <EmptyNote className="px-1">{t("lbd.empty_layers")}</EmptyNote>}
          </aside>

          {/* полотно з панеллю інструментів угорі (як у GTK-редакторах): масштаб · сітка · вирівнювання обраного */}
          <div className="lbd__center">
          <div className="lbd__toolbar" role="toolbar" aria-label={t("lbd.tools")}>
            <div className="lbd__tool-group">
              <button type="button" className="icon-btn icon-btn--sm" title={t("lbd.zoom_out")} aria-label={t("lbd.zoom_out")} onClick={() => setZoom(Math.max(1.5, z / 1.25))}><span className="ms">zoom_out</span></button>
              <button type="button" className="lbd__zoom-val" title={t("lbd.zoom_fit")} onClick={() => setZoom(null)}>{Math.round((z / PX_MM) * 100)}%</button>
              <button type="button" className="icon-btn icon-btn--sm" title={t("lbd.zoom_in")} aria-label={t("lbd.zoom_in")} onClick={() => setZoom(Math.min(40, z * 1.25))}><span className="ms">zoom_in</span></button>
              <button type="button" className="icon-btn icon-btn--sm" title={t("lbd.zoom_fit")} aria-label={t("lbd.zoom_fit")} onClick={() => setZoom(null)}><span className="ms">fit_screen</span></button>
            </div>
            <span className="lbd__tool-sep" aria-hidden="true" />
            <button type="button" className={`icon-btn icon-btn--sm${snap ? " is-active" : ""}`} aria-pressed={snap} title={t("lbd.grid")} aria-label={t("lbd.grid")} onClick={() => setSnap(!snap)}><span className="ms">grid_4x4</span></button>
            <span className="lbd__tool-sep" aria-hidden="true" />
            <div className="lbd__tool-group" aria-label={t("lbd.align_label")}>
              {[["l", "align_horizontal_left", "lbd.left"], ["c", "align_horizontal_center", "lbd.center"], ["r", "align_horizontal_right", "lbd.right"],
                ["t", "align_vertical_top", "lbd.top"], ["m", "align_vertical_center", "lbd.middle"], ["b", "align_vertical_bottom", "lbd.bottom"],
                ["fill", "width_full", "lbd.fill_width"]].map(([k, icon, label]) => (
                <button key={k} type="button" className="icon-btn icon-btn--sm" disabled={!selected || (tpl.auto && "tmb".includes(k))}
                  title={`${t("lbd.align_label")}: ${t(label)}`} aria-label={`${t("lbd.align_label")}: ${t(label)}`} onClick={() => alignTo(k)}>
                  <span className="ms">{icon}</span></button>
              ))}
            </div>
            {tpl.auto && <span className="lbd__auto-chip" title={t("lbd.auto_hint")}><span className="ms">auto_awesome</span>{t("lbd.auto")}</span>}
          </div>
          <section className="lbd__stage" ref={stage} onPointerDown={() => { setSel(null); root.current?.focus({ preventScroll: true }); }}>
            <div className="lbd__paper-wrap" style={{ width: tpl.w * z, height: tpl.h * z }}>
              <style>{LABEL_CSS}</style>
              <div className="lbd__paper" ref={paper} style={{ transform: `scale(${z / PX_MM})` }} />
              <div className="lbd__overlay">
                {tpl.els.map((el) => (
                  <div key={el.id} className={`lbd__box${el.id === sel ? " is-sel" : ""}${tpl.auto && live[el.id] ? " is-auto" : ""}`}
                    style={{ left: el.x * z, top: (live[el.id]?.y ?? el.y) * z, width: el.w * z, height: Math.max((live[el.id]?.h ?? el.h) * z, 4) }}
                    onPointerDown={(e) => startDrag(e, el.id, "move")} onDoubleClick={() => el.type === "text" && document.getElementById("lbd-text")?.focus()}>
                    {el.id === sel && HANDLES.map((hd) => (
                      <span key={hd} className={`lbd__handle lbd__handle--${hd}`} onPointerDown={(e) => startDrag(e, el.id, hd)} />
                    ))}
                  </div>
                ))}
                {guides.map((g, i) => (g.v !== undefined
                  ? <span key={i} className="lbd__guide lbd__guide--v" style={{ left: g.v * z }} />
                  : <span key={i} className="lbd__guide lbd__guide--h" style={{ top: g.h * z }} />))}
              </div>
            </div>
          </section>
          </div>

          {/* праворуч: властивості */}
          <aside className="lbd__props">
            {selected ? <ElementProps el={selected} changeEl={changeEl} onDup={() => duplicate()} onDel={() => remove()} onUp={() => reorder(selected.id, 1)} onDown={() => reorder(selected.id, -1)} />
              : <LabelProps tpl={tpl} change={change} />}
          </aside>
        </div>
      )}
    </Modal>
  );
}
