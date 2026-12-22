---
created: 2026-12-22
title: "Vite, webpack and tree-shaking claims in README"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D7)
---

## Problem

README says Vite and webpack emit the WASM automatically. A default Vite build fails: @jsquash/avif's threaded encoder needs `worker: { format: 'es' }` (B8). An app that only emits WebP hits this too, because `convert()` references every codec. For the same reason "never ships AVIF" is wrong: the AVIF files are in the build output and are only not downloaded at startup. The webpack and Cloudflare Workers claims have never been run (G3, G5).

## Evidence

- README.md:7,113-114
- src/codecs.ts:4-5
- test/package.test.ts:129-133 (AVIF WASM emitted)
- test/package.test.ts:149-155

## Fix

Document the Vite setting, reword to "never downloads AVIF unless used", and test or soften the webpack and Workers lines.
