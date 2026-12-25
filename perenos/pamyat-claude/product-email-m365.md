---
name: product-email-m365
description: EBox sends codes/links via Resend from noreply@ebox.org.ua (2026-12-09); Microsoft 365 dropped for good; no «Підтримка» feature
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-08T23:07:11.463Z
---

2026-12-09 the owner dropped Microsoft 365 for EBox «навсегда» («Удали полностью все по поводу Майкрософт…») and chose **Resend** for all product mail («будем делать все на resend»).
- Why M365 failed: a new tenant's outbound mail was blocked (`550 5.7.708 traffic not accepted from this IP`) — Graph returned 202 but nothing reached Gmail etc.
- server/mail.js now calls Resend `POST https://api.resend.com/emails`; Railway vars: `RESEND_API_KEY` (owner adds) + `MAIL_FROM=noreply@ebox.org.ua` (kept). MS_* vars deleted from Railway. Tests fake Resend via `MAIL_API_BASE`.
- «Підтримка» (support form, support@, crash-report emails) removed everywhere by the owner («поддержки пока вообще не будет удали ото всюду»); table support_messages dropped in prod. Crash reports go only to the DB/server log.
- What's left on Microsoft's side is the owner's to cancel (subscription, Entra app «EBox mail», DNS records MX/autodiscover/DKIM selector CNAMEs/SPF include at imena.ua).

**Why:** owner wants codes that actually arrive, without Microsoft's new-tenant limits.
**How to apply:** don't propose Microsoft 365 or a support feature again unless the owner raises it. Codes/links/staff-invite-by-email ship only after Resend's domain is verified and the key is in Railway — otherwise registration breaks. After changing Railway vars deploy with `node scripts/deploy.mjs`. Related: [[email-codes-plan]], [[server-wiped-2026-12-04]].
