---
name: tables-centered
description: "EBox UI rule — all table headers and cells centered, except left-aligned «Товар» (Товари, Каса), «Працівник» (Працівники) and «Документ» (Облік)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-02T10:30:06.112Z
---

In EBox every table's header labels AND cell contents are centered in each column (global rule in src/index.css on `[data-slot=table-head|table-cell]`, owner decision 2026-11-21: «абсолютно все и каждую таблицу»).

The one exception (owner approved the redesign mockup «Все разом», 2026-12-02): the «Товар» column (thumbnail + name + grey sub-line) in the «Товари» and «Каса» tables is left-aligned via `data-align="start"` on that cell and header.

Since 2026-12-17 (his yes to remark 6) also left: «Працівник» in «Працівники» and «Документ» in «Облік» — icon/photo + name columns.

**Why:** the owner explicitly wants centered tables; the left-aligned product column came only with the approved redesign mockup.

**How to apply:** new tables stay centered; use `data-align="start"` only for a product-name column like those two, and mention it to the owner. Related: [[keep-color-themes]], [[mockups-pc-and-mobile]].
