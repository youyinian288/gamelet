import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { zipSync } from 'fflate';
import {
  validateZipBundle,
  verifyReceiptSignature,
  type Receipt,
} from '@gamelet/shared';

async function readBundleToZip(bundleDir: string): Promise<Uint8Array> {
  const root = resolve(bundleDir);
  const input: Record<string, Uint8Array> = {};
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relative(root, full).split('\\').join('/');
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        input[rel] = new Uint8Array(await readFile(full));
      }
    }
  }
  await walk(root);
  return zipSync(input, { level: 9 });
}

export interface PublishGameOptions {
  bundleDir: string;
  zipPath?: string;
  apiBaseUrl: string;
  token: string;
  acceptTermsVersion: string;
  receiptOutPath?: string;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  fetchFn?: typeof fetch;
}

export interface PublishGameResult {
  submissionId: string;
  status: string;
  receipt: Receipt;
  receiptPath: string;
  signatureVerified: boolean;
}

/**
 * Validate a prepared bundle ZIP, upload via presigned R2 PUT, trigger cloud
 * verification, verify the returned Ed25519 receipt signature, and save
 * `.platform-receipt.json` outside the submission directory.
 */
export async function publishGameBundle(
  opts: PublishGameOptions,
): Promise<PublishGameResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = opts.apiBaseUrl.replace(/\/+$/, '');
  const zipBytes = opts.zipPath
    ? new Uint8Array(await readFile(resolve(opts.zipPath)))
    : await readBundleToZip(opts.bundleDir);

  const localCheck = await validateZipBundle(zipBytes, { requireSwAssets: true });
  if (!localCheck.valid || !localCheck.manifest) {
    throw new Error(
      `Local bundle validation failed:\n${localCheck.issues.map((i) => `- [${i.code}] ${i.file ?? ''}: ${i.message}`).join('\n')}`,
    );
  }

  const initRes = await fetchFn(`${base}/api/submissions/init`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      slug: localCheck.manifest.slug,
      version: localCheck.manifest.version,
      zipSizeBytes: zipBytes.byteLength,
      acceptedTermsVersion: opts.acceptTermsVersion,
    }),
  });
  if (!initRes.ok) {
    throw new Error(`Submission init failed (${initRes.status}): ${await initRes.text()}`);
  }
  const { submissionId, uploadUrl } = (await initRes.json()) as {
    submissionId: string;
    uploadUrl: string;
  };

  const uploadHeaders: Record<string, string> = {
    'Content-Length': String(zipBytes.byteLength),
  };
  if (uploadUrl.startsWith(base) || uploadUrl.startsWith('/')) {
    uploadHeaders.Authorization = `Bearer ${opts.token}`;
  }
  const putRes = await fetchFn(uploadUrl, {
    method: 'PUT',
    headers: uploadHeaders,
    body: zipBytes.slice().buffer,
  });
  if (!putRes.ok) {
    throw new Error(`Bundle upload failed (${putRes.status}): ${await putRes.text()}`);
  }

  const finRes = await fetchFn(`${base}/api/submissions/${submissionId}/finalize`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}` },
  });
  if (!finRes.ok) {
    throw new Error(`Submission finalize failed (${finRes.status}): ${await finRes.text()}`);
  }

  let finalStatus = (await finRes.json()) as {
    status: string;
    error?: string;
    receipt?: Receipt;
  };

  const maxAttempts = opts.maxPollAttempts ?? 30;
  const intervalMs = opts.pollIntervalMs ?? 2000;
  let attempts = 0;
  while (finalStatus.status === 'validating' && attempts < maxAttempts) {
    attempts += 1;
    await new Promise((r) => setTimeout(r, intervalMs));
    const statusRes = await fetchFn(`${base}/api/submissions/${submissionId}/status`, {
      headers: { Authorization: `Bearer ${opts.token}` },
    });
    if (statusRes.ok) {
      finalStatus = (await statusRes.json()) as typeof finalStatus;
    }
  }

  if (finalStatus.status !== 'pending_review' || !finalStatus.receipt) {
    throw new Error(
      `Submission ended with status "${finalStatus.status}": ${finalStatus.error ?? 'missing receipt'}`,
    );
  }

  const termsRes = await fetchFn(`${base}/api/terms/current`);
  if (!termsRes.ok) {
    throw new Error(`Failed to fetch platform public key: ${termsRes.status}`);
  }
  const termsJson = (await termsRes.json()) as { platform_pubkey: string };
  const signatureVerified = await verifyReceiptSignature(
    finalStatus.receipt,
    termsJson.platform_pubkey,
  );
  if (!signatureVerified) {
    throw new Error('Platform Ed25519 receipt signature verification failed');
  }

  const receiptPath = opts.receiptOutPath
    ? resolve(opts.receiptOutPath)
    : join(dirname(resolve(opts.bundleDir)), '.platform-receipt.json');
  await writeFile(receiptPath, JSON.stringify(finalStatus.receipt, null, 2) + '\n', 'utf8');

  return {
    submissionId,
    status: finalStatus.status,
    receipt: finalStatus.receipt,
    receiptPath,
    signatureVerified,
  };
}
