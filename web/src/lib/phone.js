// Телефон (вузький екран, до 640px): таблиці — картками, вікна — на весь екран, нижня панель замість бічної.
// Межа — та сама, що й «sm» у Tailwind: CSS (max-sm:) і JS вирішують однаково.
import { useSyncExternalStore } from "react";

const mq = typeof window !== "undefined" ? window.matchMedia?.("(max-width: 639.98px)") : null;
const subscribe = (cb) => { mq?.addEventListener?.("change", cb); return () => mq?.removeEventListener?.("change", cb); };
export const isPhone = () => !!mq?.matches;
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);
