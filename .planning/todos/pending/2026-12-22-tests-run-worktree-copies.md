---
created: 2026-12-22
title: "npm test in the main checkout also runs worktree copies"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D9)
---

## Problem

Vitest excludes `node_modules` and `dist` but not `.claude/worktrees`. With one worktree open, `vitest list` on the main checkout showed 14 files instead of 7, so another session's half-done branch can turn main red or inflate its count. The duplicate sweep has the same problem there: 12 clones / 2202 lines instead of 2 / 21. `.gitignore` does not list `.claude/` either.

## Evidence

- vitest.config.ts:4-8 (no exclude)
- .gitignore:1-4

## Fix

Add `exclude: [...configDefaults.exclude, '.claude/**']` to the Vitest config and `.claude/worktrees/` to `.gitignore`.

## Update 2026-12-29

With two worktrees open, the main checkout lists 27 test files instead of 9; the duplicate sweep shows 26 clones / 4961 lines instead of 2 / 21.
