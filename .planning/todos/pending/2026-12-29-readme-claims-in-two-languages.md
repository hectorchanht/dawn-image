---
created: 2026-12-29
title: "The wrong README claims now exist in two languages"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-29.md (E7)
---

## Problem

c2d1014 translated the README without fixing the claims D2, D7 and D12 had already reported, so each correction is now needed twice. The older todos cite README.md by line number, and those lines have moved by about two. The parity test compares only numbers and defaults, so prose can drift between the languages unnoticed.

## Evidence

- README.md:5,9,92,114-115
- README.en.md:5,9,92,115-116
- test/edges.test.ts (last `describe.each`)

## Fix

Whoever takes the D2, D7, D11, D12 or Workers todo edits both files in the same commit. Put that rule in the CLAUDE.md that D16 asks for.
