---
created: 2027-01-01
title: "Preset names such as 'constructor' skip the unknown-preset error"
area: coverage-burn
severity: low
source: .planning/audits/coverage-2027-01-01.md (B15)
---

## Problem

`thumbnail()` looks the name up with `PRESETS[preset]`, which also finds members of `Object.prototype`. `'constructor'`, `'toString'` and `'__proto__'` therefore pass the check and fail later with "encode is not a function".

## Evidence

- src/index.ts, `thumbnail()`: `PRESETS[preset]`
- test/uploads.test.ts, "preset name %s is reported as unknown"

## Fix

Look the name up with `Object.hasOwn(PRESETS, preset)`, then flip the `it.fails` cases to `it`.
