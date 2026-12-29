---
created: 2026-12-22
title: "Phone photos come out sideways, and README does not say so"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D11)
---

## Problem

JPEG EXIF orientation is ignored and the tag is lost on re-encode, so a rotated phone photo gives a sideways thumbnail. A test pins this as today's behaviour, but README is silent, although photo cards and avatars are its main use. @jsquash/jpeg already supports it through `preserveOrientation`, off by default.

## Evidence

- src/index.ts:155 (decoder called without options)
- test/pixels.test.ts:190-211
- node_modules/@jsquash/jpeg/meta.js (defaultDecodeOptions)

## Fix

Decide: rotate by default, or add an option and document it. If rotating, `maxPixels` is unaffected because width × height stays the same.
