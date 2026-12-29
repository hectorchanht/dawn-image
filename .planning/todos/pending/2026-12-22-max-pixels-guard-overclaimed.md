---
created: 2026-12-22
title: "The maxPixels bomb guard is weaker than README says"
area: drift-audit
severity: high
source: .planning/audits/drift-2026-12-22.md (D2)
---

## Problem

README says that for PNG, JPEG, WebP and AVIF a bomb is refused before its pixels are allocated. Two holes: `maxPixels: NaN` (for example from a missing env var) turns the guard off (coverage bug B7), and when `probeDimensions` returns null the image is fully decoded first and checked after. The code comment admits the second case; README does not. Seen in this sweep: an AVIF with a 70,000-byte `free` box after `ftyp` probes to null, because only the first 64 KiB are scanned. Whether the decoder accepts that padded file was not checked.

## Evidence

- README.md:87-91
- src/index.ts:131-133,150-156
- src/codecs.ts:234-239,279
- test/pixels.test.ts:235

## Fix

Reject a NaN or negative `maxPixels`. When a finite limit is set and the header cannot be read, refuse, or state the exception in README. Walk the AVIF boxes instead of scanning 64 KiB.

## Update 2026-12-29

Open question settled: the padded AVIF decodes normally, so the guard can be bypassed (B10 in coverage-2026-12-28.md). Pinned in test/edges.test.ts:112.
