---
name: no-db-backups-yet
description: Owner declined DB backups for now (2026-12-08) — neither Railway volume backups nor off-site R2 copy
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-08T10:57:54.668Z
---

2026-12-08, after the security audit the owner said «давай тогда пока без бекапов» — no Railway backups, no off-site encrypted dump for now.

**Why:** owner's choice after hearing it costs cents (Railway ~$0.15/GB-month) and off-site needs their own R2 account; production DB is near-empty after [[server-wiped-2026-12-04]].

**How to apply:** don't set up backups or keep re-proposing them; it's fine to mention once when real shop data appears (first paying stores), as the remaining risk.
