// Телефон (вузький екран, до 640px): таблиці — картками, вікна — на весь екран, нижня панель замість бічної.
// Межа — та сама, що й «sm» у Tailwind: CSS (max-sm:) і JS вирішують однаково.
import { useSyncExternalStore } from "react";

const mq = typeof window !== "undefined" ? window.matchMedia?.("(max-width: 639.98px)") : null;
const subscribe = (cb) => { mq?.addEventListener?.("change", cb); return () => mq?.removeEventListener?.("change", cb); };
const isPhone = () => !!mq?.matches;
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);

// Без бічної панелі (до md, 768px): телефон і великий телефон боком — нижня панель розділів і панель каси знизу
const mqNarrow = typeof window !== "undefined" ? window.matchMedia?.("(max-width: 767.98px)") : null;
const subscribeNarrow = (cb) => { mqNarrow?.addEventListener?.("change", cb); return () => mqNarrow?.removeEventListener?.("change", cb); };
export const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => !!mqNarrow?.matches, () => false);
