// Нова пошта у вікні замовлення: куди (місто й відділення), ТТН (створити, друк, стан, видалити), форма накладної.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { money } from "../../lib/format.js";
import { useApp } from "../../app/state.jsx";
import { Segmented, TextField } from "../../ui/index.js";
import { NpPlace } from "../../components/NpPick.jsx";
import { BrandMark } from "../../components/BrandMark.jsx";

const STAGE_TONE = { created: "chip", moving: "chip chip--amber", arrived: "chip chip--blue", received: "chip chip--green", refused: "chip chip--red", deleted: "chip", unknown: "chip" };
export const NpStage = ({ stage, text }) => (stage ? <span className={STAGE_TONE[stage] || "chip"} title={text}>{t("np.stage." + stage)}</span> : null);

export function NpSection({ np, order, storeId, mode, form, setForm, onChanged }) {
  const { toast, confirm, closeConfirm, withBusy } = useApp();
  const [editPoint, setEditPoint] = useState(false);
  const [point, setPoint] = useState(null);
  const formRef = useRef(null);
  // форма посилки відкрилась — до неї й курсор у «Вага»
  useEffect(() => {
    if (mode !== "ttn" || !formRef.current) return;
    formRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    formRef.current.querySelector("input")?.focus({ preventScroll: true });
  }, [mode]);
  if (!np?.enabled) return null;
  const base = `/api/stores/${storeId}/orders/${order.id}/np`;
  const why = np.defaults?.why || {};                    // звідки EBox узяв платника й накладений платіж (із замовлення)
  const savePoint = async (p) => {
    setPoint(p);
    if (!p.wh_ref) return;
    const r = await withBusy(() => api.post(`${base}/point`, p));
    if (!r.ok) { toast(r.error, "error"); return; }
    setEditPoint(false); setPoint(null); onChanged();
  };
  const track = async () => { const r = await withBusy(() => api.post(`${base}/track`)); if (!r.ok) toast(r.error, "error"); onChanged(); };
  const remove = () => confirm({
    title: t("np.ttn_delete_title", { ttn: np.ttn.number }), text: t("np.ttn_delete_text"), okLabel: t("np.ttn_delete"),
    onOk: async () => {
      const r = await api.post(`${base}/ttn-delete`);
      closeConfirm();
      toast(r.error || r.message, r.ok ? "success" : "error");
      onChanged();
    },
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const copy = async () => { try { await navigator.clipboard.writeText(np.ttn.number); toast(t("np.copied"), "success"); } catch { /* немає доступу */ } };

  if (np.ttn) {
    return (
      <section className="np-box">
        <header className="np-box__head">
          <BrandMark kind="novaposhta" sm />
          <div className="np-box__ttn"><span className="fg-muted text-xs">{t("np.ttn")}</span>
            <b className="nums">{np.ttn.number}<button type="button" className="icon-btn icon-btn--sm" title={t("np.copy")} aria-label={t("np.copy")} onClick={copy}><span className="ms">content_copy</span></button></b></div>
          <NpStage stage={np.ttn.stage} text={np.ttn.status} />
        </header>
        <dl className="np-box__meta">
          <div><dt>{t("np.status")}</dt><dd>{np.ttn.status || "—"}</dd></div>
          {np.ttn.eta && <div><dt>{t("np.eta")}</dt><dd className="nums">{np.ttn.eta}</dd></div>}
          {np.ttn.cost !== null && <div><dt>{t("np.cost")}</dt><dd>{money(np.ttn.cost)}</dd></div>}
          {np.ttn.cod !== null && <div><dt>{t("np.cod_sum")}</dt><dd>{money(np.ttn.cod)}</dd></div>}
          {np.point && <div className="np-box__wide"><dt>{t("np.to")}</dt><dd>{[np.point.city, np.point.wh].filter(Boolean).join(", ")}</dd></div>}
        </dl>
        <div className="np-box__btns">
          <a className="btn btn--sm" href={`${base}/ttn.pdf?form=label`} target="_blank" rel="noopener"><span className="ms">print</span>{t("np.print_label")}</a>
          <a className="btn btn--sm" href={`${base}/ttn.pdf?form=a4`} target="_blank" rel="noopener"><span className="ms">description</span>{t("np.print_a4")}</a>
          <button type="button" className="btn btn--sm" onClick={track}><span className="ms">refresh</span>{t("np.track")}</button>
          {np.ttn.can_delete && <button type="button" className="btn btn--sm btn--text np-box__del" onClick={remove}><span className="ms">delete</span>{t("np.ttn_delete")}</button>}
        </div>
      </section>
    );
  }
  if (np.tracked) {
    return (
      <section className="np-box">
        <header className="np-box__head">
          <BrandMark kind="novaposhta" sm />
          <div className="np-box__ttn"><span className="fg-muted text-xs">{t("np.ttn")}</span><b className="nums">{order.delivery.ttn}</b></div>
          <NpStage stage={np.tracked.stage} text={np.tracked.status} />
        </header>
        <p className="text-sm fg-soft">{np.tracked.status || t("np.not_tracked_yet")}{np.tracked.eta && ` · ${t("np.eta")}: ${np.tracked.eta}`}</p>
        <div className="np-box__btns"><button type="button" className="btn btn--sm" onClick={track}><span className="ms">refresh</span>{t("np.track")}</button></div>
      </section>
    );
  }
  if (!np.can_create) return null;
  const cur = point || np.point;
  return (
    <section className={`np-box${mode === "ttn" ? " np-box--form" : ""}`}>
      <header className="np-box__head">
        <BrandMark kind="novaposhta" sm />
        <div className="np-box__ttn"><b>{t(mode !== "ttn" ? "np.no_ttn" : order.status === "new" ? "np.accept_title" : "np.new_ttn")}</b>
          <span className="fg-muted text-sm">{cur?.wh ? `${cur.city}, ${cur.wh}` : t("np.point_unknown")}</span></div>
        {!editPoint && <button type="button" className="btn btn--sm" onClick={() => setEditPoint(true)}><span className="ms">edit_location_alt</span>{t("np.point_change")}</button>}
      </header>
      {np.error && <div className="alert"><span className="ms">error</span><div>{t("np.auto_failed", { error: np.error })}</div></div>}
      {!np.sender_ready && <div className="note"><span className="ms">info</span><div>{t(np.is_owner ? "np.sender_missing_owner" : "np.sender_missing")}</div></div>}
      {editPoint && <NpPlace storeId={storeId} value={point || np.point || {}} onChange={savePoint} labels={{ city: t("np.city_to"), wh: t("np.wh_to") }} />}
      {mode === "ttn" && (
        <div className="np-form" ref={formRef}>
          {order.status === "new" && <div className="note" data-accept-note><span className="ms">package_2</span><div>{t("np.accept_note")}</div></div>}
          <div className="row np-dims">
            <TextField label={t("np.weight")} value={form.weight} onChange={set("weight")} inputMode="decimal" />
            <TextField label={t("np.length")} value={form.length} onChange={set("length")} inputMode="numeric" />
            <TextField label={t("np.width")} value={form.width} onChange={set("width")} inputMode="numeric" />
            <TextField label={t("np.height")} value={form.height} onChange={set("height")} inputMode="numeric" />
          </div>
          <TextField label={t("np.desc")} value={form.description} onChange={set("description")} maxLength={100} />
          <p className="field__hint">{t("np.dims_hint")}</p>
          {/* хто платить за доставку й накладений платіж — уже з замовлення; змінити можна, якщо домовились інакше */}
          <div className="field"><span className="field__label">{t("np.payer")}</span>
            <Segmented name="np-ord-payer" value={form.payer} onChange={set("payer")} ariaLabel={t("np.payer")}
              options={[{ value: "Recipient", icon: "person", label: t("np.payer_recipient") }, { value: "Sender", icon: "storefront", label: t("np.payer_sender") }]} />
            <p className="field__hint">{why.delivery_paid ? t("np.why_sender", { sum: money(why.delivery_cost) }) : t("np.why_recipient")}</p>
          </div>
          <div className="row">
            <TextField label={t("np.cod_money_sum")} value={form.cod} onChange={set("cod")} inputMode="decimal"
              hint={t("np.why_" + why.pay, { name: why.payment_name || "—" })} />
            <TextField label={t("np.declared")} value={form.cost} onChange={set("cost")} inputMode="decimal" hint={t("np.declared_hint")} />
          </div>
          <p className="field__hint">{t("np.create_hint", { total: money(order.total) })}</p>
        </div>
      )}
    </section>
  );
}
// Форма накладної з умов за замовчуванням
export const ttnForm = (np) => Object.fromEntries(Object.entries(np.defaults || {}).filter(([k]) => k !== "why").map(([k, v]) => [k, typeof v === "number" ? String(v) : v]));
