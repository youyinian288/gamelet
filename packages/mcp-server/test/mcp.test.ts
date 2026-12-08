import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createGameletMcpServer } from '../src/server.js';

function makeValidCoverWebp(): Uint8Array {
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46], 0);
  buf.set([0x57, 0x45, 0x42, 0x50], 8);
  buf.set([0x56, 0x50, 0x38, 0x58], 12);
  buf[16] = 10;
  buf[24] = (1280 - 1) & 0xff;
  buf[25] = ((1280 - 1) >> 8) & 0xff;
  buf[27] = (800 - 1) & 0xff;
  buf[28] = ((800 - 1) >> 8) & 0xff;
  return buf;
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('@gamelet/mcp-server', () => {
  it('exposes all 4 required tools and executes prepare + validate over MCP', async () => {
    const server = createGameletMcpServer();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const list = await client.listTools();
    const names = list.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'auth_developer',
      'prepare_game_bundle',
      'publish_game',
      'validate_game_bundle',
    ]);

    const root = await mkdtemp(join(tmpdir(), 'gamelet-mcp-test-'));
    tempDirs.push(root);
    const srcDir = join(root, 'src');
    const outDir = join(root, 'out');
    await mkdir(join(srcDir, 'assets'), { recursive: true });
    await writeFile(
      join(srcDir, 'game.json'),
      JSON.stringify({
        slug: 'mcp-smoke',
        version: '1.0.0',
        entry: 'index.html',
        cover: 'cover.webp',
        offline: true,
        orientation: 'portrait',
        controls: ['touch'],
        category: 'arcade',
        built_with: 'Cursor',
        sdk_enabled: true,
        i18n: {
          en: { title: 'MCP', tagline: 'Tap.', what_is_it: 'Test.', how_to_play: 'Tap.' },
          zh: { title: 'MCP', tagline: '点。', what_is_it: '测。', how_to_play: '点。' },
          ja: { title: 'MCP', tagline: '押。', what_is_it: '試。', how_to_play: '押。' },
          ko: { title: 'MCP', tagline: '탭.', what_is_it: '시험.', how_to_play: '탭.' },
        },
      }),
    );
    await writeFile(
      join(srcDir, 'index.html'),
      `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><script src="./assets/app.js"></script></body></html>`,
    );
    await writeFile(join(srcDir, 'assets/app.js'), `window.addEventListener('touchstart', () => {});`);
    await writeFile(join(srcDir, 'cover.webp'), makeValidCoverWebp());

    const prepRes = await client.callTool({
      name: 'prepare_game_bundle',
      arguments: { sourceDir: srcDir, outDir },
    });
    const prepText = (prepRes.content as Array<{ type: string; text: string }>)[0]!.text;
    const prepJson = JSON.parse(prepText) as { validation: { valid: boolean }; zipPath: string };
    expect(prepJson.validation.valid).toBe(true);

    const valRes = await client.callTool({
      name: 'validate_game_bundle',
      arguments: { targetPath: prepJson.zipPath, requireSwAssets: true },
    });
    const valText = (valRes.content as Array<{ type: string; text: string }>)[0]!.text;
    const valJson = JSON.parse(valText) as { valid: boolean };
    expect(valJson.valid).toBe(true);

    await client.close();
    await server.close();
  });
});
