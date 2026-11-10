// Налаштування магазину (лише власник): основне, валюти, учасники, ПРРО, каси (програма для ПК), таблиці (і вигляд товарів), журнал.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../../lib/api.js";
import { t } from "../../../lib/i18n.js";
import { useApp } from "../../../app/state.jsx";
import { Modal, PrefGroup, PrefRow, Segmented, SelectField, SideNav, TextField, revealSub } from "../../../ui/index.js";
import { STORE_HITS, toHits } from "../../../modals/settings/search.js";
import { isDesktop } from "../../../lib/desktop.js";
import { TillsTab } from "../../../desktop/Tills.jsx";
import { PrintTab } from "./print/PrintTemplates.jsx";
import { networkOptions, useNetworks } from "../NetworkModal.jsx";
import { ChannelsTab } from "./online/Channels.jsx";
import { useForm } from "../../../lib/form.js";
import { MembersTab } from "./MembersTab.jsx";
import { PrroTab } from "./PrroTab.jsx";
import { LookTab, TablesTab } from "./TablesTab.jsx";
import { LogsTab } from "./LogsTab.jsx";
import { ScalesTab } from "./ScalesTab.jsx";
import { ExciseTab } from "./ExciseTab.jsx";
import { BonusTab } from "./BonusTab.jsx";
import { DiscountTab } from "./DiscountTab.jsx";
import { ApiTab } from "./ApiTab.jsx";

// [ключ, іконка, назва, без кнопки «Зберегти», група]. Групи — як сторінки налаштувань GNOME:
// «Магазин» (хто ми) → «Каса й продаж» (як продаємо) → «Друк і вигляд» (як виглядає) → «Онлайн» → «Дані»
const TABS = [
  ["main", "tune", "store.tab_main", false, "store.group_store"],
  ["currency", "currency_exchange", "store.tab_currency", false, "store.group_store"],
  ["members", "group", "store.tab_members", true, "store.group_store"],
  ["prro", "receipt_long", "store.tab_prro", false, "store.group_sales"],
  ...(isDesktop ? [["tills", "point_of_sale", "ws.tab", true, "store.group_sales"]] : []),
  ["scales", "scale", "scale.tab", false, "store.group_sales"],
  ["excise", "percent", "excise.tab", false, "store.group_sales"],
  ["bonus", "loyalty", "bonus.tab", false, "store.group_sales"],
  ["discount", "sell", "dtab.tab", false, "store.group_sales"],
  ["print", "print", "print.tab", true, "store.group_look"],
  ["look", "view_column", "store.tab_look", true, "store.group_look"],
  ["online", "shopping_cart_checkout", "ch.tab", true, "store.group_online"],
  ["api", "api", "store.tab_api", true, "store.group_online"],
  ["tables", "swap_vert", "store.tab_tables", true, "store.group_data"],
  ["logs", "history", "store.tab_logs", true, "store.group_data"],
];
const uaNum = (v) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(v) || 0);

export default function StoreSettings({ open, store, tab: initialTab = "main", nbuRate, networks = [], onClose, onSaved }) {
  const { toast, confirm, closeConfirm, isReadonly, withBusy } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState("main");
  const { f, setF, set, setErrors, bind } = useForm({});
  const [busy, setBusy] = useState(false);
  const { nets, setNets, onSelect, modal } = useNetworks(set("network_id"));
  const prroSave = useRef(null), scalesSave = useRef(null), exciseSave = useRef(null), bonusSave = useRef(null), discountSave = useRef(null);
  useEffect(() => {
    if (!open || !store) return;
    setTab(initialTab === "np" ? "online" : initialTab || "main");   // «Нова пошта» — у вкладці «Продажі онлайн»
    setErrors({});
    setNets(networks);
    setF({ name: store.name, address: store.address || "", network_name: store.network_name || "",
      network_id: store.is_chain ? String(store.network_id) : "", usd_rate_mode: store.usd_rate_mode || "nbu",
      usd_rate_manual: store.usd_rate_manual ? String(parseFloat(store.usd_rate_manual)) : "" });
  }, [open, store, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const ro = !!store && isReadonly(store.id);

  const submit = async (e) => {
    e.preventDefault();
    if (tab === "prro") { prroSave.current?.(); return; }
    if (tab === "scales") { scalesSave.current?.(); return; }
    if (tab === "excise") { exciseSave.current?.(); return; }
    if (tab === "bonus") { bonusSave.current?.(); return; }
    if (tab === "discount") { discountSave.current?.(); return; }
    // перехід в іншу мережу переносить каталог — спершу питаємо
    const curNet = store.is_chain ? String(store.network_id) : "";
    if (f.network_id && f.network_id !== curNet) {
      const target = nets.find((n) => String(n.id) === f.network_id);
      confirm({
        title: t("store.network_move_title"), okLabel: t("store.network_move_ok"), icon: "hub", primary: true,
        text: t("store.network_move_text", { store: store.name, name: target?.name || "" }),
        onOk() { closeConfirm(); save(); },
      });
      return;
    }
    save();
  };
  const save = async () => {
    setBusy(true); setErrors({});
    const d = await api.post(`/api/stores/${store.id}/edit`, f);
    setBusy(false);
    if (d.ok) { toast(d.message, "success"); onClose(); onSaved?.(); return; }
    if (d.errors) {
      setErrors(d.errors);
      if (d.errors.usd_rate_manual && !d.errors.name && !d.errors.address && !d.errors.network_name && !d.errors.network_id) setTab("currency");
      else setTab("main");
    } else toast(d.error, "error");
  };
  const deleteStore = () => confirm({
    title: t("store.delete_title"), okLabel: t("store.delete"),
    text: (store.last_store ? t("store.delete_last") : t("store.delete_confirm")).replace("{name}", store.name),
    async onOk() {
      const d = await withBusy(() => api.post(`/api/stores/${store.id}/delete`));
      closeConfirm();
      if (d.ok) { toast(d.message, "success"); onClose(); onSaved?.(); nav("/stores"); }
      else toast(d.error, "error");
    },
  });
  const hideFooter = TABS.find((x) => x[0] === tab)?.[3];
  return (
    <>
    <Modal open={open} onClose={onClose} id="store-edit-modal" title={t(TABS.find((x) => x[0] === tab)?.[2] || "store.edit")}
      sub={store?.name} ro={ro} as="form" panelProps={{ onSubmit: submit, noValidate: true }}
      side={
        <SideNav label={t("store.edit")} value={tab} onChange={(key, sub) => { setTab(key); revealSub("#store-edit-modal", sub); }}
          items={TABS.map(([key, icon, label, , group]) => ({ key, icon, label: t(label), group: t(group), hits: toHits(STORE_HITS[key], isDesktop) }))}
          // видалення магазину — унизу списку вкладок, як «Вийти» в налаштуваннях (а не кнопкою всередині вкладки)
          foot={store && (
            <button type="button" className="side-nav__item side-nav__item--danger" data-delete-store title={t("store.delete_hint")} onClick={deleteStore}>
              <span className="ms">delete</span><span className="side-nav__label">{t("store.delete")}</span>
            </button>
          )} />
      }
      footer={hideFooter ? null : (
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="ms">check</span>{t("btn.save_short")}</button>
      )}>
      {store && open && (
        <>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "main"}>
            <PrefGroup sub="info" title={t("store.group_info")} boxed={false}>
              <TextField label={t("store.name")} autoComplete="off" {...bind("name")} />
              <TextField label={t("store.address")} autoComplete="street-address" hint={t("store.address_hint")} {...bind("address")} />
            </PrefGroup>
            <PrefGroup sub="network" title={t("store.network")} boxed={false}>
              <NetworkPick store={store} nets={nets} f={f} bind={bind} onSelect={onSelect} />
            </PrefGroup>
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "currency"}>
            <PrefGroup sub="usd" title={t("currency.usd")} hint={t("currency.usd_hint")}>
              <PrefRow icon="account_balance" title={t("currency.source")} stack
                sub={f.usd_rate_mode !== "manual" ? t("currency.nbu_today", { rate: uaNum(nbuRate) }) : t("currency.manual_hint")}>
                <Segmented name="usd_rate_mode" value={f.usd_rate_mode} onChange={set("usd_rate_mode")}
                  options={[{ value: "nbu", icon: "account_balance", label: t("currency.nbu") }, { value: "manual", icon: "edit", label: t("currency.manual") }]} />
              </PrefRow>
            </PrefGroup>
            {f.usd_rate_mode === "manual" && (
              <TextField label={t("currency.manual_rate")} type="number" step="0.0001" min="0" inputMode="decimal" placeholder={String(nbuRate || "")}
                {...bind("usd_rate_manual")} autoFocus />
            )}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "members"}>
            {tab === "members" && <MembersTab storeId={store.id} ro={ro} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "prro"}>
            {tab === "prro" && <PrroTab storeId={store.id} saveRef={prroSave} />}
          </div>
          {isDesktop && (
            <div className="tabs__panel" role="tabpanel" hidden={tab !== "tills"}>
              {tab === "tills" && <TillsTab storeId={store.id} storeName={store.name} />}
            </div>
          )}
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "scales"}>
            {tab === "scales" && <ScalesTab storeId={store.id} saveRef={scalesSave} onSaved={onSaved} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "excise"}>
            {tab === "excise" && <ExciseTab storeId={store.id} saveRef={exciseSave} onSaved={onSaved} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "bonus"}>
            {tab === "bonus" && <BonusTab storeId={store.id} saveRef={bonusSave} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "discount"}>
            {tab === "discount" && <DiscountTab storeId={store.id} saveRef={discountSave} onMembers={() => setTab("members")} />}
          </div>
          <div className="tabs__panel set-body" role="tabpanel" hidden={tab !== "print"}>
            {tab === "print" && <PrintTab storeId={store.id} storeName={store.name} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "online"}>
            {tab === "online" && <ChannelsTab storeId={store.id} initialView={initialTab === "np" ? "np" : null} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "api"}>
            {tab === "api" && <ApiTab storeId={store.id} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "look"}>
            {tab === "look" && <LookTab storeId={store.id} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "tables"}>
            {tab === "tables" && <TablesTab storeId={store.id} />}
          </div>
          <div className="tabs__panel" role="tabpanel" hidden={tab !== "logs"}>
            {tab === "logs" && <LogsTab storeId={store.id} />}
          </div>
        </>
      )}
    </Modal>
    {modal}
    </>
  );
}

// «Мережа магазинів» в «Основне»: окремий магазин можна перевести в мережу (чи до іншого окремого магазину) або створити нову;
// магазин, що сам у своїй мережі, — зробити знову окремим. Магазин мережі з кількома магазинами лише перейменовує мережу.
function NetworkPick({ store, nets, f, bind, onSelect }) {
  const locked = store.net_stores > 1;
  const own = String(store.network_id);
  const keep = store.is_chain && f.network_id === own;
  const hint = locked ? t("store.network_locked_hint", { name: store.network_name, n: store.net_stores })
    : f.network_id && f.network_id !== own ? t("store.network_field_hint")
      : store.is_chain ? t("store.network_named_hint") : t("store.network_none_hint");
  return (
    <>
      <SelectField ariaLabel={t("store.network")} {...bind("network_id")} onChange={onSelect} disabled={locked} options={networkOptions(nets, own)} hint={hint} />
      {keep && <TextField label={t("store.network_rename")} id="store-network-name" autoComplete="off" {...bind("network_name")} />}
    </>
  );
}
