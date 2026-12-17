/**
 * Квадрат галочки 20px — ОДИН для таблиць, вибору точок і прав (власник 2026-12-17): тло сторінки (суцільна сіра здавалась
 * уже вибраною), рамка така сама, як у вікон, — 1px --gs-line (власник: «цвет и толшину окантовки … как в окнах»).
 * Вибрано / «частково» — акцентний, рамка того ж кольору. Галочка чи рисочка — значком поверх.
 */
export const CHECKBOX =
  'peer size-5 cursor-pointer appearance-none rounded-[0.375rem] border border-gs-line bg-gs-bg outline-none transition-colors hover:border-gs-700 checked:border-gs-accent checked:bg-gs-accent checked:hover:border-gs-accent indeterminate:border-gs-accent indeterminate:hover:border-gs-accent indeterminate:bg-gs-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default'
