import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  MAX_ZIP_BYTES,
  buildSandboxOrigin,
  getSizeTier,
  validateBundleFiles,
  validateZipBundle,
} from '../src/index.js';
import { validateDirectoryBundle } from '../src/node.js';

const enc = new TextEncoder();

function makeValidCover(format: 'VP8X' | 'VP8L' = 'VP8X'): Uint8Array {
  if (format === 'VP8L') {
    const buf = new Uint8Array(25);
    buf.set([0x52, 0x49, 0x46, 0x46], 0);
    buf.set([0x57, 0x45, 0x42, 0x50], 8);
    buf.set([0x56, 0x50, 0x38, 0x4c], 12);
    buf[20] = 0x2f;
    const packed = ((1280 - 1) & 0x3fff) | (((800 - 1) & 0x3fff) << 14);
    buf[21] = packed & 0xff;
    buf[22] = (packed >>> 8) & 0xff;
    buf[23] = (packed >>> 16) & 0xff;
    buf[24] = (packed >>> 24) & 0xff;
    return buf;
  }
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46], 0);
  buf.set([0x57, 0x45, 0x42, 0x50], 8);
  buf.set([0x56, 0x50, 0x38, 0x58], 12);
  buf[16] = 10;
  const w = 1280 - 1;
  const h = 800 - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

function makeValidManifest(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'gravity-loop',
    version: '1.0.0',
    entry: 'index.html',
    cover: 'cover.webp',
    offline: true,
    orientation: 'portrait',
    controls: ['touch', 'keyboard'],
    category: 'puzzle',
    built_with: 'Claude Code',
    sdk_enabled: true,
    i18n: {
      en: {
        title: 'Gravity Loop',
        tagline: 'Flip gravity to escape shifting mazes.',
        what_is_it: 'A minimalist spatial puzzle game.',
        how_to_play: 'Swipe or tap to flip gravity.',
      },
      zh: {
        title: '重力回环',
        tagline: '翻转重力逃离迷宫。',
        what_is_it: '一款极简空间解谜游戏。',
        how_to_play: '滑动或点击屏幕翻转重力。',
      },
      ja: {
        title: 'グラビティループ',
        tagline: '重力を反転して迷路を脱出。',
        what_is_it: 'ミニマルな空間パズルゲーム。',
        how_to_play: 'スワイプまたはタップで重力を反転。',
      },
      ko: {
        title: '그래비티 루프',
        tagline: '중력을 반전해 미로를 탈출하세요.',
        what_is_it: '미니멀 공간 퍼즐 게임입니다.',
        how_to_play: '스와이프하거나 탭해 중력을 바꾸세요.',
      },
    },
    ...overrides,
  };
}

function makeValidFiles(): Record<string, Uint8Array> {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <link rel="stylesheet" href="./assets/style.css" />
</head>
<body>
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>
  <script src="./assets/main.js"></script>
</body>
</html>`;
  const mainJs = `
window.addEventListener('pointerdown', () => {});
async function boot() {
  const res = await fetch('./assets/levels.json');
  return WebAssembly.instantiateStreaming(fetch('./assets/core.wasm'));
}
`;
  const css = `html,body{margin:0;touch-action:none;}`;
  const levels = `{"levels":[]}`;
  const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  const swAssets = JSON.stringify({
    slug: 'gravity-loop',
    version: '1.0.0',
    files: [
      { path: 'index.html', size: html.length },
      { path: 'assets/main.js', size: mainJs.length },
      { path: 'assets/style.css', size: css.length },
      { path: 'assets/levels.json', size: levels.length },
      { path: 'assets/core.wasm', size: wasm.byteLength },
    ],
  });

  return {
    'game.json': enc.encode(JSON.stringify(makeValidManifest())),
    'cover.webp': makeValidCover('VP8L'),
    'index.html': enc.encode(html),
    'sw-assets.json': enc.encode(swAssets),
    'assets/main.js': enc.encode(mainJs),
    'assets/style.css': enc.encode(css),
    'assets/levels.json': enc.encode(levels),
    'assets/core.wasm': wasm,
  };
}

describe('bundle & ZIP 5-step validator', () => {
  it('computes sandbox origin and size tiers accurately', () => {
    expect(buildSandboxOrigin('gravity-loop')).toBe('https://g-gravity-loop.oncebench.com');
    expect(getSizeTier(50 * 1024)).toBe('micro');
    expect(getSizeTier(420 * 1024)).toBe('tiny');
    expect(getSizeTier(2 * 1024 * 1024)).toBe('mini');
    expect(getSizeTier(8 * 1024 * 1024)).toBe('standard');
  });

  it('passes a valid ZIP bundle including W3C SVG namespace and same-origin fetch/WASM', async () => {
    const zipBytes = zipSync(makeValidFiles());
    const result = await validateZipBundle(zipBytes, { requireSwAssets: true });
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.manifest?.slug).toBe('gravity-loop');
    expect(result.stats.sizeTier).toBe('micro');
    expect(result.stats.bundleSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects forbidden root and nested files', async () => {
    const base = makeValidFiles();
    const withForbidden = {
      ...base,
      'package.json': enc.encode('{}'),
      '.env': enc.encode('SECRET=1'),
      '.DS_Store': new Uint8Array([1, 2]),
      '.platform-receipt.json': enc.encode('{}'),
      'readme.txt': enc.encode('hi'),
      'assets/app.js.map': enc.encode('{}'),
      'assets/.env': enc.encode('X=1'),
      'assets/node_modules/pkg/index.js': enc.encode('export {}'),
    };
    const res = await validateZipBundle(zipSync(withForbidden));
    expect(res.valid).toBe(false);
    const filesFlagged = new Set(res.issues.map((i) => i.file));
    expect(filesFlagged.has('package.json')).toBe(true);
    expect(filesFlagged.has('.env')).toBe(true);
    expect(filesFlagged.has('.DS_Store')).toBe(true);
    expect(filesFlagged.has('.platform-receipt.json')).toBe(true);
    expect(filesFlagged.has('readme.txt')).toBe(true);
    expect(filesFlagged.has('assets/app.js.map')).toBe(true);
    expect(filesFlagged.has('assets/.env')).toBe(true);
    expect(filesFlagged.has('assets/node_modules/pkg/index.js')).toBe(true);
  });

  it('rejects path traversal entries in ZIP', async () => {
    const files = {
      ...makeValidFiles(),
      '../evil.js': enc.encode('alert(1)'),
    };
    const res = await validateZipBundle(zipSync(files));
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === 'INVALID_PATH' && i.file === '../evil.js')).toBe(
      true,
    );
  });

  it('rejects invalid game.json constraints', async () => {
    const cases: Array<Record<string, unknown>> = [
      { slug: 'api' },
      { slug: 'a.b' },
      { offline: false },
      { category: 'shooter' },
      { controls: ['keyboard'] },
    ];
    for (const bad of cases) {
      const files = makeValidFiles();
      files['game.json'] = enc.encode(JSON.stringify(makeValidManifest(bad)));
      const res = await validateBundleFiles(new Map(Object.entries(files)));
      expect(res.valid).toBe(false);
      expect(res.issues.some((i) => i.code === 'INVALID_GAME_JSON')).toBe(true);
    }

    // Missing ko locale
    const missingKo = makeValidManifest();
    const i18nNoKo = { ...missingKo.i18n } as Record<string, unknown>;
    delete i18nNoKo.ko;
    const files = makeValidFiles();
    files['game.json'] = enc.encode(JSON.stringify({ ...missingKo, i18n: i18nNoKo }));
    const res = await validateBundleFiles(new Map(Object.entries(files)));
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === 'INVALID_GAME_JSON')).toBe(true);
  });

  it('rejects invalid cover.webp', async () => {
    const files = makeValidFiles();
    files['cover.webp'] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = await validateBundleFiles(new Map(Object.entries(files)));
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === 'INVALID_COVER_WEBP')).toBe(true);
  });

  it('rejects ZIP > 10MB and aborts ZIP bombs exceeding 25MB unzipped', async () => {
    const oversizedZip = new Uint8Array(MAX_ZIP_BYTES + 1);
    const overRes = await validateZipBundle(oversizedZip);
    expect(overRes.valid).toBe(false);
    expect(overRes.issues[0]?.code).toBe('ZIP_TOO_LARGE');

    // 26 MB of zeros compresses to ~25 KB in ZIP (ZIP bomb)
    const bombPayload = new Uint8Array(26 * 1024 * 1024);
    const files = makeValidFiles();
    files['assets/bomb.bin'] = bombPayload;
    const bombZip = zipSync(files, { level: 9 });
    expect(bombZip.byteLength).toBeLessThan(200 * 1024);

    const bombRes = await validateZipBundle(bombZip);
    expect(bombRes.valid).toBe(false);
    expect(bombRes.issues.some((i) => i.code === 'UNZIPPED_TOO_LARGE')).toBe(true);
  });

  it('rejects external URLs, protocol-relative URLs, WebSockets, secrets, missing viewport, and missing touch support', async () => {
    const files = makeValidFiles();
    files['index.html'] = enc.encode(`<!doctype html>
<html>
<head>
  <script src="https://cdn.jsdelivr.net/npm/foo.js"></script>
  <script src="//cdn.example.com/bar.js"></script>
</head>
<body><script src="./assets/main.js"></script></body>
</html>`);
    files['assets/style.css'] = enc.encode(`@import "//fonts.example.com/css";`);
    files['assets/main.js'] = enc.encode(`
const key = "sk-proj-1234567890abcdefghijklmnop";
const ws = new WebSocket("wss://evil.example.com");
console.log(key, ws);
`);

    const res = await validateBundleFiles(new Map(Object.entries(files)));
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('EXTERNAL_URL')).toBe(true);
    expect(codes.has('PROTOCOL_RELATIVE_URL')).toBe(true);
    expect(codes.has('FORBIDDEN_NETWORK_API')).toBe(true);
    expect(codes.has('SUSPECTED_SECRET')).toBe(true);
    expect(codes.has('MISSING_VIEWPORT')).toBe(true);
    expect(codes.has('MISSING_TOUCH_SUPPORT')).toBe(true);
  });

  it('validates a real directory on disk via validateDirectoryBundle', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gamelet-test-'));
    try {
      const files = makeValidFiles();
      await mkdir(join(dir, 'assets'), { recursive: true });
      for (const [relPath, bytes] of Object.entries(files)) {
        await writeFile(join(dir, relPath), bytes);
      }

      const okRes = await validateDirectoryBundle(dir, { requireSwAssets: true });
      expect(okRes.valid).toBe(true);

      await writeFile(join(dir, '.DS_Store'), new Uint8Array([0]));
      const badRes = await validateDirectoryBundle(dir);
      expect(badRes.valid).toBe(false);
      expect(badRes.issues.some((i) => i.file === '.DS_Store')).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
