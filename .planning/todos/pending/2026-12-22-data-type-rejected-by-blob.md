---
created: 2026-12-22
title: "Output bytes do not type-check as a Blob part"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-22.md (D14)
---

## Problem

`ConvertedImage.data` is a plain `Uint8Array`. With the installed TypeScript 5.9.3, `new Blob([out.data])` is a type error, the usual next step in a browser. The repo's own test has the error, unseen because no script type-checks `test/`. `test/seams.test.ts` has two implicit-any errors as well.

## Evidence

- src/index.ts:102,287
- test/image.test.ts:91
- test/seams.test.ts:61,64
- tsconfig.json:18 (test excluded)

## Fix

Type `data` as `Uint8Array<ArrayBuffer>` (check the oldest TypeScript that consumers use), and add a type-check script that covers `test/`.
