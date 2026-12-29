---
created: 2026-12-28
title: "Short ImageData returns another image's pixels"
area: coverage-audit
severity: high
source: .planning/audits/coverage-2026-12-28.md (B9)
---

## Problem

`convert()` accepts a `{ data, width, height }` object whose `data` is shorter than width × height × 4. The webp, jpeg and avif encoders then read old WASM memory, so pixels from a previous job end up in this caller's file.

## Evidence

- src/index.ts, `isImageData()` and the ImageData branch of `decode()` (no length check)
- test/edges.test.ts, "ImageData whose pixels are shorter than width × height"

## Fix

Reject when `data.length !== width * height * 4`, then flip the three `it.fails` cases.
