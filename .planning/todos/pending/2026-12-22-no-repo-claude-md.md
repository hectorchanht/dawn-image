---
created: 2026-12-22
title: "No CLAUDE.md, so repo rules are not written down"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-22.md (D16)
---

## Problem

There is no CLAUDE.md, AGENTS.md or docs/. Rules an agent needs live only in test headers and an audit: `it.fails` means a confirmed bug, a green run is not bug-free, `npm ci` comes first, `main` is the integration branch, and 17 pins must be flipped when fixed.

## Evidence

- repo root
- test/pixels.test.ts:5
- test/seams.test.ts:5
- .planning/audits/coverage-2026-12-22.md

## Fix

Add a short CLAUDE.md with those rules and the test commands, following the user's claude-md standard.

## Update 2026-12-29

There are now 24 pins. Also add the rule from `2026-12-29-readme-claims-in-two-languages.md`: README changes go into both language files.
