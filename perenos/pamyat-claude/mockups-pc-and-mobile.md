---
name: mockups-pc-and-mobile
description: EBox design flow — several variants as PC+phone screenshots → owner picks → owner tests locally → only then deploy
metadata:
  node_type: memory
  type: feedback
  originSessionId: ada149a4-dc2c-4200-92a6-6078f54c0192
  modified: 2026-12-06T20:42:05.913Z
---

Design changes in EBox go in three steps:
1. **Variants.** Show several distinct variants (2–3, plus «как сейчас») as screenshots. Each one covers PC and phone together.
2. **Owner picks.**
3. **Local test, then deploy.** Build the chosen variant locally (localhost) and let the owner test it there. Deploy to ebox.org.ua only after their OK.

**Why:** the owner said on 2026-12-02: «показывай мне сразу для варианта пк и мобильного устройства». On 2026-12-06 they added: «предложил мне несколько вариантов дизайнов по скриншотам я выбрал потом тестим их локально только потом внедряем».

**How to apply:**
- Take screenshots on desktop (1280×800) and on a phone (375×812), and send all variants in one go.
- Never build a single unasked design straight into production.
- A design step does not include a deploy, even when the owner says «делай».
- The `designer` agent (.claude/agents/designer.md) follows this flow.

Related: [[tables-centered]], [[keep-color-themes]].
