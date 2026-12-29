---
created: 2026-12-22
title: "Raw ImageData that is a view gives wrong pixels"
area: drift-audit
severity: high
source: .planning/audits/drift-2026-12-22.md (D1)
---

## Problem

README says callers can hand in raw ImageData. When its `data` is a view into a larger buffer, AVIF encode and every resize silently return shifted pixels, PNG encode dies with WASM `unreachable`, and an unaligned view throws in the cover crop. Coverage bug B1, which had no todo.

## Evidence

- README.md:5
- src/index.ts:111-120 (isImageData lets the view through)
- src/index.ts:138-141 (returned uncopied)
- src/index.ts:218
- test/seams.test.ts:46,50
- test/coverage.test.ts:215

## Fix

In `decode()`, copy the pixels when the view does not cover its whole buffer. Then flip the four `it.fails` cases to `it`.
