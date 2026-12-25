---
name: product-variants-b
description: "Product variants come back (2026-12-16) as variant B — a switch turns them on, then each tab of the window is one variant with its own data"
metadata:
  node_type: memory
  type: project
  originSessionId: 6710cebc-d23f-422d-b3b8-4c32ab312453
  modified: 2026-12-16T14:22:43.836Z
---

On 2026-12-16 the owner asked to bring back products with variants (he had them removed on 2026-12-06) and picked variant B «Рядки», with changes: variants must first be switched on; then barcode, article, price, stock, specs, УКТЗЕД etc. leave the common window and belong to each variant; every tab of the window is its own variant.

**Why:** his words: «вариантный товар сперва нужно было включить… полное перестроение окна что каждая вкладка отвечает за каждый свой вариант».

**How to apply:** one product window, no second window and no split «Додати» button (the old form he rejected). Mockups are in `ux-plan/variants-2026-12-16/` (b-1, b-2, b-3, excel-b). On 2026-12-16 he said «Да, делай»: built for real; on his «Выкладывай» the same day it went live (commit 8d48f1f on master). Deploy was done from a clean detached checkout, because the main folder holds other uncommitted edits that are not on the site (iPhone date fields in `src/index.css`, pinned pills in `whats-new-page.jsx`, mock-scales route). See [[mockups-pc-and-mobile]], [[no-hidden-buttons]].

Later the same day (live, 534d9fb): trash icon at the right of each variant row with a confirmation, instead of a big delete button; in tables a product and its open variants are ONE tinted block with no left indent, and panel lists start exactly at the panel edge («отступов вариантов не должно быть … в таблице нужно 1 блоком»). See [[store-own-products]].

2026-12-18 (live, fd6963c): no separate «Додати варіант» tab — it sits at the bottom of «Загальне»; no tab column until variants exist. On PC the tabs have NO panel/background: «Загальне», a grey uppercase group label «Варіанти», then variant tabs, 12px everywhere incl. label↔tabs («не хочу чтобы кнопки были в панели … раздели их текстом … как в панели слева»). Same day: in the left menu, when the collapsed menu slides out, the lines between groups disappear (only labels stay); collapsed icons keep the lines. See [[left-menu-compact-c]].
Also 2026-12-18 (live, 7567c04): once «Товар з варіантами» is switched on, the window is ALWAYS the wide two-column one — «Загальне» + label «Варіанти» with nothing under it until variants exist («окно всегда должно быть таким даже без добавленных вариантов»). No empty-state hint under the label.
