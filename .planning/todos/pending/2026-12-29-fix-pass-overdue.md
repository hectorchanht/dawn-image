---
created: 2026-12-29
title: "Two weeks of findings and no fixes"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-29.md (E2)
---

## Problem

`src/` last changed on 2026-12-13 (1772838). Since then the audits and coverage passes have added 24 `it.fails` pins and 18 todos, and closed none. Four of those todos are high: wrong pixels, another image's pixels in the output, a decode guard that can be bypassed, and npm behind the repo. More sweeps will mostly find the same things again.

## Evidence

- `git log -- src`
- .planning/todos/pending/ (18 files before this audit)
- `it.fails` in test/

## Fix

Make the next cycle a fix pass. Suggested order: E1; the two ImageData todos together (one check in `decode()`); the `maxPixels` guard; failed codec loads; then publish.
