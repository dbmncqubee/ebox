// Рамка фокусу — лише коли людина справді ходить клавіатурою (Tab, стрілки…).
// Браузер вмикає :focus-visible від будь-якої клавіші, навіть Shift чи Ctrl, — і клікнута мишею вкладка
// раптом отримувала рамку. Тут режим «клавіатура» ставимо лише клавішами навігації, а клік мишею його знімає.
const NAV_KEYS = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

export function initFocusMode() {
  const root = document.documentElement;
  document.addEventListener("keydown", (e) => { if (NAV_KEYS.has(e.key)) root.dataset.kbd = ""; }, true);
  document.addEventListener("pointerdown", () => { delete root.dataset.kbd; }, true);
}
