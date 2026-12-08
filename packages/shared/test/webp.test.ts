import { describe, expect, it } from 'vitest';
import { MAX_COVER_BYTES, parseWebpDimensions, validateCoverWebp } from '../src/index.js';

function makeVp8xWebp(width: number, height: number, extraBytes = 0): Uint8Array {
  const buf = new Uint8Array(30 + extraBytes);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  buf.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  buf[16] = 10; // chunk size >= 10
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

function makeVp8lWebp(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(25);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  buf.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
  buf[20] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf[21] = packed & 0xff;
  buf[22] = (packed >>> 8) & 0xff;
  buf[23] = (packed >>> 16) & 0xff;
  buf[24] = (packed >>> 24) & 0xff;
  return buf;
}

function makeVp8LossyWebp(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  buf.set([0x56, 0x50, 0x38, 0x20], 12); // 'VP8 '
  buf[20] = 0x00; // keyframe
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf[26] = width & 0xff;
  buf[27] = (width >> 8) & 0x3f;
  buf[28] = height & 0xff;
  buf[29] = (height >> 8) & 0x3f;
  return buf;
}

describe('webp parser and cover validator', () => {
  it('parses VP8X, VP8L, and VP8 lossy 1280x800 headers', () => {
    expect(parseWebpDimensions(makeVp8xWebp(1280, 800))).toEqual({
      width: 1280,
      height: 800,
      format: 'VP8X',
    });
    expect(parseWebpDimensions(makeVp8lWebp(1280, 800))).toEqual({
      width: 1280,
      height: 800,
      format: 'VP8L',
    });
    expect(parseWebpDimensions(makeVp8LossyWebp(1280, 800))).toEqual({
      width: 1280,
      height: 800,
      format: 'VP8 ',
    });
  });

  it('accepts valid 1280x800 WebP under 300KB', () => {
    const res = validateCoverWebp(makeVp8xWebp(1280, 800));
    expect(res.valid).toBe(true);
  });

  it('rejects non-WebP (e.g. PNG header) and corrupted headers', () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(32).fill(0)]);
    const pngRes = validateCoverWebp(fakePng);
    expect(pngRes.valid).toBe(false);
    if (!pngRes.valid) expect(pngRes.code).toBe('INVALID_COVER_WEBP');

    const badVp8 = makeVp8LossyWebp(1280, 800);
    badVp8[23] = 0x00;
    const badRes = validateCoverWebp(badVp8);
    expect(badRes.valid).toBe(false);
  });

  it('rejects wrong dimensions and oversized covers', () => {
    const wrongSize = validateCoverWebp(makeVp8lWebp(800, 600));
    expect(wrongSize.valid).toBe(false);
    if (!wrongSize.valid) expect(wrongSize.code).toBe('INVALID_COVER_DIMENSIONS');

    const tooBig = validateCoverWebp(makeVp8xWebp(1280, 800, MAX_COVER_BYTES));
    expect(tooBig.valid).toBe(false);
    if (!tooBig.valid) expect(tooBig.code).toBe('COVER_TOO_LARGE');
  });
});
