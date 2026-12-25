---
name: no-sync-button
description: "No sync/background-activity button anywhere; only server-refused changes are shown, as a notification (owner 2026-12-17)"
metadata:
  type: feedback
---

Owner 2026-12-17: «кнопку синхронизации удали все в фоне не нужно показывать пользователю этап синхронизации я считаю это никому не интересно». The cloud/progress button (former `activity-button.jsx`) is gone on PC, tablet and phone.

**Why:** sync progress is noise for shop staff; it all runs in the background.
**How to apply:** don't add sync state, progress bars or «синхронізовано о…» back to the UI. Exception kept on purpose: changes the server refused are a notification «Сервер не прийняв N змін» with «Повторити» / «Прибрати» (`components/sync-rejected.jsx`) — hiding them would lose data silently. Related: [[left-menu-compact-c]].
