/**
 * Coverage burn (2026-12-28), real codecs: caller-supplied WASM modules (the
 * Cloudflare Workers route), pixel buffers that do not match their declared
 * size, AVIF headers the bomb guard cannot read, codec size limits, and the
 * two READMEs against the constants they document.
 * it.fails = bug confirmed; flip to it() once fixed.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { convert, decode, DEFAULT_CONVERT_OPTIONS, PRESETS, QUALITY_DEFAULTS, thumbnail } from '../src/index.js';
import { probeDimensions, type CodecKey } from '../src/codecs.js';

const FORMATS = ['webp', 'jpeg', 'png', 'avif'] as const;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const solid = (width: number, height: number, rgba = [200, 40, 40, 255]): ImageData => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { data, width, height } as ImageData;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('configure() with the real WASM (the Cloudflare Workers route)', () => {
  it('every format encodes, resizes and decodes from supplied modules, with no preload', async () => {
    const require = createRequire(import.meta.url);
    const load = (pkg: string, rel: string) =>
      new WebAssembly.Module(readFileSync(path.join(path.dirname(require.resolve(pkg)), rel)));
    const png = load('@jsquash/png', 'codec/pkg/squoosh_png_bg.wasm');
    const modules: Record<CodecKey, WebAssembly.Module> = {
      webpEncode: load('@jsquash/webp', 'codec/enc/webp_enc_simd.wasm'),
      webpDecode: load('@jsquash/webp', 'codec/dec/webp_dec.wasm'),
      jpegEncode: load('@jsquash/jpeg', 'codec/enc/mozjpeg_enc.wasm'),
      jpegDecode: load('@jsquash/jpeg', 'codec/dec/mozjpeg_dec.wasm'),
      pngEncode: png,
      pngDecode: png,
      avifEncode: load('@jsquash/avif', 'codec/enc/avif_enc.wasm'),
      avifDecode: load('@jsquash/avif', 'codec/dec/avif_dec.wasm'),
      resize: load('@jsquash/resize', 'lib/resize/pkg/squoosh_resize_bg.wasm'),
    };
    // The library decides "is this Node?" once, on import: hide Node only then.
    vi.resetModules();
    vi.stubGlobal('window', {});
    const lib = await import('../src/index.js');
    vi.unstubAllGlobals();
    lib.configure(modules);
    const compile = vi.spyOn(WebAssembly, 'compile');
    for (const format of FORMATS) {
      const out = await lib.convert(solid(32, 16), { format, width: 16 });
      const back = await lib.decode(out.data);
      expect([back.width, back.height], format).toEqual([16, 8]);
      expect(Math.abs(back.data[0]! - 200), format).toBeLessThanOrEqual(6);
    }
    expect(compile).not.toHaveBeenCalled();
  });
});

describe('ImageData whose pixels are shorter than width × height', () => {
  const short = () => ({ data: new Uint8ClampedArray(16), width: 64, height: 64 }) as ImageData;

  // BUG (data leak): nothing checks data.length. The codec reads past the
  // copied pixels into WASM memory, which still holds the previous job's
  // image, and encodes that into this caller's file.
  it.fails.each(['webp', 'jpeg', 'avif'] as const)('%s refuses it', async (format) => {
    await convert(solid(64, 64, [0, 255, 0, 255]), { format });
    await expect(convert(short(), { format })).rejects.toThrow();
  });

  it('png rejects, and the codec still works afterwards', async () => {
    await expect(convert(short(), { format: 'png' })).rejects.toThrow();
    expect((await convert(solid(4, 4), { format: 'png' })).width).toBe(4);
  });
});

describe('AVIF headers', () => {
  /** A valid AVIF with a `free` box between ftyp and meta, offsets fixed up. */
  async function padded(pad: number): Promise<Uint8Array> {
    const src = (await convert(solid(40, 24), { format: 'avif' })).data;
    const ftyp = new DataView(src.buffer, src.byteOffset).getUint32(0);
    const out = new Uint8Array(src.length + pad);
    const view = new DataView(out.buffer);
    out.set(src.subarray(0, ftyp));
    view.setUint32(ftyp, pad);
    out.set(new TextEncoder().encode('free'), ftyp + 4);
    out.set(src.subarray(ftyp), ftyp + pad);
    // iloc v0, one item, one extent: the extent offset is 18 bytes past the type.
    const extent = Buffer.from(out.buffer).indexOf('iloc') + 18;
    view.setUint32(extent, view.getUint32(extent) + pad);
    return out;
  }

  it('padding before the metadata: a real decoder accepts it, and the decoded size is still checked', async () => {
    const file = await padded(70_000);
    const { width, height } = await decode(file);
    expect([width, height]).toEqual([40, 24]);
    await expect(decode(file, { maxPixels: 100 })).rejects.toMatchObject({ name: 'ImageTooLargeError', width: 40 });
  });

  it('small padding still probes from the header', async () => {
    expect(probeDimensions(await padded(1000), 'avif')).toEqual({ width: 40, height: 24 });
  });

  // BUG: only the first 64 KiB are scanned for the size, so a bomb padded
  // like this is fully decoded before maxPixels is applied. README says it is
  // refused before its pixels are allocated.
  it.fails('padding over 64 KiB does not hide the size from the pre-decode guard', async () => {
    expect(probeDimensions(await padded(70_000), 'avif')).toEqual({ width: 40, height: 24 });
  });

  // Not a decision, just today's behaviour: 'avif' only as a compatible brand.
  it("a file whose major brand is 'mif1' is refused with the clear format error", async () => {
    const file = (await convert(solid(8, 8), { format: 'avif' })).data;
    file.set(new TextEncoder().encode('mif1'), 8);
    await expect(decode(file)).rejects.toThrow(/unsupported image format/);
  });
});

describe('encoder limits', () => {
  it.each([
    ['webp', 16384],
    ['jpeg', 65536],
  ] as const)('%s wider than the format allows (%i px) rejects, and the next job works', async (format, width) => {
    const good = await convert(solid(6, 2), { format });
    let failed = false;
    await convert(solid(width, 1), { format }).catch(() => { failed = true; });
    expect(failed).toBe(true);
    expect(Buffer.from((await convert(solid(6, 2), { format })).data).equals(Buffer.from(good.data))).toBe(true);
  });

  // BUG: MozJPEG calls exit(1); the caller gets Emscripten's bare ExitStatus
  // object ("Program terminated with exit(1)"), not an Error.
  it.fails('an oversized JPEG rejects with a real Error', async () => {
    await expect(convert(solid(65536, 1), { format: 'jpeg' })).rejects.toBeInstanceOf(Error);
  });
});

describe('caller mistakes and noise', () => {
  // BUG: untyped callers get "encode is not a function".
  it.fails('an unknown output format is named in the error', async () => {
    await expect(convert(solid(2, 2), { format: 'gif' as never })).rejects.toThrow(/gif/);
  });

  // BUG: the default quality is added even when lossless is asked for, so
  // @jsquash/avif warns about a setting the caller never made.
  it.fails('lossless AVIF does not warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await convert(solid(8, 8), { format: 'avif', encoderOptions: { avif: { lossless: true } } });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(FORMATS)('%s: decoding leaves the caller ArrayBuffer intact and reusable', async (format) => {
    const file = (await convert(solid(12, 8), { format })).data;
    const buffer = file.slice().buffer;
    const first = await decode(buffer);
    expect(Buffer.from(buffer).equals(Buffer.from(file))).toBe(true);
    expect(Buffer.from((await decode(buffer)).data).equals(Buffer.from(first.data))).toBe(true);
  });

  it('a Blob over maxPixels is refused by thumbnail()', async () => {
    const blob = new Blob([(await convert(solid(20, 20), { format: 'png' })).data as BlobPart]);
    await expect(thumbnail(blob, 'avatar', { maxPixels: 399 })).rejects.toMatchObject({ width: 20, height: 20 });
  });
});

describe.each(['README.md', 'README.en.md'])('%s matches the code', (file) => {
  const text = readFileSync(path.join(root, file), 'utf8');
  /** Cells of the table row whose first cell starts with `name`. */
  const row = (name: string): string[] => {
    const line = text.split('\n').find((l) => l.startsWith(`| \`${name}\``));
    expect(line, `row for ${name}`).toBeDefined();
    return line!.split(/(?<!\\)\|/).map((c) => c.trim());
  };

  it('preset table', () => {
    for (const [name, p] of Object.entries(PRESETS)) {
      const output = row(name)[2]!;
      expect(output.toLowerCase(), name).toContain(`${p.format} q${p.quality}`);
      expect(output, name).toContain('height' in p ? `${p.width}×${p.height}` : `${p.width}w`);
    }
  });

  it('quality defaults and option defaults', () => {
    expect(text).toContain(`WebP **${QUALITY_DEFAULTS.webp}**`);
    expect(text).toContain(`JPEG **${QUALITY_DEFAULTS.jpeg}**`);
    expect(text).toContain(`AVIF **${QUALITY_DEFAULTS.avif}**`);
    const d = DEFAULT_CONVERT_OPTIONS;
    for (const key of ['fit', 'position', 'resizeMethod', 'upscale', 'maxPixels'] as const) {
      expect(row(key)[3], key).toContain(String(d[key]));
    }
  });
});
