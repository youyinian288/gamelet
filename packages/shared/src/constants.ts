export const DEFAULT_MAIN_DOMAIN = 'oncebench.com';
export const DEFAULT_API_DOMAIN = 'api.oncebench.com';
export const SANDBOX_SUBDOMAIN_PREFIX = 'g-';

/**
 * Build the isolated origin URL for a game sandbox.
 * Uses single-level wildcard `g-<slug>.oncebench.com` by default so Cloudflare
 * Free Universal SSL (`*.oncebench.com`) covers all games at $0.
 */
export function buildSandboxOrigin(
  slug: string,
  sandboxDomain: string = DEFAULT_MAIN_DOMAIN,
  prefix: string = SANDBOX_SUBDOMAIN_PREFIX,
): string {
  return `https://${prefix}${slug}.${sandboxDomain}`;
}

export const MAX_ZIP_BYTES = 10 * 1024 * 1024; // 10,485,760 bytes
export const MAX_UNZIPPED_BYTES = 25 * 1024 * 1024; // 26,214,400 bytes
export const MAX_COVER_BYTES = 300 * 1024; // 307,200 bytes
export const COVER_WIDTH = 1280;
export const COVER_HEIGHT = 800;
export const MAX_FILES_IN_BUNDLE = 300;
export const MAX_SDK_BYTES = 2048;

export const SIZE_TIERS = ['micro', 'tiny', 'mini', 'standard'] as const;
export type SizeTier = (typeof SIZE_TIERS)[number];

export function getSizeTier(zipBytes: number): SizeTier {
  if (!Number.isFinite(zipBytes) || zipBytes < 0) {
    throw new RangeError(`Invalid bundle byte size: ${zipBytes}`);
  }
  if (zipBytes < 100 * 1024) return 'micro';
  if (zipBytes < 1024 * 1024) return 'tiny';
  if (zipBytes < 5 * 1024 * 1024) return 'mini';
  if (zipBytes <= MAX_ZIP_BYTES) return 'standard';
  throw new RangeError(`Bundle size ${zipBytes} exceeds MAX_ZIP_BYTES (${MAX_ZIP_BYTES})`);
}

export const LOCALES = ['en', 'zh', 'ja', 'ko'] as const;
export type Locale = (typeof LOCALES)[number];

export const CATEGORIES = [
  'puzzle',
  'arcade',
  'physics',
  'roguelite',
  'card',
  'strategy',
  'idle',
  'rhythm',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const ORIENTATIONS = ['portrait', 'landscape', 'responsive'] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

export const CONTROLS = ['touch', 'keyboard', 'mouse', 'gamepad'] as const;
export type ControlType = (typeof CONTROLS)[number];

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'www',
  'api',
  'admin',
  'mail',
  'static',
  'cdn',
  'app',
  'play',
  'game',
  'games',
  'status',
  'blog',
  'docs',
  'help',
  'support',
  'assets',
  'sandbox',
  'weekly',
  'archive',
  'staging',
  'preview',
]);

export const ALLOWED_ROOT_FILES: ReadonlySet<string> = new Set([
  'game.json',
  'cover.webp',
  'index.html',
  'sw-assets.json',
]);

export const ALLOWED_ROOT_DIRS: ReadonlySet<string> = new Set(['assets']);
