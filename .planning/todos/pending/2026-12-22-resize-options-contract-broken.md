---
created: 2026-12-22
title: "upscale, exact and override rules do not hold"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D5)
---

## Problem

README: `upscale: false` never scales a source above its size, and presets without `exact` never upscale. Both are ignored by `cover` and `stretch` (B3). An override that is present but `undefined` erases the preset's value (B4). A cover crop of an extreme ratio asks for 0 px and panics (B5). Fractional sizes with `stretch` or `cover` report a size that differs from the file (B6).

## Evidence

- README.md:41,62,97-99
- src/index.ts:243-257 (cover and stretch never read allowUpscale)
- src/index.ts:329 (plain spread)
- src/index.ts:212-213 (no floor of 1)
- src/index.ts:262,290
- test/coverage.test.ts:200,206
- test/seams.test.ts:113
- test/pixels.test.ts:151,158,217,224

## Fix

Round and clamp sizes to at least 1 once, before the fit branches. Apply `allowUpscale` in all three fits. Skip `undefined` keys when merging overrides. Then flip the eight `it.fails` cases.
