---
name: form-buttons-right
description: EBox forms since 2026-12-09 — buttons under fields on the RIGHT; nothing indented under a switch; add-to-list via a dialog; short hints only
metadata:
  type: feedback
---

Since 2026-12-09 (owner):
- Buttons under form fields («Зберегти», «Додати організацію») sit at the RIGHT edge, not left («кнопки в подобных ситуациях всегда справа»). Shared `ActionRow` in list-box.jsx does it.
- What a switch reveals («Час закриття», days) sits straight under it, no 28px shift right («не сразу снизу а сдвинут вправо исправь везде»).
- Adding an item to a list (licenses, like keys): page shows the full list as rows at once; «Додати …» top-right opens a dialog with the fields.
- Hint/status texts: short, only the main point («текст очень длинный сократи … только самое главное»).

**Why:** owner corrections while reviewing licenses and КЕП pages.

**How to apply:** every new form/page; supersedes «Зберегти під полями ліворуч» in older notes. Related: [[layout-card-grid]], [[equal-spacing-no-singled-out]].
