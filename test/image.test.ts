import { describe, expect, it } from 'vitest';
import { convert, decode, thumbnail, DEFAULT_CONVERT_OPTIONS, PRESETS, QUALITY_DEFAULTS, RESIZE_METHOD } from '../src/index.js';

/** Deterministic fixture: a 120×90 RGB gradient, generated in code. */
function makeImageData(width = 120, height = 90): ImageData {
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

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.slice(from, to));
}

describe('format signatures + dimensions', () => {
  it('encodes WebP (RIFF/WEBP) at source dimensions', async () => {
    const out = await convert(makeImageData(), { format: 'webp' });
    expect(ascii(out.data, 0, 4)).toBe('RIFF');
    expect(ascii(out.data, 8, 12)).toBe('WEBP');
    expect(out.format).toBe('webp');
    expect(out.mimeType).toBe('image/webp');
    expect(out.width).toBe(120);
    expect(out.height).toBe(90);
  });

  it('encodes JPEG (FFD8)', async () => {
    const out = await convert(makeImageData(), { format: 'jpeg' });
    expect(out.data[0]).toBe(0xff);
    expect(out.data[1]).toBe(0xd8);
    expect(out.width).toBe(120);
    expect(out.height).toBe(90);
  });

  it('encodes PNG (magic bytes)', async () => {
    const out = await convert(makeImageData(), { format: 'png' });
    expect([...out.data.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(out.width).toBe(120);
    expect(out.height).toBe(90);
  });

  it('encodes AVIF (ftypavif)', async () => {
    const out = await convert(makeImageData(), { format: 'avif' });
    expect(ascii(out.data, 4, 8)).toBe('ftyp');
    expect(ascii(out.data, 8, 12)).toBe('avif');
    expect(out.width).toBe(120);
    expect(out.height).toBe(90);
  });
});

describe('decode + round-trips', () => {
  it('decodes an encoded PNG back to the same dimensions', async () => {
    const png = await convert(makeImageData(), { format: 'png' });
    const back = await decode(png.data);
    expect(back.width).toBe(120);
    expect(back.height).toBe(90);
    expect(back.data.length).toBe(120 * 90 * 4);
  });

  it('converts encoded input (PNG bytes -> WebP) without the caller naming the source format', async () => {
    const png = await convert(makeImageData(), { format: 'png' });
    const webp = await convert(png.data, { format: 'webp' });
    expect(ascii(webp.data, 8, 12)).toBe('WEBP');
    const back = await decode(webp.data);
    expect(back.width).toBe(120);
    expect(back.height).toBe(90);
  });

  it('accepts Blob and ArrayBuffer inputs', async () => {
    const png = await convert(makeImageData(), { format: 'png' });
    const fromBuffer = await convert(png.data.buffer as ArrayBuffer, { format: 'webp' });
    expect(fromBuffer.format).toBe('webp');
    const fromBlob = await convert(new Blob([png.data]), { format: 'webp' });
    expect(fromBlob.format).toBe('webp');
  });

  it('rejects garbage bytes with a clear error', async () => {
    await expect(convert(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), { format: 'webp' }))
      .rejects.toThrow(/unsupported image format/i);
  });
});

describe('resize semantics', () => {
  it('width-only scaling keeps aspect', async () => {
    const out = await convert(makeImageData(), { format: 'webp', width: 60 });
    expect(out.width).toBe(60);
    expect(out.height).toBe(45);
  });

  it('contain fits inside the box keeping aspect', async () => {
    const out = await convert(makeImageData(), { format: 'webp', width: 100, height: 100 });
    expect(out.width).toBe(100);
    expect(out.height).toBe(75);
  });

  it('stretch forces exact dims', async () => {
    const out = await convert(makeImageData(), { format: 'webp', width: 100, height: 100, fit: 'stretch' });
    expect(out.width).toBe(100);
    expect(out.height).toBe(100);
  });
});

describe('presets', () => {
  it('thumb-sm: 800×600 source -> 400×300 WebP (the RealUFO card recipe)', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'thumb-sm');
    expect(out.format).toBe('webp');
    expect(out.width).toBe(400);
    expect(out.height).toBe(300);
    expect(ascii(out.data, 8, 12)).toBe('WEBP');
  });

  it('thumb-lg: caps at 640w', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'thumb-lg');
    expect(out.width).toBe(640);
    expect(out.height).toBe(480);
  });

  it('thumb presets never upscale a smaller source', async () => {
    const out = await thumbnail(makeImageData(500, 400), 'thumb-lg');
    expect(out.width).toBe(500);
    expect(out.height).toBe(400);
  });

  it('og-image: always exactly 1200×630 JPEG', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'og-image');
    expect(out.format).toBe('jpeg');
    expect(out.width).toBe(1200);
    expect(out.height).toBe(630);
    expect(out.data[0]).toBe(0xff);
    expect(out.data[1]).toBe(0xd8);
  });

  it('avatar: centre-square 256×256 from a landscape source', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'avatar');
    expect(out.format).toBe('webp');
    expect(out.width).toBe(256);
    expect(out.height).toBe(256);
  });

  it('avatar size is overridable', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'avatar', { width: 128, height: 128 });
    expect(out.width).toBe(128);
    expect(out.height).toBe(128);
  });

  it('preset format is overridable (og-image as PNG)', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'og-image', { format: 'png' });
    expect(out.format).toBe('png');
    expect(out.width).toBe(1200);
    expect(out.height).toBe(630);
  });
});

describe('fleet defaults — the single source', () => {
  it('pins the quality defaults', () => {
    expect(QUALITY_DEFAULTS.webp).toBe(75);
    expect(QUALITY_DEFAULTS.jpeg).toBe(80);
    expect(QUALITY_DEFAULTS.avif).toBe(50);
    expect(QUALITY_DEFAULTS.png).toBeUndefined();
  });

  it('pins the preset recipes', () => {
    expect(PRESETS['thumb-sm']).toMatchObject({ format: 'webp', quality: 75, width: 400 });
    expect(PRESETS['thumb-lg']).toMatchObject({ format: 'webp', quality: 75, width: 640 });
    expect(PRESETS['og-image']).toMatchObject({ width: 1200, height: 630 });
    expect(PRESETS.avatar).toMatchObject({ width: 256, height: 256 });
  });
});

describe('config surface (conv-458)', () => {
  it('DEFAULT_CONVERT_OPTIONS is frozen and pins the fleet defaults', () => {
    expect(Object.isFrozen(DEFAULT_CONVERT_OPTIONS)).toBe(true);
    expect(DEFAULT_CONVERT_OPTIONS).toEqual({ fit: 'contain', resizeMethod: 'lanczos3', upscale: true });
    expect(RESIZE_METHOD).toBe(DEFAULT_CONVERT_OPTIONS.resizeMethod);
  });

  it('resizeMethod reaches the resizer (different kernels give different pixels; default = lanczos3)', async () => {
    const src = makeImageData(120, 90);
    const px = async (o: object) => (await decode((await convert(src, { format: 'png', width: 37, ...o })).data)).data;
    const def = await px({});
    const lanczos = await px({ resizeMethod: 'lanczos3' });
    const triangle = await px({ resizeMethod: 'triangle' });
    expect(Buffer.from(def).equals(Buffer.from(lanczos))).toBe(true);
    expect(Buffer.from(triangle).equals(Buffer.from(lanczos))).toBe(false);
  });

  it('upscale: false keeps a small source at its size', async () => {
    const out = await convert(makeImageData(60, 45), { format: 'png', width: 120, upscale: false });
    expect([out.width, out.height]).toEqual([60, 45]);
    const up = await convert(makeImageData(60, 45), { format: 'png', width: 120 });
    expect(up.width).toBe(120);
  });
});
