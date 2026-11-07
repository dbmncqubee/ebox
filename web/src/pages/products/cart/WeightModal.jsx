import { useEffect, useRef, useState } from "react";
import { t } from "../../../lib/i18n.js";
import { money, num, round2, qty as fmtQty } from "../../../lib/format.js";
import { Modal } from "../../../ui/index.js";

// Вікно «Вага»: ваговий товар у кошик без етикетки — касир зважує й вписує вагу (Enter — у кошик)
export function WeightModal({ target, onClose, onDone }) {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const input = useRef(null);
  const p = target?.p;
  useEffect(() => {
    if (!target) return;
    setV(target.qty ? String(target.qty).replace(".", ",") : ""); setErr("");
    setTimeout(() => { input.current?.focus(); input.current?.select(); }, 30);
  }, [target]);
  const w = num(v);
  const ok = w > 0;
  const submit = (e) => {
    e?.preventDefault();
    if (!ok) { setErr(t("scale.label_bad_weight")); input.current?.focus(); return; }
    const qty = Math.round(w * 1000) / 1000;
    if (qty > p.stock) { setErr(t("weigh.too_much", { stock: fmtQty(p.stock), unit: p.unitLabel })); return; }
    onDone(qty);
  };
  return (
    <Modal open={!!target} onClose={onClose} id="weight-modal" className="modal--sm" title={t("weigh.title")} sub={p?.name}
      as="form" panelProps={{ onSubmit: submit, noValidate: true }}
      footer={<button type="submit" className="btn btn--primary btn--block"><span className="ms">add_shopping_cart</span>{t("weigh.add")}</button>}>
      {p && (
        <div className="modal__body weigh">
          <div className={`field${err ? " field--invalid" : ""}`}>
            <label className="price-input price-input--block weigh__input">
              <input ref={input} className="price-input__field" id="weigh-input" type="text" inputMode="decimal" autoComplete="off"
                placeholder={p.unitLabel === "г" ? "350" : "0,000"} aria-label={t("weigh.title")}
                value={v} onChange={(e) => { setV(e.target.value.replace(/[^\d.,]/g, "")); setErr(""); }} />
              <span className="price-input__suffix">{p.unitLabel}</span>
            </label>
            <p className="field__error">{err}</p>
          </div>
          <dl className="weigh__sum">
            <div><dt>{t("weigh.price", { unit: p.unitLabel })}</dt><dd>{money(p.price)}</dd></div>
            <div><dt>{t("weigh.sum")}</dt><dd><b>{money(ok ? round2(w * p.price) : 0)}</b></dd></div>
          </dl>
        </div>
      )}
    </Modal>
  );
}
