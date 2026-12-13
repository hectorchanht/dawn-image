# @dawn-studio/image

The Dawn fleet's **image layer**: one async API over the [@jsquash](https://github.com/jamsinclair/jSquash) WASM codecs (MozJPEG, libwebp, libavif, OxiPNG, Squoosh resize). Apps import this lib only — never @jsquash directly — so codec upgrades, quality defaults and thumbnail recipes change in exactly one place.

- **One API** — `convert()` / `thumbnail()` / `decode()`; hand it encoded bytes (ArrayBuffer / Uint8Array / Blob) or raw ImageData, get encoded bytes + dimensions back. Source format is sniffed from magic bytes; callers never track it.
- **Browser + Workers/edge + Node** — WASM initialisation is handled inside, once per codec, lazily. In Node the lib preloads each codec's WASM from the installed package and hands it to the codec's manual-init path (Emscripten's default fetch-based init cannot read file:// URLs).
- **Tree-shakeable** — codecs load dynamically per format: an app that only emits WebP never ships AVIF.
- **Fleet recipes as named presets** — the numbers live here, not in apps.

## Install

```bash
npm i @dawn-studio/image
```

## Quickstart

```ts
import { convert, thumbnail } from '@dawn-studio/image';

// Any supported input -> WebP at 800w, aspect kept
const webp = await convert(file, { format: 'webp', width: 800 });
// -> { data: Uint8Array, format: 'webp', mimeType: 'image/webp', width, height }

// Fleet presets
const card = await thumbnail(file, 'thumb-sm');   // 400w WebP q75 (RealUFO card recipe)
const og = await thumbnail(file, 'og-image');     // exactly 1200x630 JPEG q85, cover-cropped
const avatar = await thumbnail(file, 'avatar');   // centre-square 256x256 WebP q80
const avatar64 = await thumbnail(file, 'avatar', { width: 64, height: 64 });
```

## Presets

| Preset | Output | Semantics |
|---|---|---|
| `thumb-sm` | WebP q75, 400w | aspect kept, never upscales |
| `thumb-lg` | WebP q75, 640w | aspect kept, never upscales |
| `og-image` | JPEG q85, 1200×630 | fixed canvas, cover-crop, always exact (override `{ format: 'png' }` for designed graphics with text) |
| `avatar` | WebP q80, 256×256 | fixed canvas, centre-square crop, always exact |

Any preset field (`format`, `quality`, `width`, `height`, `fit`) can be overridden per call.

## Defaults — the fleet's single source

`QUALITY_DEFAULTS` (exported, and via `@dawn-studio/image/presets`): WebP **75**, JPEG **80**, AVIF **50** (AVIF's scale differs — 50 ≈ WebP 75 perceptually at ~half the bytes), PNG lossless. Resizing defaults to Lanczos3 (`RESIZE_METHOD`; per call via `resizeMethod`). Change a knob here and every consumer picks it up on its next deploy; do not re-declare these numbers in apps.

## Options

`convert(input, options)` — optional knobs default from the frozen
`DEFAULT_CONVERT_OPTIONS` (read or spread it; never re-declare the numbers):

| option | type | default | notes |
|---|---|---|---|
| `format` | `'webp' \| 'avif' \| 'jpeg' \| 'png'` | — (required) | output format |
| `quality` | `number` 0–100 | `QUALITY_DEFAULTS[format]` | ignored for PNG |
| `width`, `height` | `number` | — | one dim = proportional; both = `fit` applies |
| `fit` | `'contain' \| 'stretch' \| 'cover'` | `'contain'` | `cover` centre-crops to the box aspect |
| `resizeMethod` | `'triangle' \| 'catrom' \| 'mitchell' \| 'lanczos3'` | `'lanczos3'` | resize kernel |
| `upscale` | `boolean` | `true` | `false` never scales a source above its size |

`thumbnail(input, preset, overrides)` takes any preset field plus
`resizeMethod`; width-only presets never upscale, fixed-canvas presets always do.

## Runtime notes

- **Browser**: codecs fetch their .wasm from your bundle's asset output — Vite/webpack emit them automatically from the dynamic imports.
- **Cloudflare Workers**: WASM loads through the bundler (wrangler). If your setup imports .wasm files as modules yourself, pass them in with the escape hatch: `configure({ webpEncode: mod, /* … */ })` (keys: `webpEncode|webpDecode|jpegEncode|jpegDecode|pngEncode|pngDecode|avifEncode|avifDecode|resize`).
- **Node** (tests, build scripts): zero configuration — see the init note above.

## Credits

Built on @jsquash/* (Apache-2.0, Google/Jamie Sinclair). This package is Apache-2.0, © Dawn Studio.
