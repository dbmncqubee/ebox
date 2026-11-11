// Друк етикетки товару: шаблон (з налаштувань магазину → «Друк»), превью, кількість копій.
// Власник може одразу перейти до конструктора шаблону. Принтер і спосіб друку — «Налаштування» → «Друк».
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Modal, Once, Setting } from "../../ui/index.js";
import { LABEL_CSS } from "@shared/print.js";
import { labelData, labelHtml, labelPageSize, labelsPageHtml } from "../../lib/label.js";
import { fontReady, useFont } from "../../lib/fonts.js";
import { printDoc } from "../../lib/print.js";
import { usePrintTemplates, labelChoices, defaultChoice, weightChoices } from "../../lib/printTemplates.js";
import { buildScaleCode, scaleCfg } from "@shared/scale.js";
import { num, round2, money } from "../../lib/format.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// конструктор етикетки — окремим файлом, коли його вперше відкрили
const LabelDesigner = lazy(() => import("../../components/print/LabelDesigner.jsx"));

// target = {product, copies} | null. Ваговий товар (кг, г): поле «Вага» — етикетка з вагою, ціною за кг, сумою
// і штрихкодом, у якому зашито товар і вагу (як на вагах у Сільпо чи АТБ); касир сканує її — у кошику вже вага й сума.
export default function LabelModal({ target, onClose, storeId, shop, scale }) {
  const { toast, isOwnStore } = useApp();
  const [data] = usePrintTemplates(storeId, !!target);
  const [tplId, setTplId] = useState(undefined);
  const [copies, setCopies] = useState("1");
  const [last, setLast] = useState(null);
  const [designer, setDesigner] = useState(null);
  const [weight, setWeight] = useState("");
  const stage = useRef(null), preview = useRef(null), copiesRef = useRef(null), weightRef = useRef(null);
  if (target && target !== last) {
    setLast(target);
    setCopies(String(clamp(Math.round(parseFloat(String(target.copies ?? "").replace(",", ".")) || 1), 1, 999)));
    setWeight(""); setTplId(undefined);
  }
  const product = (target || last)?.product;
  const weighed = !!product?.weighed;
  const choices = weighed ? weightChoices(data) : labelChoices(data);
  const keyOf = (l) => `${l.weighed ? "w" : "l"}${l.id ?? "std"}`;
  const tpl = choices.find((l) => keyOf(l) === tplId) || (weighed ? choices[0] : defaultChoice(data));
  // вага → штрихкод вагової етикетки (формат — налаштування магазину → «Ваги»)
  const cfg = scaleCfg(scale || {});
  const w = num(weight);
  const hasW = weighed && weight.trim() !== "" && w > 0;
  const code = hasW ? buildScaleCode(cfg, product.plu, w, product.unit_key) : null;
  const total = hasW ? round2(w * parseFloat(product.price)) : null;
  let wErr = "";
  if (hasW && !cfg.on) wErr = t("scale.label_off");
  else if (hasW && !product.plu) wErr = t("scale.label_no_plu");
  else if (hasW && !code) wErr = t("scale.label_too_big");
  else if (weighed && weight.trim() !== "" && !(w > 0)) wErr = t("scale.label_bad_weight");
  const item = product ? { ...labelData(product, shop), ...(hasW && code ? { weight: w, total, sku: code } : {}) } : null;
  const focusCopies = () => {
    const el = weighed ? weightRef.current : copiesRef.current;
    el?.focus({ preventScroll: true }); el?.select();
  };

  // шрифт етикетки (Google) завантажився — превью малюється ще раз, уже ним
  useFont(tpl?.font);
  // превью вписуємо в область показу
  useLayoutEffect(() => {
    if (!target || !item || !preview.current || !stage.current) return;
    preview.current.innerHTML = labelHtml(tpl, item);
    const lbl = preview.current.firstElementChild;
    const pxW = lbl.offsetWidth, pxH = lbl.offsetHeight;
    const scale = Math.min((stage.current.clientWidth - 48) / pxW, (stage.current.clientHeight - 48) / pxH, 4);
    preview.current.style.width = pxW * scale + "px";
    preview.current.style.height = pxH * scale + "px";
    lbl.style.transform = `scale(${scale})`;
    lbl.style.transformOrigin = "0 0";
  });
  useEffect(() => { if (target) requestAnimationFrame(focusCopies); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps -- лише коли відкрили для іншого товару

  const print = async () => {
    if (!item) return;
    if (wErr) { toast(wErr, "error"); focusCopies(); return; }
    const n = clamp(parseInt(copies, 10) || 1, 1, 999);
    api.post(`/api/stores/${storeId}/log`, { action: "label.print", params: { name: hasW ? `${product.name} — ${weight.replace(".", ",")} ${product.unit}` : product.name, copies: n } });
    await fontReady(tpl.font);       // текст підганяється під розмір справжнім шрифтом
    const r = await printDoc("label", labelsPageHtml(tpl, item, n), { ...labelPageSize(tpl), dir: tpl.dir, copies: n, title: product.name });
    // надіслали на друк (Enter чи кнопка) — вікно закривається само; помилка — лишаємось, щоб спробувати ще раз
    if (!r.ok) { toast(t("print.failed", { reason: r.error || "" }), "error"); focusCopies(); return; }
    if (r.cancelled) { focusCopies(); return; }              // закрили вибір принтера — нічого не друкували
    if (hasW) { setWeight(""); setCopies("1"); }
    onClose();
  };
  const onKey = (e) => {
    if (e.key !== "Enter" || e.target.closest("button")) return;
    e.preventDefault();
    print();
  };
  const step = (d) => setCopies((v) => String(clamp((parseInt(v, 10) || 1) + d, 1, 999)));
  return (
    <>
      <Modal open={!!target} onClose={onClose} id="label-modal" className="modal--xl" title={t("label.print")} sub={product?.name}
        footer={<button type="button" className="btn btn--primary" onClick={print}><span className="ms">print</span>{t("label.print_btn")}</button>}>
        <style>{LABEL_CSS}</style>
        <div className="label-pm" onKeyDown={onKey}>
          <section className="label-pm__stage" aria-hidden="true" ref={stage}>
            <div className="label-pm__scaler" ref={preview}></div>
          </section>
          <div className="label-pm__settings">
            {weighed && (
              <Setting title={t("scale.label_weight")}>
                <div className={`field${wErr ? " field--invalid" : ""}`}>
                  <label className="price-input price-input--block">
                    <input ref={weightRef} className="price-input__field" id="label-weight" type="text" inputMode="decimal" autoComplete="off"
                      placeholder={product.unit === "г" ? "350" : "1,234"} aria-label={t("scale.label_weight")}
                      value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^\d.,]/g, ""))} />
                    <span className="price-input__suffix">{product.unit}</span>
                  </label>
                  {hasW && !wErr
                    ? <p className="uktzed-name"><span className="ms">check_circle</span><span>{t("scale.label_sum", { price: money(product.price), unit: product.unit })} <b>{money(total)}</b></span></p>
                    : <p className="field__hint">{t("scale.label_hint")}</p>}
                  <p className="field__error">{wErr}</p>
                </div>
              </Setting>
            )}
            <Setting title={t("label.template")} aside={isOwnStore(storeId) && (
              <button type="button" className="btn btn--text" onClick={() => setDesigner({ template: tpl.id ? tpl : null, weighed: !!tpl.weighed, sample: product })}>
                <span className="ms">edit</span>{t("label.edit_template")}</button>
            )}>
              <div className="pick-list" role="radiogroup" aria-label={t("label.template")}>
                {choices.map((l) => (
                  <label key={keyOf(l)} className="pick-row">
                    <input type="radio" name="label-tpl" checked={l === tpl} onChange={() => setTplId(keyOf(l))} />
                    <span className="pick-row__body"><b>{l.name}</b><i>{l.weighed ? `${t("print.weight_kind")} · ` : ""}{t("print.size", { w: l.w, h: l.h })}</i></span>
                    <span className="ms pick-row__check" aria-hidden="true">check_circle</span>
                  </label>
                ))}
              </div>
            </Setting>
            <Setting title={t("label.copies")}>
              <div className="qty-stepper qty-stepper--block">
                <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} onClick={() => step(-1)}><span className="ms">remove</span></button>
                <input ref={copiesRef} className="qty-stepper__input" id="label-copies" aria-label={t("label.copies")} type="number" min="1" max="999" step="1" inputMode="numeric"
                  value={copies} onChange={(e) => setCopies(e.target.value)} onBlur={() => setCopies((v) => String(clamp(parseInt(v, 10) || 1, 1, 999)))} />
                <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")} onClick={() => step(1)}><span className="ms">add</span></button>
              </div>
            </Setting>
          </div>
        </div>
      </Modal>
      <Once when={!!designer}><LabelDesigner target={designer} storeId={storeId} shop={shop} onClose={() => setDesigner(null)} onSaved={(id) => setTplId(`${designer?.weighed ? "w" : "l"}${id}`)} /></Once>
    </>
  );
}
