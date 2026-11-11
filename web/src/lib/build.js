// Сайт оновили (інша збірка в заголовку X-EBox-Build відповідей API) — відкрита сторінка перезавантажується сама, щоб не
// працювати на старій версії (каса відкрита цілий день). Не посеред дії: чекаємо, поки немає відкритого вікна й курсора в полі,
// або поки сторінку сховано. Кошик зберігається (сервер і браузер), тож перезавантаження нічого не губить.
let first = null;
let pending = false;
const busy = () => !!document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
export function noteBuild(b) {
  if (!b) return;
  if (first === null) { first = b; return; }
  if (b === first || pending) return;
  pending = true;
  const tryReload = () => { if (document.hidden || !busy()) location.reload(); else setTimeout(tryReload, 10000); };
  setTimeout(tryReload, 2000);
}
