---
name: prro-legal-status
description: What Ukrainian law requires of EBox as a software ПРРО (researched 2026-12-06) — no product certification; server-held КЕП is the main legal gap
metadata:
  node_type: memory
  type: project
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-06T18:52:13.276Z
---

Researched 2026-12-06 from primary sources: Закон 265/95-ВР, Наказ Мінфіну 13 and 317, КМУ 199, Закон 2155-VIII, and the ДПС FAQ «Програмні РРО».

**No certification or approval.** No state register, КСЗІ or ДПС approval exists for a software ПРРО product. ДПС FAQ question 15 says any producer's ПРРО may be used if it works through the fiscal server and its instance is in the ПРРО register.

**Main gap: КЕП held on the server.**
- EBox stores customers' КЕП key files and passwords encrypted on the server (`server/kep.js`) and signs there.
- Закон 2155-VIII art. 19 ч.3 says only a qualified provider (КНЕДП) may manage keys on the signer's behalf. Art. 12 requires the key to be inaccessible to others.
- Lawful options: a cloud КЕП from a КНЕДП, or signing on the client device (a local agent in the Windows app).

**Other gaps found:**
- no card payment data (PAYSYS) in the receipt XML;
- no УКТ ЗЕД or excise stamps — e-stamp IDs become mandatory from 01.07.2027;
- no public offer or privacy policy on the site;
- no channel for form 2-ПРРО (fault and key-compromise notices).

**Offline limits:** EBox only warns past 36h/168h and does not block. That is fine under the martial-law exception (п.13 of the прикінцеві положення of Закон 265).

**Why:** the owner wants EBox legal and trusted by ДПС before chasing competitors ([[goal-beat-competitors]]).

**How to apply:**
- Prioritise the КЕП rework.
- When touching receipt XML, check it against the ДПС protocol: «Електронний кабінет» API version of 26.10.2026.
