---
created: 2026-12-29
title: "Transparent images turn black in JPEG, including `og-image`"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-29.md (E3)
---

## Problem

JPEG has no transparency, and the lib drops alpha without filling a background. A fully transparent PNG through `og-image` came out black (0, 0, 0). The colour also depends on whether a resize runs: transparent red gave red at the original size and black when resized. Half-transparent white became solid white. README suggests PNG for graphics with text but never mentions transparency, and a logo on a transparent background is a likely `og-image` source.

## Evidence

- src/index.ts:278-285 (no flatten before encode)
- src/presets.ts:135
- README.en.md:40
- checked with a script against the built package

## Fix

Flatten onto a background before JPEG encoding, white by default with a `background` option, or document today's behaviour. Pin it with a test either way.

## Update 2027-01-01

Pinned with `it.fails` in `test/uploads.test.ts`.
