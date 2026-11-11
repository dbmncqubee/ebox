// Телефон (вузький екран, до 640px): таблиці — картками, вікна — на весь екран. Розділи — кнопкою в шапці, каса — внизу.
// Межа — та сама, що й «sm» у Tailwind: CSS (max-sm:) і JS вирішують однаково.
import { useSyncExternalStore } from "react";

const mq = typeof window !== "undefined" ? window.matchMedia?.("(max-width: 639.98px)") : null;
const subscribe = (cb) => { mq?.addEventListener?.("change", cb); return () => mq?.removeEventListener?.("change", cb); };
const isPhone = () => !!mq?.matches;
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);
// вузько (до 768px, «md» у Tailwind): кошик — однією колонкою, «Оплатити» — панеллю внизу вікна
const mqNarrow = typeof window !== "undefined" ? window.matchMedia?.("(max-width: 767.98px)") : null;
const subNarrow = (cb) => { mqNarrow?.addEventListener?.("change", cb); return () => mqNarrow?.removeEventListener?.("change", cb); };
export const useNarrow = () => useSyncExternalStore(subNarrow, () => !!mqNarrow?.matches, () => false);
// широко (від 1024px, «lg»): «Продаж» — товари зліва, чек колонкою праворуч (вужче — чек вікном і смуга каси внизу)
const mqWide = typeof window !== "undefined" ? window.matchMedia?.("(min-width: 64rem)") : null;
const subWide = (cb) => { mqWide?.addEventListener?.("change", cb); return () => mqWide?.removeEventListener?.("change", cb); };
export const useWide = () => useSyncExternalStore(subWide, () => !!mqWide?.matches, () => true);

// кнопка розділів у шапці сторінки (StoreLayout → Toolbar) відкриває вікно розділів (Sidebar.jsx → MobileNav)
export const SECTIONS_EVENT = "ebox:sections";
export const openSections = () => window.dispatchEvent(new Event(SECTIONS_EVENT));
