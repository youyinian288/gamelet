import { base64ToBytes, bytesToBase64, type Receipt } from '@gamelet/shared';
import type { ApiEnv } from './types.js';

export async function sendOtpEmail(
  env: ApiEnv,
  toEmail: string,
  code: string,
): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  const from = env.RESEND_FROM ?? 'Gamelet <noreply@oncebench.com>';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [toEmail],
      subject: `[Gamelet] Your verification code: ${code}`,
      text: `Your Gamelet developer login code is: ${code}\n\nThis code expires in 10 minutes.`,
    }),
  });
  if (!res.ok) {
    throw new Error(`Resend OTP email failed: ${res.status} ${await res.text()}`);
  }
}

export async function sendReceiptEmail(
  env: ApiEnv,
  toEmail: string,
  receipt: Receipt,
  termsText: string,
): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  const from = env.RESEND_FROM ?? 'Gamelet <receipts@oncebench.com>';
  const receiptJson = JSON.stringify(receipt, null, 2);
  const bodyText = [
    `Gamelet Submission Receipt: ${receipt.receipt_id}`,
    `Game: ${receipt.game_slug} (v${receipt.version})`,
    `Bundle SHA-256: ${receipt.bundle_sha256}`,
    `Issued At: ${receipt.issued_at}`,
    '',
    '--- SIGNED RECEIPT JSON ---',
    receiptJson,
    '',
    '--- REVENUE & DISTRIBUTION TERMS ---',
    termsText,
  ].join('\n');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [toEmail],
      subject: `[Gamelet] Signed Receipt ${receipt.receipt_id} for ${receipt.game_slug}@${receipt.version}`,
      text: bodyText,
    }),
  });
  if (!res.ok) {
    throw new Error(`Resend receipt email failed: ${res.status} ${await res.text()}`);
  }
}

/**
 * Append a sanitized receipt entry (NO raw developer email) to weekly/ledger/receipts.jsonl.
 */
export async function appendPublicLedger(
  env: ApiEnv,
  receipt: Receipt,
): Promise<void> {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return;
  const filePath = 'weekly/ledger/receipts.jsonl';
  const apiUrl = `https://api.github.com/repos/${env.GITHUB_REPO}/contents/${filePath}`;
  const headers = {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Gamelet-Worker',
    'Content-Type': 'application/json',
  };

  let existingContent = '';
  let sha: string | undefined;
  const getRes = await fetch(apiUrl, { headers });
  if (getRes.ok) {
    const data = (await getRes.json()) as { content?: string; sha?: string };
    sha = data.sha;
    if (data.content) {
      const cleaned = data.content.replace(/\s+/g, '');
      existingContent = new TextDecoder().decode(base64ToBytes(cleaned));
    }
  }

  const sanitizedLine = JSON.stringify({
    receipt_id: receipt.receipt_id,
    game_slug: receipt.game_slug,
    version: receipt.version,
    bundle_sha256: receipt.bundle_sha256,
    developer: {
      developer_id: receipt.developer.developer_id,
      github_id: receipt.developer.github_id,
      github_login: receipt.developer.github_login,
      email_sha256: receipt.developer.email_sha256,
    },
    revenue_terms: receipt.revenue_terms,
    issued_at: receipt.issued_at,
    platform_pubkey_id: receipt.platform_pubkey_id,
    platform_signature: receipt.platform_signature,
  });

  const nextContent =
    existingContent && !existingContent.endsWith('\n')
      ? `${existingContent}\n${sanitizedLine}\n`
      : `${existingContent}${sanitizedLine}\n`;

  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `ledger: append ${receipt.receipt_id} (${receipt.game_slug}@${receipt.version})`,
      content: bytesToBase64(new TextEncoder().encode(nextContent)),
      ...(sha ? { sha } : {}),
    }),
  });
  if (!putRes.ok) {
    throw new Error(`GitHub ledger append failed: ${putRes.status} ${await putRes.text()}`);
  }
}

export async function dispatchValidationWorkflow(
  env: ApiEnv,
  payload: {
    submissionId: string;
    slug: string;
    version: string;
    r2StagingKey: string;
  },
): Promise<void> {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return;
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Gamelet-Worker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      event_type: 'validate_submission',
      client_payload: {
        ...payload,
        apiBaseUrl: env.API_BASE_URL ?? 'https://api.oncebench.com',
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`GitHub dispatch failed: ${res.status} ${await res.text()}`);
  }
}

export async function triggerPagesRebuild(env: ApiEnv): Promise<void> {
  if (!env.PAGES_DEPLOY_HOOK_URL) return;
  const res = await fetch(env.PAGES_DEPLOY_HOOK_URL, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Pages deploy hook failed: ${res.status} ${await res.text()}`);
  }
}
