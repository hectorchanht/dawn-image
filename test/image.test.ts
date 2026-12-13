import { describe, expect, it } from 'vitest';
import {
  convert,
  decode,
  definePreset,
  thumbnail,
  DEFAULT_CONVERT_OPTIONS,
  DEFAULT_DECODE_OPTIONS,
  ImageTooLargeError,
  PRESETS,
  QUALITY_DEFAULTS,
  RESIZE_METHOD,
} from '../src/index.js';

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
    expect(DEFAULT_CONVERT_OPTIONS).toEqual({
      fit: 'contain',
      resizeMethod: 'lanczos3',
      upscale: true,
      position: 'center',
      encoderOptions: {},
      maxPixels: Infinity,
    });
    expect(Object.isFrozen(DEFAULT_CONVERT_OPTIONS.encoderOptions)).toBe(true);
    expect(Object.isFrozen(DEFAULT_DECODE_OPTIONS)).toBe(true);
    expect(DEFAULT_DECODE_OPTIONS).toEqual({ maxPixels: Infinity });
    expect(DEFAULT_CONVERT_OPTIONS.maxPixels).toBe(DEFAULT_DECODE_OPTIONS.maxPixels);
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

/** Two-colour fixture: left half red, right half blue (or top/bottom). */
function halves(width: number, height: number, axis: 'x' | 'y'): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const first = axis === 'x' ? x < width / 2 : y < height / 2;
      data[i] = first ? 255 : 0;
      data[i + 2] = first ? 0 : 255;
      data[i + 3] = 255;
    }
  }
  return { data, width, height } as ImageData;
}

const pixel = async (bytes: Uint8Array, x: number, y: number) => {
  const img = await decode(bytes);
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};

describe('encoderOptions pass-through (conv-458 follow-up)', () => {
  it('webp lossless: 1 reaches the codec (VP8L chunk, pixels round-trip exactly)', async () => {
    const src = makeImageData();
    const lossy = await convert(src, { format: 'webp' });
    expect(ascii(lossy.data, 12, 16)).toBe('VP8 ');
    const lossless = await convert(src, { format: 'webp', encoderOptions: { webp: { lossless: 1 } } });
    expect(ascii(lossless.data, 12, 16)).toBe('VP8L');
    expect(Buffer.from((await decode(lossless.data)).data).equals(Buffer.from(src.data))).toBe(true);
  });

  it('jpeg progressive reaches the codec: default (MozJPEG) is progressive SOF2, progressive: false gives SOF0', async () => {
    const hasMarker = (b: Uint8Array, m: number) => b.some((v, i) => v === 0xff && b[i + 1] === m);
    const def = await convert(makeImageData(), { format: 'jpeg' });
    expect(hasMarker(def.data, 0xc2)).toBe(true);
    const seq = await convert(makeImageData(), { format: 'jpeg', encoderOptions: { jpeg: { progressive: false } } });
    expect(hasMarker(seq.data, 0xc2)).toBe(false);
    expect(hasMarker(seq.data, 0xc0) || hasMarker(seq.data, 0xc1)).toBe(true);
  });

  it('avif speed reaches the codec (different bytes than default speed 6)', async () => {
    const src = makeImageData(64, 48);
    const def = await convert(src, { format: 'avif' });
    const fast = await convert(src, { format: 'avif', encoderOptions: { avif: { speed: 10 } } });
    expect(ascii(fast.data, 8, 12)).toBe('avif');
    expect(Buffer.from(fast.data).equals(Buffer.from(def.data))).toBe(false);
  });

  it('only the output format entry applies; explicit quality wins over encoderOptions quality', async () => {
    const src = makeImageData();
    const plain = await convert(src, { format: 'webp', quality: 40 });
    const otherFmt = await convert(src, { format: 'webp', quality: 40, encoderOptions: { jpeg: { progressive: true } } });
    expect(Buffer.from(otherFmt.data).equals(Buffer.from(plain.data))).toBe(true);
    const both = await convert(src, { format: 'webp', quality: 40, encoderOptions: { webp: { quality: 95 } } });
    expect(Buffer.from(both.data).equals(Buffer.from(plain.data))).toBe(true);
    const encQ = await convert(src, { format: 'webp', encoderOptions: { webp: { quality: 40 } } });
    expect(Buffer.from(encQ.data).equals(Buffer.from(plain.data))).toBe(true);
  });

  it('thumbnail carries preset/override encoderOptions', async () => {
    const out = await thumbnail(makeImageData(800, 600), 'thumb-sm', { encoderOptions: { webp: { lossless: 1 } } });
    expect(ascii(out.data, 12, 16)).toBe('VP8L');
  });
});

describe('app-defined presets (Preset | PresetName)', () => {
  it('thumbnail accepts a Preset object', async () => {
    const banner = definePreset({ format: 'png', width: 300, height: 100, fit: 'cover', exact: true });
    const out = await thumbnail(makeImageData(800, 600), banner);
    expect([out.format, out.width, out.height]).toEqual(['png', 300, 100]);
  });

  it('definePreset freezes, and overrides still apply on top', async () => {
    const p = definePreset({ format: 'webp', quality: 60, width: 200, fit: 'contain' });
    expect(Object.isFrozen(p)).toBe(true);
    const out = await thumbnail(makeImageData(800, 600), p, { width: 100 });
    expect([out.width, out.height]).toEqual([100, 75]);
  });

  it('an unknown preset name throws a clear error', async () => {
    await expect(thumbnail(makeImageData(), 'nope' as never)).rejects.toThrow(/unknown preset/);
  });
});

describe('cover crop position', () => {
  it('default centre crop of a red|blue image keeps both halves', async () => {
    const out = await convert(halves(200, 100, 'x'), { format: 'png', width: 50, height: 50, fit: 'cover' });
    expect(await pixel(out.data, 2, 25)).toEqual([255, 0, 0]);
    expect(await pixel(out.data, 47, 25)).toEqual([0, 0, 255]);
  });

  it("position 'left' keeps the red half, 'right' the blue half", async () => {
    const left = await convert(halves(200, 100, 'x'), { format: 'png', width: 50, height: 50, fit: 'cover', position: 'left' });
    expect(await pixel(left.data, 47, 25)).toEqual([255, 0, 0]);
    const right = await convert(halves(200, 100, 'x'), { format: 'png', width: 50, height: 50, fit: 'cover', position: 'right' });
    expect(await pixel(right.data, 2, 25)).toEqual([0, 0, 255]);
  });

  it('focal point { x, y } is clamped inside the image', async () => {
    const top = await thumbnail(halves(100, 300, 'y'), 'avatar', { width: 50, height: 50, format: 'png', position: { x: 0.5, y: 0 } });
    expect(await pixel(top.data, 25, 47)).toEqual([255, 0, 0]);
    const bottom = await thumbnail(halves(100, 300, 'y'), 'avatar', {
      width: 50, height: 50, format: 'png', position: { x: 0.5, y: 5 },
    });
    expect(await pixel(bottom.data, 25, 2)).toEqual([0, 0, 255]);
  });

  it('an invalid position throws', async () => {
    await expect(convert(makeImageData(), { format: 'png', width: 10, height: 10, fit: 'cover', position: 'middle' as never }))
      .rejects.toThrow(/invalid position/);
  });
});

describe('maxPixels decode guard', () => {
  it('default is no limit', async () => {
    const out = await convert(makeImageData(120, 90), { format: 'webp' });
    expect(out.width).toBe(120);
  });

  it('refuses an over-limit source for every encoded format, from the header', async () => {
    for (const format of ['png', 'jpeg', 'webp', 'avif'] as const) {
      const enc = await convert(makeImageData(120, 90), { format });
      const err = await convert(enc.data, { format: 'webp', maxPixels: 120 * 90 - 1 }).catch((e) => e);
      expect(err, format).toBeInstanceOf(ImageTooLargeError);
      expect([err.width, err.height, err.maxPixels], format).toEqual([120, 90, 120 * 90 - 1]);
      const ok = await convert(enc.data, { format: 'png', maxPixels: 120 * 90 });
      expect(ok.width, format).toBe(120);
    }
  });

  it('header guard fires before decode (forged huge PNG header, truncated body)', async () => {
    const png = (await convert(makeImageData(4, 4), { format: 'png' })).data.slice(0, 33);
    new DataView(png.buffer).setUint32(16, 100_000);
    new DataView(png.buffer).setUint32(20, 100_000);
    await expect(decode(png, { maxPixels: 50_000_000 })).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it('guards ImageData input and thumbnail()', async () => {
    await expect(decode(makeImageData(120, 90), { maxPixels: 100 })).rejects.toBeInstanceOf(ImageTooLargeError);
    await expect(thumbnail(makeImageData(800, 600), 'thumb-sm', { maxPixels: 1000 })).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it('webp lossless (VP8L) and lossy (VP8) headers both probe', async () => {
    const ll = await convert(makeImageData(120, 90), { format: 'webp', encoderOptions: { webp: { lossless: 1 } } });
    await expect(decode(ll.data, { maxPixels: 100 })).rejects.toMatchObject({ width: 120, height: 90 });
  });
});
