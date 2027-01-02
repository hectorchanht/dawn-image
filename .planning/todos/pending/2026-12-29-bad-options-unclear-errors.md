---
created: 2026-12-29
title: "Bad options give unclear or inconsistent errors"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-29.md (E6)
---

## Problem

An unknown format gives "encode is not a function" (B12). A JPEG over 65,500 px, or a NaN width, rejects with an object that is not an `Error` (B11). Width 0 or negative silently gives a 1×1 image. Quality -1 or 150 is an "Encoding error." for WebP but is accepted for JPEG and AVIF, although README gives the range as 0-100. The two pinned bugs had no todo.

## Evidence

- test/edges.test.ts:138,145
- src/index.ts:245-250,281-285
- checked with a script against the built package

## Fix

Validate format, size and quality once at the start of `run()`, and wrap codec failures in an `Error`.

## Update 2027-01-01

`quality: NaN` is also accepted silently by WebP, JPEG and AVIF (B16). Pinned in `test/uploads.test.ts`.
