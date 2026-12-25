---
name: layout-card-grid
description: "EBox settings/pages since 2026-12-09 — summary rows open a sub-page with breadcrumbs; ONE full-width column (variant B), label above field, switches at right edge; never split a window into two halves"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fc6bb02f-6e8d-4756-a1ee-28cfd24b6b4e
  modified: 2026-12-09T07:46:45.331Z
---

Since 2026-12-09:
- Settings sections, store/warehouse pages and the account window show a SUMMARY: hairline rows «icon · name · state · ›». A simple on/off switch sits right in the summary row.
- A row opens its own SUB-PAGE (own URL / in the account window a sub-view) with a clickable breadcrumb path on top («Магазини й склади › Магазин на Соборній › Каса», «Профіль › Особисті дані», «Організації › Назва»). Never dialogs for this. Each organization in «Організації» is such a row → its own sub-page.
- Layout = variant B «Одна колонка», FULL WIDTH of the window/page with 12px paddings (owner: «В только сделай на всю ширину окна соблюдай отступы! везде так сделай где найдешь кривой дизайн!»). NEVER split a window into two halves (the earlier «A1 Ширше» 2-column grid put lone switches in the left half — owner: «зачем делать что экран разделен на 2 части»).
- Input fields: name ALWAYS above the field, fields stacked, hint under the field, 24px between rows. Switch / buttons / segments of a row at the RIGHT EDGE, name + grey hint on the left. Section titles stay, rows without lines. «Зберегти» under the fields on the RIGHT (since 2026-12-09, see [[form-buttons-right]]). Product dialog field order: Штрихкод | Артикул → Назва товару.
- Sizes as everywhere: 40px controls, 12px from edges.

**Why:** owner 2026-12-09: «мне не нравится что оно в ряд идет текст и поле», «сперва текст с левой стороны а низу поле», then rejected the half-split grid. The old rule (label left / control 320px right) is retired too.

**How to apply:** new settings or forms follow summary → sub-page + breadcrumbs + one full-width column; still show variants first per [[mockups-pc-and-mobile]]. Related: [[summary-pages-breadcrumbs]], [[tables-card-look]].
