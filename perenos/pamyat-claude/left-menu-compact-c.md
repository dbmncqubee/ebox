---
name: left-menu-compact-c
description: "Left menu on PC collapses to 64px icons and slides out in full on hover (owner chose variant C, 2026-12-17)"
metadata:
  type: feedback
---

On 2026-12-17 the owner asked «также нужно чтобы левую панель можно было скрывать в компактный режим какие есть варианты?» and, of A (icons with labels, 88px), B (icons only with tooltips) and C (icons only, the full menu slides over the page on hover), chose **C** (I had recommended B).

**Why:** more room for the page, but section names one mouse move away. For the left menu sliding over the page is fine — unlike the right panel, which must shift the page ([[right-panel-over-page]]).
**How to apply:** toggle button right of the search; icons must not move when the menu slides out; choice is per device; phone has no left menu, 1024–1279px keeps the labelled narrow one.

Later the same evening the owner called blank gaps a bug: in the collapsed menu there must be no empty space where group titles were, and hovering the bottom buttons must open the menu too. So in icon mode the group title sits on the separator line (only when slid out) and the bottom is a column (icon → icon + name) in both states.
