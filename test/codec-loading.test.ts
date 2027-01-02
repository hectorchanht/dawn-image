/**
 * Coverage burn (2026-12-21): the lazy codec loader (src/codecs.ts).
 * The real-WASM tests only ever take its happy path in Node; here the
 * @jsquash modules are mocked so the override, fallback, caching and
 * failure paths can be observed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Smallest valid WASM module: magic + version. */
const EMPTY_WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const emptyModule = () => new WebAssembly.Module(EMPTY_WASM);

const image = (width: number, height: number) =>
  ({ data: new Uint8ClampedArray(width * height * 4).fill(255), width, height }) as ImageData;

const FORMATS = ['webp', 'jpeg', 'png', 'avif'] as const;
type Format = (typeof FORMATS)[number];
const MAGIC: Record<Format, number[]> = {
  webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  jpeg: [0xff, 0xd8],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  avif: [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
};

let loaded: string[];
let inits: Record<string, ReturnType<typeof vi.fn>>;
let encodes: Record<string, ReturnType<typeof vi.fn>>;

/** Fresh copy of the library (empty caches) with every codec mocked. */
beforeEach(() => {
  vi.resetModules();
  loaded = [];
  inits = {};
  encodes = {};
  for (const f of FORMATS) {
    const enc = `${f}Encode`;
    const dec = `${f}Decode`;
    inits[enc] = vi.fn(async () => {});
    inits[dec] = vi.fn(async () => {});
    encodes[f] = vi.fn(async () => new ArrayBuffer(4));
    vi.doMock(`@jsquash/${f}/encode.js`, () => {
      loaded.push(enc);
      return { init: inits[enc], default: encodes[f] };
    });
    vi.doMock(`@jsquash/${f}/decode.js`, () => {
      loaded.push(dec);
      return { init: inits[dec], default: async () => image(2, 2) };
    });
  }
  inits.resize = vi.fn(async () => {});
  vi.doMock('@jsquash/resize', () => {
    loaded.push('resize');
    return {
      initResize: inits.resize,
      default: async (_: ImageData, o: { width: number; height: number }) => image(o.width, o.height),
    };
  });
});

afterEach(() => {
  for (const f of FORMATS) {
    vi.doUnmock(`@jsquash/${f}/encode.js`);
    vi.doUnmock(`@jsquash/${f}/decode.js`);
  }
  vi.doUnmock('@jsquash/resize');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('per-format laziness', () => {
  it('importing the library loads no codec', async () => {
    await import('../src/index.js');
    expect(loaded).toEqual([]);
  });

  it.each(FORMATS)('raw pixels -> %s loads that encoder only (no decoder, no resizer)', async (format) => {
    const { convert } = await import('../src/index.js');
    await convert(image(2, 2), { format });
    expect(loaded).toEqual([`${format}Encode`]);
  });

  it.each(FORMATS)('decoding %s loads that decoder only', async (format) => {
    const { decode } = await import('../src/index.js');
    await decode(new Uint8Array(MAGIC[format]));
    expect(loaded).toEqual([`${format}Decode`]);
  });
});

describe('caching', () => {
  it('concurrent and later calls share one init per codec', async () => {
    const { convert } = await import('../src/index.js');
    const job = () => convert(image(4, 4), { format: 'webp', width: 2 });
    await Promise.all([job(), job(), job()]);
    await job();
    expect(inits.webpEncode).toHaveBeenCalledTimes(1);
    expect(inits.resize).toHaveBeenCalledTimes(1);
    expect(encodes.webp).toHaveBeenCalledTimes(4);
  });

  it('concurrent and later decodes share one init', async () => {
    const { decode } = await import('../src/index.js');
    const file = new Uint8Array(MAGIC.webp);
    await Promise.all([decode(file), decode(file)]);
    await decode(file);
    expect(inits.webpDecode).toHaveBeenCalledTimes(1);
  });

  // BUG: loadEncoder/loadDecoder/loadResize cache the promise before it
  // settles and never evict a rejected one. One transient failure (a dropped
  // codec chunk in the browser) breaks that format until the page reloads.
  // Two tests on purpose: the first proves the failure really is injected.
  const failOnce = () => {
    inits.webpEncode!.mockRejectedValueOnce(new Error('network blip'));
  };

  it('a codec load failure reaches the caller', async () => {
    failOnce();
    const { convert } = await import('../src/index.js');
    await expect(convert(image(2, 2), { format: 'webp' })).rejects.toThrow('network blip');
  });

  it.fails('a codec load failure is retried on the next call', async () => {
    failOnce();
    const { convert } = await import('../src/index.js');
    await convert(image(2, 2), { format: 'webp' }).catch(() => {});
    expect((await convert(image(2, 2), { format: 'webp' })).format).toBe('webp');
  });

  // Same bug, separate caches: a fix to loadEncoder alone leaves these two.
  it.fails('a decoder load failure is retried on the next call', async () => {
    inits.webpDecode!.mockRejectedValueOnce(new Error('network blip'));
    const { decode } = await import('../src/index.js');
    const file = new Uint8Array(MAGIC.webp);
    await decode(file).catch(() => {});
    expect((await decode(file)).width).toBe(2);
  });

  it.fails('a resizer load failure is retried on the next call', async () => {
    inits.resize!.mockRejectedValueOnce(new Error('network blip'));
    const { convert } = await import('../src/index.js');
    const job = () => convert(image(4, 4), { format: 'webp', width: 2 });
    await job().catch(() => {});
    expect((await job()).width).toBe(2);
  });
});

describe('configure() — caller-supplied WASM modules', () => {
  it('hands every key its own module', async () => {
    const { configure, convert, decode } = await import('../src/index.js');
    const keys = [...FORMATS.flatMap((f) => [`${f}Encode`, `${f}Decode`]), 'resize'];
    const mods = Object.fromEntries(keys.map((k) => [k, emptyModule()]));
    configure(mods);
    for (const f of FORMATS) {
      await convert(image(4, 4), { format: f, width: 2 });
      await decode(new Uint8Array(MAGIC[f]));
    }
    for (const k of keys) {
      expect(inits[k], k).toHaveBeenCalledTimes(1);
      expect(inits[k]!.mock.calls[0]![0], k).toBe(mods[k]); // identity, not equality
    }
  });

  it('an undefined entry is ignored, so Node still preloads the packaged WASM', async () => {
    const { configure, convert } = await import('../src/index.js');
    configure({ webpEncode: undefined });
    await convert(image(2, 2), { format: 'webp' });
    expect(inits.webpEncode!.mock.calls[0]![0]).toBeInstanceOf(WebAssembly.Module);
  });

  // BUG (drift audit E4): modules are read only while a codec loads, so a
  // later configure() is dropped in silence. Either fix passes here: use the
  // module, or throw.
  it.fails('configure() after the codec has loaded is used or refused, not ignored', async () => {
    const { configure, convert } = await import('../src/index.js');
    const late = emptyModule();
    await convert(image(2, 2), { format: 'webp' });
    let refused = false;
    try {
      configure({ webpEncode: late });
    } catch {
      refused = true;
    }
    await convert(image(2, 2), { format: 'webp' });
    expect(refused || inits.webpEncode!.mock.calls.some(([mod]) => mod === late)).toBe(true);
  });
});

describe('Node preload fallback', () => {
  it("warns and leaves the codec to its default init when the WASM can't be compiled", async () => {
    vi.spyOn(WebAssembly, 'compile').mockRejectedValue(new Error('no wasm here'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { convert } = await import('../src/index.js');
    const out = await convert(image(2, 2), { format: 'webp' });
    expect(out.format).toBe('webp');
    expect(inits.webpEncode).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('webpEncode');
  });
});

describe('ImageData ponyfill (Workers have no global)', () => {
  it('a cover crop works with no ImageData global and hands the encoder real pixels', async () => {
    vi.stubGlobal('ImageData', undefined);
    const { convert } = await import('../src/index.js');
    await convert(image(4, 2), { format: 'webp', width: 2, height: 2, fit: 'cover' });
    const given = encodes.webp!.mock.calls[0]![0] as ImageData;
    expect([given.width, given.height, given.data.length]).toEqual([2, 2, 16]);
    expect(given.data.every((v) => v === 255)).toBe(true);
  });
});
