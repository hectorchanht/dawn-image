---
created: 2026-12-22
title: "Copied test fixtures and hand-written detection code"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-22.md (D15)
---

## Problem

The sweep finds 2 clones / 21 lines, up from 0 before the coverage commits: the gradient fixture is copied between two suites, and the preset table is repeated in a test. The second is a deliberate pin and can stay. Two copies of library code are below the sweep's threshold or are rewrites. `SIMD_PROBE` is byte-identical to `simd()` in wasm-feature-detect, already installed through @jsquash. `sniffFormat` and `probeDimensions` are about 80 hand-written lines doing what `file-type` and `image-size` do; those two were not evaluated here.

## Evidence

- test/coverage.test.ts:13 = test/image.test.ts:16 (15 lines)
- src/presets.ts:132 = test/seams.test.ts:100 (6 lines, deliberate)
- test/pixels.test.ts:21, test/seams.test.ts:11 (more gradient variants)
- src/codecs.ts:44-48
- src/codecs.ts:207-289

## Fix

Move the fixtures to `test/fixtures.ts`. Use `simd()` from wasm-feature-detect as a direct dependency. Compare `image-size` with the hand-written probe on size, Workers support and the known AVIF gaps before replacing it.

## Update 2027-01-01

The shared fixtures now live in `test/fixtures.ts`. The copies of library code in `src/` remain.
