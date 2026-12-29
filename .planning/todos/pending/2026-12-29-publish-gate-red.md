---
created: 2026-12-29
title: "The publish gate fails, so 0.3.0 cannot be released"
area: drift-audit
severity: high
source: .planning/audits/drift-2026-12-29.md (E1)
---

## Problem

`npm run check:config-surface` exits with "README has no Options / Configuration / Settings heading". It passed on 2026-12-22. c2d1014 made README.md Chinese and renamed the heading to `選項`; the checker wants an English word. `prepublishOnly` runs the check, so `npm publish` stops there. The coverage audit recorded this as B14 without a todo. Any other repo that uses this checker and gets a Chinese README will hit the same failure.

## Evidence

- README.md:43,49
- package.json `prepublishOnly` and `check:config-surface`
- `readmeHeadingPattern` in dawn-test-kit 543b7b8, dist/config-surface.js

## Fix

Change the heading to `選項 Options` and update the `#選項` link. In a scratch copy the heading change alone made the check pass. Teaching dawn-test-kit the Chinese heading would fix it for all repos.
