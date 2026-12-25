---
name: equal-spacing-no-singled-out
description: "Owner wants identical spacing edge/between elements everywhere and no singled-out items (Каса = normal nav row); fix what he asks, not my audit list"
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-09T00:33:41.079Z
---

Spacing from screen/card edges and between elements must be the same everywhere, PC and phone; no element styled unlike its siblings (2026-12-09: «кнопку касса я хочу чтобы были как все остальные в боковой панели… а не выделялась текст по центру»). «Каса» is now a regular sidebar/rail row; phone bars: 12px from screen edges and between bars, 8px inner padding = gap between tabs.

Landing page: each block fills exactly one screen under the 64px header; the next block must not peek until the user scrolls (2026-12-09).

**Why:** owner: «найди такие моменты и сделай чего я хочу а не что ты нашел» — he was annoyed that an audit (unslop) produced my own findings instead of his wishes.

**How to apply:** when he points at an example, generalise it to the same kind of inconsistency across screens and fix those; don't push unrelated audit findings (gradients, weights, badges) unless he asks. Related: [[solid-borders-equal-paddings]], [[one-control-height]].
