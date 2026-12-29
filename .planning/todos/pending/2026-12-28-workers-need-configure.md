---
created: 2026-12-28
title: "Cloudflare Workers fail without configure()"
area: coverage-audit
severity: medium
source: .planning/audits/coverage-2026-12-28.md (G3)
---

## Problem

README says WASM loads through wrangler and offers `configure()` as an escape hatch. In local workerd (wrangler 4.177.0) every format fails without it: `Fetch API cannot load: file:///bundle/squoosh_resize_bg.wasm`. With all nine modules passed to `configure()`, all four formats work.

## Fix

State in both READMEs that Workers must import the .wasm files and call `configure()`, with a full example.
