/**
 * Coverage gap pass (2026-12-22), real codecs: raw pixels that are a view
 * into a bigger buffer, parallel jobs, recovery after a WASM panic, and
 * inputs no earlier suite feeds in.
 * it.fails = bug confirmed; flip to it() once fixed.
 */
import { describe, expect, it } from 'vitest';
import { convert, decode, definePreset, PRESETS, thumbnail } from '../src/index.js';
import { probeDimensions } from '../src/codecs.js';

const gradient = (width: number, height: number, seed = 0): ImageData => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    data.set([(x * 9 + seed) % 256, (y * 11 + seed) % 256, (x + y) % 256, 255], i * 4);
  }
  return { data, width, height } as ImageData;
};
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => Buffer.from(a).equals(Buffer.from(b));

/** The same pixels, held as a 4-byte-aligned view inside a larger buffer. */
function asView(img: ImageData): ImageData {
  const pool = new Uint8ClampedArray(img.data.length + 512);
  pool.set(img.data, 256);
  return { data: pool.subarray(256, 256 + img.data.length), width: img.width, height: img.height } as ImageData;
}

describe('ImageData whose pixels are a view into a larger buffer', () => {
  const src = gradient(16, 16);

  it('the fixture is the same image', () => {
    const view = asView(src);
    expect(view.data.byteOffset).toBe(256);
    expect(same(view.data, src.data)).toBe(true);
  });

  it.each(['webp', 'jpeg'] as const)('%s encodes the view, not the buffer behind it', async (format) => {
    expect(same((await convert(asView(src), { format })).data, (await convert(src, { format })).data)).toBe(true);
  });

  // BUG: @jsquash png/avif encode and resize read `data.data.buffer` from
  // byte 0, ignoring byteOffset/length. isImageData() lets such a view
  // through uncopied, so PNG dies with a bare WASM "unreachable" while AVIF
  // and every resize SILENTLY return shifted, wrong pixels.
  it.fails.each(['png', 'avif'] as const)('%s encodes the view, not the buffer behind it', async (format) => {
    expect(same((await convert(asView(src), { format })).data, (await convert(src, { format })).data)).toBe(true);
  });

  it.fails('resizing reads the view, not the buffer behind it', async () => {
    const o = { format: 'webp', width: 8 } as const;
    expect(same((await convert(asView(src), o)).data, (await convert(src, o)).data)).toBe(true);
  });
});

describe('shared WASM instances', () => {
  it('parallel jobs give the same bytes as the same jobs run one by one', async () => {
    const jobs = (['webp', 'jpeg', 'png', 'avif'] as const).flatMap((format) =>
      [0, 50, 100].map((seed) => () => convert(gradient(40 + seed, 30, seed), { format, width: 20 + seed / 10 })),
    );
    const serial = [];
    for (const job of jobs) serial.push(await job());
    const parallel = await Promise.all(jobs.map((job) => job()));
    parallel.forEach((out, i) => expect(same(out.data, serial[i]!.data), `job ${i}`).toBe(true));
  });

  it('a bad size rejects, and the resizer still works for the next caller', async () => {
    const src = gradient(16, 16);
    const o = { format: 'png', width: 8 } as const;
    const before = await convert(src, o);
    for (const width of [0, -5, NaN]) {
      await expect(convert(src, { format: 'png', width, height: 10, fit: 'stretch' }), `${width}`).rejects.toBeInstanceOf(Error);
      expect(same((await convert(src, o)).data, before.data), `after ${width}`).toBe(true);
    }
  });
});

describe('less common sources', () => {
  it('a greyscale JPEG decodes to opaque RGBA', async () => {
    const grey = await convert(gradient(16, 16), { format: 'jpeg', encoderOptions: { jpeg: { color_space: 1 } } });
    // Really one component: byte 9 of the SOF segment.
    const sof = grey.data.findIndex((v, i) => v === 0xff && (grey.data[i + 1] === 0xc0 || grey.data[i + 1] === 0xc2));
    expect(grey.data[sof + 9]).toBe(1);
    const { data } = await decode(grey.data);
    expect(data.length).toBe(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) {
      expect([data[i + 1], data[i + 2], data[i + 3]]).toEqual([data[i], data[i], 255]);
    }
  });

  it('WebP with an unknown first chunk probes to null', () => {
    const buf = new Uint8Array(30).fill(1);
    buf.set(new TextEncoder().encode('RIFF0000WEBPJUNK'));
    expect(probeDimensions(buf, 'webp')).toBeNull();
  });
});

describe('fleet preset recipes', () => {
  it('every field matches the README table', () => {
    // Written out by hand on purpose: these numbers must not follow the source.
    const recipe = (format: string, quality: number, fit: string, width: number, height?: number, exact?: true) =>
      ({ format, quality, fit, width, height, exact });
    expect(PRESETS).toEqual({
      'thumb-sm': recipe('webp', 75, 'contain', 400),
      'thumb-lg': recipe('webp', 75, 'contain', 640),
      'og-image': recipe('jpeg', 85, 'cover', 1200, 630, true),
      avatar: recipe('webp', 80, 'cover', 256, 256, true),
    });
  });
});

describe('presets without `exact`', () => {
  // BUG: README says a preset "otherwise never upscales". Same cause as
  // `upscale: false` with cover/stretch (coverage.test.ts), reached through
  // thumbnail().
  it.fails('a cover preset does not upscale a small source', async () => {
    const preset = definePreset({ format: 'png', width: 64, height: 64, fit: 'cover' });
    const out = await thumbnail(gradient(16, 16), preset);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(16);
  });
});
