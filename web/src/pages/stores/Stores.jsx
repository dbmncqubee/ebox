// «Магазини»: свої магазини й ті, де користувач учасник, — списком (рядок = зайти, шестерня — налаштування); створення магазину.
import { lazy, useCallback, useEffect, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Empty, Modal, Once, PageHeader, SelectField, TextField } from "../../ui/index.js";
import { Toolbar } from "../../app/StoreLayout.jsx";
import PlaceList, { ListSearch } from "../../components/PlaceList.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { networkOptions, useNetworks } from "./NetworkModal.jsx";
import { useReconnect } from "../../lib/net.js";
import { useForm } from "../../lib/form.js";

// налаштування магазину — великий файл: вантажиться, коли вікно вперше відкрили (або у фоні після входу)
export const loadStoreSettings = () => import("./settings/StoreSettings.jsx");
const StoreSettings = lazy(loadStoreSettings);

// Новий магазин. Мережа — не обов'язково: не чіпали — окремий магазин. У списку — мережі власника, окремі магазини
// (приєднатися до них) і «Створити мережу» — вікно з назвою; нова мережа одразу обирається.
function StoreModal({ open, onClose, networks, onDone }) {
  const { toast } = useApp();
  const { f, setF, set, setErrors, bind } = useForm({ name: "", address: "", network_id: "" });
  const [busy, setBusy] = useState(false);
  const { nets, setNets, onSelect, modal } = useNetworks(set("network_id"));
  useEffect(() => { if (open) { setF({ name: "", address: "", network_id: "" }); setErrors({}); setNets(networks); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErrors({});
    const d = await api.post("/api/stores", f);
    setBusy(false);
    if (d.ok) { toast(d.message, "success"); onClose(); onDone(); return; }
    if (d.errors) setErrors(d.errors); else toast(d.error, "error");
  };
  const picked = nets.find((n) => String(n.id) === f.network_id);
  return (
    <>
      <Modal open={open} onClose={onClose} id="store-modal" title={t("store.modal_title")} as="form"
        panelProps={{ onSubmit: submit, noValidate: true }}
        footer={<button type="submit" className="btn btn--primary" disabled={busy}>{t("btn.create")}</button>}>
        <div className="modal__body">
          <TextField label={t("store.name")} autoComplete="off" {...bind("name")} data-autofocus />
          <TextField label={t("store.address")} autoComplete="street-address" {...bind("address")} />
          <SelectField label={t("store.network_optional")} {...bind("network_id")} onChange={onSelect}
            options={networkOptions(nets)} />
          <p className="field__hint">{picked ? t("store.network_hint") : t("store.network_none_hint")}</p>
        </div>
      </Modal>
      {modal}
    </>
  );
}

export default function Stores() {
  const { user, me, openModal } = useApp();
  const [data, setData] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [edit, setEdit] = useState(null);       // {store, tab}
  const [find, setFind] = useState("");
  const [q, setQ] = useSearchParams();
  const { setStores } = useOutletContext() || {};
  useTitle(t("nav.stores"));
  const load = useCallback(async () => {
    const d = await api.get("/api/stores");
    if (d.ok) { setData(d); setStores?.(d.stores.map((s) => ({ id: s.id, name: s.name, owner: !!s.is_owner }))); }   // і дерево в бічній панелі
    return d;
  }, [setStores]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.addEventListener("ebox:ctx-reload", load); return () => window.removeEventListener("ebox:ctx-reload", load); }, [load]);
  useReconnect(load);               // зв'язок повернувся — свіжі дані
  // ?settings=<id>&tab=<ключ> — одразу відкрити налаштування магазину на потрібній вкладці
  useEffect(() => {
    if (!data || !q.get("settings")) return;
    const st = data.stores.find((s) => String(s.id) === q.get("settings") && s.is_owner);
    if (st) setEdit({ store: st, tab: q.get("tab") || "main" });
    q.delete("settings"); q.delete("tab");
    setQ(q, { replace: true });
  }, [data, q]); // eslint-disable-line
  const ms = me?.billing;
  return (
    <>
      <Toolbar title={t("nav.stores")} sub={data?.stores.length ? t("stores.pick") : null}>
        <div className="page-toolbar">
          <button type="button" className="btn btn--primary" title={t("nav.create_store")} onClick={() => setCreateOpen(true)}><span className="ms">add</span>{t("nav.create_store")}</button>
          {data?.stores.length > 3 && <ListSearch value={find} onChange={setFind} placeholder={t("stores.search")} />}
        </div>
      </Toolbar>
      <div className="page-scroll">
        {ms?.enabled && ms.owns && ["setup", "expired", "grace"].includes(ms.state) && (
          <div className={`prro-bar ${ms.state === "grace" ? "billing-bar--warn" : "prro-bar--closed"} billing-bar mb-6`}>
            <span className="prro-bar__text"><span className="ms">{ms.state === "grace" ? "credit_card_off" : "lock"}</span>
              {ms.state === "grace" ? t("bill.banner_grace", { n: ms.days_left }) : t("bill.index_banner")}</span>
            <button type="button" className="btn btn--primary" onClick={() => openModal("sub")}>{t(ms.state === "setup" ? "bill.setup_btn" : "bill.pay")}</button>
          </div>
        )}
        <PageHeader icon="waving_hand" title={t("stores.greeting", { name: user?.first_name })}>{!!data?.stores.length && t("stores.pick")}</PageHeader>
        {data && (data.stores.length ? (
          <PlaceList query={find} items={data.stores.map((s) => ({
            id: s.id, to: `/stores/${s.id}`, icon: "storefront", name: s.name,
            meta: [["location_on", s.address], ["hub", s.is_chain && t("store.in_network", { name: s.network_name }), t("store.network_hint")]],
            badge: s.is_owner ? <span className="role-badge">{t("members.owner")}</span>
              : <span className="role-badge role-badge--member">{t("members.member")} · {s.owner_short}</span>,
            onEdit: s.is_owner ? () => setEdit({ store: s, tab: "main" }) : null, editLabel: t("store.edit"),
          }))} />
        ) : <Empty icon="add_business" title={t("stores.empty_title")} />)}
      </div>
      <StoreModal open={createOpen} onClose={() => setCreateOpen(false)} networks={data?.networks || []} onDone={load} />
      <Once when={!!edit}><StoreSettings open={!!edit} store={edit?.store} tab={edit?.tab} nbuRate={data?.nbu_rate} networks={data?.networks || []} onClose={() => setEdit(null)} onSaved={load} /></Once>
    </>
  );
}
