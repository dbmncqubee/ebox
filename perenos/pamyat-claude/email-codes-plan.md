---
name: email-codes-plan
description: "Owner's decisions (2026-12-08) for EBox email flows — activation, new-device code, reset link, email change, staff invite by email; sent via Resend since 2026-12-09"
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-08T23:55:04.942Z
---

Decided by the owner 2026-12-08 (built; mockups in .design-preview/email-2026-12-08/review.html):
- Sending: Resend API from noreply@ebox.org.ua, no Reply-To (owner 2026-12-09 switched from Microsoft 365, see [[product-email-m365]]); SMTP is not an option (Railway Hobby blocks it).
- Code cells: 6 cells 40×40, 12px gap (owner 2026-12-09: «отступы… как везде по сайту а не почти вплотную»).
- Signup: activation code by email. Login: email code only on a new device (trusted_devices), never for an open session. Password reset: link to a recovery page.
- Email change: email field in «Особисті дані» locked like a name field with a separate «Змінити» button → Save → dialog with code sent to the NEW address → only then the email changes; nobody is signed out.
- Staff invite: sent by email instead of link + QR; after sending the dialog shows «Запрошення надіслано» with only «Готово»; link valid 7 days; resend = new link (owner 2026-12-08).
- Password change/reset signs out all other devices automatically ([[sessions-never-expire]]).
- Password change in «Безпека» (owner 2026-12-09): no current password — «Змінити пароль» → 6-digit code to the account email → new password twice. Changing the password AND signing out other devices are allowed only from a device trusted ≥7 days (trusted_devices.created_at); the reset link from «Забули пароль?» is not gated. Device sign-out no longer asks for the password.

**Why:** owner wants verified emails and 2-step login without breaking "sessions never end".
**How to apply:** code = 6 digits, one cell per digit like the PIN in «Хто працює?» (owner 2026-12-08; reuse PinInput with length 6, digits shown); email field has a pencil icon button inside it that unlocks editing; on phones the full-screen code dialog keeps its content vertically centered (owner 2026-12-08); build locally first, deploy only after the owner's «так».
