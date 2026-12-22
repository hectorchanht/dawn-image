/**
 * Coverage burn (2026-12-21): branches the Node + real-codec suites cannot
 * see — the browser init path, the non-SIMD fallback, what the resizer is
 * actually asked for, and the maxPixels check after decoding.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probeDimensions } from '../src/codecs.js';

const image = (width: number, height: number) =>
  ({ data: new Uint8ClampedArray(width * height * 4).fill(255), width, height }) as ImageData;

/** 2×1-block source: left half red, right half blue. */
function redBlue(width: number, height: number): ImageData {
  const img = image(width, height);
  for (let i = 0; i < width * height; i++) {
    const left = i % width < width / 2;
    img.data.set(left ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  }
  return img;
}

const init = vi.fn(async (_mod: WebAssembly.Module) => {});
const initResize = vi.fn(async (_mod: WebAssembly.Module) => {});
const encode = vi.fn(async (_img: ImageData, _opts?: Record<string, unknown>) => new ArrayBuffer(4));
const decodeJpeg = vi.fn(async (_buf: ArrayBuffer) => image(100, 100));
const resize = vi.fn(async (_img: ImageData, o: { width: number; height: number }) => image(o.width, o.height));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.doMock('@jsquash/webp/encode.js', () => ({ init, default: encode }));
  vi.doMock('@jsquash/jpeg/decode.js', () => ({ init, default: decodeJpeg }));
  vi.doMock('@jsquash/resize', () => ({ initResize, default: resize }));
});

afterEach(() => {
  vi.doUnmock('@jsquash/webp/encode.js');
  vi.doUnmock('@jsquash/jpeg/decode.js');
  vi.doUnmock('@jsquash/resize');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('browser (window defined)', () => {
  beforeEach(() => vi.stubGlobal('window', {}));

  it('leaves WASM loading to the codec: no filesystem preload, no init call, no warning', async () => {
    const compile = vi.spyOn(WebAssembly, 'compile');
    const warn = vi.spyOn(console, 'warn');
    const { convert } = await import('../src/index.js');
    await convert(image(4, 4), { format: 'webp', width: 2 });
    expect(encode).toHaveBeenCalledTimes(1);
    expect(resize).toHaveBeenCalledTimes(1);
    expect(compile).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalled();
    expect(initResize).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('configure() still wins', async () => {
    const mod = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    const { configure, convert } = await import('../src/index.js');
    configure({ webpEncode: mod });
    await convert(image(2, 2), { format: 'webp' });
    expect(init.mock.calls[0]![0]).toBe(mod);
  });
});

describe('WebP encoder build choice in Node', () => {
  const dir = path.dirname(createRequire(import.meta.url).resolve('@jsquash/webp'));

  it.each([
    [true, 'webp_enc_simd.wasm'],
    [false, 'webp_enc.wasm'],
  ])('SIMD support %s compiles %s', async (simd, file) => {
    vi.spyOn(WebAssembly, 'validate').mockReturnValue(simd);
    const compile = vi.spyOn(WebAssembly, 'compile');
    const { convert } = await import('../src/index.js');
    await convert(image(2, 2), { format: 'webp' });
    expect(compile).toHaveBeenCalledTimes(1);
    const given = compile.mock.calls[0]![0] as Uint8Array;
    expect(Buffer.compare(given, readFileSync(path.join(dir, 'codec/enc', file)))).toBe(0);
  });
});

describe('what reaches the resizer and encoder', () => {
  it('resizer gets final dims, the default kernel, stretch and alpha premultiply', async () => {
    const { convert } = await import('../src/index.js');
    await convert(image(8, 4), { format: 'webp', width: 4 });
    expect(resize.mock.calls[0]![1]).toEqual({
      width: 4, height: 2, method: 'lanczos3', fitMethod: 'stretch', premultiply: true, linearRGB: false,
    });
  });

  it("thumbnail honours a preset's resizeMethod and position, and overrides beat both", async () => {
    const { definePreset, thumbnail } = await import('../src/index.js');
    const preset = definePreset({
      format: 'webp', width: 2, height: 2, fit: 'cover', exact: true, position: 'right', resizeMethod: 'triangle',
    });
    await thumbnail(redBlue(16, 4), preset);
    await thumbnail(redBlue(16, 4), preset, { position: 'left', resizeMethod: 'mitchell' });
    const seen = resize.mock.calls.map(([img, o]) => [
      [...img.data.slice(0, 4)], (o as { method?: string }).method,
    ]);
    expect(seen).toEqual([
      [[0, 0, 255, 255], 'triangle'],
      [[255, 0, 0, 255], 'mitchell'],
    ]);
  });

  it("the caller's encoderOptions object is not written to", async () => {
    const encoderOptions = { webp: { method: 6 } };
    const { convert } = await import('../src/index.js');
    await convert(image(2, 2), { format: 'webp', quality: 10, encoderOptions });
    expect(encode.mock.calls[0]![1]).toEqual({ method: 6, quality: 10 });
    expect(encoderOptions).toEqual({ webp: { method: 6 } });
  });
});

/** JPEG start: optional segments, then a SOF0 declaring width × height. */
const jpeg = (width: number, height: number, ...segments: number[][]) =>
  new Uint8Array([
    0xff, 0xd8, ...segments.flat(),
    0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0,
  ]);

describe('maxPixels when the header is unreadable or lies', () => {
  it.each([
    ['unreadable', new Uint8Array([0xff, 0xd8])],
    ['understated', jpeg(2, 2)],
  ])('%s header: the decoded size is still checked', async (_name, file) => {
    const { decode, ImageTooLargeError } = await import('../src/index.js');
    await expect(decode(file, { maxPixels: 9_999 })).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(decodeJpeg).toHaveBeenCalledTimes(1); // refused after decoding, not before
    expect((await decode(file, { maxPixels: 10_000 })).width).toBe(100);
  });

  it('over-limit header: the decoder is never called', async () => {
    const { decode, ImageTooLargeError } = await import('../src/index.js');
    await expect(decode(jpeg(5000, 5000), { maxPixels: 10_000 })).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(decodeJpeg).not.toHaveBeenCalled();
  });
});

describe('probeDimensions on camera-style and extreme headers', () => {
  it('JPEG: ignores the thumbnail SOF embedded inside EXIF', () => {
    const thumb = [...jpeg(160, 120)];
    const app1 = [0xff, 0xe1, 0, thumb.length + 2, ...thumb];
    expect(probeDimensions(jpeg(4000, 3000, app1), 'jpeg')).toEqual({ width: 4000, height: 3000 });
  });

  it('JPEG: walks several maximum-size (64 KB) metadata segments', () => {
    const icc = [0xff, 0xe2, 0xff, 0xff, ...new Array<number>(65533).fill(0)];
    expect(probeDimensions(jpeg(4000, 3000, icc, icc, icc), 'jpeg')).toEqual({ width: 4000, height: 3000 });
  });

  it('PNG: a dimension with the top bit set stays positive, so the guard still trips', () => {
    const png = new Uint8Array(24).fill(0xff, 16, 24);
    expect(probeDimensions(png, 'png')).toEqual({ width: 0xffffffff, height: 0xffffffff });
  });

  it('WebP lossless: the 16384 × 16384 maximum', () => {
    const webp = new Uint8Array(30);
    webp.set([0x56, 0x50, 0x38, 0x4c], 12); // "VP8L"
    webp.set([0x2f, 0xff, 0xff, 0xff, 0xff], 20);
    expect(probeDimensions(webp, 'webp')).toEqual({ width: 16384, height: 16384 });
  });
});
