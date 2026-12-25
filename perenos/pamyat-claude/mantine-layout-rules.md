---
name: mantine-layout-rules
description: "Mantine rebuild (ebox-mantine) — button positions/logic per Mantine docs, settings as label-left/control-right rows"
metadata:
  node_type: memory
  type: feedback
  originSessionId: b996b51a-062d-42b5-a3b7-fd2ff96b9bf6
  modified: 2026-12-04T15:41:38.708Z
---

In the Mantine rebuild (Documents/ebox-mantine) the owner wants layout and button logic taken from Mantine docs, not the old EBox placement (2026-12-04: «расположение кнопок логика их тоже сделай по документации а не как было… для всего»).
- Dialogs: buttons bottom-right, «Скасувати» (default) then main action (filled) last; side actions (delete/reset) left.
- Page: Title left, page actions (Додати…, documents, Повернення/зміна) right of the title; search and filters in the row below.
- Settings: every setting is one row — name + dimmed description left, control (button/switch/select/segmented) right, thin divider between rows, rows grouped under section headings. Owner showed Claude app settings as the model («вот у тебя интерфейс продуман что где и как расположено»).

**Why:** owner wants a single, convenient, minimal interface that follows the library's own patterns.
**How to apply:** for any new or changed screen in ebox-mantine, place controls by these rules first; old owner decisions about positions are superseded only where they conflict with these. Related: [[mockups-pc-and-mobile]], [[one-control-height]].
