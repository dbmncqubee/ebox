---
name: phone-menu-variant-c
description: Phone bottom bar and «Ще» menu = variant C (2026-12-17): 40px pills in two columns (no fill at rest since that evening, see [[buttons-no-rest-background]]), grouped like the PC panel, even gaps
metadata:
  type: project
---

Owner chose variant C on 2026-12-17 for the phone bar and the «Ще» menu: 40px pills in two columns (no fill at rest since that evening, see [[buttons-no-rest-background]]), grouped («Гроші», «Мережа», «Продаж», «Історія»); profile + bell + gear in the bottom row as on PC; 12px from the edge and between buttons; the bar is a pill with an even 4px gap around the selected tab.

**Why:** he sent a crop of a pill with a round × inside and asked for the menu «в стиле сайта соблюдай отступы» — the same small even gap on all sides.

**How to apply:** everything above the bar counts from `--phone-bar` in `src/index.css`; don't hard-code its height. See [[buttons-no-rest-background]], [[round-controls-wish]], [[equal-spacing-no-singled-out]].

**Changed the same evening (owner 2026-12-17):** «1 кнопка в 1 строчку друг под другом … группы оставь» — the «Ще» menu is now ONE button per row, full width, groups kept; «на телефоне удали поиск в меню, поле выбор сети закрепи чтобы оно не листалось» — no search field in «Ще», the store row is pinned on top, the profile row is pinned at the bottom. On the phone «Групи / Excel / Додати» in «Товари» fill the full width in equal parts.
