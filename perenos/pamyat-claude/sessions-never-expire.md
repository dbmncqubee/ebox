---
name: sessions-never-expire
description: EBox sessions never expire; the only automatic sign-out is of OTHER devices on password change/reset (2026-12-08)
metadata:
  node_type: memory
  type: feedback
  originSessionId: 7560d7a6-bdc1-40e9-92e7-fdc337a505f8
  modified: 2026-12-08T17:50:09.186Z
---

Never add session expiry, idle timeouts or automatic sign-out to EBox — with one exception: when the password is changed or reset via the email link, all OTHER devices are signed out automatically (and lose "known device" status, so they need the email code again); the device where it was changed stays signed in. Changing the email signs nobody out.

**Why:** owner 2026-12-06: «срок сессии не делай если пользователь авторизовался на устройстве пока он сам не выйдет не выходить!»; exception added 2026-12-08 («выход со всех устройств только при смене пароля или его восстановления» → «Да, автоматически»).

**How to apply:** security fixes keep existing sessions alive; only the password change/reset flows revoke other sessions. See [[email-codes-plan]].
