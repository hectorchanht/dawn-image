/**
 * @dawn-studio/image — the Dawn fleet's image layer.
 *
 * One async API over the @jsquash WASM codecs: hand it any supported
 * encoded image (or raw ImageData) and get encoded bytes + dimensions
 * back, in the browser and in Workers/edge alike. WASM initialisation,
 * format sniffing, resize maths and the fleet's quality/preset recipes
 * all live here so no app re-derives them.
 */
import { loadDecoder, loadEncoder, loadResize, sniffFormat } from './codecs.js';
import {
  DEFAULT_CONVERT_OPTIONS,
  MIME_TYPES,
  PRESETS,
  QUALITY_DEFAULTS,
  type FitMode,
  type ResizeMethod,
  type ImageFormat,
  type Preset,
  type PresetName,
} from './presets.js';

export { configure, type CodecKey } from './codecs.js';
export {
  MIME_TYPES,
  PRESETS,
  QUALITY_DEFAULTS,
  RESIZE_METHOD,
  DEFAULT_CONVERT_OPTIONS,
  type ResizeMethod,
  type FitMode,
  type ImageFormat,
  type Preset,
  type PresetName,
} from './presets.js';

/** Anything convert()/thumbnail()/decode() accepts. */
export type ImageInput = ArrayBuffer | Uint8Array | Blob | ImageData;

export interface ConvertOptions {
  format: ImageFormat;
  /** 0–100; defaults to QUALITY_DEFAULTS[format]. Ignored for PNG. */
  quality?: number;
  width?: number;
  height?: number;
  /**
   * How width+height combine. 'contain' (default) fits inside the box
   * keeping aspect; 'stretch' forces exact dims; 'cover' centre-crops
   * to the box's aspect, then resizes to exactly the box.
   * With only one of width/height, scaling is always proportional.
   * Explicit dims may upscale — the caller asked for that size.
   */
  fit?: FitMode;
  /** Resize algorithm. Default DEFAULT_CONVERT_OPTIONS.resizeMethod ('lanczos3'). */
  resizeMethod?: ResizeMethod;
  /** Allow scaling a source up to the requested dims. Default true. */
  upscale?: boolean;
}

export interface ConvertedImage {
  data: Uint8Array;
  format: ImageFormat;
  mimeType: string;
  width: number;
  height: number;
}

export type ThumbnailOverrides = Partial<Omit<Preset, 'fit'>> & { fit?: FitMode; resizeMethod?: ResizeMethod };

function isImageData(input: ImageInput): input is ImageData {
  return (
    typeof input === 'object' &&
    input !== null &&
    'data' in input &&
    'width' in input &&
    'height' in input &&
    (input as ImageData).data instanceof Uint8ClampedArray
  );
}

async function toArrayBuffer(input: ImageInput): Promise<ArrayBuffer> {
  if (input instanceof ArrayBuffer) return input;
  if (input instanceof Uint8Array) {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) return input.arrayBuffer();
  throw new Error('@dawn-studio/image: unsupported input type');
}

/** Decode any supported encoded image (or pass ImageData through). */
export async function decode(input: ImageInput): Promise<ImageData> {
  if (isImageData(input)) return input;
  const buffer = await toArrayBuffer(input);
  const format = sniffFormat(new Uint8Array(buffer));
  if (!format) {
    throw new Error(
      '@dawn-studio/image: unsupported image format (expected JPEG, PNG, WebP or AVIF)',
    );
  }
  const decoder = await loadDecoder(format);
  return decoder(buffer);
}

function makeImageData(data: Uint8ClampedArray, width: number, height: number): ImageData {
  // Node and Cloudflare Workers have no ImageData global until a codec
  // glue module installs its ponyfill; install the same shape lazily.
  if (typeof globalThis.ImageData === 'undefined') {
    (globalThis as { ImageData?: unknown }).ImageData = class ImageDataPonyfill {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };
  }
  // Copy so the result owns an ArrayBuffer-backed array (and callers can
  // reuse their buffer safely).
  return new ImageData(new Uint8ClampedArray(data), width, height);
}

/** Centre-crop raw pixels to the target aspect ratio. */
function cropToAspect(img: ImageData, targetW: number, targetH: number): ImageData {
  const targetRatio = targetW / targetH;
  const srcRatio = img.width / img.height;
  if (Math.abs(srcRatio - targetRatio) < 0.001) return img;
  let sw = img.width;
  let sh = img.height;
  if (srcRatio > targetRatio) sw = Math.round(img.height * targetRatio);
  else sh = Math.round(img.width / targetRatio);
  const sx = Math.floor((img.width - sw) / 2);
  const sy = Math.floor((img.height - sh) / 2);
  const out = new Uint8ClampedArray(sw * sh * 4);
  const src = new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height);
  const dst = new Uint32Array(out.buffer);
  for (let y = 0; y < sh; y++) {
    const start = (y + sy) * img.width + sx;
    dst.set(src.subarray(start, start + sw), y * sw);
  }
  return makeImageData(out, sw, sh);
}

async function resizeTo(
  img: ImageData,
  opts: { width?: number; height?: number; fit: FitMode; allowUpscale: boolean; method: ResizeMethod },
): Promise<ImageData> {
  let { width, height } = opts;
  const { fit, allowUpscale } = opts;
  if (width === undefined && height === undefined) return img;

  let source = img;
  if (fit === 'cover' && width !== undefined && height !== undefined) {
    source = cropToAspect(img, width, height);
  } else if (width === undefined || height === undefined) {
    const scale =
      width !== undefined ? width / img.width : height! / img.height;
    const s = allowUpscale ? scale : Math.min(scale, 1);
    width = Math.max(1, Math.round(img.width * s));
    height = Math.max(1, Math.round(img.height * s));
  } else if (fit === 'contain') {
    const s0 = Math.min(width / img.width, height / img.height);
    const s = allowUpscale ? s0 : Math.min(s0, 1);
    width = Math.max(1, Math.round(img.width * s));
    height = Math.max(1, Math.round(img.height * s));
  }
  // 'stretch' (and post-crop 'cover') use the requested dims as-is.

  if (width === img.width && height === img.height && source === img) return img;
  if (width === source.width && height === source.height) return source;
  const resize = await loadResize();
  return resize(source, { width: width!, height: height!, method: opts.method });
}

/** Convert an image to a format, optionally resized. */
export async function convert(
  input: ImageInput,
  options: ConvertOptions,
): Promise<ConvertedImage> {
  const decoded = await decode(input);
  const resized = await resizeTo(decoded, {
    width: options.width,
    height: options.height,
    fit: options.fit ?? DEFAULT_CONVERT_OPTIONS.fit,
    allowUpscale: options.upscale ?? DEFAULT_CONVERT_OPTIONS.upscale,
    method: options.resizeMethod ?? DEFAULT_CONVERT_OPTIONS.resizeMethod,
  });
  const encode = await loadEncoder(options.format);
  const quality = options.quality ?? QUALITY_DEFAULTS[options.format];
  const encoded = await encode(
    resized,
    quality === undefined ? {} : { quality },
  );
  return {
    data: new Uint8Array(encoded),
    format: options.format,
    mimeType: MIME_TYPES[options.format],
    width: resized.width,
    height: resized.height,
  };
}

/**
 * Produce a thumbnail from a named fleet preset. Width-only presets
 * never upscale; fixed-canvas presets (og-image, avatar) always yield
 * exactly their canvas. Any preset field can be overridden per call.
 */
export async function thumbnail(
  input: ImageInput,
  preset: PresetName,
  overrides: ThumbnailOverrides = {},
): Promise<ConvertedImage> {
  const base = PRESETS[preset] as Preset;
  const merged: Preset = { ...base, ...overrides };
  const decoded = await decode(input);
  const resized = await resizeTo(decoded, {
    width: merged.width,
    height: merged.height,
    fit: merged.fit,
    allowUpscale: merged.exact === true,
    method: overrides.resizeMethod ?? DEFAULT_CONVERT_OPTIONS.resizeMethod,
  });
  const encode = await loadEncoder(merged.format);
  const quality = merged.quality ?? QUALITY_DEFAULTS[merged.format];
  const encoded = await encode(
    resized,
    quality === undefined ? {} : { quality },
  );
  return {
    data: new Uint8Array(encoded),
    format: merged.format,
    mimeType: MIME_TYPES[merged.format],
    width: resized.width,
    height: resized.height,
  };
}
