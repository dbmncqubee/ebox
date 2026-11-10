// Заокруглення кутів екрана телефона — щоб нижні вікна (на всю ширину) заокруглювалися так само,
// як сам екран, і їхня рамка не зрізалася кутом. Браузер радіуса екрана не повідомляє, тож визначаємо:
//  • чи доходить сторінка до самого низу екрана — тоді внизу є «смужка додому» (env(safe-area-inset-bottom) > 0);
//    інакше під сторінкою панель браузера чи кнопки системи, і кути екрана не на сторінці — радіус 0;
//  • iPhone — за шириною екрана (відомі радіуси моделей), решта телефонів — типові 40px.
// Результат — CSS-змінна --screen-r на <html> (phone.css: .modal--sheet).
const IPHONE_R = [[375, 39], [390, 47], [393, 55], [402, 62], [414, 41], [428, 53], [430, 55], [440, 62]];

function insetBottom() {
  const p = document.createElement("div");
  p.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)";
  document.body.appendChild(p);
  const v = parseFloat(getComputedStyle(p).paddingBottom) || 0;
  p.remove();
  return v;
}

function update() {
  const root = document.documentElement;
  if (!matchMedia("(pointer: coarse)").matches || insetBottom() < 1) { root.style.setProperty("--screen-r", "0px"); return; }
  let r = 40;
  if (/iPhone/.test(navigator.userAgent)) {
    const w = Math.min(screen.width, screen.height);
    r = (IPHONE_R.find(([x]) => Math.abs(x - w) <= 1) || [0, 47])[1];
  }
  root.style.setProperty("--screen-r", `${r}px`);
}

export function initScreenCorners() {
  update();
  // поворот екрана, згорнута / розгорнута панель браузера — смужка «додому» з'являється чи зникає
  addEventListener("resize", update);
  addEventListener("orientationchange", update);
}
