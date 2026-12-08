import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareGameBundle } from '../src/prepare.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('@gamelet/cli prepareGameBundle', () => {
  it('strips forbidden files, moves loose assets, injects hardening + GameSDK, processes cover.webp, generates sw-assets.json, and builds valid ZIP', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gamelet-cli-test-'));
    tempDirs.push(root);
    const srcDir = join(root, 'raw-game');
    const outDir = join(root, 'dist-submit');
    await mkdir(join(srcDir, 'node_modules/pkg'), { recursive: true });

    await writeFile(
      join(srcDir, 'game.json'),
      JSON.stringify({
        slug: 'cli-smoke',
        version: '1.0.0',
        entry: 'index.html',
        cover: 'cover.webp',
        offline: true,
        orientation: 'portrait',
        controls: ['touch'],
        category: 'puzzle',
        built_with: 'Antigravity',
        sdk_enabled: true,
        i18n: {
          en: { title: 'Smoke', tagline: 'Tap.', what_is_it: 'Test.', how_to_play: 'Tap.' },
          zh: { title: '测试', tagline: '点击。', what_is_it: '测试。', how_to_play: '点击。' },
          ja: { title: 'テスト', tagline: 'タップ。', what_is_it: 'テスト。', how_to_play: 'タップ。' },
          ko: { title: '테스트', tagline: '탭.', what_is_it: '테스트.', how_to_play: '탭.' },
        },
      }),
    );

    await writeFile(
      join(srcDir, 'index.html'),
      `<!doctype html><html><head><title>Smoke</title></head><body><script src="main.js"></script></body></html>`,
    );
    await writeFile(join(srcDir, 'main.js'), `window.addEventListener('pointerdown', () => {});`);
    await writeFile(join(srcDir, 'package.json'), '{"name":"ignored"}');
    await writeFile(join(srcDir, '.env'), 'SECRET=1');
    await writeFile(join(srcDir, '.DS_Store'), 'junk');
    await writeFile(join(srcDir, 'node_modules/pkg/index.js'), 'export {}');

    const rawPngPath = join(root, 'raw-cover.png');
    await sharp({
      create: { width: 640, height: 400, channels: 3, background: { r: 17, g: 19, b: 24 } },
    })
      .png()
      .toFile(rawPngPath);

    const res = await prepareGameBundle({
      sourceDir: srcDir,
      outDir,
      coverSourcePath: rawPngPath,
    });

    expect(res.validation.valid).toBe(true);
    expect(res.movedLooseAssets).toContain('main.js');
    expect(res.zipPath).toBeTruthy();

    const preparedHtml = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(preparedHtml).toContain('./assets/main.js');
    expect(preparedHtml).toContain('touch-action:none');
    expect(preparedHtml).toContain('GameSDK');

    const swAssets = JSON.parse(await readFile(join(outDir, 'sw-assets.json'), 'utf8')) as {
      files: Array<{ path: string }>;
    };
    expect(swAssets.files.some((f) => f.path === 'assets/main.js')).toBe(true);
  });
});
