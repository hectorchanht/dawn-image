---
created: 2026-12-22
title: "Changing QUALITY_DEFAULTS does not change the presets"
area: drift-audit
severity: medium
source: .planning/audits/drift-2026-12-22.md (D6)
---

## Problem

README calls `QUALITY_DEFAULTS` the single source: change a knob and every consumer picks it up. `thumb-sm` and `thumb-lg` hardcode 75 again. Checked: moving the WebP default to 20 changed `convert()` output and left `thumb-sm` byte-identical. This repeats a known pitfall: 17fafd6 fixed `RESIZE_METHOD`, an exported constant that did nothing because the value was hardcoded elsewhere.

## Evidence

- README.md:45
- src/presets.ts:62-67 (QUALITY_DEFAULTS)
- src/presets.ts:133-134 (75 twice more)
- git 17fafd6

## Fix

Use `QUALITY_DEFAULTS.webp` in the two thumb presets, or drop `quality` there so the default applies. If 75 is a fixed recipe, say so in README instead.
