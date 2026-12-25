---
name: startup-time-findings
description: Measured 2026-12-15 — codeCache in Electron gives ~1 %, not worth an installer; the real start cost is reading rows from IndexedDB
metadata:
  type: project
---

Windows app start, measured 2026-12-15 on a large test network (30k products, 39 MB shift history): 3.3 s to a working cash desk.
- `codeCache: true` for the `app` scheme: 3.32 → 3.29 s (4× slower CPU: 9.17 → 9.08 s). Serving files with readFile instead of net.fetch: no difference.
- The wait is `readAll` in `src/lib/device-storage.js`: 1.2–1.65 s for one IndexedDB record per item. The same data in packs of 500 read in ~0.3 s (0.6–0.7 s with JSON.parse).

**Why:** the owner asked to measure before making an installer ([[desktop-release-only-shell]]).
**How to apply:** don't re-propose codeCache or file serving. To speed up the start, change how rows are stored on the device (site change, no installer); it needs a safe migration of the cart and unsent queue.

**2026-12-15, later:** owner said «Да, делай» → packs copy implemented (`src/lib/device-packs.js`, deployed 2026-12-15, commit 3d6b656). 30,000 products: site 2.4 → 1.3 s, Electron 2.3 → 1.2 s. Lessons: never read inside the write transaction (writes right before page close got lost, 2 of 40); run the random crash test on many seeds, one seed hid two problems; an empty pack must never exist.
