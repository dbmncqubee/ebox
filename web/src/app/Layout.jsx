// Кабінет: бічна панель (згортається до іконок, стан — у cookie) і сторінка.
import { Suspense, useCallback, useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { useReconnect } from "../lib/net.js";
import { Outlet } from "react-router-dom";
import { MobileNav, Sidebar } from "./Sidebar.jsx";
import { RemotePrintHost } from "../components/print/RemotePrint.jsx";
import { PlaceSettingsHost } from "./PlaceSettings.jsx";

export const useTitle = (...parts) => {
  useEffect(() => { document.title = [...parts.filter(Boolean), "EBox"].join(" | "); }, [parts.join("|")]); // eslint-disable-line
};

export default function Layout() {
  const [store, setStore] = useState(null);
  const [stores, setStores] = useState(null);       // магазини для дерева в бічній панелі
  const [warehouses, setWarehouses] = useState(null);   // склади всіх мереж: {networks, warehouses}
  const loadStores = useCallback(async () => {
    const d = await api.get("/api/stores");
    if (d.ok) setStores(d.stores.map((s) => ({ id: s.id, name: s.name, owner: !!s.is_owner })));
  }, []);
  const reloadWarehouses = useCallback(async () => {
    const d = await api.get("/api/warehouses");
    if (d.ok) setWarehouses({ networks: d.networks, warehouses: d.warehouses });
  }, []);
  useEffect(() => { loadStores(); }, [loadStores]);
  // магазинів стало більше чи менше (нова мережа, видалили магазин) — оновити й склади
  useEffect(() => { reloadWarehouses(); }, [reloadWarehouses, stores?.length]);
  useReconnect(() => { loadStores(); reloadWarehouses(); });
  // перейменували магазин у налаштуваннях — назва в дереві теж нова
  const curName = store?.store?.name, curId = store?.store?.id;
  useEffect(() => {
    if (curId) setStores((l) => l && l.map((s) => (s.id === curId && s.name !== curName ? { ...s, name: curName } : s)));
  }, [curId, curName]);
  return (
    <div className="app">
      <Sidebar store={store} stores={stores} warehouses={warehouses} />
      <MobileNav store={store} stores={stores} warehouses={warehouses} />
      {/* програма для ПК: віддає принтери каси телефонам і друкує їхні завдання */}
      <RemotePrintHost stores={stores} />
      {/* налаштування магазину / складу — вікном поверх поточної сторінки (шестерня в списку місць тощо) */}
      <PlaceSettingsHost warehouses={warehouses} reloadStores={loadStores} reloadWarehouses={reloadWarehouses} />
      <main className="main">
        {/* сторінка ще вантажиться (окремий файл) — бічна панель на місці */}
        <Suspense fallback={null}><Outlet context={{ setStore, setStores, warehouses, reloadWarehouses }} /></Suspense>
      </main>
    </div>
  );
}
