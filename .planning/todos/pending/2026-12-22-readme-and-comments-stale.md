---
created: 2026-12-22
title: "Stale wording in README and code comments"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-22.md (D12)
---

## Problem

Small mismatches: README lists OxiPNG as a codec, but the lib uses @jsquash/png and @jsquash/oxipng is not a dependency (README's own table says squoosh png). The `fit` comment says cover centre-crops, but `position` has existed since 0.3.0. The `EncoderOptions` example offers `progressive: true`, which is already the default and changes nothing. The `resizeCache` type omits `method`, which its loader accepts.

## Evidence

- README.md:3 vs README.md:77
- package.json:50-56
- src/index.ts:55
- src/presets.ts:20
- src/codecs.ts:108-110 vs 184-186

## Fix

Correct the text; use `progressive: false` as the example; share one resize function type.
