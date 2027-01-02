---
created: 2026-12-29
title: "A preset without `fit` stretches the image"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-29.md (E5)
---

## Problem

README says unset `Preset` fields fall back to `DEFAULT_CONVERT_OPTIONS`. `fit` does not: `thumbnail()` passes it on as undefined, which acts as `stretch`. A 100×50 source in a 40×40 preset without `fit` gave a distorted 40×40, while `convert()` with the same options gave 40×20. TypeScript requires `fit`, so this affects plain JS callers and `{ fit: undefined }` overrides.

## Evidence

- README.en.md:98-102
- src/index.ts:336 (no default) against src/index.ts:306

## Fix

Use `merged.fit ?? d.fit`. Do it with the D5 todo, which covers undefined overrides.

## Update 2027-01-01

Pinned with `it.fails` in `test/uploads.test.ts`.
