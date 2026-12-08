import { describe, expect, it } from 'vitest';
import { createPreviewToken } from '@gamelet/shared';
import { createMemoryD1, createMemoryR2 } from '../../api-worker/test/memory-env.js';
import { extractSlugFromHost, handleSandboxRequest, type SandboxEnv } from '../src/handler.js';

describe('@gamelet/sandbox-worker', () => {
  it('extracts valid g-<slug>.oncebench.com hosts and rejects reserved/multi-level hosts', () => {
    expect(extractSlugFromHost('g-gravity-loop.oncebench.com')).toBe('gravity-loop');
    expect(extractSlugFromHost('g-gravity-loop.oncebench.com:8787')).toBe('gravity-loop');
    expect(extractSlugFromHost('api.oncebench.com')).toBeNull();
    expect(extractSlugFromHost('www.oncebench.com')).toBeNull();
    expect(extractSlugFromHost('g-api.oncebench.com')).toBeNull();
    expect(extractSlugFromHost('a.b.oncebench.com')).toBeNull();
  });

  it('enforces offline CSP, serves /sw.js and WASM, and restricts preview tokens to pending versions', async () => {
    const db = createMemoryD1();
    const bucket = createMemoryR2();
    const env: SandboxEnv = {
      DB: db,
      GAMES_BUCKET: bucket,
      MAIN_ORIGIN: 'https://oncebench.com',
      SANDBOX_DOMAIN: 'oncebench.com',
      SANDBOX_SUBDOMAIN_PREFIX: 'g-',
      PREVIEW_HMAC_SECRET: 'preview-secret',
    };

    // Seed v1.0.0 as pending_review
    await db
      .prepare(
        `INSERT INTO games (slug, developer_id, active_version, status, size_bytes, size_tier, category, orientation, controls_json, i18n_json, created_at)
         VALUES ('gravity-loop', 'dev_1', NULL, 'pending_review', 1024, 'micro', 'puzzle', 'portrait', '["touch"]', '{}', '2026-12-08T00:00:00Z')`,
      )
      .run();

    await bucket.put('games/gravity-loop/1.0.0/index.html', '<html><body>v1</body></html>');
    await bucket.put(
      'games/gravity-loop/1.0.0/assets/core.wasm',
      new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
    );
    await bucket.put('games/gravity-loop/1.0.1/index.html', '<html><body>v1.0.1-preview</body></html>');

    // Without preview token, pending game returns 404
    const unapprovedRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/index.html'),
      env,
    );
    expect(unapprovedRes.status).toBe(404);

    // Invalid preview token returns 403
    const badPreviewRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/index.html?preview=invalid.token'),
      env,
    );
    expect(badPreviewRes.status).toBe(403);

    // Valid preview token serves pending_review version with strict CSP
    const token100 = await createPreviewToken('gravity-loop', '1.0.0', 'preview-secret');
    const previewRes = await handleSandboxRequest(
      new Request(`https://g-gravity-loop.oncebench.com/index.html?preview=${token100}`),
      env,
    );
    expect(previewRes.status).toBe(200);
    expect(await previewRes.text()).toContain('v1');
    expect(previewRes.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(previewRes.headers.get('content-security-policy')).toContain(
      'frame-ancestors https://oncebench.com',
    );
    expect(previewRes.headers.get('origin-agent-cluster')).toBe('?1');
    expect(previewRes.headers.get('x-content-type-options')).toBe('nosniff');

    // Approve v1.0.0
    await db
      .prepare(`UPDATE games SET active_version = '1.0.0', status = 'published' WHERE slug = 'gravity-loop'`)
      .run();

    const liveRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/'),
      env,
    );
    expect(liveRes.status).toBe(200);
    expect(await liveRes.text()).toContain('v1');

    const wasmRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/assets/core.wasm'),
      env,
    );
    expect(wasmRes.status).toBe(200);
    expect(wasmRes.headers.get('content-type')).toBe('application/wasm');

    const swRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/sw.js'),
      env,
    );
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('content-type')).toContain('application/javascript');
    expect(await swRes.text()).toContain('gamelet-gravity-loop-1.0.0');

    // Preview token for 1.0.1 previews 1.0.1 while live traffic still sees 1.0.0
    const token101 = await createPreviewToken('gravity-loop', '1.0.1', 'preview-secret');
    const preview101 = await handleSandboxRequest(
      new Request(`https://g-gravity-loop.oncebench.com/index.html?preview=${token101}`),
      env,
    );
    expect(await preview101.text()).toContain('v1.0.1-preview');
  });
});
