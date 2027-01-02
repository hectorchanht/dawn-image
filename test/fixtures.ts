/** Shared test fixtures. Look here before writing a pixel or file helper. */

export type RGBA = [number, number, number, number];

export function paint(width: number, height: number, at: (x: number, y: number) => RGBA): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  }
  return { data, width, height } as ImageData;
}

export const solid = (width: number, height: number, c: RGBA = [200, 40, 40, 255]) => paint(width, height, () => c);

/** Smooth red-across, green-down gradient. */
export const gradient = (width = 120, height = 90) =>
  paint(width, height, (x, y) => [Math.round((x / width) * 255), Math.round((y / height) * 255), 128, 255]);

/** The pixel at (x, y) as [r, g, b, a]. */
export const at = (img: ImageData, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return [...img.data.slice(i, i + 4)];
};

export const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** CRC-32 (PNG polynomial), local so the test does not need Node >= 22.2. */
function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

export function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** One RIFF chunk, padded to an even length. */
export function riffChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

/** A WebP file made of the given chunks. */
export const webpFile = (...chunks: Uint8Array[]) =>
  new Uint8Array(riffChunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...chunks])));

/** A WebP extended header declaring a width × height canvas. */
export const vp8x = (flags: number, width: number, height: number) =>
  riffChunk('VP8X', Buffer.from([flags, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]));

export const u24le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
