// Налаштування магазину → «Продажі онлайн»: усі підключення в одній вкладці — майданчики (Prom, Rozetka) і доставка (Нова пошта).
// Майданчик: дані входу, куди йдуть замовлення, що оновлювати на майданчику, зіставлення товарів. Нова пошта — вигляд «np» (NpTab).
// Підключення — на всю мережу (каталог товарів один).
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../lib/api.js";
import { t } from "../../../../lib/i18n.js";
import { useApp } from "../../../../app/state.jsx";
import { PasswordField, Segmented, SelectField, Setting, Switch, TextField } from "../../../../ui/index.js";
import { NpTab } from "./NovaPoshta.jsx";
import { ProductsModal } from "./ChannelExport.jsx";
import { BrandMark } from "../../../../components/BrandMark.jsx";

const EMPTY = { name: "", token: "", username: "", password: "", route_mode: "fixed", store_id: "", store_ids: [], manage: true, bonus: false, price_kind: "market", enabled: true };
// значок майданчика: логотип з web/public/brands, якщо його поклали, інакше літера
export function ChannelsTab({ storeId, initialView = null }) {
  const { toast, confirm, closeConfirm, withBusy, openModal } = useApp();
  const base = `/api/stores/${storeId}/channels`;
  const [d, setD] = useState(null);
  const [npd, setNpd] = useState(null);
  const [view, setView] = useState(initialView);    // null — усі підключення; "np" — Нова пошта
  const [edit, setEdit] = useState(null);           // форма майданчика: {…EMPTY, kind, id?}
  const [errors, setErrors] = useState({});
  const [offers, setOffers] = useState(null);       // підключення, чиї товари відкрито
  const [busyId, setBusyId] = useState(null);
  const load = useCallback(async () => {
    const [x, n] = await Promise.all([api.get(base), api.get(`/api/stores/${storeId}/np`)]);
    if (x.ok) setD(x); else toast(x.error, "error");
    if (n.ok) setNpd(n);
  }, [base, storeId]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  // поки йде перше завантаження — оновлюємо стан
  useEffect(() => {
    if (!d?.accounts.some((a) => a.syncing)) return undefined;
    const id = setTimeout(load, 3000);
    return () => clearTimeout(id);
  }, [d, load]);

  const set = (k) => (v) => { setEdit((f) => ({ ...f, [k]: v })); setErrors({}); };
  const open = (a, kind) => {
    setErrors({});
    setEdit(a ? { ...EMPTY, ...a, token: "", username: "", password: "", store_id: String(a.store_id || storeId), store_ids: a.store_ids.map(String) }
      : { ...EMPTY, kind, store_id: String(storeId), store_ids: d.stores.map((s) => String(s.id)) });
  };
  const save = async () => {
    const r = await withBusy(() => api.post(base, { ...edit, store_ids: edit.store_ids.map(Number) }));
    if (r.ok) { toast(r.message, "success"); setEdit(null); load(); }
    else if (r.errors) setErrors(r.errors); else toast(r.error, "error");
  };
  const sync = async (a, products) => {
    setBusyId(a.id);
    const r = await api.post(`${base}/${a.id}/sync`, { products });
    setBusyId(null);
    toast(r.error || r.message, r.ok ? "success" : "error");
    load();
  };
  const remove = (a) => confirm({
    title: t("ch.delete_title", { name: a.title }), text: t("ch.delete_text"), okLabel: t("ch.delete"), icon: "link_off",
    onOk: async () => {
      const r = await api.del(`${base}/${a.id}`);
      closeConfirm();
      toast(r.error || r.message, r.ok ? "success" : "error");
      if (r.ok) { setEdit(null); load(); }
    },
  });
  if (!d) return null;
  if (view === "np") {
    return (
      <div className="stack">
        <button type="button" className="btn btn--text ch-back" onClick={() => { setView(null); load(); }}><span className="ms">arrow_back</span>{t("ch.back")}</button>
        <NpTab storeId={storeId} />
      </div>
    );
  }
  const toggleStore = (id, on) => set("store_ids")(on ? [...edit.store_ids, id] : edit.store_ids.filter((x) => x !== id));
  const move = (i, dir) => {
    const l = [...edit.store_ids];
    [l[i], l[i + dir]] = [l[i + dir], l[i]];
    set("store_ids")(l);
  };
  const storeName = (id) => d.stores.find((s) => String(s.id) === String(id))?.name || "—";

  if (edit) {
    const isNew = !edit.id, kind = edit.kind;
    return (
      <div className="stack">
        <button type="button" className="btn btn--text ch-back" onClick={() => setEdit(null)}><span className="ms">arrow_back</span>{t("ch.back")}</button>
        <header className="ch-card__head">
          <BrandMark kind={kind} />
          <div className="ch-card__title"><b>{t(`ch.${kind}_title`)}</b><span className="fg-muted text-sm">{t(`ch.${kind}_about`)}</span></div>
        </header>
        <div className="note"><span className="ms">key</span>
          <div><b>{t(`ch.${kind}_how_title`)}</b><p className="mt-1">{t(`ch.${kind}_how`)}</p></div></div>
        <Setting title={t("ch.connection")}>
          {kind === "rozetka" ? (
            <>
              <TextField label={t("ch.rz_login")} value={edit.username} onChange={set("username")} autoComplete="off" error={errors.username?.[0]}
                placeholder={isNew ? "" : t("ch.token_keep")} data-autofocus />
              <PasswordField label={t("ch.rz_password")} value={edit.password} onChange={set("password")} autoComplete="new-password" error={errors.password?.[0]}
                placeholder={isNew ? "" : t("ch.token_keep")} />
            </>
          ) : (
            <PasswordField label={t(isNew ? "ch.token" : "ch.token_new")} value={edit.token} onChange={set("token")} autoComplete="off"
              error={errors.token?.[0]} placeholder={isNew ? "" : t("ch.token_keep")} data-autofocus />
          )}
          <TextField label={t("ch.name")} value={edit.name} onChange={set("name")} maxLength={120} placeholder={t(`ch.${kind}_name_ph`)} error={errors.name?.[0]} />
          {!isNew && <Switch checked={edit.enabled} onChange={set("enabled")}>{t("ch.enabled")}</Switch>}
        </Setting>
        <Setting title={t("ch.route")}>
          {d.is_chain && (
            <Segmented name="ch-route" value={edit.route_mode} onChange={set("route_mode")} ariaLabel={t("ch.route")}
              options={[{ value: "fixed", icon: "store", label: t("ch.route_fixed") }, { value: "stock", icon: "inventory", label: t("ch.route_stock") }]} />
          )}
          {edit.route_mode === "fixed" ? (
            <>
              <SelectField label={t("ch.route_store")} value={edit.store_id} onChange={set("store_id")}
                options={d.stores.map((s) => ({ value: String(s.id), label: s.name, icon: "storefront" }))} />
              <p className="field__hint">{t(d.is_chain ? "ch.route_fixed_hint" : "ch.route_single_hint", { name: t(`ch.${kind}_title`) })}</p>
            </>
          ) : (
            <>
              <p className="field__hint">{t("ch.route_stock_hint", { name: t(`ch.${kind}_title`) })}</p>
              <ul className="ch-stores">
                {edit.store_ids.map((id, i) => (
                  <li key={id}>
                    <label className="check"><input type="checkbox" checked onChange={() => toggleStore(id, false)} /><span><b>{i + 1}.</b> {storeName(id)}</span></label>
                    <span className="ch-stores__btns">
                      <button type="button" className="icon-btn icon-btn--sm" disabled={i === 0} aria-label={t("ch.up")} title={t("ch.up")} onClick={() => move(i, -1)}><span className="ms">arrow_upward</span></button>
                      <button type="button" className="icon-btn icon-btn--sm" disabled={i === edit.store_ids.length - 1} aria-label={t("ch.down")} title={t("ch.down")} onClick={() => move(i, 1)}><span className="ms">arrow_downward</span></button>
                    </span>
                  </li>
                ))}
                {d.stores.filter((s) => !edit.store_ids.includes(String(s.id))).map((s) => (
                  <li key={s.id} className="is-off"><label className="check"><input type="checkbox" checked={false} onChange={() => toggleStore(String(s.id), true)} /><span>{s.name}</span></label></li>
                ))}
              </ul>
              {errors.store_ids && <p className="field__error">{errors.store_ids[0]}</p>}
            </>
          )}
        </Setting>
        {/* один перемикач: ціна, залишок, а товарам, які створив EBox, — ще назва, опис, фото й категорія */}
        <Setting title={t("ch.push_title")}>
          <Switch checked={edit.manage} onChange={set("manage")} data-manage>{t("ch.manage", { name: t(`ch.${kind}_title`) })}</Switch>
          <p className="field__hint">{t(`ch.${kind}_manage_hint`)}</p>
        </Setting>
        {/* яку ціну вивантажувати на майданчик: додаткову (немає — основну) чи основну */}
        <Setting title={t("price.channel")} data-ch-price>
          <Segmented name={`ch-price-${kind}`} value={edit.price_kind || "market"} onChange={set("price_kind")}
            options={[{ value: "market", label: t("price.kind_market") }, { value: "main", label: t("price.kind_main") }]} />
          <p className="field__hint">{t("price.channel_hint")}</p>
        </Setting>
        {/* покупці виконаних замовлень — у клієнти з бонусами; можна, лише коли бонусна програма мережі ввімкнена */}
        <Setting title={t("ch.bonus_title")} data-ch-bonus>
          {d.bonus_on ? (
            <>
              <Switch checked={!!edit.bonus} onChange={set("bonus")}>{t("ch.bonus_label", { name: t(`ch.${kind}_title`) })}</Switch>
              <p className="field__hint">{t("ch.bonus_hint")}</p>
            </>
          ) : <p className="note note--sm"><span className="ms">redeem</span><span>{t("ch.bonus_off", { name: t(`ch.${kind}_title`) })}</span></p>}
        </Setting>
        <div className="ch-actions">
          {!isNew && <button type="button" className="btn btn--danger" onClick={() => remove(edit)}><span className="ms">link_off</span>{t("ch.delete")}</button>}
          <button type="button" className="btn" onClick={() => setEdit(null)}>{t("btn.cancel")}</button>
          <button type="button" className="btn btn--primary" onClick={save}><span className="ms">{isNew ? "add_link" : "save"}</span>{t(isNew ? "ch.connect" : "btn.save")}</button>
        </div>
      </div>
    );
  }

  const byKind = Object.fromEntries(d.accounts.map((a) => [a.kind, a]));
  const npReady = npd?.stores?.filter((s) => s.ready).length || 0;
  return (
    <div className="stack">
      <p className="set-section__hint">{t(d.is_chain ? "ch.intro_chain" : "ch.intro", { network: d.network })}</p>
      {d.plan_ok === false && (
        <div className="note note--action"><span className="ms">workspace_premium</span><div>{t("bill.limit_feature_online")}</div>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => openModal("sub")}>{t("bill.plans")}</button></div>
      )}
      {!d.accounts.length && !npd?.connected && (
        <ul className="ch-list ch-list--intro">
          {["ch.f_orders", "ch.f_route", "ch.f_reserve", "ch.f_stock", "ch.f_export", "ch.f_ttn_np", "ch.f_states"].map((k) => <li key={k}><span className="ms">check</span>{t(k)}</li>)}
        </ul>
      )}
      <h3 className="section-title">{t("ch.markets")}</h3>
      {d.kinds.map((kind) => {
        const a = byKind[kind];
        if (!a) {
          return (
            <section key={kind} className="ch-card ch-card--new ch-card--row">
              <BrandMark kind={kind} />
              <div className="ch-card__title"><b>{t(`ch.${kind}_title`)}</b><span className="fg-muted text-sm">{t(`ch.${kind}_about`)}</span></div>
              <button type="button" className="btn btn--primary" data-connect={kind} onClick={() => open(null, kind)}><span className="ms">add_link</span>{t("ch.connect")}</button>
            </section>
          );
        }
        return (
          <section key={kind} className="ch-card" data-account={kind}>
            <header className="ch-card__head">
              <BrandMark kind={kind} />
              <div className="ch-card__title">
                <b>{a.title}</b>
                <span className="fg-muted text-sm">{a.route_mode === "stock" ? t("ch.route_stock_short", { n: a.store_ids.length }) : t("ch.route_fixed_short", { store: storeName(a.store_id) })}</span>
              </div>
              {!a.enabled ? <span className="chip">{t("ch.st_off")}</span>
                : a.syncing ? <span className="chip chip--blue">{t("ch.st_syncing")}</span>
                  : a.error ? <span className="chip chip--red">{t("ch.st_error")}</span>
                    : <span className="chip chip--green">{t("ch.st_ok")}</span>}
            </header>
            {a.error && a.enabled && <div className="alert"><span className="ms">sync_problem</span><div>{a.error}<br /><span className="font-normal">{a.error_at}</span></div></div>}
            <dl className="doc-meta">
              <div><dt><span className="ms">sync</span>{t("ch.synced_at")}</dt><dd>{a.synced || t("ch.never")}</dd></div>
              <div><dt><span className="ms">inventory_2</span>{t("ch.offers_of", { name: t(`ch.${kind}_title`) })}</dt><dd>{t("ch.offers_val", { matched: a.matched, total: a.offers })}</dd></div>
              <div><dt><span className="ms">inbox</span>{t("ch.open_orders")}</dt><dd>{a.open}</dd></div>
              <div><dt><span className="ms">upload</span>{t("ch.push_short")}</dt><dd>{t(a.manage ? `ch.${kind}_manage_short` : "ch.push_none")}</dd></div>
              {a.can_export && <div><dt><span className="ms">cloud_upload</span>{t("ch.exp_card")}</dt><dd>{a.exported ? t("ch.exp_card_val", { n: a.exported }) : t("ch.exp_card_none")}</dd></div>}
            </dl>
            <div className="ch-card__btns">
              <button type="button" className="btn" disabled={busyId === a.id || a.syncing} onClick={() => sync(a, true)}>
                <span className={`ms${busyId === a.id ? " is-spinning" : ""}`}>sync</span>{t("ch.sync")}</button>
              <button type="button" className="btn" data-products-open onClick={() => setOffers(a)}>
                <span className="ms">inventory_2</span>{t("ch.offers_btn")}
                {a.offers - a.matched > 0 && <i className="seg-count seg-count--warn">{a.offers - a.matched}</i>}
                {a.export_error && <i className="seg-count seg-count--warn">!</i>}</button>
              <button type="button" className="btn" onClick={() => open(a)}><span className="ms">tune</span>{t("ch.edit")}</button>
            </div>
          </section>
        );
      })}

      <h3 className="section-title">{t("ch.delivery")}</h3>
      {npd?.connected ? (
        <section className="ch-card" data-account="np">
          <header className="ch-card__head">
            <BrandMark kind="novaposhta" />
            <div className="ch-card__title"><b>{t("np.title")}</b><span className="fg-muted text-sm">{t("np.sender", { name: npd.sender_name })}</span></div>
            {npd.error ? <span className="chip chip--red">{t("ch.st_error")}</span>
              : npReady < npd.stores.length ? <span className="chip chip--amber">{t("np.st_setup")}</span> : <span className="chip chip--green">{t("ch.st_ok")}</span>}
          </header>
          <dl className="doc-meta">
            <div><dt><span className="ms">storefront</span>{t("np.from")}</dt><dd>{t("np.ready_val", { n: npReady, total: npd.stores.length })}</dd></div>
            <div><dt><span className="ms">package_2</span>{t("np.ttn_when_title")}</dt><dd>{t("np.ttn_when")}</dd></div>
            <div><dt><span className="ms">payments</span>{t("np.pay_title")}</dt><dd>{t("np.pay_auto")}</dd></div>
          </dl>
          <div className="ch-card__btns"><button type="button" className="btn" data-np-open onClick={() => setView("np")}><span className="ms">tune</span>{t("ch.edit")}</button></div>
        </section>
      ) : (
        <section className="ch-card ch-card--new ch-card--row">
          <BrandMark kind="novaposhta" />
          <div className="ch-card__title"><b>{t("np.title")}</b><span className="fg-muted text-sm">{t("np.about")}</span></div>
          <button type="button" className="btn btn--primary" data-np-open onClick={() => setView("np")}><span className="ms">add_link</span>{t("ch.connect")}</button>
        </section>
      )}
      <ProductsModal account={offers} storeId={storeId} network={d.network} onClose={() => { setOffers(null); load(); }} />
    </div>
  );
}
