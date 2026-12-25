---
name: desktop-release-only-shell
description: New Windows installer only when electron/ shell changes; site changes reach the desktop app by itself via /desktop/web.json
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-07T21:33:57.015Z
---

Do not run `npm run release:desktop` / bump the version for site-only changes. The Windows app downloads the new interface from `/desktop/web.json` (sha256-checked) and silently reloads after a normal railway deploy. A new installer (and `desktopShell` bump when the web needs new shell APIs) is needed only when `electron/` or packaging changes.

**Why:** owner 2026-12-06: «зачем каждый раз выкладывать новую версию для виндовс если изменения только на сайте мы делаем?» — I had released 0.1.39–0.1.41 needlessly.

**How to apply:** "выкладывай" = railway deploy only, unless the diff touches electron/, build/, package.json build config, or the owner explicitly asks for a Windows version.

Owner 2026-12-07, answering "deploy auto-update + scanner?": «Когда будут правки для программы выкладывай» — taken as: deploy now, and when a change does touch the Windows program (electron/), ship the installer too as part of that deploy.
