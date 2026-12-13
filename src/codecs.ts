/**
 * Lazy per-format codec loading over @jsquash/*.
 *
 * Each codec's JS + WASM is imported only when a call actually needs that
 * format, so an app that only converts to WebP never ships AVIF.
 *
 * WASM initialisation is handled inside, once per codec:
 * - Browser / Workers: the codec's own default init runs (the bundler or
 *   runtime serves the .wasm asset).
 * - Node (tests, build scripts): Emscripten's default init tries to fetch
 *   a file:// URL and fails, so we read the .wasm from the installed
 *   @jsquash package, compile it, and hand the module to the codec's
 *   init() — the manual-instantiation path @jsquash explicitly supports.
 * - Exotic runtimes can pre-supply compiled modules via configure().
 */
import { RESIZE_METHOD, type ImageFormat, type ResizeMethod } from './presets.js';

export type CodecKey =
  | 'webpEncode' | 'webpDecode'
  | 'jpegEncode' | 'jpegDecode'
  | 'pngEncode' | 'pngDecode'
  | 'avifEncode' | 'avifDecode'
  | 'resize';

const overrides = new Map<CodecKey, WebAssembly.Module>();

/**
 * Advanced escape hatch: pre-supply compiled WASM modules for runtimes
 * where neither default init nor filesystem access works (e.g. a Worker
 * that imports .wasm files directly through its bundler). Optional —
 * ordinary consumers never call this.
 */
export function configure(modules: Partial<Record<CodecKey, WebAssembly.Module>>): void {
  for (const [key, mod] of Object.entries(modules)) {
    if (mod) overrides.set(key as CodecKey, mod);
  }
}

const isNode =
  typeof process !== 'undefined' &&
  !!(process as { versions?: { node?: string } }).versions?.node &&
  typeof window === 'undefined';

/** The standard wasm-feature-detect SIMD probe module. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

async function compileFromPackage(pkg: string, rel: string): Promise<WebAssembly.Module> {
  // Node-only path; the dynamic imports carry @vite-ignore so browser
  // bundlers never try to resolve node builtins for a branch they skip.
  // Resolution goes through createRequire (a real Node builtin, anchored
  // at this file) rather than import.meta.resolve, which test runners
  // that transform modules (Vite/Vitest SSR) do not implement reliably.
  const fs = await import(/* @vite-ignore */ 'node:fs');
  const path = await import(/* @vite-ignore */ 'node:path');
  const { createRequire } = await import(/* @vite-ignore */ 'node:module');
  const entry = createRequire(import.meta.url).resolve(pkg);
  const wasmPath = path.join(path.dirname(entry), rel);
  return WebAssembly.compile(fs.readFileSync(wasmPath) as BufferSource);
}

async function nodeModule(key: CodecKey): Promise<WebAssembly.Module | undefined> {
  if (!isNode) return undefined;
  try {
    switch (key) {
      case 'webpEncode':
        return await compileFromPackage(
          '@jsquash/webp',
          WebAssembly.validate(SIMD_PROBE)
            ? 'codec/enc/webp_enc_simd.wasm'
            : 'codec/enc/webp_enc.wasm',
        );
      case 'webpDecode':
        return await compileFromPackage('@jsquash/webp', 'codec/dec/webp_dec.wasm');
      case 'jpegEncode':
        return await compileFromPackage('@jsquash/jpeg', 'codec/enc/mozjpeg_enc.wasm');
      case 'jpegDecode':
        return await compileFromPackage('@jsquash/jpeg', 'codec/dec/mozjpeg_dec.wasm');
      case 'pngEncode':
      case 'pngDecode':
        return await compileFromPackage('@jsquash/png', 'codec/pkg/squoosh_png_bg.wasm');
      case 'avifEncode':
        return await compileFromPackage('@jsquash/avif', 'codec/enc/avif_enc.wasm');
      case 'avifDecode':
        return await compileFromPackage('@jsquash/avif', 'codec/dec/avif_dec.wasm');
      case 'resize':
        return await compileFromPackage('@jsquash/resize', 'lib/resize/pkg/squoosh_resize_bg.wasm');
    }
  } catch (err) {
    // Fall through to the codec's default init; its error will surface
    // with the real cause if the runtime cannot load WASM at all.
    console.warn(`@dawn-studio/image: Node WASM preload for ${key} failed, using default init`, err);
    return undefined;
  }
}

async function moduleFor(key: CodecKey): Promise<WebAssembly.Module | undefined> {
  return overrides.get(key) ?? (await nodeModule(key));
}

type EncodeFn = (data: ImageData, options?: Record<string, unknown>) => Promise<ArrayBuffer>;
type DecodeFn = (buffer: ArrayBuffer) => Promise<ImageData>;

const encodeCache = new Map<ImageFormat, Promise<EncodeFn>>();
const decodeCache = new Map<ImageFormat, Promise<DecodeFn>>();
let resizeCache: Promise<
  (data: ImageData, opts: { width: number; height: number }) => Promise<ImageData>
> | undefined;

export function loadEncoder(format: ImageFormat): Promise<EncodeFn> {
  let p = encodeCache.get(format);
  if (!p) {
    p = (async () => {
      switch (format) {
        case 'webp': {
          const m = await import('@jsquash/webp/encode.js');
          const mod = await moduleFor('webpEncode');
          if (mod) await m.init(mod);
          return m.default as EncodeFn;
        }
        case 'jpeg': {
          const m = await import('@jsquash/jpeg/encode.js');
          const mod = await moduleFor('jpegEncode');
          if (mod) await m.init(mod);
          return m.default as EncodeFn;
        }
        case 'png': {
          const m = await import('@jsquash/png/encode.js');
          const mod = await moduleFor('pngEncode');
          if (mod) await m.init(mod);
          return m.default as EncodeFn;
        }
        case 'avif': {
          const m = await import('@jsquash/avif/encode.js');
          const mod = await moduleFor('avifEncode');
          if (mod) await m.init(mod);
          return m.default as EncodeFn;
        }
      }
    })();
    encodeCache.set(format, p);
  }
  return p;
}

export function loadDecoder(format: ImageFormat): Promise<DecodeFn> {
  let p = decodeCache.get(format);
  if (!p) {
    p = (async () => {
      switch (format) {
        case 'webp': {
          const m = await import('@jsquash/webp/decode.js');
          const mod = await moduleFor('webpDecode');
          if (mod) await m.init(mod);
          return m.default as DecodeFn;
        }
        case 'jpeg': {
          const m = await import('@jsquash/jpeg/decode.js');
          const mod = await moduleFor('jpegDecode');
          if (mod) await m.init(mod);
          return m.default as DecodeFn;
        }
        case 'png': {
          const m = await import('@jsquash/png/decode.js');
          const mod = await moduleFor('pngDecode');
          if (mod) await m.init(mod);
          return m.default as DecodeFn;
        }
        case 'avif': {
          const m = await import('@jsquash/avif/decode.js');
          const mod = await moduleFor('avifDecode');
          if (mod) await m.init(mod);
          return m.default as DecodeFn;
        }
      }
    })();
    decodeCache.set(format, p);
  }
  return p;
}

export function loadResize(): Promise<
  (data: ImageData, opts: { width: number; height: number; method?: ResizeMethod }) => Promise<ImageData>
> {
  if (!resizeCache) {
    resizeCache = (async () => {
      const m = await import('@jsquash/resize');
      const mod = await moduleFor('resize');
      if (mod) await m.initResize(mod);
      const resize = m.default;
      return (data: ImageData, opts: { width: number; height: number; method?: ResizeMethod }) =>
        resize(data, {
          width: opts.width,
          height: opts.height,
          method: opts.method ?? RESIZE_METHOD,
          fitMethod: 'stretch',
          premultiply: true,
          linearRGB: false,
        });
    })();
  }
  return resizeCache;
}

/** Sniff an encoded buffer's format from its magic bytes. */
export function sniffFormat(buf: Uint8Array): ImageFormat | null {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    String.fromCharCode(buf[0]!, buf[1]!, buf[2]!, buf[3]!) === 'RIFF' &&
    String.fromCharCode(buf[8]!, buf[9]!, buf[10]!, buf[11]!) === 'WEBP'
  ) {
    return 'webp';
  }
  if (
    buf.length >= 12 &&
    String.fromCharCode(buf[4]!, buf[5]!, buf[6]!, buf[7]!) === 'ftyp' &&
    ['avif', 'avis'].includes(String.fromCharCode(buf[8]!, buf[9]!, buf[10]!, buf[11]!))
  ) {
    return 'avif';
  }
  return null;
}

/**
 * Read an encoded image's pixel dimensions from its header alone (no
 * decode), so a maxPixels guard can refuse a decompression bomb before
 * its pixels are allocated. Returns null when the header cannot be read;
 * callers then check after decoding.
 */
export function probeDimensions(
  buf: Uint8Array,
  format: ImageFormat,
): { width: number; height: number } | null {
  const u16be = (o: number) => (buf[o]! << 8) | buf[o + 1]!;
  const u32be = (o: number) => ((buf[o]! << 24) >>> 0) + (buf[o + 1]! << 16) + (buf[o + 2]! << 8) + buf[o + 3]!;
  const u24le = (o: number) => buf[o]! | (buf[o + 1]! << 8) | (buf[o + 2]! << 16);
  switch (format) {
    case 'png':
      return buf.length >= 24 ? { width: u32be(16), height: u32be(20) } : null;
    case 'jpeg': {
      let o = 2;
      while (o + 9 < buf.length) {
        if (buf[o] !== 0xff) return null;
        const marker = buf[o + 1]!;
        if (marker === 0xff) { o++; continue; } // fill byte
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { o += 2; continue; } // standalone
        const isSof =
          marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) return { height: u16be(o + 5), width: u16be(o + 7) };
        o += 2 + u16be(o + 2);
      }
      return null;
    }
    case 'webp': {
      if (buf.length < 30) return null;
      const chunk = String.fromCharCode(buf[12]!, buf[13]!, buf[14]!, buf[15]!);
      if (chunk === 'VP8X') return { width: u24le(24) + 1, height: u24le(27) + 1 };
      if (chunk === 'VP8 ') return { width: (buf[26]! | (buf[27]! << 8)) & 0x3fff, height: (buf[28]! | (buf[29]! << 8)) & 0x3fff };
      if (chunk === 'VP8L' && buf[20] === 0x2f) {
        const b = buf[21]! | (buf[22]! << 8) | (buf[23]! << 16) | (buf[24]! << 24);
        return { width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    case 'avif': {
      // Every 'ispe' (image spatial extents) box in the header; the largest
      // is the presented image (grid images carry per-tile boxes too).
      let best: { width: number; height: number } | null = null;
      const end = Math.min(buf.length - 16, 1 << 16);
      for (let o = 4; o < end; o++) {
        if (buf[o] === 0x69 && buf[o + 1] === 0x73 && buf[o + 2] === 0x70 && buf[o + 3] === 0x65) {
          const d = { width: u32be(o + 8), height: u32be(o + 12) };
          if (!best || d.width * d.height > best.width * best.height) best = d;
        }
      }
      return best;
    }
  }
}
