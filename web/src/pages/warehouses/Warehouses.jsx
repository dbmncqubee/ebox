// Склади — спільні для мережі магазинів, тож це окремий розділ кабінету (як «Магазини»): кожен склад — один раз.
// До складу можна підключити кілька магазинів мережі, а в магазину може бути кілька складів (основний — той, з якого продають).
// Зміни йдуть через магазин тієї ж мережі (via), де в користувача є право керувати складами.
import { useOutletContext, useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { useTitle } from "../../app/Layout.jsx";
import { Toolbar } from "../../app/StoreLayout.jsx";
import { Empty, EmptyNote, Modal, SearchInput, SelectField, SideNav, TextField } from "../../ui/index.js";
import PlaceList, { ListSearch } from "../../components/PlaceList.jsx";

export default function Warehouses() {
  const { warehouses: data, reloadWarehouses } = useOutletContext();
  const [edit, setEdit] = useState(null);
  const [find, setFind] = useState("");
  const [q, setQ] = useSearchParams();
  useTitle(t("wh.title"));
  useEffect(() => {
    if (!data || !q.get("edit")) return;
    const w = data.warehouses.find((x) => String(x.id) === q.get("edit") && x.manage_via);
    if (w) setEdit({ w });
    q.delete("edit");
    setQ(q, { replace: true });
  }, [data, q]); // eslint-disable-line
  if (!data) return null;
  const nets = data.networks;
  const manageable = nets.filter((n) => n.manage_via);
  const multi = nets.length > 1;
  // кілька мереж — склади групами за мережею
  const groups = !data.warehouses.length ? []
    : multi ? nets.map((n) => [n, data.warehouses.filter((w) => w.network_id === n.id)]).filter(([, l]) => l.length) : [[null, data.warehouses]];
  return (
    <>
      <Toolbar title={t("wh.title")}>
        {(manageable.length > 0 || data.warehouses.length > 3) && (
          <div className="page-toolbar">
            {manageable.length > 0 && <button type="button" className="btn btn--primary" data-wh-new title={t("wh.add")} onClick={() => setEdit({ w: null })}><span className="ms">add</span>{t("wh.add")}</button>}
            {data.warehouses.length > 3 && <ListSearch value={find} onChange={setFind} placeholder={t("wh.search")} />}
          </div>
        )}
      </Toolbar>
      <div className="page-scroll">
        {groups.map(([n, list]) => (
          <section key={n?.id || "all"} className="grid gap-3">
            {n && <h2 className="eyebrow">{t("wh.network", { name: n.name })}</h2>}
            <PlaceList query={find} items={list.map((w) => ({
              id: w.id, to: `/warehouses/${w.id}`, icon: "warehouse", name: w.name,
              meta: [["location_on", w.address], ["storefront", w.stores.length ? w.stores.map((s) => s.name).join(", ") : t("wh.none")]],
              onEdit: w.manage_via ? () => setEdit({ w }) : null, editLabel: t("wh.edit"),
            }))} />
          </section>
        ))}
        {!data.warehouses.length && <Empty icon="warehouse" title={t("wh.empty")} />}
      </div>
      <WarehouseModal target={edit} onClose={() => setEdit(null)} networks={manageable} onChanged={reloadWarehouses} />
    </>
  );
}

// Вікно складу — як налаштування магазину: вкладки ліворуч. «Склад» (назва, адреса) і «Магазини» — картки магазинів мережі, клік підключає / відключає.
export function WarehouseModal({ target, onClose, networks, onChanged }) {
  const { confirm, closeConfirm, toast } = useApp();
  const [netId, setNetId] = useState(null);
  const [tab, setTab] = useState("main");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [linked, setLinked] = useState(new Set());
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(null);
  if (target && target !== last) {
    setLast(target); setErr(""); setQ(""); setTab("main");
    setNetId(target.w ? target.w.network_id : networks[0]?.id ?? null);
    setName(target.w?.name || ""); setAddress(target.w?.address || "");
    setLinked(new Set((target.w?.stores || []).map((s) => s.id)));
  }
  const w = (target || last)?.w || null;
  const net = networks.find((n) => n.id === netId) || null;
  const base = net ? `/api/stores/${net.manage_via}/warehouses` : "";
  const stores = net?.stores || [];
  const toggle = (id) => setLinked((old) => { const n = new Set(old); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    if (busy) return;
    setErr("");
    if (!name.trim()) { setTab("main"); setErr(t("err.required")); return; }
    setBusy(true);
    const d = await api.post(w ? `${base}/${w.id}` : base, { name: name.trim(), address: address.trim(), stores: [...linked] });
    setBusy(false);
    if (!d.ok) { setErr(d.error || t("cart.network")); return; }
    toast(t(w ? "wh.saved" : "wh.created", { name: name.trim() }), "success");
    onClose(); onChanged(d);
  };
  const remove = () => confirm({
    title: t("wh.delete_title"), text: t("wh.delete_confirm", { name: w.name }), okLabel: t("btn.delete"),
    async onOk() {
      const d = await api.post(`${base}/${w.id}/delete`);
      closeConfirm();
      if (!d.ok) { toast(d.error, "error"); return; }
      onClose(); onChanged(d);
    },
  });
  const k = q.trim().toLowerCase();
  const shown = stores.filter((s) => !k || `${s.name} ${s.address || ""}`.toLowerCase().includes(k));
  return (
    <Modal open={!!target} onClose={onClose} id="warehouse-modal" className="modal--wh" title={t(tab === "main" ? "wh.tab_main_title" : "wh.tab_stores")}
      sub={w ? w.name : t("wh.new")}
      side={
        <SideNav label={w ? t("wh.edit") : t("wh.new")} value={tab} onChange={setTab} search={false}
          items={[{ key: "main", icon: "warehouse", label: t("wh.tab_main") },
            { key: "stores", icon: "storefront", label: t("wh.tab_stores") + (linked.size ? ` · ${linked.size}` : "") }]} />
      }
      footer={(
        <>
          {w && <button type="button" className="btn btn--danger" onClick={remove}><span className="ms">delete</span>{t("wh.delete")}</button>}
          <button type="button" className="btn btn--primary" disabled={busy} onClick={save}>{t("btn.save_short")}</button>
        </>
      )}>
      <div className="modal__body wh-modal">
        {tab === "main" ? (
          <div className="grid gap-y-6" onKeyDown={(e) => { if (e.key === "Enter" && e.target.matches(".field__input")) { e.preventDefault(); save(); } }}>
            {!w && networks.length > 1 && (
              <SelectField label={t("wh.network_pick")} value={String(netId ?? "")} onChange={(v) => { setNetId(Number(v)); setLinked(new Set()); }}
                options={networks.map((n) => ({ value: String(n.id), label: n.name }))} />
            )}
            <TextField label={t("wh.name")} id="wh-name" fieldClass={err && !name.trim() ? "field--invalid" : ""} autoComplete="off" maxLength={120} data-autofocus
              placeholder={t("wh.name_ph")} value={name} onChange={setName} />
            <TextField label={t("wh.address")} id="wh-address" hint={t("wh.address_hint")} autoComplete="off" maxLength={255}
              placeholder={t("wh.address_ph")} value={address} onChange={setAddress} />
            <p className="note note--gray"><span className="ms">info</span><span>{t("wh.main_hint")}</span></p>
          </div>
        ) : (
          <div className="grid gap-y-4">
            <p className="field__hint">{t("wh.stores_hint")}</p>
            {stores.length > 5 && <SearchInput placeholder={t("wh.stores_search")} value={q} onChange={(e) => setQ(e.target.value)} />}
            <ul className="pick-list">
              {shown.map((s) => {
                const on = linked.has(s.id);
                return (
                  <li key={s.id}>
                    <button type="button" className={`pick-row wh-store${on ? " is-current" : ""}`} aria-pressed={on} data-wh-store onClick={() => toggle(s.id)}>
                      <span className="tile"><span className="ms" aria-hidden="true">storefront</span></span>
                      {/* адреса важлива: назви магазинів можуть збігатися */}
                      <span className="pick-row__body"><b>{s.name}</b><i>{s.address ? <><span className="ms">location_on</span>{s.address}</> : ""}</i></span>
                      <span className={`wh-store__state ${on ? "chip chip--green" : "chip"}`}>
                        <span className="ms" aria-hidden="true">{on ? "link" : "add_link"}</span>{t(on ? "wh.linked" : "wh.link")}</span>
                    </button>
                  </li>
                );
              })}
              {!shown.length && <EmptyNote as="li" box>{t(stores.length ? "search.nothing" : "wh.no_stores")}</EmptyNote>}
            </ul>
            <p className="wh-modal__count">{linked.size ? t("wh.linked_count", { n: linked.size, total: stores.length }) : t("wh.none_hint")}</p>
          </div>
        )}
      </div>
      <p className="field__error">{err}</p>
    </Modal>
  );
}
