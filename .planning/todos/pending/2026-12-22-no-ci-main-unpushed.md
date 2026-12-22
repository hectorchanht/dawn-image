---
created: 2026-12-22
title: "No CI, and local main is ahead of GitHub"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D8)
---

## Problem

Nothing runs the suite on push; the only gate is `prepublishOnly`. Local `main` was four commits ahead of `origin/main` at the start of this sweep. All six newer test files and the coverage audit are missing from GitHub `main`, so new worktrees cut from `origin/main`, and the board's duplicate sweep over GitHub mirrors, see the old tree. This session's own worktree started that way.

## Evidence

- package.json:45 (prepublishOnly)
- no .github/ directory
- git log origin/main..main: 25b595b, e7f5641, 0b6b41b, 80a5966

## Fix

Push `main`. Add one workflow: `npm ci`, `npm run build`, `npm test`, `npm run check:config-surface`.
