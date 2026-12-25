---
name: icons-centered-in-tiles
description: An icon next to multi-line text is centered to the element's height, never aligned to the first line
metadata:
  type: feedback
---

In choice tiles, rows, hints and notices the icon stands at the vertical center of the whole element, not at the first text line.

**Why:** the owner looked at the «В архів / Видалити назавжди» tiles on 2026-12-17: «иконки в таких елементах по центру выравний елемента а не ввеху».
**How to apply:** `items-center` on the row, no `items-start` + `mt-0.5` on icons. Related: [[equal-spacing-no-singled-out]], [[no-cancel-buttons]].
