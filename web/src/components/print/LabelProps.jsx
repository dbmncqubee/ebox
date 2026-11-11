// Конструктор етикеток: панелі властивостей етикетки й обраного елемента.
import { useEffect, useRef, useState } from "react";
import { t } from "../../lib/i18n.js";
import { Segmented, Switch, TextField } from "../../ui/index.js";
import { BARCODE_DIGITS, LABEL_DIRS, LABEL_PRESETS, LABEL_TYPES, LABEL_VARS, isTextual } from "@shared/print.js";
import { resizeLabel } from "../../lib/label.js";
import { FontSelect } from "../FontSelect.jsx";

// Число з одиницею: застосовується одразу (порожнє / невалідне — ігнорується)
function Num({ label, value, onChange, onStart, step = 0.5, min, max, id }) {
  const [v, setV] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setV(String(value)); }, [value]);
  return (
    <TextField label={label} id={id} type="number" inputMode="decimal" step={step} min={min} max={max} value={v}
      onFocus={() => { focused.current = true; onStart?.(); }} onBlur={() => { focused.current = false; setV(String(value)); }}
      onChange={(s) => { setV(s); const n = parseFloat(s.replace(",", ".")); if (Number.isFinite(n)) onChange(n); }} />
  );
}
const Group = ({ title, children }) => <fieldset className="lbd__group"><legend className="lbd__legend">{title}</legend>{children}</fieldset>;

export function LabelProps({ tpl, change }) {
  // розмір змінюють — елементи масштабуються разом з етикеткою. Під час набору числа («3» → «30») рахуємо
  // від шаблону, яким він був до початку набору, а не від проміжних значень — інакше макет «з'їжджав би».
  const from = useRef(null);
  const resize = (w, h, key) => change((n) => {
    const src = (key && from.current) || n;
    const ww = Math.min(300, Math.max(10, w)), hh = Math.min(300, Math.max(10, h));
    if (ww === src.w && hh === src.h) return;
    Object.assign(n, resizeLabel(src, ww, hh));
  }, key);
  return (
    <>
      <p className="lbd__props-title"><span className="ms">label</span>{t("lbd.label")}</p>
      <Group title={t("lbd.name")}>
        <input className="field__input" aria-label={t("lbd.name")} maxLength={60} value={tpl.name} onChange={(e) => change((n) => { n.name = e.target.value; }, "name")} />
      </Group>
      <Group title={t("lbd.presets")}>
        <div className="lbd__presets">
          {LABEL_PRESETS.map((p) => (
            <button key={`${p.w}x${p.h}`} type="button" className={`chip-btn${tpl.w === p.w && tpl.h === p.h ? " is-on" : ""}`}
              onClick={() => resize(p.w, p.h)}>{p.w} × {p.h}</button>
          ))}
        </div>
        <div className="lbd__pair">
          <Num id="lbd-w" label={t("lbd.width")} value={tpl.w} min={10} max={300} step={1} onStart={() => { from.current = tpl; }}
            onChange={(v) => resize(v, from.current?.h ?? tpl.h, "w")} />
          <Num id="lbd-h" label={t("lbd.height")} value={tpl.h} min={10} max={300} step={1} onStart={() => { from.current = tpl; }}
            onChange={(v) => resize(from.current?.w ?? tpl.w, v, "h")} />
        </div>
      </Group>
      {/* напрямок друку: етикетка виходить боком або догори дриґом — повертаємо весь аркуш (розмір принтеру — відповідно) */}
      <Group title={t("lbd.dir")}>
        <Segmented name="lbd-dir" value={tpl.dir || 0} onChange={(v) => change((n) => { n.dir = Number(v); })} className="w-full"
          options={LABEL_DIRS.map((d) => ({ value: d, label: `${d}°` }))} ariaLabel={t("lbd.dir")} />
        <p className="lbd__sub">{t("lbd.dir_hint")}</p>
      </Group>
      {/* шрифт усієї етикетки — той самий список, що в таблиці товарів і в чеку */}
      <Group title={t("font.title")}>
        <FontSelect value={tpl.font} onChange={(v) => change((n) => { n.font = v; })} />
      </Group>
      <div className="grid gap-2">
        <Switch checked={tpl.auto} onChange={(v) => change((n) => { n.auto = v; })}>{t("lbd.auto")}</Switch>
        <p className="lbd__sub">{t("lbd.auto_hint")}</p>
      </div>
      <p className="note"><span className="ms">touch_app</span><span>{t("lbd.nothing")}</span></p>
    </>
  );
}

export function ElementProps({ el, changeEl, onDup, onDel, onUp, onDown }) {
  const set = (patch, key) => changeEl(el.id, patch, key);
  const textual = isTextual(el.type);
  const textRef = useRef(null);
  const insertVar = (v) => {
    const ta = textRef.current;
    const pos = ta ? ta.selectionStart : el.text.length;
    const next = el.text.slice(0, pos) + `{${v}}` + el.text.slice(ta ? ta.selectionEnd : pos);
    set({ text: next });
    requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(pos + v.length + 2, pos + v.length + 2); });
  };
  return (
    <>
      <div className="lbd__props-head">
        <p className="lbd__props-title"><span className="ms">{LABEL_TYPES[el.type].icon}</span>{t("lbd.t." + el.type)}</p>
        <div className="flex gap-1">
          <button type="button" className="icon-btn" title={t("lbd.forward")} aria-label={t("lbd.forward")} onClick={onUp}><span className="ms">flip_to_front</span></button>
          <button type="button" className="icon-btn" title={t("lbd.backward")} aria-label={t("lbd.backward")} onClick={onDown}><span className="ms">flip_to_back</span></button>
          <button type="button" className="icon-btn" title={t("lbd.dup")} aria-label={t("lbd.dup")} onClick={onDup}><span className="ms">content_copy</span></button>
          <button type="button" className="icon-btn icon-btn--danger" title={t("lbd.del")} aria-label={t("lbd.del")} onClick={onDel}><span className="ms">delete</span></button>
        </div>
      </div>

      {el.type === "text" && (
        <Group title={t("lbd.text")}>
          <textarea ref={textRef} id="lbd-text" className="field__input field__area" rows={3} maxLength={300} value={el.text} onChange={(e) => set({ text: e.target.value }, "text")} />
          <p className="lbd__sub">{t("lbd.vars")}</p>
          <div className="lbd__presets">
            {LABEL_VARS.map((v) => <button key={v} type="button" className="chip-btn" onClick={() => insertVar(v)}>{t("lbd.t." + v)}</button>)}
          </div>
        </Group>
      )}

      <Group title={t("lbd.position")}>
        <div className="lbd__pair">
          <Num id="lbd-x" label={t("lbd.x")} value={el.x} onChange={(v) => set({ x: v }, "x")} />
          <Num id="lbd-y" label={t("lbd.y")} value={el.y} onChange={(v) => set({ y: v }, "y")} />
          <Num id="lbd-ew" label={t("lbd.w")} value={el.w} min={0.5} onChange={(v) => set({ w: v }, "w")} />
          <Num id="lbd-eh" label={t("lbd.h")} value={el.h} min={0.1} step={el.type === "line" ? 0.1 : 0.5} onChange={(v) => set({ h: v }, "h")} />
        </div>
      </Group>

      {el.type !== "box" && (
        <Group title={t("lbd.rotate")}>
          <Segmented name="lbd-rot" value={el.rot} onChange={(v) => set({ rot: Number(v) })} className="w-full"
            options={[0, 90, 180, 270].map((d) => ({ value: d, label: `${d}°` }))} />
        </Group>
      )}

      {(textual || el.type === "barcode") && (
        <>
          <Group title={el.type === "barcode" ? t("lbd.digits_size") : t("lbd.font")}>
            <div className="lbd__range">
              <input type="range" min="0.8" max={Math.max(12, el.size)} step="0.1" value={el.size} aria-label={t("lbd.font")} onChange={(e) => set({ size: Number(e.target.value) }, "size")} />
              <input className="field__input" type="number" step="0.1" min="0.8" max="40" value={el.size} aria-label={t("lbd.font")}
                onChange={(e) => { const n = parseFloat(e.target.value); if (Number.isFinite(n)) set({ size: n }, "size"); }} />
            </div>
          </Group>
          <Group title={t("lbd.style")}>
            <div className="lbd__toggles">
              {[["bold", "format_bold"], ...(textual ? [["italic", "format_italic"], ["upper", "match_case"], ["strike", "strikethrough_s"]] : []), ["inv", "invert_colors"]].map(([k, icon]) => (
                <button key={k} type="button" className="icon-btn label-el__toggle" aria-pressed={!!el[k]} title={t("lbd." + k)} aria-label={t("lbd." + k)}
                  onClick={() => set({ [k]: !el[k] })}><span className="ms">{icon}</span></button>
              ))}
            </div>
          </Group>
          <Group title={t("lbd.align")}>
            <Segmented name="lbd-align" value={el.align} onChange={(v) => set({ align: v })} className="segmented--icons w-full"
              options={[["l", "format_align_left", "lbd.left"], ["c", "format_align_center", "lbd.center"], ["r", "format_align_right", "lbd.right"]].map(([v, icon, l]) => ({ value: v, icon, title: t(l), aria: t(l) }))} />
            {textual && (
              <Segmented name="lbd-valign" value={el.valign} onChange={(v) => set({ valign: v })} className="segmented--icons w-full"
                options={[["t", "vertical_align_top", "lbd.top"], ["m", "vertical_align_center", "lbd.middle"], ["b", "vertical_align_bottom", "lbd.bottom"]].map(([v, icon, l]) => ({ value: v, icon, title: t(l), aria: t(l) }))} />
            )}
          </Group>
          {textual && <Switch checked={el.fit} onChange={(v) => set({ fit: v })}>{t("lbd.fit")}</Switch>}
          {el.type === "barcode" && (
            <Group title={t("lbd.digits")}>
              <div className="lbd__digits">
                {BARCODE_DIGITS.map((v) => (
                  <button key={v} type="button" className={`lbd__digit${el.digits === v ? " is-on" : ""}`} aria-pressed={el.digits === v} onClick={() => set({ digits: v })}>
                    <span className={`lbd__digit-pic lbd__digit-pic--${v}`} aria-hidden="true"><i /><b>123</b></span>{t("lbd.dig_" + v)}
                  </button>
                ))}
              </div>
            </Group>
          )}
        </>
      )}

      {el.type === "code" && (
        <Group title={t("lbd.code_pre")}>
          <Segmented name="lbd-pre" value={el.pre || ""} onChange={(v) => set({ pre: v })} className="w-full"
            options={[{ value: "", label: t("lbd.pre_none") }, { value: "text", label: t("lbd.pre_text") }, { value: "#", label: "#123" }]} />
        </Group>
      )}

      {(el.type === "price" || el.type === "old_price") && (
        <Group title={t("lbd.currency")}>
          <Segmented name="lbd-cur" value={el.cur} onChange={(v) => set({ cur: v })} className="w-full"
            options={[{ value: "₴", label: "₴" }, { value: "грн", label: "грн" }, { value: "", label: t("lbd.no_cur") }]} />
        </Group>
      )}

      {(el.type === "line" || el.type === "box") && (
        <Group title={t("lbd.stroke")}>
          <div className="lbd__range">
            <input type="range" min="0.1" max="3" step="0.1" value={el.stroke} aria-label={t("lbd.stroke")} onChange={(e) => set({ stroke: Number(e.target.value) }, "stroke")} />
            <input className="field__input" type="number" step="0.1" min="0.1" max="5" value={el.stroke} aria-label={t("lbd.stroke")}
              onChange={(e) => { const n = parseFloat(e.target.value); if (Number.isFinite(n)) set({ stroke: n }, "stroke"); }} />
          </div>
        </Group>
      )}
      {el.type === "box" && (
        <>
          <Num id="lbd-radius" label={t("lbd.radius")} value={el.radius} min={0} max={20} onChange={(v) => set({ radius: v }, "radius")} />
          <Switch checked={el.fill} onChange={(v) => set({ fill: v })}>{t("lbd.fill")}</Switch>
        </>
      )}
    </>
  );
}
