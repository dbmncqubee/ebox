// Налаштування магазину → «Податки»: платник ПДВ і ставка; роздрібний акцизний податок у чеку, години продажу алкоголю.
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { Setting, SelectField, Switch, TextField } from "../../../ui/index.js";
import { VAT_RATES, VAT_CODES } from "@shared/vat.js";

// ---------- Податки: ПДВ, роздрібний акцизний податок у чеку, години продажу алкоголю ----------
export function ExciseTab({ storeId, saveRef, onSaved }) {
  const { toast, withBusy } = useApp();
  const base = `/api/stores/${storeId}/excise`;
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [errors, setErrors] = useState({});
  const load = useCallback(() => api.get(base).then((x) => { if (x.ok) { setD(x); setCfg(x.cfg); } }), [base]);
  useEffect(() => { load(); }, [load]);
  const set = (k) => (v) => { setCfg((c) => ({ ...c, [k]: v })); setErrors({}); };
  saveRef.current = async () => {
    if (!cfg) return;
    const r = await withBusy(() => api.post(base, cfg));
    if (r.ok) { toast(r.message, "success"); load(); onSaved?.(); }
    else if (r.errors) setErrors(r.errors); else toast(r.error, "error");
  };
  if (!d || !cfg) return null;
  const ro = !d.can_edit;
  return (
    <div className="stack">
      <Setting title={t("vat.title")} data-sub="vat" disabled={ro}>
        <Switch checked={cfg.vat_payer} onChange={set("vat_payer")}>{t("vat.on")}</Switch>
        {cfg.vat_payer && (
          <SelectField label={t("vat.rate")} value={cfg.vat_rate} onChange={set("vat_rate")}
            options={VAT_CODES.map((c) => ({ value: c, label: `${VAT_RATES[c].letter} — ${VAT_RATES[c].name}` }))} />
        )}
        <p className="field__hint">{t(cfg.vat_payer ? "vat.hint_on" : "vat.hint_off")}</p>
        {/* у реєстрації ПРРО є ІПН — це платник ПДВ: підказуємо увімкнути */}
        {d.ipn && !cfg.vat_payer && <p className="note note--amber note--sm"><span className="ms">info</span><span>{t("vat.ipn_note", { ipn: d.ipn })}</span></p>}
      </Setting>
      <Setting title={t("excise.tax_title")} data-sub="tax" disabled={ro}>
        <Switch checked={cfg.retail_excise} onChange={set("retail_excise")}>{t("excise.tax_on")}</Switch>
        <p className="field__hint">{t("excise.tax_hint")}</p>
      </Setting>
      <Setting title={t("excise.hours_title")} data-sub="hours" disabled={ro}>
        <Switch checked={cfg.alc_limit} onChange={set("alc_limit")}>{t("excise.hours_on")}</Switch>
        {cfg.alc_limit && (
          <div className="row">
            <TextField label={t("excise.hours_from")} id="alc-from" type="time" step="60" value={cfg.alc_from} onChange={set("alc_from")} error={errors.alc_from?.[0]} />
            <TextField label={t("excise.hours_to")} id="alc-to" type="time" step="60" value={cfg.alc_to} onChange={set("alc_to")} error={errors.alc_to?.[0]} />
          </div>
        )}
        <p className="field__hint">{t("excise.hours_hint")}</p>
      </Setting>
    </div>
  );
}
