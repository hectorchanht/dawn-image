---
created: 2026-12-22
title: "Vitest 2 has critical advisories, and vite is undeclared"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D10)
---

## Problem

`npm audit` reports 6 vulnerabilities (3 critical, through tinypool; 3 moderate, through esbuild and vite). All shown are in the Vitest 2 dev toolchain, not in what apps install. The offered fix is Vitest 5, a breaking change. `test/package.test.ts` imports `vite`, which package.json does not declare, so that upgrade can change or remove the version under test.

## Evidence

- package.json:57-61
- test/package.test.ts:11

## Fix

Upgrade Vitest and add `vite` to devDependencies in the same change. Check that the browser bundle tests still mean the same on the new Vite.
