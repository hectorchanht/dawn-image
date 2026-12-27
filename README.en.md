# @dawn-studio/image

**[繁體中文](README.md) | [English](README.en.md)**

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

Any preset field can be overridden per call, and `thumbnail()` also takes your own `Preset` object — see [Options](#options).

## Defaults — the fleet's single source

`QUALITY_DEFAULTS` (exported, and via `@dawn-studio/image/presets`): WebP **75**, JPEG **80**, AVIF **50** (AVIF's scale differs — 50 ≈ WebP 75 perceptually at ~half the bytes), PNG lossless. Resizing defaults to Lanczos3 (`RESIZE_METHOD`; per call via `resizeMethod`). Change a knob here and every consumer picks it up on its next deploy; do not re-declare these numbers in apps.

## Options

`convert(input, options)` — optional knobs default from the frozen
`DEFAULT_CONVERT_OPTIONS`, and `decode(input, options)` from the frozen
`DEFAULT_DECODE_OPTIONS` (read or spread them; never re-declare the numbers).
Every default below is the behaviour the lib had before the option existed.

| option | type | default | why |
|---|---|---|---|
| `format` | `'webp' \| 'avif' \| 'jpeg' \| 'png'` | — (required) | output format |
| `quality` | `number` 0–100 | `QUALITY_DEFAULTS[format]` | fleet recipe per format; ignored for PNG; wins over `encoderOptions[format].quality` |
| `width`, `height` | `number` | — | one dim = proportional; both = `fit` applies |
| `fit` | `'contain' \| 'stretch' \| 'cover'` | `'contain'` | never crops or distorts unless asked |
| `position` | `'center' \| 'top' \| 'bottom' \| 'left' \| 'right' \| 'top-left' \| 'top-right' \| 'bottom-left' \| 'bottom-right' \| { x, y }` | `'center'` | which part a `cover` crop keeps; `{ x, y }` is a focal point as fractions 0–1 (crop centred on it, clamped inside the image) — e.g. `'top'` for portraits / screenshots |
| `resizeMethod` | `'triangle' \| 'catrom' \| 'mitchell' \| 'lanczos3'` | `'lanczos3'` | sharpest Squoosh kernel; `triangle` is faster |
| `upscale` | `boolean` | `true` | explicit dims mean the caller asked for that size; `false` never scales a source above its size |
| `encoderOptions` | `{ webp?, avif?, jpeg?, png? }` | `{}` (each codec's own defaults) | per-format pass-through to the @jsquash codec — see below |
| `maxPixels` | `number` | `Infinity` (no limit) | refuse sources over width × height pixels; set it for untrusted uploads (e.g. `40_000_000`) |

### `encoderOptions` — codec pass-through

Typed with each codec's own option type, so it cannot drift from the codec. Only the
entry for the output format is used, so one object can ride along a preset whose
format you override.

| key | codec | useful fields (codec default) |
|---|---|---|
| `webp` | libwebp | `lossless` 0/1 (0), `method` effort 0–6 (4), `near_lossless` 0–100 (100), `alpha_quality` |
| `avif` | libavif | `speed` 0–10 (6; higher = faster, larger), `subsample` (1 = 4:2:0), `lossless` (false), `qualityAlpha` |
| `jpeg` | MozJPEG | `progressive` (true), `optimize_coding` (true), `chroma_subsample` (2), `smoothing` |
| `png` | squoosh png | `bitDepth` (8) |

```ts
await convert(file, { format: 'avif', encoderOptions: { avif: { speed: 8 } } });      // faster AVIF
await convert(file, { format: 'webp', encoderOptions: { webp: { lossless: 1 } } });   // lossless WebP
await convert(file, { format: 'jpeg', encoderOptions: { jpeg: { progressive: false } } });
```

### `maxPixels` — decode guard

`decode(input, { maxPixels })`, `convert(…, { maxPixels })` and
`thumbnail(…, …, { maxPixels })` throw `ImageTooLargeError` (`width`, `height`,
`maxPixels` on it) when the source is too big. For PNG, JPEG, WebP and AVIF the
dimensions are read from the header, so a decompression bomb is refused before its
pixels are allocated; raw `ImageData` input is checked directly.

### `thumbnail(input, preset, overrides)`

`preset` is a fleet preset name **or an app-defined `Preset` object**; `overrides`
takes any `Preset` field plus `maxPixels`. `Preset` fields: `format`, `quality`,
`width`, `height`, `fit`, `exact` (fixed canvas: always exactly width × height,
upscaling if needed; otherwise never upscales), `position`, `resizeMethod`,
`encoderOptions`. Unset fields fall back to `DEFAULT_CONVERT_OPTIONS`.

```ts
import { definePreset, thumbnail } from '@dawn-studio/image';

// App-defined recipe: typed, frozen, reusable.
export const BANNER = definePreset({
  format: 'webp', quality: 80, width: 1500, height: 500, fit: 'cover', exact: true, position: 'top',
});
const banner = await thumbnail(file, BANNER, { maxPixels: 40_000_000 });
```

## Runtime notes

- **Browser**: codecs fetch their .wasm from your bundle's asset output — Vite/webpack emit them automatically from the dynamic imports.
- **Cloudflare Workers**: WASM loads through the bundler (wrangler). If your setup imports .wasm files as modules yourself, pass them in with the escape hatch: `configure({ webpEncode: mod, /* … */ })` (keys: `webpEncode|webpDecode|jpegEncode|jpegDecode|pngEncode|pngDecode|avifEncode|avifDecode|resize`).
- **Node** (tests, build scripts): zero configuration — see the init note above.

## Credits

Built on @jsquash/* (Apache-2.0, Google/Jamie Sinclair). This package is Apache-2.0, © Dawn Studio.
