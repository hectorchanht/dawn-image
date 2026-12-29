---
created: 2026-12-22
title: "npm serves 0.1.0 while README documents 0.3.0"
area: drift-audit
severity: high
source: .planning/audits/drift-2026-12-22.md (D3)
---

## Problem

The coverage audit recorded npm `latest` as 0.1.0 on 2026-12-21 (G2); this sweep did not query npm again. Everything under README Options (`encoderOptions`, `position`, `maxPixels`, `resizeMethod`, `upscale`, `definePreset`) came with 0.2.0 and 0.3.0, so `npm i` as documented gives a package without it. An app that passes `maxPixels` from plain JS gets no guard and no error.

## Evidence

- README.md:13,47-108
- package.json:3
- .planning/audits/coverage-2026-12-22.md (G2)
- git 17fafd6 (0.2.0), 1772838 (0.3.0)

## Fix

Fix the high items here, then publish. Add a CHANGELOG or git tags: the repo has neither, so nothing shows which version has which option.

## Update 2026-12-29

npm latest confirmed as 0.1.0. Publishing is also blocked by `2026-12-29-publish-gate-red.md`.
