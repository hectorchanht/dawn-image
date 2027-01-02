/**
 * Coverage burn (2027-01-01), real codecs: what users actually upload —
 * private metadata, animated files, headers that lie, transparent logos,
 * 1 px images — and option values that arrive from a URL or plain JS.
 * it.fails = bug confirmed; flip to it() once fixed.
 */
import { describe, expect, it } from 'vitest';
import { convert, decode, thumbnail } from '../src/index.js';
import { at, paint, pngChunk, riffChunk, solid, u24le, vp8x, webpFile } from './fixtures.js';

const FORMATS = ['webp', 'jpeg', 'png', 'avif'] as const;
const SECRET = 'GPS-22.3193N-114.1694E';

/** The image chunks of a real WebP (everything after the RIFF/WEBP header). */
const webpBody = async (width: number, height: number) =>
  (await convert(solid(width, height), { format: 'webp' })).data.subarray(12);

describe('private metadata in the source never reaches the output', () => {
  const sources = {
    'JPEG EXIF': async () => {
      const jpg = (await convert(solid(16, 16), { format: 'jpeg' })).data;
      const exif = Buffer.from(`Exif\0\0${SECRET}`);
      return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpg.subarray(2)]);
    },
    'PNG tEXt': async () => {
      const png = (await convert(solid(16, 16), { format: 'png' })).data;
      const text = pngChunk('tEXt', Buffer.from(`Comment\0${SECRET}`));
      return Buffer.concat([png.subarray(0, 33), text, png.subarray(33)]); // 33 = signature + IHDR
    },
    'WebP EXIF': async () =>
      webpFile(vp8x(8, 16, 16), await webpBody(16, 16), riffChunk('EXIF', Buffer.from(SECRET))),
  };

  it.each(Object.entries(sources))('%s', async (_name, make) => {
    const file = await make();
    expect(Buffer.from(file).includes(SECRET)).toBe(true);
    for (const format of FORMATS) {
      const out = await convert(file, { format });
      expect(out.width, format).toBe(16); // the source really decoded
      expect(Buffer.from(out.data).includes(SECRET), format).toBe(false);
    }
  });
});

describe('files whose header and pixels disagree', () => {
  it('control: an honest extended WebP decodes', async () => {
    const img = await decode(webpFile(vp8x(0, 64, 32), await webpBody(64, 32)), { maxPixels: 64 * 32 });
    expect([img.width, img.height]).toEqual([64, 32]);
  });

  // A tiny declared size passes the header check, so the codec itself has to
  // refuse the bigger picture inside.
  it('WebP: a 1×1 canvas around a 64×32 image is refused', async () => {
    await expect(decode(webpFile(vp8x(0, 1, 1), await webpBody(64, 32)), { maxPixels: 100 })).rejects.toThrow();
  });

  it('AVIF: a declared 1×1 around a 64×32 image is refused', async () => {
    const file = Buffer.from((await convert(solid(64, 32), { format: 'avif' })).data);
    const ispe = file.indexOf('ispe');
    expect([file.readUInt32BE(ispe + 8), file.readUInt32BE(ispe + 12)]).toEqual([64, 32]);
    file.writeUInt32BE(1, ispe + 8);
    file.writeUInt32BE(1, ispe + 12);
    await expect(decode(file, { maxPixels: 100 })).rejects.toThrow();
  });
});

describe('animated WebP', () => {
  // Not a documented promise: pins today's behaviour. If first-frame support
  // is added, expect 64×32 here instead.
  it('rejects, and the next still image decodes', async () => {
    const still = await webpBody(64, 32);
    const frame = riffChunk('ANMF', Buffer.from([0, 0, 0, 0, 0, 0, ...u24le(63), ...u24le(31), 100, 0, 0, 0, ...still]));
    const file = webpFile(vp8x(2, 64, 32), riffChunk('ANIM', Buffer.alloc(6)), frame, frame);
    await expect(decode(file)).rejects.toThrow(/decod/i);
    expect((await decode(webpFile(still))).width).toBe(64);
  });
});

describe('1×1 images', () => {
  it.each(FORMATS)('%s round-trips', async (format) => {
    const img = await decode((await convert(solid(1, 1), { format })).data);
    expect([img.width, img.height]).toEqual([1, 1]);
    at(img, 0, 0).forEach((v, i) => expect(Math.abs(v - [200, 40, 40, 255][i]!)).toBeLessThanOrEqual(6));
  });
});

describe('transparent source to JPEG', () => {
  // BUG (drift audit E3): alpha is dropped with no background filled in, so
  // the colour shown is whatever the resizer left behind. These do not assume
  // white is the chosen background.
  const logo = () => paint(64, 64, (x, y) => (x > 16 && x < 48 && y > 16 && y < 48 ? [20, 20, 20, 255] : [255, 255, 255, 0]));
  const corner = async (out: { data: Uint8Array }) => at(await decode(out.data), 1, 1);

  it.fails('the background colour does not depend on whether a resize ran', async () => {
    const full = await corner(await convert(logo(), { format: 'jpeg' }));
    const small = await corner(await convert(logo(), { format: 'jpeg', width: 32 }));
    full.forEach((v, i) => expect(Math.abs(v - small[i]!)).toBeLessThanOrEqual(8));
  });

  it.fails('a dark logo stays visible in og-image', async () => {
    const img = await decode((await thumbnail(logo(), 'og-image')).data);
    const contrast = Math.abs(at(img, 20, 315)[0]! - at(img, 600, 315)[0]!);
    expect(contrast).toBeGreaterThan(60);
  });
});

describe('option values from a URL or plain JS', () => {
  // BUG: PRESETS[name] also finds Object.prototype members, so these skip the
  // "unknown preset" check and die later with "encode is not a function".
  it.fails.each(['constructor', 'toString', '__proto__'])('preset name %s is reported as unknown', async (name) => {
    await expect(thumbnail(solid(4, 4), name as never)).rejects.toThrow(/unknown preset/);
  });

  // BUG: Number('abc') is NaN, which each codec turns into its own arbitrary
  // quality. Like maxPixels: NaN, nothing says so.
  it.fails.each(['webp', 'jpeg', 'avif'] as const)('%s refuses quality NaN', async (format) => {
    await expect(convert(solid(8, 8), { format, quality: NaN })).rejects.toThrow();
  });

  // BUG (drift audit E5): README says unset Preset fields use the convert()
  // defaults; an unset fit stretches instead.
  it.fails("a preset without fit uses the default 'contain'", async () => {
    const out = await thumbnail(solid(100, 50), { format: 'png', width: 40, height: 40 } as never);
    expect([out.width, out.height]).toEqual([40, 20]);
  });
});
