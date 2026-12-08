import { Unzip, UnzipInflate } from 'fflate';
import {
  ALLOWED_ROOT_DIRS,
  ALLOWED_ROOT_FILES,
  MAX_FILES_IN_BUNDLE,
  MAX_UNZIPPED_BYTES,
  MAX_ZIP_BYTES,
  getSizeTier,
  type SizeTier,
} from './constants.js';
import { sha256Hex } from './crypto.js';
import { scanBundleFiles, type ValidationIssue } from './scanner.js';
import {
  GameManifestSchema,
  SwAssetsSchema,
  type GameManifest,
  type SwAssetsManifest,
} from './schema.js';
import { validateCoverWebp } from './webp.js';

const FORBIDDEN_FILENAMES = new Set([
  '.ds_store',
  'thumbs.db',
  '.env',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  '.platform-receipt.json',
]);

const FORBIDDEN_SEGMENTS = new Set(['node_modules', '.git', '.svn', '.hg']);

export interface BundleValidationStats {
  fileCount: number;
  unzippedBytes: number;
  zipBytes?: number;
  sizeTier?: SizeTier;
  bundleSha256?: string;
}

export interface BundleValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  manifest?: GameManifest;
  swAssets?: SwAssetsManifest;
  stats: BundleValidationStats;
}

export interface ValidateBundleOptions {
  zipBytes?: Uint8Array;
  requireSwAssets?: boolean;
}

export function validateBundlePath(
  rawPath: string,
): { valid: true; path: string } | { valid: false; code: string; message: string } {
  if (!rawPath || rawPath.includes('\0')) {
    return { valid: false, code: 'INVALID_PATH', message: 'Empty or null-byte path' };
  }
  if (rawPath.includes('\\')) {
    return {
      valid: false,
      code: 'INVALID_PATH',
      message: `Path "${rawPath}" contains backslash`,
    };
  }
  if (rawPath.startsWith('/')) {
    return {
      valid: false,
      code: 'INVALID_PATH',
      message: `Path "${rawPath}" must be relative, not absolute`,
    };
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return {
        valid: false,
        code: 'INVALID_PATH',
        message: `Path "${rawPath}" contains invalid segment "${seg}"`,
      };
    }
    const lowerSeg = seg.toLowerCase();
    if (FORBIDDEN_SEGMENTS.has(lowerSeg)) {
      return {
        valid: false,
        code: 'FORBIDDEN_FILE',
        message: `Forbidden directory "${seg}" in path "${rawPath}"`,
      };
    }
  }

  const basename = segments[segments.length - 1]!.toLowerCase();
  if (
    FORBIDDEN_FILENAMES.has(basename) ||
    basename.startsWith('.env.') ||
    basename.endsWith('.map')
  ) {
    return {
      valid: false,
      code: 'FORBIDDEN_FILE',
      message: `Forbidden file "${rawPath}" is not allowed in submission bundles`,
    };
  }

  if (segments.length === 1) {
    if (!ALLOWED_ROOT_FILES.has(segments[0]!)) {
      return {
        valid: false,
        code: 'UNEXPECTED_ROOT_FILE',
        message: `Unexpected root file "${rawPath}". Only game.json, cover.webp, index.html, sw-assets.json, and assets/ are allowed`,
      };
    }
    return { valid: true, path: rawPath };
  }

  if (!ALLOWED_ROOT_DIRS.has(segments[0]!)) {
    return {
      valid: false,
      code: 'UNEXPECTED_ROOT_DIR',
      message: `Unexpected root directory "${segments[0]}" in "${rawPath}". Nested files must reside under assets/`,
    };
  }

  return { valid: true, path: rawPath };
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Validate an already-extracted map of `<relative-path> -> bytes` through all 5 steps.
 */
export async function validateBundleFiles(
  files: ReadonlyMap<string, Uint8Array>,
  options: ValidateBundleOptions = {},
): Promise<BundleValidationResult> {
  const issues: ValidationIssue[] = [];
  let unzippedBytes = 0;
  let fileCount = 0;

  // Step 1: Whitelist paths, file count, total unzipped size
  for (const [path, bytes] of files.entries()) {
    fileCount += 1;
    unzippedBytes += bytes.byteLength;

    const pathCheck = validateBundlePath(path);
    if (!pathCheck.valid) {
      issues.push({
        code: pathCheck.code,
        severity: 'error',
        file: path,
        message: pathCheck.message,
      });
    }
  }

  if (fileCount > MAX_FILES_IN_BUNDLE) {
    issues.push({
      code: 'TOO_MANY_FILES',
      severity: 'error',
      message: `Bundle contains ${fileCount} files, exceeding the ${MAX_FILES_IN_BUNDLE} file limit`,
    });
  }

  if (unzippedBytes > MAX_UNZIPPED_BYTES) {
    issues.push({
      code: 'UNZIPPED_TOO_LARGE',
      severity: 'error',
      message: `Unzipped bundle size is ${unzippedBytes} bytes, exceeding the ${MAX_UNZIPPED_BYTES} byte (25 MB) limit`,
    });
  }

  if (options.zipBytes && options.zipBytes.byteLength > MAX_ZIP_BYTES) {
    issues.push({
      code: 'ZIP_TOO_LARGE',
      severity: 'error',
      message: `ZIP size is ${options.zipBytes.byteLength} bytes, exceeding the ${MAX_ZIP_BYTES} byte (10 MB) limit`,
    });
  }

  // Step 2: Required root files, game.json schema, cover.webp dimensions
  for (const req of ['game.json', 'cover.webp', 'index.html'] as const) {
    if (!files.has(req)) {
      issues.push({
        code: 'MISSING_REQUIRED_FILE',
        severity: 'error',
        file: req,
        message: `Missing required root file "${req}"`,
      });
    }
  }

  let manifest: GameManifest | undefined;
  const rawGameJson = files.get('game.json');
  if (rawGameJson) {
    try {
      const parsedJson: unknown = JSON.parse(new TextDecoder().decode(rawGameJson));
      const parsed = GameManifestSchema.safeParse(parsedJson);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          issues.push({
            code: 'INVALID_GAME_JSON',
            severity: 'error',
            file: 'game.json',
            message: `${issue.path.join('.') || '<root>'}: ${issue.message}`,
          });
        }
      } else {
        manifest = parsed.data;
      }
    } catch (err) {
      issues.push({
        code: 'INVALID_GAME_JSON',
        severity: 'error',
        file: 'game.json',
        message: `Failed to parse game.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  const rawCover = files.get('cover.webp');
  if (rawCover) {
    const coverCheck = validateCoverWebp(rawCover);
    if (!coverCheck.valid) {
      issues.push({
        code: coverCheck.code,
        severity: 'error',
        file: 'cover.webp',
        message: coverCheck.message,
      });
    }
  }

  // Step 3: Offline & security & mobile static scan
  issues.push(...scanBundleFiles(files));

  // Step 4: Validate sw-assets.json consistency if present or required
  let swAssets: SwAssetsManifest | undefined;
  const rawSwAssets = files.get('sw-assets.json');
  if (!rawSwAssets && options.requireSwAssets) {
    issues.push({
      code: 'MISSING_SW_ASSETS',
      severity: 'error',
      file: 'sw-assets.json',
      message: 'Missing required offline precache manifest sw-assets.json',
    });
  } else if (rawSwAssets) {
    try {
      const parsedJson: unknown = JSON.parse(new TextDecoder().decode(rawSwAssets));
      const parsed = SwAssetsSchema.safeParse(parsedJson);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          issues.push({
            code: 'INVALID_SW_ASSETS',
            severity: 'error',
            file: 'sw-assets.json',
            message: `${issue.path.join('.') || '<root>'}: ${issue.message}`,
          });
        }
      } else {
        swAssets = parsed.data;
        if (manifest && (swAssets.slug !== manifest.slug || swAssets.version !== manifest.version)) {
          issues.push({
            code: 'SW_ASSETS_MISMATCH',
            severity: 'error',
            file: 'sw-assets.json',
            message: `sw-assets.json (${swAssets.slug}@${swAssets.version}) does not match game.json (${manifest.slug}@${manifest.version})`,
          });
        }
        for (const entry of swAssets.files) {
          const clean = entry.path.startsWith('./') ? entry.path.slice(2) : entry.path;
          if (!files.has(clean)) {
            issues.push({
              code: 'SW_ASSETS_MISSING_FILE',
              severity: 'error',
              file: 'sw-assets.json',
              message: `sw-assets.json references missing file "${entry.path}"`,
            });
          }
        }
      }
    } catch (err) {
      issues.push({
        code: 'INVALID_SW_ASSETS',
        severity: 'error',
        file: 'sw-assets.json',
        message: `Failed to parse sw-assets.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // Step 5: Compute stats & hash
  const stats: BundleValidationStats = {
    fileCount,
    unzippedBytes,
  };
  if (options.zipBytes) {
    stats.zipBytes = options.zipBytes.byteLength;
    if (options.zipBytes.byteLength <= MAX_ZIP_BYTES) {
      stats.sizeTier = getSizeTier(options.zipBytes.byteLength);
    }
    stats.bundleSha256 = await sha256Hex(options.zipBytes);
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasError,
    issues,
    manifest,
    swAssets,
    stats,
  };
}

/**
 * Stream-decompress a ZIP bundle with ZIP-bomb & file-count circuit breakers,
 * then execute the full 5-step bundle validation.
 */
export async function validateZipBundle(
  zipBytes: Uint8Array,
  options: Omit<ValidateBundleOptions, 'zipBytes'> = {},
): Promise<BundleValidationResult> {
  if (zipBytes.byteLength > MAX_ZIP_BYTES) {
    return {
      valid: false,
      issues: [
        {
          code: 'ZIP_TOO_LARGE',
          severity: 'error',
          message: `ZIP bundle is ${zipBytes.byteLength} bytes, exceeding the ${MAX_ZIP_BYTES} byte (10 MB) limit`,
        },
      ],
      stats: {
        fileCount: 0,
        unzippedBytes: 0,
        zipBytes: zipBytes.byteLength,
      },
    };
  }

  const files = new Map<string, Uint8Array>();
  const streamIssues: ValidationIssue[] = [];
  let totalUnzippedBytes = 0;
  let fileCount = 0;
  let aborted = false;

  const unzipper = new Unzip((file) => {
    if (aborted) return;
    if (file.name.endsWith('/')) return; // Skip directory entries

    fileCount += 1;
    if (fileCount > MAX_FILES_IN_BUNDLE) {
      aborted = true;
      streamIssues.push({
        code: 'TOO_MANY_FILES',
        severity: 'error',
        message: `ZIP contains more than ${MAX_FILES_IN_BUNDLE} files`,
      });
      return;
    }

    const pathCheck = validateBundlePath(file.name);
    if (!pathCheck.valid) {
      streamIssues.push({
        code: pathCheck.code,
        severity: 'error',
        file: file.name,
        message: pathCheck.message,
      });
      return;
    }

    if (typeof file.originalSize === 'number' && file.originalSize > MAX_UNZIPPED_BYTES) {
      aborted = true;
      streamIssues.push({
        code: 'UNZIPPED_TOO_LARGE',
        severity: 'error',
        file: file.name,
        message: `Entry "${file.name}" declares ${file.originalSize} bytes, exceeding ${MAX_UNZIPPED_BYTES} bytes`,
      });
      return;
    }

    if (files.has(file.name)) {
      streamIssues.push({
        code: 'DUPLICATE_ENTRY',
        severity: 'error',
        file: file.name,
        message: `Duplicate ZIP entry "${file.name}"`,
      });
      return;
    }

    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    file.ondata = (err, data, final) => {
      if (aborted) return;
      if (err) {
        aborted = true;
        streamIssues.push({
          code: 'INVALID_ZIP',
          severity: 'error',
          file: file.name,
          message: err.message || 'Corrupted ZIP entry',
        });
        return;
      }

      totalUnzippedBytes += data.byteLength;
      if (totalUnzippedBytes > MAX_UNZIPPED_BYTES) {
        aborted = true;
        streamIssues.push({
          code: 'UNZIPPED_TOO_LARGE',
          severity: 'error',
          file: file.name,
          message: `Unzipped bundle exceeds ${MAX_UNZIPPED_BYTES} byte (25 MB) limit during decompression`,
        });
        return;
      }

      if (data.byteLength > 0) {
        chunks.push(data);
        entryBytes += data.byteLength;
      }
      if (final) {
        files.set(file.name, concatChunks(chunks, entryBytes));
      }
    };

    file.start();
  });

  unzipper.register(UnzipInflate);

  try {
    const CHUNK_SIZE = 65536;
    for (let offset = 0; offset < zipBytes.byteLength; offset += CHUNK_SIZE) {
      if (aborted) break;
      const end = Math.min(offset + CHUNK_SIZE, zipBytes.byteLength);
      const isLast = end === zipBytes.byteLength;
      unzipper.push(zipBytes.subarray(offset, end), isLast);
    }
  } catch (err) {
    streamIssues.push({
      code: 'INVALID_ZIP',
      severity: 'error',
      message: err instanceof Error ? err.message : 'Failed to parse ZIP archive',
    });
  }

  if (aborted || streamIssues.length > 0) {
    // Still run remaining validation if not aborted so caller sees all issues,
    // or return immediately when aborted due to ZIP bomb/corruption.
    if (aborted) {
      return {
        valid: false,
        issues: streamIssues,
        stats: {
          fileCount,
          unzippedBytes: totalUnzippedBytes,
          zipBytes: zipBytes.byteLength,
          sizeTier: getSizeTier(zipBytes.byteLength),
        },
      };
    }
  }

  const result = await validateBundleFiles(files, {
    zipBytes,
    requireSwAssets: options.requireSwAssets,
  });

  if (streamIssues.length > 0) {
    result.issues.unshift(...streamIssues);
    result.valid = false;
  }

  return result;
}
