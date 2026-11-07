// Тарифи — однаково на лендінгу, у «Підписці» й у Налаштуваннях: вибір періоду оплати та картка тарифу.
import { useCallback, useState } from "react";
import { BUSINESS, businessStores, priceTable } from "@shared/data.js";
import { t } from "../lib/i18n.js";
import { Segmented } from "../ui/index.js";

// Період оплати: чим довше — тим дешевше (periods: {місяців: знижка %})
export const PeriodPick = ({ periods, value, onChange, ariaLabel }) => (
  <Segmented name="bill_months" className="bill-period" ariaLabel={ariaLabel} value={value} onChange={onChange}
    options={Object.entries(periods).map(([m, d]) => ({ value: m, label: <>{t("bill.months_" + m)}{d ? <> <span className="bill-period__off">−{d}%</span></> : null}</> }))} />
);

// Кількість магазинів для «Бізнесу» (від BUSINESS.min до BUSINESS.max)
export const useBusinessStores = (initial) => {
  const [n, setN] = useState(businessStores(initial || BUSINESS.min));
  return [n, useCallback((v) => setN(businessStores(v)), [])];
};
function StoresStepper({ value, onChange }) {
  return (
    <div className="bill-stores">
      <span>{t("bill.stores_n")}</span>
      <div className="qty-stepper">
        <button type="button" className="qty-stepper__btn" title="−1" aria-label="−1" disabled={value <= BUSINESS.min} onClick={() => onChange(value - 1)}><span className="ms">remove</span></button>
        <input className="qty-stepper__input" type="number" inputMode="numeric" min={BUSINESS.min} max={BUSINESS.max} aria-label={t("bill.stores_n")}
          value={value} onChange={(e) => onChange(Number(e.target.value) || BUSINESS.min)} />
        <button type="button" className="qty-stepper__btn" title="+1" aria-label="+1" disabled={value >= BUSINESS.max} onClick={() => onChange(value + 1)}><span className="ms">add</span></button>
      </div>
    </div>
  );
}

// Ціни тарифу за періоди (для «Бізнесу» — за обрану кількість магазинів)
export const planPrices = (p, stores) => (p.custom ? priceTable(p, stores) : p.prices || {});

// Картка тарифу: ціна за обраний період і економія; badge — мітка вгорі праворуч, children — кнопки внизу.
// «Бізнес» — зі степером кількості магазинів (stores / onStores)
export function PlanCard({ p, months, popular = p.popular, badge, stores, onStores, children }) {
  const prices = planPrices(p, stores);
  const pr = prices[months];
  const base = prices["1"] ? prices["1"].total * Number(months) : 0;
  return (
    <article className={`bill-plan${popular ? " is-popular" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="tile"><span className="ms">{p.icon}</span></span>
        {badge}
      </div>
      <div><h3 className="bill-plan__name">{p.name}</h3><p className="bill-plan__desc">{p.desc}</p></div>
      {pr ? (
        <div>
          <p className="bill-plan__price"><b>{pr.per_month}</b> ₴<span>/{t("bill.month")}</span></p>
          <p className="bill-plan__desc">{months !== "1" ? <>{t("bill.total")} <b>{pr.total}</b> ₴ · {t("bill.saving")} <b>{base - pr.total}</b> ₴</> : t("bill.monthly")}</p>
        </div>
      ) : <p className="bill-plan__price">{t("bill.custom")}</p>}
      {p.custom && onStores && <StoresStepper value={stores} onChange={onStores} />}
      <ul className="land-checks">
        {p.features.map((f) => <li key={f}><span className="ms">check</span><span>{f}</span></li>)}
        {(p.without || []).map((f) => <li key={f} className="is-off"><span className="ms">close</span><span>{f}</span></li>)}
      </ul>
      {children}
    </article>
  );
}
