---
name: widgets-calendar-choice
description: "Home-screen widgets (2026-12-18): calendar (today / week var. 1 / month B) + picks 1, 3, 4, 6, 8, 10 = 9 widgets; stage 1 then 2"
metadata:
  node_type: memory
  type: project
  originSessionId: 33a71400-8e53-44e3-9550-6cfa67a32538
  modified: 2026-12-19T06:48:49.230Z
---

Owner asked for phone/tablet widgets on 2026-12-18. EBox is a PWA, so real home-screen widgets need a store app (Android TWA + Kotlin AppWidget, iOS WidgetKit); stage 1 (manifest shortcuts, badge, push) works on the site as is. Stage chosen 2026-12-18: «Ступень 1, потом 2» — stage 1 first (shortcuts «Продаж»/«Прихід»/«Борги» → /#/?go=sale|receipt|suppliers, badge = bell notifications without app updates), then the Android app with the 9 widgets; iOS later. Windows program: no jump list, left as is — 2026-12-19 «без программы давай тоже как сайт оставим» (shortcuts only in Chrome-installed site, no installer release for this).

Calendar of work is mandatory ("нужен календарь работы обязательно"), and only a few important widgets ("много делать не нужно нужны важные"):
- small 2×2 — only today: hours, store, «почнеться за…» / progress «до кінця…» / «Вихідний» + next shift;
- medium 4×2 — variant 1: week strip (work days filled, days off dashed, today accent) + rows «Сьогодні» / «Завтра» with hours and store;
- large 4×4 — variant B: whole month grid with a store-coloured dot under each date + «Сьогодні» / «Завтра».
Other widgets, picked by number «1, 3, 4, 6, 8, 10»: 1 revenue today (2×2), 3 who works today (4×2), 4 day-off requests with «Погодити» / «Інші дні» on the widget (4×2), 6 shift + «Продаж» (2×2), 8 price by barcode scan (2×2), 10 running out (4×2). Not doing: revenue per store, debts, quick-buttons strip, today’s goods-in, ДПС status, КЕП expiry. Total 9 widgets (board 16-выбрано-9-виджетов.png).
The first week strip without store/clear work days was rejected: «не видно где работаешь день не видно». Each store gets its own colour.

**Why:** owner picked these from boards in ux-plan/widgets-2026-12-18/ (final: 12-календарь-итог.png, mock in mock.html).
**How to apply:** when building widgets, follow these three sizes exactly; stage 1 was built locally first; Android (stage 2) comes next. Related: [[schedule-variant-b]], [[shift-notifications]], [[keep-color-themes]].
