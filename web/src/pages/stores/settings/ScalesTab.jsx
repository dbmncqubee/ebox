// Налаштування магазину → «Ваги»: розпізнавання етикеток з вагою (префікс — як у вагах; у штрихкоді лише вага).
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { SelectField, Setting, Switch } from "../../../ui/index.js";
import { PREFIX_RE, SCALE_PREFIXES, MAX_PLU, scaleCfg, sampleCode } from "@shared/scale.js";

// ---------- Ваги: розпізнавання етикеток з вагою (префікс — як у вагах; у штрихкоді лише вага) ----------
export function ScalesTab({ storeId, saveRef, onSaved }) {
  const { toast, withBusy } = useApp();
  const base = `/api/stores/${storeId}`;
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [prefixErr, setPrefixErr] = useState("");
  const load = useCallback(() => api.get(`${base}/scales`).then((x) => { if (x.ok) { setD(x); setCfg({ on: x.cfg.on, prefix: x.cfg.prefix }); } }), [base]);
  useEffect(() => { load(); }, [load]);
  const set = (k) => (v) => { setCfg((c) => ({ ...c, [k]: v })); if (k === "prefix") setPrefixErr(""); };
  const prefixOk = cfg && PREFIX_RE.test(cfg.prefix);

  saveRef.current = async () => {
    if (!cfg) return;
    if (!prefixOk) { setPrefixErr(t("scale.err_prefix")); return; }
    const r = await withBusy(() => api.post(`${base}/scales`, cfg));
    if (r.ok) { toast(r.message, "success"); load(); onSaved?.(); }
    else if (r.errors?.prefix) setPrefixErr(r.errors.prefix[0]);
    else toast(r.error, "error");
  };
  if (!d || !cfg) return null;
  const ro = !d.can_edit;
  // схема етикетки: префікс · код товару (решта цифр) · вага 5 цифр · контрольна
  const c = scaleCfg(prefixOk ? cfg : { prefix: d.cfg.prefix });
  const sample = sampleCode(c);   // приклад: код 12, 1,234 кг
  const p = c.prefix.length;
  const parts = [
    [sample.slice(0, p), "scale.part_prefix", "tone-gray"],
    [sample.slice(p, p + c.plu_len), "scale.part_plu", "tone-green"],
    [sample.slice(p + c.plu_len, 12), "scale.part_weight", "tone-amber"],
    [sample[12], "scale.part_check", "tone-gray"],
  ];
  const tooLong = (d.plus || []).filter((n) => n > MAX_PLU(c.plu_len)).length;
  return (
    <div className="stack">
      <Setting title={t("scale.title")} data-sub="on" disabled={ro}>
        <Switch checked={cfg.on} onChange={set("on")}>{t("scale.on")}</Switch>
        <p className="field__hint">{t("scale.intro")}</p>
      </Setting>
      {cfg.on && (<>
        <Setting title={t("scale.format")} data-sub="format" disabled={ro}>
          <div className="w-32">
            <SelectField label={t("scale.prefix")} value={cfg.prefix} onChange={set("prefix")} error={prefixErr}
              options={SCALE_PREFIXES.map((v) => ({ value: v, label: v }))} />
          </div>
          <p className="field__hint">{t("scale.prefix_hint", { len: c.plu_len, max: MAX_PLU(c.plu_len) })}</p>
          <div className="wb-parts" aria-hidden="true">
            {parts.map(([digits, label, tone]) => <div key={label} className={`wb-part ${tone}`}><b>{digits}</b><span>{t(label)}</span></div>)}
          </div>
          <p className="field__hint">{t("scale.weight_only")}</p>
          {tooLong > 0 && <p className="field__error">{t("scale.too_long", { n: tooLong, len: c.plu_len })}</p>}
        </Setting>
      </>)}
    </div>
  );
}
