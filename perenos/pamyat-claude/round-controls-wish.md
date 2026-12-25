---
name: round-controls-wish
description: Owner chose «Все, вариант А» on 2026-12-16 — everything round (20px), round phone bar, return inside the open-shift menu, plus 16 more screen changes
metadata:
  type: feedback
---

Owner (2026-12-16) asked for fully rounded fields and buttons, «Повернення» inside the open-shift menu («возврат только в открытой смене») and a round phone bottom bar with round buttons. From 19 mockups he answered «Все, вариант А»: all of them, A wherever there were two.

What A means: fields, buttons, rows, cards and windows 20px (token `rounded-ctl` + `--radius-*` in src/index.css), product thumbs stay 12px; «Чеки» show goods instead of «Продаж» and no till/cashier columns; account «Організації» = list first, the key form opens in a window (reverses his 2026-12-09 order); compact goods line in receiving; shift closing shows figures as rows.

**Why:** his own new taste; it replaces the 12px radius from [[font-inter]].
**How to apply:** new screens use these radii, never 12px boxes. LIVE since 2026-12-17 (site + Windows 0.1.55, latest 41158f3 on origin/master). The delete button of a stock draft sits in the page header, right corner, opposite the back arrow — not in the document panel (his ask, 2026-12-17). Local master in the main folder stayed at ae17012 because of other sessions' uncommitted edits: check it equals origin/master before deploying from there, otherwise the deploy rolls the design back.
