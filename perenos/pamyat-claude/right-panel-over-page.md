---
name: right-panel-over-page
description: "An opening right-hand panel (384px) always shifts/narrows the central area so everything fits; never hides on scroll, closes only with × (owner, late 2026-12-17, reverses the earlier «over the page»)"
metadata:
  type: feedback
---

Late on 2026-12-17 the owner wrote: «когда открывается правая панель всегда сдвигать панель центральную чтобы все вмещалось также в товарах чеках покупателях … при прокрутке убери что панель прячется только крестиком закрыть и в облике тоже». This reverses the same day's earlier wish (panel over the page, main area never shrinks) after seeing the panel cover the calendar live.

**Why:** a covered calendar or table cannot be used while the panel is open; a panel vanishing on scroll surprises.
**How to apply:** on PC any panel = a 384px column in `StoreLayout` (no `overlay` mode any more); the left side must fit without sideways scroll at 1280 and 1024 (secondary table columns hide via container queries, pills wrap). Phone keeps the bottom sheet. Days off in the calendar are grey tiles, not empty. Related: [[schedule-variant-b]], [[schedule-edit-mode]].
