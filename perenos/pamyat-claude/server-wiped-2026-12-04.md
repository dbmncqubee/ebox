---
name: server-wiped-2026-12-04
description: "Production ebox.org.ua was wiped to zero on 2026-12-04 at the owner's request; old ebox-web project slated for deletion"
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-08T20:01:28.485Z
---

On 2026-12-04 the owner asked to start EBox "from 0": every table on the production Railway project «ebox» (ebox.org.ua) was truncated — accounts, networks, records, stock, photos, KEP orgs, fiscal registers, installers — and installer 0.1.34 was uploaded fresh. No open shifts existed at the time. The owner asked again the same evening (~22:45): everything wiped a second time (incl. the account they had re-registered and a ~6 900-product import), then installer 0.1.38 uploaded.

The old Railway project «ebox-web» (pre-2026-12-02 server, still holding an old copy of all data) is to be deleted entirely — the owner said to keep only «ebox». Deleting it from Claude was blocked by the permission classifier, so the owner runs it themselves.

Wiped a third time on 2026-12-08 («удаляй базу полностью», confirmed once more in chat): all tables truncated except desktop_releases/desktop_chunks (installer kept); no open shifts or unsent offline docs. Access was via a dedicated passphrase-less key `~/.ssh/railway_ebox`, registered in Railway as «ebox-railway» with the owner's OK (they don't remember the passphrase of id_ed25519): `railway ssh -i C:\Users\dbmncqubee\.ssh\railway_ebox -- "…"`; a node script must sit inside /app to find `pg`.

**Why:** owner wanted a clean start after the redesign and rules audit.
**How to apply:** don't expect old accounts, test accounts or ФОРСАЖ data on production any more; the test account in .claude/test-account.json may no longer exist and has to be re-registered. Production DB is reachable only via `railway ssh` (Postgres has no public URL); the owner's own SSH key has a passphrase.
