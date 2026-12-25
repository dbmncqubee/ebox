---
name: install-in-user-folder
description: Windows app installs per-user in %LOCALAPPDATA%\Programs\EBox since 0.1.52 (2026-12-08) — no UAC on updates; replaces the 2026-12-04 Program Files decision
metadata:
  node_type: memory
  type: project
  originSessionId: 9caeee40-c725-402e-8512-0792265f0ca8
  modified: 2026-12-08T17:04:37.080Z
---

Since 0.1.52 (owner 2026-12-08, «Папка пользователя») EBox for Windows installs into %LOCALAPPDATA%\Programs\EBox, not C:\Program Files (x86)\EBox (that was the owner's 2026-12-04 choice, used 0.1.37–0.1.51). Copies in Program Files migrate on update; the old folder is removed with one last UAC prompt.

**Why:** owner asked why every update needed administrator permission; per-user install removes the UAC prompt entirely.

**How to apply:** don't move the default back to Program Files or add admin-only steps to install/update; see [[desktop-release-only-shell]].
