// Налаштування магазину чи складу — вікном поверх ТІЄЇ сторінки, де ми зараз (шестерня в списку місць,
// «Відкрити налаштування» в замовленнях тощо): на сторінку «Магазини» / «Склади» не переходимо.
// Відкрити: openPlaceSettings({ store: id, tab }) або openPlaceSettings({ wh: id }). Після збереження — свіжі дані
// і в бічній панелі (Layout), і на відкритій сторінці (подія ebox:ctx-reload — StoreLayout, «Магазини»).
import { lazy, useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { Once } from "../ui/index.js";
import { loadStoreSettings } from "../pages/stores/Stores.jsx";
import { WarehouseModal } from "../pages/warehouses/Warehouses.jsx";

const StoreSettings = lazy(loadStoreSettings);
const EVENT = "ebox:place-settings";

export const openPlaceSettings = (what) => window.dispatchEvent(new CustomEvent(EVENT, { detail: what }));
const refreshPage = () => window.dispatchEvent(new Event("ebox:ctx-reload"));

export function PlaceSettingsHost({ warehouses, reloadStores, reloadWarehouses }) {
  const [store, setStore] = useState(null);     // { store, tab, nbuRate, networks }
  const [wh, setWh] = useState(null);           // { w }
  useEffect(() => {
    const on = async (e) => {
      const { store: id, tab = "main", wh: whId } = e.detail || {};
      if (whId) {
        const w = warehouses?.warehouses.find((x) => x.id === whId && x.manage_via);
        if (w) setWh({ w });
        return;
      }
      const d = await api.get("/api/stores");
      const st = d.ok && d.stores.find((s) => s.id === id && s.is_owner);
      if (st) setStore({ store: st, tab, nbuRate: d.nbu_rate, networks: d.networks || [] });
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [warehouses]);
  const saved = () => { reloadStores(); reloadWarehouses(); refreshPage(); };
  return (
    <>
      <Once when={!!store}>
        <StoreSettings open={!!store} store={store?.store} tab={store?.tab} nbuRate={store?.nbuRate} networks={store?.networks || []}
          onClose={() => setStore(null)} onSaved={saved} />
      </Once>
      <WarehouseModal target={wh} onClose={() => setWh(null)} networks={(warehouses?.networks || []).filter((n) => n.manage_via)}
        onChanged={() => { reloadWarehouses(); refreshPage(); }} />
    </>
  );
}
