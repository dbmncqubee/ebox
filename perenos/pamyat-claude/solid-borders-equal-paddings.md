---
name: solid-borders-equal-paddings
description: "EBox rules — borders and divider lines are never semi-transparent; padding inside cards/panels equals the gap between controls (12px) on every side"
metadata:
  type: feedback
---

Two layout rules from the owner (2026-12-03):

1. Borders are never semi-transparent — windows, cards, tables, dividers, rings. Use the solid line token `--gs-line` (`border-gs-line`, `divide-gs-line`, `ring-gs-line`); no `border-…/NN`, `ring-…/NN`, `border-gs-a*` or `var(--gs-alpha-*)` in borders. Alpha colours are for hover fills only.
2. Inside a card («панель»), a chip or the left panel, the distance from the edge to a field/button/text is the same on all sides and equals the gap between buttons — 12px (`p-3`). A small button inside a chip (the «×» of a desk) is inset equally from top, right and bottom.

**Why:** «окантовка в окнах не должна быть полупрозрачной и вообще она нигде не должна быть полупрозрачной»; «отступы по бокам в панелях не соблюдены!!! говорили уже и не раз» (earlier the same day: «отступы между кнопками должны быть такие самые как и от краёв до кнопок»). The owner repeats this and is annoyed when it slips.

**How to apply:** after any UI change measure the rendered paddings (getBoundingClientRect), not the classes; check both themes. Tables: see [[tables-card-look]] (the earlier "keep tables flat" note is superseded). Related: [[one-control-height]], [[buttons-no-rest-background]], [[tables-centered]].

Checkboxes (2026-12-17): empty ones use the same border as windows — 1px `--gs-line`; he rejected my darker 1.5px one («цвет и толшину окантовки … как в окантовке в оках»). One class: `src/components/checkbox-style.js`.
