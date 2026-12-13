/**
 * The fleet's single source for image knobs: quality defaults per format
 * and the named presets that encode recipes the fleet already proved.
 * Apps must not re-declare these numbers locally — change them here.
 */

export type ImageFormat = 'webp' | 'avif' | 'jpeg' | 'png';

export const MIME_TYPES: Record<ImageFormat, string> = {
  webp: 'image/webp',
  avif: 'image/avif',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/**
 * Quality defaults (0–100 scale of each codec).
 * - webp 75: the RealUFO card recipe (q75 WebP thumbnails, proven in prod).
 * - jpeg 80: fleet balance point for photos / OG images.
 * - avif 50: AVIF's scale is not WebP's — 50 is perceptually ≈ WebP 75 at
 *   roughly half the bytes (and matches @jsquash/avif's own default).
 * - png: lossless, no quality knob.
 */
export const QUALITY_DEFAULTS: Record<ImageFormat, number | undefined> = {
  webp: 75,
  jpeg: 80,
  avif: 50,
  png: undefined,
};

/** Resize algorithms @jsquash/resize offers. */
export type ResizeMethod = 'triangle' | 'catrom' | 'mitchell' | 'lanczos3';

/** Default resize algorithm for every resize in the fleet (Squoosh's best). */
export const RESIZE_METHOD: ResizeMethod = 'lanczos3';

export type FitMode = 'contain' | 'stretch' | 'cover';

/**
 * convert()'s defaults for its optional knobs (frozen; read or spread them,
 * never re-declare). `quality` defaults per format via QUALITY_DEFAULTS.
 */
export const DEFAULT_CONVERT_OPTIONS = Object.freeze({
  fit: 'contain' as FitMode,
  resizeMethod: RESIZE_METHOD,
  /** convert() with explicit dims may upscale — the caller asked for that size. */
  upscale: true,
});

export interface Preset {
  format: ImageFormat;
  quality?: number;
  width?: number;
  height?: number;
  fit: FitMode;
  /**
   * Fixed-canvas presets (og-image, avatar) always produce exactly
   * width × height, upscaling a smaller source if needed. Width-only
   * presets (thumb-*) never upscale.
   */
  exact?: boolean;
}

/**
 * Named presets — the recipes, named once for the whole fleet.
 * - thumb-sm: RealUFO card thumbnails — 400w WebP q75.
 * - thumb-lg: the larger card/list thumb — 640w WebP q75.
 * - og-image: the Dawn link-media-card canvas — exactly 1200×630, JPEG q85
 *   (cover-cropped). Pass { format: 'png' } as an override when the source
 *   is a designed graphic with text that must stay lossless.
 * - avatar: centre-square crop, 256×256 WebP q80. Override width/height
 *   (keep them equal) for other sizes: 64 / 128 / 512.
 */
export const PRESETS = {
  'thumb-sm': { format: 'webp', quality: 75, width: 400, fit: 'contain' },
  'thumb-lg': { format: 'webp', quality: 75, width: 640, fit: 'contain' },
  'og-image': { format: 'jpeg', quality: 85, width: 1200, height: 630, fit: 'cover', exact: true },
  avatar: { format: 'webp', quality: 80, width: 256, height: 256, fit: 'cover', exact: true },
} as const satisfies Record<string, Preset>;

export type PresetName = keyof typeof PRESETS;
