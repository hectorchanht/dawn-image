---
created: 2026-12-29
title: "`configure()` does nothing once a codec has loaded"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-29.md (E4)
---

## Problem

Loaded codecs are cached, and the supplied modules are read only while loading. Calling `configure()` after the first `convert()` was silently ignored in a check, and an unknown key was accepted without an error. On Workers `configure()` is required, so this is easy to hit: from the code, a first call without it caches the failure (D4), and a later `configure()` cannot repair it. The comments still say that Workers use the default init and that ordinary consumers never call `configure()`. The existing Workers todo covers only the READMEs.

## Evidence

- src/codecs.ts:8-9,14,27-37 (comments and `configure`)
- src/codecs.ts:112-114,148-150,187 (caches)
- .planning/audits/coverage-2026-12-28.md (G3)

## Fix

Clear the affected cache entries in `configure()`, or throw when the codec is already loaded. Reject unknown keys. Correct the comments together with the Workers todo.

## Update 2027-01-01

Pinned with `it.fails` in `test/codec-loading.test.ts`.
