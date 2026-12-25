---
name: legal-noncommercial-no-fop
description: "Offer/privacy name the provider as a private person, no ФОП requisites while EBox earns nothing (2026-12-11); contact email still missing"
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-11T20:49:30.247Z
---

Owner 2026-12-11: «свой фоп я не пиши ибо мы не зарабатываем на проекте». In `src/lib/legal-docs.js`, `RAW_SELLER` stays empty. Offer and policy say the provider is a private person (owner of EBox) and the service is non-commercial. Requisites must be added before any payment is introduced.

The domain ebox.org.ua has no MX record: it cannot receive mail. Mail goes out via Resend from noreply@. The documents therefore have no working contact address («Пошту для звернень буде вказано тут…»). Asked the owner for any email to publish. Once given, set `RAW_SELLER.email`.

There are no DB backups. The documents say so honestly ([[no-db-backups-yet]]). Account deletion works only by request; there is no self-service delete button.

2026-12-11 later: owner said he IS a ФОП 3rd group and is fine with a cloud КЕП from a КНЕДП partner (DepositSign / Вчасно / SmartID) instead of keys on the EBox server; asked whether he needs an extra КВЕД for that (answered: 62.01 + 63.11 advisable, no fine for missing КВЕД on single tax; NACE 2.1-UA re-filing needed in 2027).

**Why:** owner refuses to publish his ФОП while the project is free; data-protection law still needs a reachable contact.
**How to apply:** don't add FOP data unasked; when pricing appears, require requisites first; fill the email as soon as the owner names one.
