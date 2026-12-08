import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { unzipSync } from 'fflate';
import {
  MAX_ZIP_BYTES,
  SemverSchema,
  SlugSchema,
  buildSandboxOrigin,
  createPreviewToken,
  sha256Hex,
  signReceiptPayload,
  validateZipBundle,
  type GameManifest,
  type Receipt,
  type ReceiptPayload,
  type SizeTier,
} from '@gamelet/shared';
import {
  appendPublicLedger,
  dispatchValidationWorkflow,
  sendOtpEmail,
  sendReceiptEmail,
  triggerPagesRebuild,
} from './integrations.js';
import { createR2PresignedPutUrl } from './sigv4.js';
import { REVENUE_TERMS_V1_VERSION, getRevenueTerms } from './terms.js';
import type { ApiEnv, DeveloperRow } from './types.js';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function extractBearer(c: Context): string | null {
  const auth = c.req.header('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim() || null;
}

async function authenticateDeveloper(
  c: Context<{ Bindings: ApiEnv }>,
): Promise<DeveloperRow | null> {
  const token = extractBearer(c);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT d.id, d.github_id, d.github_login, d.email, d.email_sha256, d.created_at
     FROM auth_sessions s
     JOIN developers d ON d.id = s.developer_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, nowIso())
    .first<DeveloperRow>();
  return row ?? null;
}

async function issueSessionToken(db: D1Database, developerId: string): Promise<string> {
  const token = `glt_${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`;
  const tokenHash = await sha256Hex(token);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO auth_sessions (token_hash, developer_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    )
    .bind(tokenHash, developerId, expiresAt, createdAt)
    .run();
  return token;
}

async function upsertDeveloperByGithub(
  db: D1Database,
  githubId: number,
  githubLogin: string,
  email: string,
): Promise<DeveloperRow> {
  const normalizedEmail = email.trim().toLowerCase();
  const emailSha = await sha256Hex(normalizedEmail);
  const existing = await db
    .prepare(`SELECT * FROM developers WHERE github_id = ? OR email_sha256 = ?`)
    .bind(githubId, emailSha)
    .first<DeveloperRow>();

  if (existing) {
    await db
      .prepare(`UPDATE developers SET github_id = ?, github_login = ?, email = ? WHERE id = ?`)
      .bind(githubId, githubLogin, normalizedEmail, existing.id)
      .run();
    return {
      ...existing,
      github_id: githubId,
      github_login: githubLogin,
      email: normalizedEmail,
    };
  }

  const dev: DeveloperRow = {
    id: newId('dev'),
    github_id: githubId,
    github_login: githubLogin,
    email: normalizedEmail,
    email_sha256: emailSha,
    created_at: nowIso(),
  };
  await db
    .prepare(
      `INSERT INTO developers (id, github_id, github_login, email, email_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(dev.id, dev.github_id, dev.github_login, dev.email, dev.email_sha256, dev.created_at)
    .run();
  return dev;
}

async function upsertDeveloperByEmail(db: D1Database, email: string): Promise<DeveloperRow> {
  const normalizedEmail = email.trim().toLowerCase();
  const emailSha = await sha256Hex(normalizedEmail);
  const existing = await db
    .prepare(`SELECT * FROM developers WHERE email_sha256 = ?`)
    .bind(emailSha)
    .first<DeveloperRow>();
  if (existing) return existing;

  const dev: DeveloperRow = {
    id: newId('dev'),
    github_id: null,
    github_login: null,
    email: normalizedEmail,
    email_sha256: emailSha,
    created_at: nowIso(),
  };
  await db
    .prepare(
      `INSERT INTO developers (id, github_id, github_login, email, email_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(dev.id, dev.github_id, dev.github_login, dev.email, dev.email_sha256, dev.created_at)
    .run();
  return dev;
}

interface VerificationInput {
  valid: boolean;
  issues?: Array<{ code: string; message: string; file?: string }>;
  manifest?: GameManifest;
  zipBytes?: number;
  unzippedBytes?: number;
  sizeTier?: SizeTier;
  bundleSha256?: string;
}

async function processVerificationResult(
  env: ApiEnv,
  submissionId: string,
  body: VerificationInput,
): Promise<{ status: string; receipt?: Receipt; error?: string }> {
  const sub = await env.DB.prepare(`SELECT * FROM submissions WHERE id = ?`)
    .bind(submissionId)
    .first<{
      id: string;
      slug: string;
      version: string;
      developer_id: string;
      r2_staging_key: string;
      expected_size_bytes: number;
      terms_version: string;
      status: string;
    }>();

  if (!sub) {
    throw new Error('Submission not found');
  }

  const ts = nowIso();
  if (!body.valid || !body.manifest || !body.bundleSha256 || !body.sizeTier) {
    const errMsg = JSON.stringify(body.issues ?? [{ code: 'VALIDATION_FAILED', message: 'Invalid bundle' }]);
    await env.DB.prepare(
      `UPDATE submissions SET status = 'validation_failed', error_message = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(errMsg, ts, submissionId)
      .run();
    await env.DB.prepare(
      `UPDATE game_versions SET status = 'validation_failed', rejection_reason = ? WHERE slug = ? AND version = ?`,
    )
      .bind(errMsg, sub.slug, sub.version)
      .run();
    return { status: 'validation_failed', error: errMsg };
  }

  if (body.manifest.slug !== sub.slug || body.manifest.version !== sub.version) {
    const msg = `Manifest ${body.manifest.slug}@${body.manifest.version} does not match submission ${sub.slug}@${sub.version}`;
    await env.DB.prepare(
      `UPDATE submissions SET status = 'validation_failed', error_message = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(msg, ts, submissionId)
      .run();
    await env.DB.prepare(
      `UPDATE game_versions SET status = 'validation_failed', rejection_reason = ? WHERE slug = ? AND version = ?`,
    )
      .bind(msg, sub.slug, sub.version)
      .run();
    return { status: 'validation_failed', error: msg };
  }

  const dev = await env.DB.prepare(`SELECT * FROM developers WHERE id = ?`)
    .bind(sub.developer_id)
    .first<DeveloperRow>();
  if (!dev) {
    throw new Error('Developer record missing');
  }

  const terms = await getRevenueTerms(sub.terms_version);
  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM receipts`).first<{ cnt: number }>();
  const seq = Number(countRow?.cnt ?? 0) + 1;
  const yyyymm = ts.slice(0, 7).replace('-', '');
  const receiptId = `RCP-${yyyymm}-${String(seq).padStart(6, '0')}`;
  const pubkeyId = env.PLATFORM_PUBKEY_ID ?? 'pk-2026-01';

  const payload: ReceiptPayload = {
    receipt_id: receiptId,
    game_slug: sub.slug,
    version: sub.version,
    bundle_sha256: body.bundleSha256,
    developer: {
      developer_id: dev.id,
      github_id: dev.github_id,
      github_login: dev.github_login,
      email_sha256: dev.email_sha256,
    },
    revenue_terms: {
      version: terms.version,
      developer_share: terms.developerShare,
      terms_sha256: terms.termsSha256,
    },
    issued_at: ts,
    platform_pubkey_id: pubkeyId,
  };

  const receipt = await signReceiptPayload(payload, env.PLATFORM_ED25519_PRIVATE_KEY);
  const zipSize = body.zipBytes ?? sub.expected_size_bytes;
  const unzippedSize = body.unzippedBytes ?? 0;

  await env.DB.prepare(
    `INSERT INTO receipts (receipt_id, game_slug, version, bundle_sha256, developer_id, developer_github_id, developer_login, developer_email, email_sha256, terms_version, developer_share, terms_sha256, platform_pubkey_id, signature, issued_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      receipt.receipt_id,
      receipt.game_slug,
      receipt.version,
      receipt.bundle_sha256,
      dev.id,
      dev.github_id,
      dev.github_login,
      dev.email,
      dev.email_sha256,
      terms.version,
      terms.developerShare,
      terms.termsSha256,
      pubkeyId,
      receipt.platform_signature,
      receipt.issued_at,
    )
    .run();

  await env.DB.prepare(
    `UPDATE game_versions
     SET status = 'pending_review', size_bytes = ?, unzipped_bytes = ?, size_tier = ?, bundle_sha256 = ?, manifest_json = ?
     WHERE slug = ? AND version = ?`,
  )
    .bind(
      zipSize,
      unzippedSize,
      body.sizeTier,
      body.bundleSha256,
      JSON.stringify(body.manifest),
      sub.slug,
      sub.version,
    )
    .run();

  // Insert game row only if it doesn't exist yet; NEVER overwrite live active_version on update submissions!
  const existingGame = await env.DB.prepare(`SELECT slug FROM games WHERE slug = ?`)
    .bind(sub.slug)
    .first<{ slug: string }>();

  if (!existingGame) {
    await env.DB.prepare(
      `INSERT INTO games (slug, developer_id, active_version, status, issue_number, size_bytes, size_tier, category, orientation, controls_json, built_with, sdk_enabled, i18n_json, created_at, published_at)
       VALUES (?, ?, NULL, 'pending_review', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    )
      .bind(
        sub.slug,
        dev.id,
        zipSize,
        body.sizeTier,
        body.manifest.category,
        body.manifest.orientation,
        JSON.stringify(body.manifest.controls),
        body.manifest.built_with,
        body.manifest.sdk_enabled ? 1 : 0,
        JSON.stringify(body.manifest.i18n),
        ts,
      )
      .run();
  }

  await env.DB.prepare(
    `UPDATE submissions SET status = 'pending_review', receipt_id = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(receipt.receipt_id, ts, submissionId)
    .run();

  await appendPublicLedger(env, receipt);
  await sendReceiptEmail(env, dev.email, receipt, terms.text);

  return { status: 'pending_review', receipt };
}

function isAllowedTelemetryOrigin(origin: string | undefined, env: ApiEnv): boolean {
  if (!origin) return false;
  const mainOrigin = env.MAIN_ORIGIN ?? 'https://oncebench.com';
  if (origin === mainOrigin) return true;
  if (mainOrigin.startsWith('http://localhost') && origin.startsWith('http://localhost')) {
    return true;
  }
  const sandboxDomain = (env.SANDBOX_DOMAIN ?? 'oncebench.com').replace(/\./g, '\\.');
  const prefix = env.SANDBOX_SUBDOMAIN_PREFIX ?? 'g-';
  const sandboxRegex = new RegExp(`^https://${prefix}[a-z0-9-]+\\.${sandboxDomain}$`);
  return sandboxRegex.test(origin);
}

export function createApiApp(): Hono<{ Bindings: ApiEnv }> {
  const app = new Hono<{ Bindings: ApiEnv }>();

  app.use('/api/*', async (c, next) => {
    const mainOrigin = c.env.MAIN_ORIGIN ?? 'https://oncebench.com';
    const mw = cors({
      origin: (origin) => {
        if (!origin) return mainOrigin;
        if (isAllowedTelemetryOrigin(origin, c.env)) return origin;
        return mainOrigin;
      },
      allowMethods: ['GET', 'POST', 'PUT', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    });
    return mw(c, next);
  });

  app.get('/api/health', (c) => {
    return c.json({ ok: true, service: 'gamelet-api' });
  });

  app.get('/api/terms/current', async (c) => {
    const version = c.env.TERMS_VERSION ?? REVENUE_TERMS_V1_VERSION;
    const terms = await getRevenueTerms(version);
    return c.json({
      version: terms.version,
      developer_share: terms.developerShare,
      terms_sha256: terms.termsSha256,
      text: terms.text,
      platform_pubkey_id: c.env.PLATFORM_PUBKEY_ID ?? 'pk-2026-01',
      platform_pubkey: c.env.PLATFORM_ED25519_PUBLIC_KEY,
    });
  });

  // --- Auth: GitHub Device Flow ---
  app.post('/api/auth/github/start', async (c) => {
    const clientId = c.env.GITHUB_CLIENT_ID;
    if (!clientId) {
      return c.json({ error: 'GitHub OAuth not configured' }, 503);
    }
    const res = await fetch('https://github.com/login/device/code', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        scope: 'read:user user:email',
      }),
    });
    if (!res.ok) {
      return c.json({ error: 'GitHub device flow start failed' }, 502);
    }
    return c.json(await res.json());
  });

  app.post('/api/auth/github/poll', async (c) => {
    const clientId = c.env.GITHUB_CLIENT_ID;
    if (!clientId) {
      return c.json({ error: 'GitHub OAuth not configured' }, 503);
    }
    const { deviceCode } = await c.req.json<{ deviceCode?: string }>();
    if (!deviceCode) return c.json({ error: 'Missing deviceCode' }, 400);

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });
    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!tokenData.access_token) {
      return c.json({ pending: true, error: tokenData.error ?? 'authorization_pending' }, 202);
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Gamelet-Worker',
    };
    const userRes = await fetch('https://api.github.com/user', { headers: ghHeaders });
    if (!userRes.ok) return c.json({ error: 'Failed to fetch GitHub user' }, 502);
    const user = (await userRes.json()) as { id: number; login: string; email?: string | null };

    let email = user.email ?? '';
    if (!email) {
      const emailsRes = await fetch('https://api.github.com/user/emails', { headers: ghHeaders });
      if (emailsRes.ok) {
        const list = (await emailsRes.json()) as Array<{ email: string; primary: boolean }>;
        email = list.find((e) => e.primary)?.email ?? list[0]?.email ?? '';
      }
    }
    if (!email) {
      email = `${user.id}+${user.login}@users.noreply.github.com`;
    }

    const dev = await upsertDeveloperByGithub(c.env.DB, user.id, user.login, email);
    const sessionToken = await issueSessionToken(c.env.DB, dev.id);
    return c.json({ token: sessionToken, developer: dev });
  });

  // --- Auth: Email OTP fallback ---
  app.post('/api/auth/email/start', async (c) => {
    const body = await c.req.json<{ email?: string }>();
    const email = body.email?.trim().toLowerCase() ?? '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: 'Invalid email address' }, 400);
    }
    const randomNum = new Uint32Array(1);
    crypto.getRandomValues(randomNum);
    const code = String(randomNum[0]! % 1_000_000).padStart(6, '0');
    const codeHash = await sha256Hex(`${email}:${code}`);
    const otpId = newId('otp');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO email_otps (id, email, code_hash, expires_at, used) VALUES (?, ?, ?, ?, 0)`,
    )
      .bind(otpId, email, codeHash, expiresAt)
      .run();

    await sendOtpEmail(c.env, email, code);
    return c.json({ sent: true, otpId });
  });

  app.post('/api/auth/email/verify', async (c) => {
    const body = await c.req.json<{ email?: string; code?: string }>();
    const email = body.email?.trim().toLowerCase() ?? '';
    const code = body.code?.trim() ?? '';
    if (!email || !code) return c.json({ error: 'Missing email or code' }, 400);

    const codeHash = await sha256Hex(`${email}:${code}`);
    const otp = await c.env.DB.prepare(
      `SELECT id FROM email_otps WHERE email = ? AND code_hash = ? AND used = 0 AND expires_at > ?`,
    )
      .bind(email, codeHash, nowIso())
      .first<{ id: string }>();

    if (!otp) {
      return c.json({ error: 'Invalid or expired verification code' }, 401);
    }

    await c.env.DB.prepare(`UPDATE email_otps SET used = 1 WHERE id = ?`).bind(otp.id).run();
    const dev = await upsertDeveloperByEmail(c.env.DB, email);
    const sessionToken = await issueSessionToken(c.env.DB, dev.id);
    return c.json({ token: sessionToken, developer: dev });
  });

  app.get('/api/auth/me', async (c) => {
    const dev = await authenticateDeveloper(c);
    if (!dev) return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ developer: dev });
  });

  // --- Submissions ---
  app.post('/api/submissions/init', async (c) => {
    const dev = await authenticateDeveloper(c);
    if (!dev) return c.json({ error: 'Unauthorized' }, 401);

    const body = await c.req.json<{
      slug?: string;
      version?: string;
      zipSizeBytes?: number;
      acceptedTermsVersion?: string;
    }>();

    const slugRes = SlugSchema.safeParse(body.slug);
    if (!slugRes.success) {
      return c.json({ error: slugRes.error.issues[0]?.message ?? 'Invalid slug' }, 400);
    }
    const verRes = SemverSchema.safeParse(body.version);
    if (!verRes.success) {
      return c.json({ error: verRes.error.issues[0]?.message ?? 'Invalid version' }, 400);
    }
    if (
      typeof body.zipSizeBytes !== 'number' ||
      !Number.isInteger(body.zipSizeBytes) ||
      body.zipSizeBytes <= 0 ||
      body.zipSizeBytes > MAX_ZIP_BYTES
    ) {
      return c.json({ error: `zipSizeBytes must be between 1 and ${MAX_ZIP_BYTES}` }, 400);
    }
    const requiredTerms = c.env.TERMS_VERSION ?? REVENUE_TERMS_V1_VERSION;
    if (body.acceptedTermsVersion !== requiredTerms) {
      return c.json({ error: `Must explicitly accept terms version ${requiredTerms}` }, 400);
    }

    const slug = slugRes.data;
    const version = verRes.data;

    // Enforce slug ownership
    const existingGame = await c.env.DB.prepare(`SELECT developer_id FROM games WHERE slug = ?`)
      .bind(slug)
      .first<{ developer_id: string }>();
    if (existingGame && existingGame.developer_id !== dev.id) {
      return c.json({ error: `Slug "${slug}" is already owned by another developer` }, 403);
    }

    const existingVersion = await c.env.DB.prepare(
      `SELECT status FROM game_versions WHERE slug = ? AND version = ?`,
    )
      .bind(slug, version)
      .first<{ status: string }>();
    if (existingVersion && existingVersion.status !== 'validation_failed') {
      return c.json({ error: `Version ${slug}@${version} already exists (${existingVersion.status})` }, 409);
    }

    const submissionId = newId('sub');
    const stagingKey = `staging/${submissionId}.zip`;
    const ts = nowIso();

    if (existingVersion) {
      await envDeleteFailedVersion(c.env.DB, slug, version);
    }

    await c.env.DB.prepare(
      `INSERT INTO game_versions (slug, version, developer_id, status, size_bytes, unzipped_bytes, size_tier, created_at)
       VALUES (?, ?, ?, 'validating', ?, 0, 'micro', ?)`,
    )
      .bind(slug, version, dev.id, body.zipSizeBytes, ts)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO submissions (id, slug, version, developer_id, r2_staging_key, expected_size_bytes, terms_version, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'initiated', ?, ?)`,
    )
      .bind(submissionId, slug, version, dev.id, stagingKey, body.zipSizeBytes, requiredTerms, ts, ts)
      .run();

    let uploadUrl: string;
    if (
      c.env.R2_ACCOUNT_ID &&
      c.env.R2_BUCKET_NAME &&
      c.env.R2_ACCESS_KEY_ID &&
      c.env.R2_SECRET_ACCESS_KEY
    ) {
      uploadUrl = await createR2PresignedPutUrl({
        accountId: c.env.R2_ACCOUNT_ID,
        bucketName: c.env.R2_BUCKET_NAME,
        accessKeyId: c.env.R2_ACCESS_KEY_ID,
        secretAccessKey: c.env.R2_SECRET_ACCESS_KEY,
        objectKey: stagingKey,
        contentLength: body.zipSizeBytes,
      });
    } else {
      const origin = new URL(c.req.url).origin;
      uploadUrl = `${origin}/api/submissions/${submissionId}/upload`;
    }

    return c.json({ submissionId, stagingKey, uploadUrl });
  });

  // Dev/test direct staging upload fallback when R2 S3 presign keys are unset
  app.put('/api/submissions/:id/upload', async (c) => {
    const dev = await authenticateDeveloper(c);
    if (!dev) return c.json({ error: 'Unauthorized' }, 401);
    const submissionId = c.req.param('id');

    const sub = await c.env.DB.prepare(
      `SELECT r2_staging_key, expected_size_bytes, developer_id FROM submissions WHERE id = ?`,
    )
      .bind(submissionId)
      .first<{ r2_staging_key: string; expected_size_bytes: number; developer_id: string }>();
    if (!sub) return c.json({ error: 'Submission not found' }, 404);
    if (sub.developer_id !== dev.id) return c.json({ error: 'Forbidden' }, 403);

    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_ZIP_BYTES || buf.byteLength !== sub.expected_size_bytes) {
      return c.json({ error: 'Uploaded size mismatch or exceeds 10 MB limit' }, 400);
    }

    await c.env.GAMES_BUCKET.put(sub.r2_staging_key, buf, {
      httpMetadata: { contentType: 'application/zip' },
    });
    return c.json({ uploaded: true, bytes: buf.byteLength });
  });

  app.post('/api/submissions/:id/finalize', async (c) => {
    const dev = await authenticateDeveloper(c);
    if (!dev) return c.json({ error: 'Unauthorized' }, 401);
    const submissionId = c.req.param('id');

    const sub = await c.env.DB.prepare(`SELECT * FROM submissions WHERE id = ?`)
      .bind(submissionId)
      .first<{
        id: string;
        slug: string;
        version: string;
        developer_id: string;
        r2_staging_key: string;
      }>();
    if (!sub) return c.json({ error: 'Submission not found' }, 404);
    if (sub.developer_id !== dev.id) return c.json({ error: 'Forbidden' }, 403);

    const head = await c.env.GAMES_BUCKET.head(sub.r2_staging_key);
    if (!head) {
      return c.json({ error: 'Staged ZIP bundle not found in R2' }, 400);
    }
    if (head.size > MAX_ZIP_BYTES) {
      return c.json({ error: `Staged bundle ${head.size} exceeds ${MAX_ZIP_BYTES}` }, 400);
    }

    await c.env.DB.prepare(`UPDATE submissions SET status = 'validating', updated_at = ? WHERE id = ?`)
      .bind(nowIso(), submissionId)
      .run();

    if (c.env.INLINE_VALIDATE === 'true') {
      const obj = await c.env.GAMES_BUCKET.get(sub.r2_staging_key);
      if (!obj) return c.json({ error: 'Missing R2 staged object' }, 400);
      const zipBytes = new Uint8Array(await obj.arrayBuffer());
      const validation = await validateZipBundle(zipBytes, { requireSwAssets: true });

      if (validation.valid && validation.manifest) {
        const extracted = unzipSync(zipBytes);
        for (const [relPath, fileBytes] of Object.entries(extracted)) {
          if (relPath.endsWith('/')) continue;
          await c.env.GAMES_BUCKET.put(`games/${sub.slug}/${sub.version}/${relPath}`, fileBytes);
        }
      }

      const outcome = await processVerificationResult(c.env, submissionId, {
        valid: validation.valid,
        issues: validation.issues,
        manifest: validation.manifest,
        zipBytes: validation.stats.zipBytes,
        unzippedBytes: validation.stats.unzippedBytes,
        sizeTier: validation.stats.sizeTier,
        bundleSha256: validation.stats.bundleSha256,
      });

      return c.json({ submissionId, ...outcome });
    }

    await dispatchValidationWorkflow(c.env, {
      submissionId: sub.id,
      slug: sub.slug,
      version: sub.version,
      r2StagingKey: sub.r2_staging_key,
    });
    return c.json({ submissionId, status: 'validating' }, 202);
  });

  app.post('/internal/submissions/:id/verified', async (c) => {
    const token = extractBearer(c);
    if (!token || token !== c.env.INTERNAL_WEBHOOK_SECRET) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const submissionId = c.req.param('id');
    const body = await c.req.json<VerificationInput>();
    try {
      const outcome = await processVerificationResult(c.env, submissionId, body);
      return c.json(outcome);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Verification error' }, 400);
    }
  });

  app.get('/api/submissions/:id/status', async (c) => {
    const dev = await authenticateDeveloper(c);
    if (!dev) return c.json({ error: 'Unauthorized' }, 401);
    const submissionId = c.req.param('id');

    const sub = await c.env.DB.prepare(`SELECT * FROM submissions WHERE id = ?`)
      .bind(submissionId)
      .first<{
        id: string;
        slug: string;
        version: string;
        developer_id: string;
        status: string;
        error_message: string | null;
        receipt_id: string | null;
      }>();
    if (!sub) return c.json({ error: 'Submission not found' }, 404);
    if (sub.developer_id !== dev.id) return c.json({ error: 'Forbidden' }, 403);

    let receipt: Receipt | undefined;
    if (sub.receipt_id) {
      const row = await c.env.DB.prepare(`SELECT * FROM receipts WHERE receipt_id = ?`)
        .bind(sub.receipt_id)
        .first<{
          receipt_id: string;
          game_slug: string;
          version: string;
          bundle_sha256: string;
          developer_id: string;
          developer_github_id: number | null;
          developer_login: string | null;
          email_sha256: string;
          terms_version: string;
          developer_share: number;
          terms_sha256: string;
          platform_pubkey_id: string;
          signature: string;
          issued_at: string;
        }>();
      if (row) {
        receipt = {
          receipt_id: row.receipt_id,
          game_slug: row.game_slug,
          version: row.version,
          bundle_sha256: row.bundle_sha256,
          developer: {
            developer_id: row.developer_id,
            github_id: row.developer_github_id,
            github_login: row.developer_login,
            email_sha256: row.email_sha256,
          },
          revenue_terms: {
            version: row.terms_version,
            developer_share: row.developer_share,
            terms_sha256: row.terms_sha256,
          },
          issued_at: row.issued_at,
          platform_pubkey_id: row.platform_pubkey_id,
          platform_signature: row.signature,
        };
      }
    }

    return c.json({
      submissionId: sub.id,
      slug: sub.slug,
      version: sub.version,
      status: sub.status,
      error: sub.error_message,
      receipt,
    });
  });

  // --- Curator / Admin Review ---
  app.get('/api/admin/pending', async (c) => {
    const token = extractBearer(c);
    if (!token || token !== c.env.ADMIN_SECRET) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const { results } = await c.env.DB.prepare(
      `SELECT slug, version, developer_id, size_bytes, size_tier, bundle_sha256, manifest_json, created_at
       FROM game_versions WHERE status = 'pending_review' ORDER BY created_at ASC`,
    ).all<{
      slug: string;
      version: string;
      developer_id: string;
      size_bytes: number;
      size_tier: string;
      bundle_sha256: string;
      manifest_json: string;
      created_at: string;
    }>();

    const sandboxDomain = c.env.SANDBOX_DOMAIN ?? 'oncebench.com';
    const prefix = c.env.SANDBOX_SUBDOMAIN_PREFIX ?? 'g-';

    const items = await Promise.all(
      (results ?? []).map(async (item) => {
        const previewToken = await createPreviewToken(
          item.slug,
          item.version,
          c.env.PREVIEW_HMAC_SECRET,
        );
        const origin = buildSandboxOrigin(item.slug, sandboxDomain, prefix);
        return {
          ...item,
          manifest: item.manifest_json ? JSON.parse(item.manifest_json) : null,
          previewToken,
          previewUrl: `${origin}/index.html?preview=${encodeURIComponent(previewToken)}`,
        };
      }),
    );

    return c.json({ pending: items });
  });

  app.post('/api/admin/review/:slug/:version', async (c) => {
    const token = extractBearer(c);
    if (!token || token !== c.env.ADMIN_SECRET) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const slug = c.req.param('slug');
    const version = c.req.param('version');
    const body = await c.req.json<{
      action: 'approve' | 'reject' | 'delist';
      issueNumber?: number;
      reason?: string;
    }>();

    const verRow = await c.env.DB.prepare(
      `SELECT * FROM game_versions WHERE slug = ? AND version = ?`,
    )
      .bind(slug, version)
      .first<{
        slug: string;
        version: string;
        size_bytes: number;
        size_tier: string;
        manifest_json: string | null;
      }>();
    if (!verRow) return c.json({ error: 'Version not found' }, 404);

    const ts = nowIso();
    if (body.action === 'approve') {
      if (!verRow.manifest_json) {
        return c.json({ error: 'Cannot approve version without validated manifest' }, 400);
      }
      const manifest = JSON.parse(verRow.manifest_json) as GameManifest;
      await c.env.DB.prepare(
        `UPDATE game_versions SET status = 'published', reviewed_at = ? WHERE slug = ? AND version = ?`,
      )
        .bind(ts, slug, version)
        .run();

      await c.env.DB.prepare(
        `UPDATE games
         SET active_version = ?,
             status = 'published',
             issue_number = COALESCE(?, issue_number, 1),
             size_bytes = ?,
             size_tier = ?,
             category = ?,
             orientation = ?,
             controls_json = ?,
             built_with = ?,
             sdk_enabled = ?,
             i18n_json = ?,
             published_at = COALESCE(published_at, ?)
         WHERE slug = ?`,
      )
        .bind(
          version,
          body.issueNumber ?? null,
          verRow.size_bytes,
          verRow.size_tier,
          manifest.category,
          manifest.orientation,
          JSON.stringify(manifest.controls),
          manifest.built_with,
          manifest.sdk_enabled ? 1 : 0,
          JSON.stringify(manifest.i18n),
          ts,
          slug,
        )
        .run();

      await triggerPagesRebuild(c.env);
      return c.json({ slug, version, status: 'published', active_version: version });
    }

    if (body.action === 'reject') {
      await c.env.DB.prepare(
        `UPDATE game_versions SET status = 'rejected', rejection_reason = ?, reviewed_at = ? WHERE slug = ? AND version = ?`,
      )
        .bind(body.reason ?? 'Rejected by curator', ts, slug, version)
        .run();
      return c.json({ slug, version, status: 'rejected' });
    }

    if (body.action === 'delist') {
      await c.env.DB.prepare(
        `UPDATE game_versions SET status = 'delisted', rejection_reason = ?, reviewed_at = ? WHERE slug = ? AND version = ?`,
      )
        .bind(body.reason ?? 'Delisted by curator', ts, slug, version)
        .run();
      await c.env.DB.prepare(
        `UPDATE games SET status = 'delisted' WHERE slug = ? AND active_version = ?`,
      )
        .bind(slug, version)
        .run();
      await triggerPagesRebuild(c.env);
      return c.json({ slug, version, status: 'delisted' });
    }

    return c.json({ error: 'Invalid review action' }, 400);
  });

  // --- Public Catalog & Telemetry ---
  app.get('/api/games', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT g.slug, g.active_version AS version, g.issue_number, g.size_bytes, g.size_tier,
              g.category, g.orientation, g.controls_json, g.built_with, g.sdk_enabled,
              g.i18n_json, g.published_at, d.github_login AS developer_login,
              r.receipt_id, r.bundle_sha256
       FROM games g
       LEFT JOIN developers d ON d.id = g.developer_id
       LEFT JOIN receipts r ON r.game_slug = g.slug AND r.version = g.active_version
       WHERE g.status = 'published' AND g.active_version IS NOT NULL
       ORDER BY COALESCE(g.issue_number, 0) DESC, g.published_at DESC`,
    ).all();

    return c.json({ games: results ?? [] });
  });

  app.get('/api/games/:slug', async (c) => {
    const slug = c.req.param('slug');
    const row = await c.env.DB.prepare(
      `SELECT g.slug, g.active_version AS version, g.issue_number, g.size_bytes, g.size_tier,
              g.category, g.orientation, g.controls_json, g.built_with, g.sdk_enabled,
              g.i18n_json, g.published_at, d.github_login AS developer_login,
              r.receipt_id, r.bundle_sha256
       FROM games g
       LEFT JOIN developers d ON d.id = g.developer_id
       LEFT JOIN receipts r ON r.game_slug = g.slug AND r.version = g.active_version
       WHERE g.slug = ? AND g.status = 'published' AND g.active_version IS NOT NULL`,
    )
      .bind(slug)
      .first();
    if (!row) return c.json({ error: 'Game not found' }, 404);
    return c.json({ game: row });
  });

  app.post('/api/telemetry', async (c) => {
    const origin = c.req.header('origin');
    if (!isAllowedTelemetryOrigin(origin, c.env)) {
      return c.json({ error: 'Forbidden origin' }, 403);
    }

    const body = await c.req.json<{
      slug?: string;
      event?: 'load' | 'start' | 'heartbeat' | 'restart';
      playSeconds?: number;
    }>();
    const slugRes = SlugSchema.safeParse(body.slug);
    if (!slugRes.success) return c.json({ error: 'Invalid slug' }, 400);

    const day = nowIso().slice(0, 10);
    const loadsInc = body.event === 'load' ? 1 : 0;
    const startsInc = body.event === 'start' ? 1 : 0;
    const restartsInc = body.event === 'restart' ? 1 : 0;
    const rawSec = typeof body.playSeconds === 'number' && Number.isFinite(body.playSeconds)
      ? Math.floor(body.playSeconds)
      : 0;
    const secInc = Math.max(0, Math.min(120, rawSec));

    await c.env.DB.prepare(
      `INSERT INTO telemetry_daily (day, game_slug, loads, starts, total_play_seconds, restarts)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (day, game_slug) DO UPDATE SET
         loads = telemetry_daily.loads + excluded.loads,
         starts = telemetry_daily.starts + excluded.starts,
         total_play_seconds = telemetry_daily.total_play_seconds + excluded.total_play_seconds,
         restarts = telemetry_daily.restarts + excluded.restarts`,
    )
      .bind(day, slugRes.data, loadsInc, startsInc, secInc, restartsInc)
      .run();

    return c.json({ ok: true, clampedSeconds: secInc });
  });

  return app;
}

async function envDeleteFailedVersion(db: D1Database, slug: string, version: string): Promise<void> {
  await db.prepare(`DELETE FROM game_versions WHERE slug = ? AND version = ?`).bind(slug, version).run();
}
