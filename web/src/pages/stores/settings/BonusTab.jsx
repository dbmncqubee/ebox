// Налаштування магазину → «Бонуси»: бонусна програма — одна на всю мережу. Форма спільна з вікном для учасника з правом «Бонуси»,
// якому налаштування магазину недоступні (сторінка «Клієнти»).
import { useEffect, useState } from "react";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { money } from "../../../lib/format.js";
import { useApp } from "../../../app/state.jsx";
import { PrefGroup, PrefSwitch, Segmented, TextField } from "../../../ui/index.js";

const MONEY = { type: "number", min: "0", step: "0.01", inputMode: "decimal" };
const EXAMPLE_SUM = 1000;

// скільки бонусів дасть чек на EXAMPLE_SUM: так само, як рахує сервер (lib/bonus.js), для товарів без власного правила
function exampleBonus(f) {
  const n = (v) => parseFloat(String(v ?? "").replace(",", ".")) || 0;
  if (n(f.min_total) > 0 && EXAMPLE_SUM < n(f.min_total)) return 0;
  const earned = f.mode === "percent" ? (EXAMPLE_SUM * n(f.value)) / 100 : n(f.value);
  return n(f.max) > 0 ? Math.min(earned, n(f.max)) : earned;
}

export function BonusTab({ storeId, saveRef, onSaved, initial }) {
  const { toast, withBusy } = useApp();
  const base = `/api/stores/${storeId}/bonus`;
  const [f, setF] = useState(initial || null);
  useEffect(() => { if (!initial) api.get(base).then((d) => { if (d.ok) setF(d.bonus); else toast(d.error, "error"); }); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  saveRef.current = async () => {
    if (!f) return false;
    const d = await withBusy(() => api.post(base, f));
    if (!d.ok) { toast(d.error, "error"); return false; }
    toast(t("bonus.saved"), "success");
    setF(d.bonus);
    onSaved?.(d.bonus);
    return true;
  };
  if (!f) return null;
  return (
    <>
      <PrefGroup sub="on" hint={t("bonus.network_hint")}>
        <PrefSwitch icon="loyalty" title={t("bonus.enabled")} sub={t("bonus.enabled_hint")} checked={f.enabled} onChange={set("enabled")} data-bonus-enabled />
      </PrefGroup>
      {f.enabled && (
        <PrefGroup sub="rule" title={t("bonus.rule")} boxed={false}>
          <Segmented name="bonus-mode" value={f.mode} onChange={set("mode")} ariaLabel={t("bonus.mode")}
            options={[{ value: "percent", icon: "percent", label: t("bonus.mode_percent") }, { value: "fixed", icon: "payments", label: t("bonus.mode_fixed") }]} />
          <TextField label={t("bonus.value")} id="bonus-value" {...MONEY} value={f.value} onChange={set("value")}
            hint={t(f.mode === "percent" ? "bonus.value_percent" : "bonus.value_fixed")} />
          <div className="row">
            <TextField label={t("bonus.min_total")} id="bonus-min" {...MONEY} value={f.min_total} onChange={set("min_total")} hint={t("bonus.zero_no_limit")} />
            <TextField label={t("bonus.max")} id="bonus-max" {...MONEY} value={f.max} onChange={set("max")} hint={t("bonus.zero_no_limit")} />
          </div>
          <p className="note"><span className="ms">calculate</span><span>{t("bonus.example", { sum: money(EXAMPLE_SUM), bonus: money(exampleBonus(f)) })}</span></p>
        </PrefGroup>
      )}
    </>
  );
}
