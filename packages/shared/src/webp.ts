import { COVER_HEIGHT, COVER_WIDTH, MAX_COVER_BYTES } from './constants.js';

export type WebpFormat = 'VP8 ' | 'VP8L' | 'VP8X';

export interface WebpDimensions {
  width: number;
  height: number;
  format: WebpFormat;
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[start + i]!);
  }
  return out;
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

/**
 * Parse WebP container and bitstream header to extract pixel dimensions.
 * Supports lossy (VP8 ), lossless (VP8L), and extended (VP8X) WebP formats.
 */
export function parseWebpDimensions(bytes: Uint8Array): WebpDimensions {
  if (bytes.byteLength < 25) {
    throw new Error('File too small to be a valid WebP image');
  }
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    throw new Error('Missing RIFF/WEBP container header');
  }

  const chunkType = readAscii(bytes, 12, 4);

  if (chunkType === 'VP8X') {
    if (bytes.byteLength < 30) {
      throw new Error('Truncated VP8X header');
    }
    const chunkSize = readUint32LE(bytes, 16);
    if (chunkSize < 10) {
      throw new Error('Invalid VP8X chunk size');
    }
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return { width, height, format: 'VP8X' };
  }

  if (chunkType === 'VP8L') {
    if (bytes.byteLength < 25) {
      throw new Error('Truncated VP8L header');
    }
    if (bytes[20] !== 0x2f) {
      throw new Error('Invalid VP8L signature byte');
    }
    const bits = readUint32LE(bytes, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return { width, height, format: 'VP8L' };
  }

  if (chunkType === 'VP8 ') {
    if (bytes.byteLength < 30) {
      throw new Error('Truncated VP8 header');
    }
    if ((bytes[20]! & 0x01) !== 0) {
      throw new Error('VP8 bitstream is not a keyframe');
    }
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      throw new Error('Invalid VP8 frame start code');
    }
    const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
    const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
    return { width, height, format: 'VP8 ' };
  }

  throw new Error(`Unsupported WebP chunk type: ${chunkType}`);
}

export type CoverValidationResult =
  | { valid: true; width: number; height: number; format: WebpFormat; bytes: number }
  | { valid: false; code: string; message: string };

export function validateCoverWebp(bytes: Uint8Array): CoverValidationResult {
  if (bytes.byteLength === 0) {
    return {
      valid: false,
      code: 'INVALID_COVER_WEBP',
      message: 'cover.webp is empty',
    };
  }
  if (bytes.byteLength > MAX_COVER_BYTES) {
    return {
      valid: false,
      code: 'COVER_TOO_LARGE',
      message: `cover.webp is ${bytes.byteLength} bytes, exceeding the ${MAX_COVER_BYTES} byte (300 KB) limit`,
    };
  }

  let dims: WebpDimensions;
  try {
    dims = parseWebpDimensions(bytes);
  } catch (err) {
    return {
      valid: false,
      code: 'INVALID_COVER_WEBP',
      message: err instanceof Error ? err.message : 'Invalid WebP image',
    };
  }

  if (dims.width !== COVER_WIDTH || dims.height !== COVER_HEIGHT) {
    return {
      valid: false,
      code: 'INVALID_COVER_DIMENSIONS',
      message: `cover.webp must be ${COVER_WIDTH}x${COVER_HEIGHT} (16:10), got ${dims.width}x${dims.height}`,
    };
  }

  return {
    valid: true,
    width: dims.width,
    height: dims.height,
    format: dims.format,
    bytes: bytes.byteLength,
  };
}
