import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '@gamelet/api-worker';
import { createTestApiEnv } from '@gamelet/api-worker/test-env';
import { prepareGameBundle, publishGameBundle } from '@gamelet/cli';
import { handleSandboxRequest, type SandboxEnv } from '@gamelet/sandbox-worker';
import {
  base64ToBytes,
  validateCoverWebp,
  verifyReceiptSignature,
  type Receipt,
} from '@gamelet/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Gamelet End-to-End Pipeline (Issue #001)', () => {
  it('prepares, validates, publishes, signs Ed25519 receipts, isolates versions in sandbox, and serves Astro 4-language SSG pages', async () => {
    const workRoot = await mkdtemp(join(tmpdir(), 'gamelet-e2e-'));
    tempDirs.push(workRoot);

    const { env, keys } = await createTestApiEnv();
    const apiApp = createApiApp();
    const sandboxEnv: SandboxEnv = {
      DB: env.DB,
      GAMES_BUCKET: env.GAMES_BUCKET,
      MAIN_ORIGIN: env.MAIN_ORIGIN,
      SANDBOX_DOMAIN: env.SANDBOX_DOMAIN,
      SANDBOX_SUBDOMAIN_PREFIX: env.SANDBOX_SUBDOMAIN_PREFIX,
      PREVIEW_HMAC_SECRET: env.PREVIEW_HMAC_SECRET,
    };

    const capturedEmails: Array<{ to: string[]; subject: string; text: string }> = [];
    const ledgerLines: string[] = [];
    let pagesRebuildCount = 0;

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.resend.com/emails') {
        capturedEmails.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: 'msg_ok' }), { status: 200 });
      }
      if (url.includes('/contents/weekly/ledger/receipts.jsonl') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            content: Buffer.from(ledgerLines.join('\n')).toString('base64'),
            sha: 'sha_prev',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/contents/weekly/ledger/receipts.jsonl') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { content: string };
        const decoded = new TextDecoder().decode(base64ToBytes(body.content));
        ledgerLines.length = 0;
        ledgerLines.push(...decoded.trim().split('\n').filter(Boolean));
        return new Response(JSON.stringify({ commit: { sha: 'sha_next' } }), { status: 200 });
      }
      if (url.includes('deploy_hooks')) {
        pagesRebuildCount += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected external fetch: ${url}`);
    });

    const apiFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const req = new Request(url.startsWith('http') ? url : `https://api.oncebench.com${url}`, init);
      return apiApp.fetch(req, env);
    };

    // 1. Authenticate developer via Email OTP
    const otpStart = await apiFetch('https://api.oncebench.com/api/auth/email/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'creator@oncebench.com' }),
    });
    expect(otpStart.status).toBe(200);
    const otpCode = capturedEmails[0]!.text.match(/(\d{6})/)![1]!;

    const otpVerify = await apiFetch('https://api.oncebench.com/api/auth/email/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'creator@oncebench.com', code: otpCode }),
    });
    expect(otpVerify.status).toBe(200);
    const { token } = (await otpVerify.json()) as { token: string };

    // 2. Prepare & Publish both benchmark games
    for (const slug of ['gravity-loop', 'pulse-orbit'] as const) {
      const srcDir = join(rootDir, 'examples', slug);
      const outDir = join(workRoot, `${slug}-submit`);
      const coverPath = join(rootDir, 'apps/web/public/covers', `${slug}.webp`);

      const coverBytes = new Uint8Array(await readFile(coverPath));
      expect(validateCoverWebp(coverBytes).valid).toBe(true);

      const prep = await prepareGameBundle({
        sourceDir: srcDir,
        outDir,
        coverSourcePath: coverPath,
      });
      expect(prep.validation.valid).toBe(true);
      expect(prep.validation.stats.zipBytes!).toBeLessThan(100 * 1024);

      const receiptOutPath = join(workRoot, `${slug}.platform-receipt.json`);
      const pub = await publishGameBundle({
        bundleDir: outDir,
        zipPath: prep.zipPath,
        apiBaseUrl: 'https://api.oncebench.com',
        token,
        acceptTermsVersion: 'v1.0',
        receiptOutPath,
        fetchFn: apiFetch,
      });

      expect(pub.status).toBe('pending_review');
      expect(pub.signatureVerified).toBe(true);
      const savedReceipt = JSON.parse(await readFile(receiptOutPath, 'utf8')) as Receipt;
      expect(await verifyReceiptSignature(savedReceipt, keys.publicKeySpkiBase64)).toBe(true);
      // Confirm receipt is strictly outside bundle directory
      await expect(access(join(outDir, '.platform-receipt.json'))).rejects.toThrow();
    }

    // 3. Verify sanitized ledger (no raw email) and Resend receipt emails
    expect(ledgerLines).toHaveLength(2);
    for (const line of ledgerLines) {
      expect(line).not.toContain('creator@oncebench.com');
      expect(line).toContain('platform_signature');
    }
    expect(capturedEmails).toHaveLength(3); // 1 OTP + 2 receipts
    expect(capturedEmails[1]!.text).toContain('70% to the developer');

    // 4. Sandbox isolation before & after approval
    const beforeApprove = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/index.html'),
      sandboxEnv,
    );
    expect(beforeApprove.status).toBe(404);

    const pendingRes = await apiFetch('https://api.oncebench.com/api/admin/pending', {
      headers: { Authorization: 'Bearer admin-secret' },
    });
    const { pending } = (await pendingRes.json()) as {
      pending: Array<{ slug: string; previewToken: string }>;
    };
    const glToken = pending.find((p) => p.slug === 'gravity-loop')!.previewToken;

    const previewRes = await handleSandboxRequest(
      new Request(`https://g-gravity-loop.oncebench.com/index.html?preview=${glToken}`),
      sandboxEnv,
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(previewRes.headers.get('origin-agent-cluster')).toBe('?1');
    expect(await previewRes.text()).toContain('GameSDK');

    // Approve both v1.0.0 games
    for (const slug of ['gravity-loop', 'pulse-orbit']) {
      const appRes = await apiFetch(
        `https://api.oncebench.com/api/admin/review/${slug}/1.0.0`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-secret',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'approve', issueNumber: 1 }),
        },
      );
      expect(appRes.status).toBe(200);
    }
    expect(pagesRebuildCount).toBe(2);

    const liveHtmlRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/'),
      sandboxEnv,
    );
    expect(liveHtmlRes.status).toBe(200);

    const swRes = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/sw.js'),
      sandboxEnv,
    );
    expect(swRes.status).toBe(200);
    expect(await swRes.text()).toContain('gamelet-gravity-loop-1.0.0');

    // 5. Submit gravity-loop v1.0.1 -> old 1.0.0 remains live until curator approves 1.0.1
    const v101Src = join(workRoot, 'gravity-loop-101-src');
    const v101Out = join(workRoot, 'gravity-loop-101-submit');
    await prepareGameBundle({
      sourceDir: join(rootDir, 'examples/gravity-loop'),
      outDir: v101Src,
      coverSourcePath: join(rootDir, 'apps/web/public/covers/gravity-loop.webp'),
      createZip: false,
    });
    const manifest101 = JSON.parse(await readFile(join(v101Src, 'game.json'), 'utf8'));
    manifest101.version = '1.0.1';
    await writeFile(join(v101Src, 'game.json'), JSON.stringify(manifest101, null, 2));
    const html101 = await readFile(join(v101Src, 'index.html'), 'utf8');
    await writeFile(join(v101Src, 'index.html'), html101.replace('Gravity Loop', 'Gravity Loop 1.0.1'));

    const prep101 = await prepareGameBundle({
      sourceDir: v101Src,
      outDir: v101Out,
      coverSourcePath: join(rootDir, 'apps/web/public/covers/gravity-loop.webp'),
    });
    const pub101 = await publishGameBundle({
      bundleDir: v101Out,
      zipPath: prep101.zipPath,
      apiBaseUrl: 'https://api.oncebench.com',
      token,
      acceptTermsVersion: 'v1.0',
      receiptOutPath: join(workRoot, 'gl-101.receipt.json'),
      fetchFn: apiFetch,
    });
    expect(pub101.status).toBe('pending_review');

    // Public sandbox still serves 1.0.0
    const still100 = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/index.html'),
      sandboxEnv,
    );
    expect(await still100.text()).not.toContain('Gravity Loop 1.0.1');

    // Approve 1.0.1 -> switches live traffic to 1.0.1
    await apiFetch('https://api.oncebench.com/api/admin/review/gravity-loop/1.0.1', {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve' }),
    });
    const now101 = await handleSandboxRequest(
      new Request('https://g-gravity-loop.oncebench.com/index.html'),
      sandboxEnv,
    );
    expect(await now101.text()).toContain('Gravity Loop 1.0.1');

    // 6. Verify Astro 4-language SSG output exists
    const webDist = join(rootDir, 'apps/web/dist');
    const enIndex = await readFile(join(webDist, 'en/index.html'), 'utf8');
    expect(enIndex).toContain('hreflang="zh"');
    expect(enIndex).toContain('Gravity Loop');
    await access(join(webDist, 'zh/index.html'));
    await access(join(webDist, 'ja/index.html'));
    await access(join(webDist, 'ko/index.html'));
    await access(join(webDist, 'en/play/gravity-loop/index.html'));
    await access(join(webDist, 'zh/play/pulse-orbit/index.html'));
    await access(join(webDist, 'en/archive/index.html'));
    await access(join(webDist, 'en/1mb-jam/index.html'));
    await access(join(webDist, 'covers/gravity-loop.webp'));
    await access(join(webDist, 'covers/pulse-orbit.webp'));
  });
});
