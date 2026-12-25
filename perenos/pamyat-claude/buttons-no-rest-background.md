---
name: buttons-no-rest-background
description: "EBox rule since the evening of 2026-12-17 — NO button has a fill at rest except accent ones; the fill appears on hover (press on phone). Icon + word on action buttons; every print button is «Друк»"
metadata:
  type: feedback
---

Only accent buttons (main action, selected tab / pill / desk) have a background at rest. Everything else — text buttons, icon-only buttons, unselected pills and segments, the phone «Ще» menu, red «Видалити» — is transparent and gets a light grey fill on hover, on press (phone) and while its menu is open. Pickers that switch WHAT is shown (store «Центр ⌄», network, profile, journal filters; `SelectTrigger bare`) are buttons too: no fill at rest (owner 2026-12-17: «выбор профиля и сети тоже относится к кнопкам без фона»). Form fields and selects under a label keep their fill.

**Why:** owner 2026-12-17 (evening): «удали фон со всех кнпоок кроме акцентных!», «только при наведнеи фон в плане как было». This cancels the grey-at-rest look the owner had asked for earlier the same day and returns the 2026-12-03 rule.

**How to apply:** `OUTLINE` and `DANGER` in `src/components/ui/button.jsx`, `PILL_OFF` in `pill.jsx`, `SEGMENT_IDLE` in `segmented.jsx`, `PHONE_PILL` / `PHONE_ROW` in `app-menu.jsx`, the «+» in `sale-page.jsx`, installer pages in `electron/*.html`. When the look changes, change every button of the kind at once and CLAUDE.md design rule 2.

Still valid from the same day: action buttons are icon + word, never a bare icon or «+» («+ Новий стіл»); exception he asked for on 2026-12-17: «Відкладені» in the cart is only the archive icon with a count badge; every print button is called «Друк» (only in «Облік» documents «Етикетки»/«Цінники» stand next to it). Phone notification = one 40px line at the top. Till: desks stay in ONE line that scrolls sideways, «+ Новий стіл» is the last item in that row; on the phone «Зміна» sits to the right of the search field. Related: [[one-control-height]], [[solid-borders-equal-paddings]], [[no-hidden-buttons]], [[phone-menu-variant-c]].
