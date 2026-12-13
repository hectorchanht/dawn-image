/**
 * @dawn-studio/image — the Dawn fleet's image layer.
 *
 * One async API over the @jsquash WASM codecs: hand it any supported
 * encoded image (or raw ImageData) and get encoded bytes + dimensions
 * back, in the browser and in Workers/edge alike. WASM initialisation,
 * format sniffing, resize maths and the fleet's quality/preset recipes
 * all live here so no app re-derives them.
 */
import { loadDecoder, loadEncoder, loadResize, probeDimensions, sniffFormat } from './codecs.js';
import {
  DEFAULT_CONVERT_OPTIONS,
  DEFAULT_DECODE_OPTIONS,
  MIME_TYPES,
  PRESETS,
  QUALITY_DEFAULTS,
  type CropPosition,
  type EncoderOptions,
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
  DEFAULT_DECODE_OPTIONS,
  definePreset,
  type CropPosition,
  type EncoderOptions,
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
  /** Which part a 'cover' crop keeps. Default 'center'. */
  position?: CropPosition;
  /**
   * Per-format codec pass-through (AVIF speed, WebP lossless/method, JPEG
   * progressive, …). Default none. An explicit `quality` wins over
   * `encoderOptions[format].quality`.
   */
  encoderOptions?: EncoderOptions;
  /** Refuse sources over this many pixels (width × height). Default Infinity. */
  maxPixels?: number;
}

export interface DecodeOptions {
  /**
   * Refuse sources over this many pixels (width × height), checked from the
   * header before decoding where the format allows. Default Infinity.
   */
  maxPixels?: number;
}

/** Thrown when a source exceeds `maxPixels`. */
export class ImageTooLargeError extends Error {
  readonly width: number;
  readonly height: number;
  readonly maxPixels: number;
  constructor(width: number, height: number, maxPixels: number) {
    super(
      `@dawn-studio/image: source is ${width}×${height} = ${width * height} pixels, over maxPixels ${maxPixels}`,
    );
    this.name = 'ImageTooLargeError';
    this.width = width;
    this.height = height;
    this.maxPixels = maxPixels;
  }
}

export interface ConvertedImage {
  data: Uint8Array;
  format: ImageFormat;
  mimeType: string;
  width: number;
  height: number;
}

export type ThumbnailOverrides = Partial<Preset> & { maxPixels?: number };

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

function guardPixels(width: number, height: number, maxPixels: number): void {
  if (width * height > maxPixels) throw new ImageTooLargeError(width, height, maxPixels);
}

/** Decode any supported encoded image (or pass ImageData through). */
export async function decode(input: ImageInput, options: DecodeOptions = {}): Promise<ImageData> {
  const maxPixels = options.maxPixels ?? DEFAULT_DECODE_OPTIONS.maxPixels;
  if (isImageData(input)) {
    guardPixels(input.width, input.height, maxPixels);
    return input;
  }
  const buffer = await toArrayBuffer(input);
  const bytes = new Uint8Array(buffer);
  const format = sniffFormat(bytes);
  if (!format) {
    throw new Error(
      '@dawn-studio/image: unsupported image format (expected JPEG, PNG, WebP or AVIF)',
    );
  }
  if (maxPixels !== Infinity) {
    const dims = probeDimensions(bytes, format);
    if (dims) guardPixels(dims.width, dims.height, maxPixels);
  }
  const decoder = await loadDecoder(format);
  const out = await decoder(buffer);
  guardPixels(out.width, out.height, maxPixels);
  return out;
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

const NAMED_POSITIONS: Record<Exclude<CropPosition, object>, { x: number; y: number }> = {
  center: { x: 0.5, y: 0.5 },
  top: { x: 0.5, y: 0 },
  bottom: { x: 0.5, y: 1 },
  left: { x: 0, y: 0.5 },
  right: { x: 1, y: 0.5 },
  'top-left': { x: 0, y: 0 },
  'top-right': { x: 1, y: 0 },
  'bottom-left': { x: 0, y: 1 },
  'bottom-right': { x: 1, y: 1 },
};

function focusOf(position: CropPosition): { x: number; y: number } {
  const p = typeof position === 'string' ? NAMED_POSITIONS[position] : position;
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new Error(`@dawn-studio/image: invalid position ${JSON.stringify(position)}`);
  }
  return p;
}

/** Window start so the crop is centred on the focus fraction, clamped inside. */
function cropStart(full: number, size: number, focus: number): number {
  return Math.min(full - size, Math.max(0, Math.floor(focus * full - size / 2)));
}

/** Crop raw pixels to the target aspect ratio around a focus point. */
function cropToAspect(img: ImageData, targetW: number, targetH: number, position: CropPosition): ImageData {
  const targetRatio = targetW / targetH;
  const srcRatio = img.width / img.height;
  if (Math.abs(srcRatio - targetRatio) < 0.001) return img;
  let sw = img.width;
  let sh = img.height;
  if (srcRatio > targetRatio) sw = Math.round(img.height * targetRatio);
  else sh = Math.round(img.width / targetRatio);
  const focus = focusOf(position);
  const sx = cropStart(img.width, sw, focus.x);
  const sy = cropStart(img.height, sh, focus.y);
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
  opts: {
    width?: number;
    height?: number;
    fit: FitMode;
    allowUpscale: boolean;
    method: ResizeMethod;
    position: CropPosition;
  },
): Promise<ImageData> {
  let { width, height } = opts;
  const { fit, allowUpscale } = opts;
  if (width === undefined && height === undefined) return img;

  let source = img;
  if (fit === 'cover' && width !== undefined && height !== undefined) {
    source = cropToAspect(img, width, height, opts.position);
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

interface Job {
  format: ImageFormat;
  quality?: number;
  width?: number;
  height?: number;
  fit: FitMode;
  allowUpscale: boolean;
  method: ResizeMethod;
  position: CropPosition;
  encoderOptions: EncoderOptions;
  maxPixels: number;
}

async function run(input: ImageInput, job: Job): Promise<ConvertedImage> {
  const decoded = await decode(input, { maxPixels: job.maxPixels });
  const resized = await resizeTo(decoded, job);
  const encode = await loadEncoder(job.format);
  const codecOptions: Record<string, unknown> = { ...job.encoderOptions[job.format] };
  const quality = job.quality ?? (codecOptions.quality as number | undefined) ?? QUALITY_DEFAULTS[job.format];
  if (quality !== undefined) codecOptions.quality = quality;
  const encoded = await encode(resized, codecOptions);
  return {
    data: new Uint8Array(encoded),
    format: job.format,
    mimeType: MIME_TYPES[job.format],
    width: resized.width,
    height: resized.height,
  };
}

/** Convert an image to a format, optionally resized. */
export async function convert(
  input: ImageInput,
  options: ConvertOptions,
): Promise<ConvertedImage> {
  const d = DEFAULT_CONVERT_OPTIONS;
  return run(input, {
    format: options.format,
    quality: options.quality,
    width: options.width,
    height: options.height,
    fit: options.fit ?? d.fit,
    allowUpscale: options.upscale ?? d.upscale,
    method: options.resizeMethod ?? d.resizeMethod,
    position: options.position ?? d.position,
    encoderOptions: options.encoderOptions ?? d.encoderOptions,
    maxPixels: options.maxPixels ?? d.maxPixels,
  });
}

/**
 * Produce a thumbnail from a named fleet preset or an app-defined Preset
 * object. Width-only presets never upscale; fixed-canvas presets
 * (`exact: true`, e.g. og-image, avatar) always yield exactly their canvas.
 * Any preset field can be overridden per call.
 */
export async function thumbnail(
  input: ImageInput,
  preset: Preset | PresetName,
  overrides: ThumbnailOverrides = {},
): Promise<ConvertedImage> {
  const base: Preset = typeof preset === 'string' ? PRESETS[preset] : preset;
  if (!base) throw new Error(`@dawn-studio/image: unknown preset ${JSON.stringify(preset)}`);
  const { maxPixels, ...presetOverrides } = overrides;
  const merged: Preset = { ...base, ...presetOverrides };
  const d = DEFAULT_CONVERT_OPTIONS;
  return run(input, {
    format: merged.format,
    quality: merged.quality,
    width: merged.width,
    height: merged.height,
    fit: merged.fit,
    allowUpscale: merged.exact === true,
    method: merged.resizeMethod ?? d.resizeMethod,
    position: merged.position ?? d.position,
    encoderOptions: merged.encoderOptions ?? d.encoderOptions,
    maxPixels: maxPixels ?? d.maxPixels,
  });
}
