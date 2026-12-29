/**
 * Coverage burn (2026-12-14): paths image.test.ts does not reach.
 * - codecs.ts sniffFormat / probeDimensions as units (the maxPixels guard
 *   trusts them; a wrong probe = a silent bypass or a false refusal).
 * - toArrayBuffer edge inputs (Uint8Array views, Node Buffer, bad types).
 * - resize branches: height-only, contain without upscale, portrait cover.
 * - documented-but-unmet behaviour is pinned with it.fails (see notes).
 */
import { describe, expect, it } from 'vitest';
import { convert, decode, ImageTooLargeError } from '../src/index.js';
import { probeDimensions, sniffFormat } from '../src/codecs.js';

function gradient(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = Math.round((x / width) * 255);
      data[i + 1] = Math.round((y / height) * 255);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return { data, width, height } as ImageData;
}

function halvesY(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const top = y < height / 2;
      data[i] = top ? 255 : 0;
      data[i + 2] = top ? 0 : 255;
      data[i + 3] = 255;
    }
  }
  return { data, width, height } as ImageData;
}

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('sniffFormat', () => {
  it('recognises each magic and rejects short / unknown buffers', () => {
    expect(sniffFormat(bytes(0xff, 0xd8))).toBe('jpeg');
    expect(sniffFormat(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png');
    expect(sniffFormat(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('webp');
    expect(sniffFormat(bytes(0, 0, 0, 0x20, 'ftypavif'))).toBe('avif');
    expect(sniffFormat(bytes(0, 0, 0, 0x20, 'ftypavis'))).toBe('avif'); // AVIF sequence brand
    expect(sniffFormat(bytes(0, 0, 0, 0x20, 'ftypheic'))).toBeNull(); // HEIC is not AVIF
    expect(sniffFormat(bytes(0x89, 'PNG'))).toBeNull(); // truncated PNG magic
    expect(sniffFormat(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull();
    expect(sniffFormat(new Uint8Array(0))).toBeNull();
  });
});

describe('probeDimensions', () => {
  it('matches real encoder output for every format (non-square, so w/h order is checked)', async () => {
    for (const format of ['png', 'jpeg', 'webp', 'avif'] as const) {
      const enc = await convert(gradient(37, 23), { format });
      expect(probeDimensions(enc.data, format), format).toEqual({ width: 37, height: 23 });
    }
  });

  it('JPEG: walks past an inserted APP1 segment and fill bytes to the SOF', async () => {
    const jpg = (await convert(gradient(37, 23), { format: 'jpeg' })).data;
    const app1 = bytes(0xff, 0xff, 0xff, 0xe1, 0x00, 0x08, 'Exif', 0, 0); // fill bytes + 8-byte APP1
    const withExif = new Uint8Array([...jpg.slice(0, 2), ...app1, ...jpg.slice(2)]);
    expect(probeDimensions(withExif, 'jpeg')).toEqual({ width: 37, height: 23 });
    // and decode still sees the same image through the guard
    await expect(decode(withExif, { maxPixels: 37 * 23 - 1 })).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it('JPEG: a broken marker stream returns null (guard falls back to post-decode)', () => {
    expect(probeDimensions(bytes(0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0), 'jpeg')).toBeNull();
    expect(probeDimensions(bytes(0xff, 0xd8), 'jpeg')).toBeNull();
  });

  it('WebP VP8X (extended) header: 24-bit minus-one canvas size', () => {
    const buf = new Uint8Array(30);
    buf.set(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8X'));
    const w = 5000 - 1;
    const h = 3000 - 1;
    buf.set([w & 0xff, (w >> 8) & 0xff, w >> 16, h & 0xff, (h >> 8) & 0xff, h >> 16], 24);
    expect(probeDimensions(buf, 'webp')).toEqual({ width: 5000, height: 3000 });
  });

  it('truncated headers return null instead of reading past the end', () => {
    expect(probeDimensions(new Uint8Array(23), 'png')).toBeNull();
    expect(probeDimensions(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '), 'webp')).toBeNull();
    expect(probeDimensions(bytes(0, 0, 0, 0x20, 'ftypavif'), 'avif')).toBeNull();
  });

  it('AVIF: the largest ispe box wins (grid images carry per-tile boxes)', () => {
    const ispe = (w: number, h: number) =>
      bytes(0, 0, 0, 20, 'ispe', 0, 0, 0, 0, w >>> 24, (w >> 16) & 0xff, (w >> 8) & 0xff, w & 0xff, h >>> 24, (h >> 16) & 0xff, (h >> 8) & 0xff, h & 0xff);
    const buf = new Uint8Array([...bytes(0, 0, 0, 0x20, 'ftypavif'), ...ispe(512, 512), ...ispe(4096, 2048), ...ispe(512, 512), ...new Uint8Array(16)]);
    expect(probeDimensions(buf, 'avif')).toEqual({ width: 4096, height: 2048 });
  });
});

describe('input types', () => {
  it('decodes a Uint8Array view that sits at an offset inside a larger buffer', async () => {
    const png = (await convert(gradient(20, 10), { format: 'png' })).data;
    const big = new Uint8Array(png.length + 64);
    big.fill(0xaa);
    big.set(png, 32);
    const view = big.subarray(32, 32 + png.length);
    const img = await decode(view);
    expect([img.width, img.height]).toEqual([20, 10]);
  });

  it('decodes a Node Buffer (pooled, non-zero byteOffset)', async () => {
    const png = (await convert(gradient(20, 10), { format: 'png' })).data;
    const buf = Buffer.from(png); // small Buffers come from the shared pool
    const img = await decode(buf);
    expect([img.width, img.height]).toEqual([20, 10]);
  });

  it('rejects an unsupported input type with a clear error', async () => {
    await expect(decode('not an image' as unknown as Uint8Array)).rejects.toThrow(/unsupported input type/);
    await expect(decode(null as unknown as Uint8Array)).rejects.toThrow(/unsupported input type/);
  });

  it('ImageTooLargeError carries a readable message and name', () => {
    const e = new ImageTooLargeError(100, 50, 1000);
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('ImageTooLargeError');
    expect(e.message).toContain('100×50 = 5000 pixels');
  });

  it('maxPixels exactly equal to the source is allowed', async () => {
    const out = await decode(gradient(10, 10), { maxPixels: 100 });
    expect(out.width).toBe(10);
  });
});

describe('resize branches', () => {
  it('height-only scaling keeps aspect', async () => {
    const out = await convert(gradient(120, 90), { format: 'png', height: 45 });
    expect([out.width, out.height]).toEqual([60, 45]);
  });

  it('height-only with upscale: false keeps a small source', async () => {
    const out = await convert(gradient(60, 45), { format: 'png', height: 90, upscale: false });
    expect([out.width, out.height]).toEqual([60, 45]);
  });

  it('contain with upscale: false keeps a small source inside a bigger box', async () => {
    const out = await convert(gradient(60, 45), { format: 'png', width: 400, height: 400, upscale: false });
    expect([out.width, out.height]).toEqual([60, 45]);
  });

  it('tiny results never collapse to 0 px', async () => {
    const out = await convert(gradient(200, 2), { format: 'png', width: 10 });
    expect([out.width, out.height]).toEqual([10, 1]);
  });

  it('no dims = source size, any fit', async () => {
    const out = await convert(gradient(33, 17), { format: 'png', fit: 'cover' });
    expect([out.width, out.height]).toEqual([33, 17]);
  });

  it('cover with only width behaves as proportional scaling (no crop)', async () => {
    const out = await convert(gradient(120, 90), { format: 'png', width: 60, fit: 'cover' });
    expect([out.width, out.height]).toEqual([60, 45]);
  });

  it("portrait cover: 'top' keeps the top half, 'bottom' the bottom half", async () => {
    const src = halvesY(40, 80);
    const px = async (position: 'top' | 'bottom') => {
      const out = await convert(src, { format: 'png', width: 20, height: 20, fit: 'cover', position });
      const img = await decode(out.data);
      const i = (10 * img.width + 10) * 4;
      return [img.data[i], img.data[i + 2]];
    };
    expect(await px('top')).toEqual([255, 0]);
    expect(await px('bottom')).toEqual([0, 255]);
  });

  it('cover crop at exactly the target size skips the resizer', async () => {
    const out = await convert(gradient(80, 40), { format: 'png', width: 40, height: 40, fit: 'cover' });
    expect([out.width, out.height]).toEqual([40, 40]);
  });

  it('convert does not mutate the caller ImageData', async () => {
    const src = gradient(80, 40);
    const before = Buffer.from(src.data);
    await convert(src, { format: 'png', width: 20, height: 20, fit: 'cover' });
    expect(Buffer.from(src.data).equals(before)).toBe(true);
    expect([src.width, src.height]).toEqual([80, 40]);
  });
});

describe('known gaps (it.fails = bug confirmed; flip to it() once fixed)', () => {
  // BUG: README says `upscale: false` "never scales a source above its size",
  // but resizeTo() only honours allowUpscale for width-only/height-only and
  // 'contain'. 'stretch' and 'cover' ignore it and upscale anyway.
  it.fails("upscale: false is honoured by fit: 'stretch'", async () => {
    const out = await convert(gradient(60, 45), { format: 'png', width: 120, height: 120, fit: 'stretch', upscale: false });
    expect(out.width).toBeLessThanOrEqual(60);
    expect(out.height).toBeLessThanOrEqual(45);
  });

  it.fails("upscale: false is honoured by fit: 'cover'", async () => {
    const out = await convert(gradient(60, 45), { format: 'png', width: 200, height: 200, fit: 'cover', upscale: false });
    expect(out.width).toBeLessThanOrEqual(60);
    expect(out.height).toBeLessThanOrEqual(45);
  });

  // BUG: cropToAspect() views the pixels as Uint32Array at data.byteOffset;
  // a caller ImageData whose data is a view at a non-4-aligned offset throws
  // a bare RangeError instead of cropping (contain/stretch paths work).
  it.fails('cover crop accepts ImageData backed by an unaligned view', async () => {
    const src = gradient(80, 40);
    const raw = new Uint8ClampedArray(src.data.length + 1);
    raw.set(src.data, 1);
    const unaligned = { data: raw.subarray(1), width: 80, height: 40 } as ImageData;
    const out = await convert(unaligned, { format: 'png', width: 20, height: 20, fit: 'cover' });
    expect([out.width, out.height]).toEqual([20, 20]);
  });
});
