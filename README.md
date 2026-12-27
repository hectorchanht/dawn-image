# @dawn-studio/image

**[繁體中文](README.md) | [English](README.en.md)**

Dawn fleet 的**影像層**：以一個 async API 統合 [@jsquash](https://github.com/jamsinclair/jSquash) WASM codec（MozJPEG、libwebp、libavif、OxiPNG、Squoosh resize）。App 只 import 此 lib，永不直接 import @jsquash；因此 codec 升級、質素預設值及縮圖 recipe 均只須在一處修改。

- **單一 API** — `convert()` / `thumbnail()` / `decode()`；傳入已編碼的 bytes（ArrayBuffer / Uint8Array / Blob）或原始 ImageData，即取回編碼後的 bytes 及尺寸。來源格式由 magic bytes 判別，呼叫方無須自行記錄。
- **Browser + Workers/edge + Node** — WASM 初始化由內部處理，每個 codec 只作一次，並且 lazy。在 Node 中，lib 會從已安裝的 package 預先載入各 codec 的 WASM，再交予該 codec 的 manual-init 路徑（Emscripten 預設以 fetch 初始化，無法讀取 file:// URL）。
- **Tree-shakeable** — codec 按格式動態載入：只輸出 WebP 的 app 永不附帶 AVIF。
- **Fleet recipe 即具名 preset** — 數值存於此處，不在各 app 之內。

## 安裝

```bash
npm i @dawn-studio/image
```

## 快速開始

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

| Preset | 輸出 | 語義 |
|---|---|---|
| `thumb-sm` | WebP q75，400w | 保持長寬比，永不放大 |
| `thumb-lg` | WebP q75，640w | 保持長寬比，永不放大 |
| `og-image` | JPEG q85，1200×630 | 固定 canvas，cover 裁切，尺寸必定準確（帶文字的設計圖可覆寫為 `{ format: 'png' }`） |
| `avatar` | WebP q80，256×256 | 固定 canvas，置中正方形裁切，尺寸必定準確 |

每次呼叫均可覆寫 preset 的任何欄位，`thumbnail()` 亦接受自訂的 `Preset` object，見[選項](#選項)。

## 預設值 — 整個 fleet 的單一來源

`QUALITY_DEFAULTS`（已 export，亦可經 `@dawn-studio/image/presets` 取得）：WebP **75**、JPEG **80**、AVIF **50**（AVIF 的刻度不同：50 在觀感上約等於 WebP 75，而 bytes 約為一半）、PNG lossless。Resize 預設使用 Lanczos3（`RESIZE_METHOD`；每次呼叫可經 `resizeMethod` 指定）。在此修改一個設定，所有使用方於下次 deploy 時即會採用；切勿在 app 內重新宣告這些數值。

## 選項

`convert(input, options)` 的選填設定，預設值取自已 freeze 的
`DEFAULT_CONVERT_OPTIONS`；`decode(input, options)` 則取自已 freeze 的
`DEFAULT_DECODE_OPTIONS`（可讀取或 spread，切勿重新宣告數值）。
下列每個預設值，均為該選項出現之前 lib 的原有行為。

| 選項 | type | 預設 | 原因 |
|---|---|---|---|
| `format` | `'webp' \| 'avif' \| 'jpeg' \| 'png'` | —（必填） | 輸出格式 |
| `quality` | `number` 0–100 | `QUALITY_DEFAULTS[format]` | 每種格式的 fleet recipe；PNG 會忽略此值；優先於 `encoderOptions[format].quality` |
| `width`、`height` | `number` | — | 只給一邊 = 按比例；兩邊皆給 = 套用 `fit` |
| `fit` | `'contain' \| 'stretch' \| 'cover'` | `'contain'` | 除非明確要求，否則永不裁切或變形 |
| `position` | `'center' \| 'top' \| 'bottom' \| 'left' \| 'right' \| 'top-left' \| 'top-right' \| 'bottom-left' \| 'bottom-right' \| { x, y }` | `'center'` | `cover` 裁切保留哪一部分；`{ x, y }` 是以 0–1 分數表示的焦點（裁切以其為中心，並限制於影像範圍之內），例如人像／螢幕截圖可用 `'top'` |
| `resizeMethod` | `'triangle' \| 'catrom' \| 'mitchell' \| 'lanczos3'` | `'lanczos3'` | Squoosh 最銳利的 kernel；`triangle` 較快 |
| `upscale` | `boolean` | `true` | 明確給出尺寸，即表示呼叫方要求該尺寸；`false` 則永不將來源放大至超出原有尺寸 |
| `encoderOptions` | `{ webp?, avif?, jpeg?, png? }` | `{}`（各 codec 自身的預設值） | 按格式直接傳遞至 @jsquash codec，見下文 |
| `maxPixels` | `number` | `Infinity`（無上限） | 拒絕 width × height 超出此像素數的來源；處理不可信的上載時應設定（例如 `40_000_000`） |

### `encoderOptions` — 直接傳遞至 codec

以各 codec 自身的 option type 定型，故不會與 codec 脫節。只會使用
輸出格式所對應的一項，因此覆寫 preset 的格式時，同一個 object
仍可一併傳入。

| key | codec | 常用欄位（codec 預設值） |
|---|---|---|
| `webp` | libwebp | `lossless` 0/1（0）、`method` effort 0–6（4）、`near_lossless` 0–100（100）、`alpha_quality` |
| `avif` | libavif | `speed` 0–10（6；數值越高 = 越快、檔案越大）、`subsample`（1 = 4:2:0）、`lossless`（false）、`qualityAlpha` |
| `jpeg` | MozJPEG | `progressive`（true）、`optimize_coding`（true）、`chroma_subsample`（2）、`smoothing` |
| `png` | squoosh png | `bitDepth`（8） |

```ts
await convert(file, { format: 'avif', encoderOptions: { avif: { speed: 8 } } });      // faster AVIF
await convert(file, { format: 'webp', encoderOptions: { webp: { lossless: 1 } } });   // lossless WebP
await convert(file, { format: 'jpeg', encoderOptions: { jpeg: { progressive: false } } });
```

### `maxPixels` — decode 防護

來源過大時，`decode(input, { maxPixels })`、`convert(…, { maxPixels })` 及
`thumbnail(…, …, { maxPixels })` 會 throw `ImageTooLargeError`（附有 `width`、`height`、
`maxPixels`）。PNG、JPEG、WebP 及 AVIF 的尺寸由 header 讀取，
故 decompression bomb 在配置像素記憶體之前已被拒絕；原始 `ImageData` 輸入則直接檢查。

### `thumbnail(input, preset, overrides)`

`preset` 可為 fleet preset 名稱，**或 app 自訂的 `Preset` object**；`overrides`
接受 `Preset` 的任何欄位，另加 `maxPixels`。`Preset` 欄位：`format`、`quality`、
`width`、`height`、`fit`、`exact`（固定 canvas：必定準確輸出 width × height，
有需要時會放大；否則永不放大）、`position`、`resizeMethod`、
`encoderOptions`。未設定的欄位會採用 `DEFAULT_CONVERT_OPTIONS`。

```ts
import { definePreset, thumbnail } from '@dawn-studio/image';

// App-defined recipe: typed, frozen, reusable.
export const BANNER = definePreset({
  format: 'webp', quality: 80, width: 1500, height: 500, fit: 'cover', exact: true, position: 'top',
});
const banner = await thumbnail(file, BANNER, { maxPixels: 40_000_000 });
```

## Runtime 備註

- **Browser**：codec 會從你的 bundle 的 asset output fetch 其 .wasm；Vite/webpack 會根據 dynamic import 自動輸出這些檔案。
- **Cloudflare Workers**：WASM 經 bundler（wrangler）載入。若你的設定自行以 module 形式 import .wasm 檔案，可用 escape hatch 傳入：`configure({ webpEncode: mod, /* … */ })`（key：`webpEncode|webpDecode|jpegEncode|jpegDecode|pngEncode|pngDecode|avifEncode|avifDecode|resize`）。
- **Node**（tests、build script）：無須任何設定，見上文有關初始化的說明。

## 鳴謝

建基於 @jsquash/*（Apache-2.0，Google/Jamie Sinclair）。此 package 採用 Apache-2.0 授權，© Dawn Studio。
