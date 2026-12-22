---
created: 2026-12-22
title: "A failed codec load is kept until reload"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D4)
---

## Problem

README promises WASM init is handled inside, once per codec. The cache stores the promise before it settles and never evicts a rejection, so one dropped chunk breaks that format for the life of the page or isolate. Coverage bug B2, no todo until now.

## Evidence

- README.md:6
- src/codecs.ts:112-146,148-182,184-205
- test/codec-loading.test.ts:122,130,138

## Fix

Delete the cache entry on rejection. @jsquash resize and png also cache their own init promise, so test a real failed load as well as the mock.
