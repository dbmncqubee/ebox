---
name: one-control-height
description: "EBox rule — every field, button and segmented switch on the site is exactly one height (40px)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: ce84b071-c93d-46fa-8276-2793f4e28695
  modified: 2026-12-03T09:33:00.315Z
---

All fields, all buttons and all switches (segmented «Готівка / Картка / Змішана», selects, steppers, phone field, «Отримано від покупця») in EBox must be ONE height — 40px (h-10), everywhere on the site and in the app.

**Why:** owner 2026-12-03, very insistent («запомни такое важное условие… должны быть 1 высоты! ИСПРАВЬ») after seeing the cart with the stepper, phone field, segmented and amount field at different heights.

**How to apply:** when adding or changing any control, use h-10 (icon buttons size-10); never introduce h-9/h-11/h-12/h-14 controls. After UI changes, measure control heights in the rendered page, not only the classes. Related: [[mockups-pc-and-mobile]], [[keep-color-themes]].
