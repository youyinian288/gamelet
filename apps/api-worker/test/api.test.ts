import { zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyReceiptSignature, type Receipt } from '@gamelet/shared';
import { createApiApp } from '../src/app.js';
import { createTestApiEnv } from './memory-env.js';

const enc = new TextEncoder();

function makeValidCover(): Uint8Array {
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

function makeZipBundle(version = '1.0.0'): Uint8Array {
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><script src="./assets/main.js"></script></body></html>`;
  const mainJs = `window.addEventListener('pointerdown', () => {});`;
  const manifest = {
    slug: 'gravity-loop',
    version,
    entry: 'index.html',
    cover: 'cover.webp',
    offline: true,
    orientation: 'portrait',
    controls: ['touch', 'keyboard'],
    category: 'puzzle',
    built_with: 'Claude Code',
    sdk_enabled: true,
    i18n: {
      en: { title: 'Gravity Loop', tagline: 'Flip gravity.', what_is_it: 'Spatial puzzle.', how_to_play: 'Swipe.' },
      zh: { title: '重力回环', tagline: '翻转重力。', what_is_it: '空间解谜。', how_to_play: '滑动。' },
      ja: { title: 'グラビティループ', tagline: '重力反転。', what_is_it: '空間パズル。', how_to_play: 'スワイプ。' },
      ko: { title: '그래비티 루프', tagline: '중력 반전.', what_is_it: '공간 퍼즐.', how_to_play: '스와이프.' },
    },
  };
  const swAssets = JSON.stringify({
    slug: 'gravity-loop',
    version,
    files: [
      { path: 'index.html', size: html.length },
      { path: 'assets/main.js', size: mainJs.length },
    ],
  });
  return zipSync({
    'game.json': enc.encode(JSON.stringify(manifest)),
    'cover.webp': makeValidCover(),
    'index.html': enc.encode(html),
    'sw-assets.json': enc.encode(swAssets),
    'assets/main.js': enc.encode(mainJs),
  });
}

describe('@gamelet/api-worker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles OTP auth, submission, Ed25519 receipt, Resend email, sanitized GitHub ledger, version isolation, and telemetry clamping', async () => {
    const { env, db, keys } = await createTestApiEnv();
    const app = createApiApp();

    const sentEmails: Array<{ to: string[]; subject: string; text: string }> = [];
    let ledgerCommitBody: { content: string } | null = null;
    let pagesHookCalled = 0;

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.resend.com/emails') {
        sentEmails.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      }
      if (url.includes('/contents/weekly/ledger/receipts.jsonl') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ content: '', sha: 'abc123' }), { status: 200 });
      }
      if (url.includes('/contents/weekly/ledger/receipts.jsonl') && init?.method === 'PUT') {
        ledgerCommitBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ commit: { sha: 'def456' } }), { status: 200 });
      }
      if (url.includes('deploy_hooks')) {
        pagesHookCalled += 1;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch in test: ${url}`);
    });

    // 1. Email OTP Auth
    const startOtp = await app.request(
      '/api/auth/email/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'dev@oncebench.com' }),
      },
      env,
    );
    expect(startOtp.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    const codeMatch = sentEmails[0]!.text.match(/(\d{6})/);
    expect(codeMatch).not.toBeNull();

    const verifyOtp = await app.request(
      '/api/auth/email/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'dev@oncebench.com', code: codeMatch![1] }),
      },
      env,
    );
    expect(verifyOtp.status).toBe(200);
    const { token } = (await verifyOtp.json()) as { token: string };
    expect(token).toMatch(/^glt_/);

    // 2. Submit v1.0.0
    const zip100 = makeZipBundle('1.0.0');
    const initRes = await app.request(
      '/api/submissions/init',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'gravity-loop',
          version: '1.0.0',
          zipSizeBytes: zip100.byteLength,
          acceptedTermsVersion: 'v1.0',
        }),
      },
      env,
    );
    expect(initRes.status).toBe(200);
    const { submissionId, uploadUrl } = (await initRes.json()) as {
      submissionId: string;
      uploadUrl: string;
    };

    const uploadPath = new URL(uploadUrl).pathname;
    const putRes = await app.request(
      uploadPath,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: zip100.slice().buffer,
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const finRes = await app.request(
      `/api/submissions/${submissionId}/finalize`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env,
    );
    expect(finRes.status).toBe(200);
    const finJson = (await finRes.json()) as { status: string; receipt: Receipt };
    expect(finJson.status).toBe('pending_review');
    expect(await verifyReceiptSignature(finJson.receipt, keys.publicKeySpkiBase64)).toBe(true);

    // Verify receipt email + sanitized GitHub ledger (no raw email)
    expect(sentEmails).toHaveLength(2);
    expect(sentEmails[1]!.text).toContain(finJson.receipt.receipt_id);
    expect(sentEmails[1]!.text).toContain('70% to the developer');
    expect(ledgerCommitBody).not.toBeNull();
    const decodedLedger = new TextDecoder().decode(
      Uint8Array.from(atob(ledgerCommitBody!.content), (ch) => ch.charCodeAt(0)),
    );
    expect(decodedLedger).toContain(finJson.receipt.receipt_id);
    expect(decodedLedger).not.toContain('dev@oncebench.com');

    // 3. Curator lists pending + approves 1.0.0
    const pendingRes = await app.request(
      '/api/admin/pending',
      { headers: { Authorization: 'Bearer admin-secret' } },
      env,
    );
    expect(pendingRes.status).toBe(200);
    const pendingJson = (await pendingRes.json()) as {
      pending: Array<{ slug: string; version: string; previewToken: string }>;
    };
    expect(pendingJson.pending).toHaveLength(1);
    expect(pendingJson.pending[0]!.previewToken).toContain('.');

    const approve100 = await app.request(
      '/api/admin/review/gravity-loop/1.0.0',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', issueNumber: 1 }),
      },
      env,
    );
    expect(approve100.status).toBe(200);
    expect(pagesHookCalled).toBe(1);

    // 4. Submit v1.0.1 -> enters pending_review while active_version stays 1.0.0
    const zip101 = makeZipBundle('1.0.1');
    const init101 = await app.request(
      '/api/submissions/init',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'gravity-loop',
          version: '1.0.1',
          zipSizeBytes: zip101.byteLength,
          acceptedTermsVersion: 'v1.0',
        }),
      },
      env,
    );
    const { submissionId: sub101, uploadUrl: url101 } = (await init101.json()) as {
      submissionId: string;
      uploadUrl: string;
    };
    await app.request(
      new URL(url101).pathname,
      { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: zip101.slice().buffer },
      env,
    );
    const fin101 = await app.request(
      `/api/submissions/${sub101}/finalize`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      env,
    );
    expect(fin101.status).toBe(200);

    const liveGame = await (await app.request('/api/games/gravity-loop', {}, env)).json() as {
      game: { version: string };
    };
    expect(liveGame.game.version).toBe('1.0.0');

    // Approve 1.0.1 -> switches active_version
    await app.request(
      '/api/admin/review/gravity-loop/1.0.1',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      },
      env,
    );
    const updatedGame = await (await app.request('/api/games/gravity-loop', {}, env)).json() as {
      game: { version: string };
    };
    expect(updatedGame.game.version).toBe('1.0.1');

    // 5. Telemetry clamps playSeconds to <= 120 and checks origin
    const badOriginTel = await app.request(
      '/api/telemetry',
      {
        method: 'POST',
        headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'gravity-loop', event: 'heartbeat', playSeconds: 9999 }),
      },
      env,
    );
    expect(badOriginTel.status).toBe(403);

    const okTel = await app.request(
      '/api/telemetry',
      {
        method: 'POST',
        headers: { Origin: 'https://oncebench.com', 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'gravity-loop', event: 'heartbeat', playSeconds: 9999 }),
      },
      env,
    );
    expect(okTel.status).toBe(200);
    const telRow = await db
      .prepare(`SELECT total_play_seconds FROM telemetry_daily WHERE game_slug = 'gravity-loop'`)
      .first<{ total_play_seconds: number }>();
    expect(telRow?.total_play_seconds).toBe(120);
  });
});
