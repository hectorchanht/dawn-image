/**
 * Coverage burn (2026-12-21): what the pixels and reported numbers actually
 * are, with the real codecs — transparency, foreign PNG layouts, crop
 * corners, quality resolution, corrupt files and odd dimensions.
 * it.fails = bug confirmed; flip to it() once fixed.
 */
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { convert, decode, thumbnail, PRESETS, QUALITY_DEFAULTS } from '../src/index.js';

type RGBA = [number, number, number, number];

function paint(width: number, height: number, at: (x: number, y: number) => RGBA): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  }
  return { data, width, height } as ImageData;
}
const solid = (w: number, h: number, c: RGBA) => paint(w, h, () => c);
const gradient = (w: number, h: number) =>
  paint(w, h, (x, y) => [Math.round((x / w) * 255), Math.round((y / h) * 255), (x * 7 + y * 13) % 256, 255]);
const at = (img: ImageData, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return [...img.data.slice(i, i + 4)];
};
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** CRC-32 (PNG polynomial), local so the test does not need Node >= 22.2. */
function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** Hand-built one-row PNG, for layouts our own encoder never emits. */
function rawPng(width: number, bitDepth: number, colorType: number, row: number[], palette?: number[]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(palette ? [chunk('PLTE', Buffer.from(palette))] : []),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, ...row]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('transparency', () => {
  it('alpha survives PNG exactly, and WebP / AVIF closely', async () => {
    const src = solid(16, 16, [200, 100, 50, 128]);
    const png = await decode((await convert(src, { format: 'png' })).data);
    expect(at(png, 8, 8)).toEqual([200, 100, 50, 128]);
    for (const format of ['webp', 'avif'] as const) {
      const [r, g, b, a] = at(await decode((await convert(src, { format })).data), 8, 8);
      expect(Math.abs(a! - 128), `${format} alpha`).toBeLessThanOrEqual(2);
      for (const [got, want] of [[r, 200], [g, 100], [b, 50]]) {
        expect(Math.abs(got! - want!), `${format} colour`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('resizing does not bleed the hidden colour of transparent pixels into the edge', async () => {
    // Red shape beside fully transparent GREEN: without premultiplied
    // resampling, the soft edge turns green/yellow.
    const src = paint(64, 64, (x) => (x < 31 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
    const img = await decode((await convert(src, { format: 'png', width: 15 })).data);
    let soft = 0;
    for (let x = 0; x < img.width; x++) {
      const [, g, , a] = at(img, x, 7);
      if (a! > 16) expect(g, `green at x=${x}`).toBeLessThanOrEqual(8);
      if (a! > 16 && a! < 240) soft++;
    }
    expect(soft).toBeGreaterThan(0); // the edge under test exists
  });
});

describe('PNG layouts from other tools decode to 8-bit RGBA', () => {
  it.each([
    ['greyscale', rawPng(2, 8, 0, [10, 200]), [10, 10, 10, 255, 200, 200, 200, 255]],
    ['grey + alpha', rawPng(2, 8, 4, [10, 128, 20, 255]), [10, 10, 10, 128, 20, 20, 20, 255]],
    ['RGB', rawPng(2, 8, 2, [1, 2, 3, 4, 5, 6]), [1, 2, 3, 255, 4, 5, 6, 255]],
    ['palette', rawPng(2, 8, 3, [0, 1], [9, 8, 7, 6, 5, 4]), [9, 8, 7, 255, 6, 5, 4, 255]],
    ['16-bit RGBA', rawPng(1, 16, 6, [255, 0, 128, 0, 0, 0, 255, 255]), [255, 128, 0, 255]],
  ])('%s', async (_name, file, rgba) => {
    expect([...(await decode(file)).data]).toEqual(rgba);
  });
});

describe('cover crop corners', () => {
  // A cover crop only slides along one axis, so each corner needs a wide and
  // a tall source to prove both of its coordinates.
  it.each([
    ['top-left', 'start', 'start'],
    ['top-right', 'end', 'start'],
    ['bottom-left', 'start', 'end'],
    ['bottom-right', 'end', 'end'],
  ] as const)('%s', async (position, horizontal, vertical) => {
    const o = { format: 'png', width: 20, height: 20, fit: 'cover', position } as const;
    const side = (first: boolean): RGBA => (first ? [255, 0, 0, 255] : [0, 0, 255, 255]);
    const wide = await decode((await convert(paint(40, 20, (x) => side(x < 20)), o)).data);
    const tall = await decode((await convert(paint(20, 40, (_x, y) => side(y < 20)), o)).data);
    expect(at(wide, 10, 10)).toEqual(side(horizontal === 'start'));
    expect(at(tall, 10, 10)).toEqual(side(vertical === 'start'));
  });
});

describe('quality resolution', () => {
  it('an omitted quality encodes exactly like the documented fleet default', async () => {
    const src = gradient(64, 48);
    for (const format of ['webp', 'jpeg', 'avif'] as const) {
      const implicit = await convert(src, { format });
      const explicit = await convert(src, { format, quality: QUALITY_DEFAULTS[format] });
      expect(same(implicit.data, explicit.data), format).toBe(true);
    }
  });

  it('quality 0 is honoured, not treated as unset', async () => {
    const src = gradient(64, 48);
    const zero = await convert(src, { format: 'jpeg', quality: 0 });
    const def = await convert(src, { format: 'jpeg' });
    expect(zero.data.length).toBeLessThan(def.data.length);
  });

  it("a preset's quality reaches the encoder, and an override replaces it", async () => {
    const src = gradient(256, 256);
    const o = { format: 'webp', width: 256, height: 256 } as const;
    const preset = await thumbnail(src, 'avatar');
    expect(same(preset.data, (await convert(src, { ...o, quality: PRESETS.avatar.quality })).data)).toBe(true);
    const low = await thumbnail(src, 'avatar', { quality: 20 });
    expect(same(low.data, (await convert(src, { ...o, quality: 20 })).data)).toBe(true);
    expect(same(low.data, preset.data)).toBe(false);
  });

  // BUG: thumbnail() merges with a plain spread, so an override that is
  // present but undefined (`{ quality: opts.quality }`) erases the preset's
  // value. README: "Unset fields fall back"; fixed canvases "always exact".
  it.fails("an undefined quality override keeps the preset's quality", async () => {
    const src = gradient(256, 256);
    const preset = await thumbnail(src, 'avatar');
    const undef = await thumbnail(src, 'avatar', { quality: undefined });
    expect(same(undef.data, preset.data)).toBe(true);
  });

  it.fails('an undefined width override keeps the fixed canvas', async () => {
    const out = await thumbnail(gradient(80, 60), 'avatar', { width: undefined });
    expect([out.width, out.height]).toEqual([256, 256]);
  });
});

describe('corrupt files', () => {
  const cut = (file: Uint8Array, part: number) => file.slice(0, Math.floor(file.length * part));

  // JPEG is cut inside its headers here; see the next test for its pixels.
  it.each([['png', 0.6], ['webp', 0.6], ['avif', 0.6], ['jpeg', 0.1]] as const)(
    'a truncated %s rejects, and the codec still works afterwards',
    async (format, part) => {
      const file = (await convert(gradient(64, 64), { format })).data;
      await expect(decode(cut(file, part))).rejects.toBeDefined();
      const ok = await decode(file);
      expect([ok.width, ok.height]).toEqual([64, 64]);
    },
  );

  // Pins today's behaviour (libjpeg is lenient, nothing is documented): a
  // half-uploaded JPEG does NOT reject, it yields a full-size degraded image.
  // Callers must check upload completeness themselves.
  it('a JPEG cut inside its pixel data decodes silently to a degraded image', async () => {
    const file = (await convert(gradient(64, 64), { format: 'jpeg' })).data;
    const whole = await decode(file);
    const partial = await decode(cut(file, 0.6));
    expect([partial.width, partial.height]).toEqual([64, 64]);
    expect(same(new Uint8Array(partial.data), new Uint8Array(whole.data))).toBe(false);
  });
});

describe('EXIF orientation', () => {
  // Not a documented promise either way, so this pins today's behaviour: a
  // phone photo tagged "rotate 90°" comes out sideways, and the tag is lost
  // on re-encode. If auto-rotation is added, update this to [20, 40].
  it('is ignored: a JPEG tagged orientation 6 keeps its stored dimensions', async () => {
    const jpg = (await convert(gradient(40, 20), { format: 'jpeg' })).data;
    const app1 = [
      0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // APP1, length, "Exif\0\0"
      0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, // big-endian TIFF, one IFD entry
      0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, // Orientation = 6
      0, 0, 0, 0,
    ];
    const tagged = new Uint8Array([...jpg.slice(0, 2), ...app1, ...jpg.slice(2)]);
    // The fixture is a valid tag: the codec rotates when asked to.
    const { default: codec } = await import('@jsquash/jpeg/decode.js');
    const rotated = await codec(tagged.buffer, { preserveOrientation: true });
    expect([rotated.width, rotated.height]).toEqual([20, 40]);

    const img = await decode(tagged);
    expect([img.width, img.height]).toEqual([40, 20]);
  });
});

describe('odd dimensions and limits', () => {
  // BUG: cropToAspect() rounds the crop's short side with no floor of 1, so
  // an extreme source/target ratio asks for a 0-px crop and the resizer dies
  // with a bare WASM "unreachable". 'contain' clamps with Math.max(1, …).
  it.fails('cover crop of a very wide strip to a tall box yields the box', async () => {
    const out = await convert(solid(100, 1, [1, 2, 3, 255]), { format: 'png', width: 1, height: 10, fit: 'cover' });
    expect([out.width, out.height]).toEqual([1, 10]);
  });

  // BUG: a fractional dim (`width: cssWidth * dpr`) is only rounded on the
  // proportional paths; stretch/cover report 10.5 while the file is 10 wide.
  it.fails.each(['stretch', 'cover'] as const)(
    'fractional width with %s: reported size matches the encoded file',
    async (fit) => {
      const out = await convert(gradient(16, 16), { format: 'png', width: 10.5, height: 10, fit });
      const file = await decode(out.data);
      expect([out.width, out.height]).toEqual([file.width, file.height]);
    },
  );

  // BUG: `w * h > NaN` is always false, so maxPixels from a missing env var
  // (`Number(undefined)`) silently turns the decompression-bomb guard off.
  it.fails('maxPixels: NaN does not silently disable the guard', async () => {
    await expect(decode(solid(16, 16, [0, 0, 0, 255]), { maxPixels: NaN })).rejects.toBeInstanceOf(Error);
  });
});
