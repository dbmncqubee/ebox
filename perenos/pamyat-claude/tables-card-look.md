---
name: tables-card-look
description: "Since 2026-12-10 EBox rows have no lines (variant C) — gap between rows = gap from edge, rounded 12px hover; tables, lists, dropdowns"
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-10T10:39:29.798Z
---

Owner picked variant C on 2026-12-10 for every table and every list with dividers: no lines between rows (only the grey line under a table header), the hover/selected background is rounded 12px, and the gap between rows equals the gap from the edge («отступы между елементами должны быть такие самые как от краев»): 12px on a page or in a dialog, 8px edge + 8px between items in dropdowns and ListBox cards. Replaces «Чиста» (2026-12-04: hairline rows, square hover). Table row gap comes from a transparent 6px cell border in `ui/table.jsx`, not border-spacing, because virtual scrolling measures row height.

**Why:** the owner wants one rhythm everywhere — same spacing from edges and between elements, rounded corners like buttons and dropdown items. Earlier table looks changed several times (card → tiles → «Чиста» → C).

**How to apply:** never add divide-y / border-b between rows; use gap equal to the container's edge padding. Columns stay centred per [[tables-centered]]; see [[equal-spacing-no-singled-out]].
