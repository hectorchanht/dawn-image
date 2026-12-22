---
created: 2026-12-22
title: "Lossless AVIF always logs a warning"
area: drift-audit
severity: low
source: .planning/audits/drift-2026-12-22.md (D13)
---

## Problem

README offers `lossless` for AVIF. The lib always adds a default quality of 50, so @jsquash/avif warns that the quality setting is ignored even when the caller never set one. Seen in this sweep.

## Evidence

- README.md:75
- src/index.ts:283-284
- node_modules/@jsquash/avif/encode.js (lossless branch)

## Fix

Do not add the default quality when `encoderOptions.avif.lossless` is true.
