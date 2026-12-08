import { createHmac, createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { validateZipBundle } from '@gamelet/shared';

function requiredEnv(name) {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key, msg) {
  return createHmac('sha256', key).update(msg).digest();
}

async function signedR2Fetch({ method, objectKey, body, contentType }) {
  const accountId = requiredEnv('R2_ACCOUNT_ID');
  const bucket = requiredEnv('R2_BUCKET_NAME');
  const accessKey = requiredEnv('R2_ACCESS_KEY_ID');
  const secretKey = requiredEnv('R2_SECRET_ACCESS_KEY');

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${encodeURIComponent(bucket)}/${encodedKey}`;
  const payloadHash = sha256Hex(body ?? '');

  const headersMap = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headersMap['content-type'] = contentType;

  const sortedKeys = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const res = await fetch(`https://${host}${canonicalUri}`, {
    method,
    headers: { ...headersMap, Authorization: authHeader },
    body,
  });
  if (!res.ok) {
    throw new Error(`R2 ${method} ${objectKey} failed: ${res.status} ${await res.text()}`);
  }
  return res;
}

const submissionId = requiredEnv('SUBMISSION_ID');
const slug = requiredEnv('GAME_SLUG');
const version = requiredEnv('GAME_VERSION');
const stagingKey = requiredEnv('R2_STAGING_KEY');
const apiBaseUrl = requiredEnv('API_BASE_URL');
const webhookSecret = requiredEnv('INTERNAL_WEBHOOK_SECRET');

const getRes = await signedR2Fetch({ method: 'GET', objectKey: stagingKey });
const zipBytes = new Uint8Array(await getRes.arrayBuffer());
const result = await validateZipBundle(zipBytes, { requireSwAssets: true });

if (result.valid && result.manifest) {
  const extracted = unzipSync(zipBytes);
  for (const [relPath, fileBytes] of Object.entries(extracted)) {
    if (relPath.endsWith('/')) continue;
    await signedR2Fetch({
      method: 'PUT',
      objectKey: `games/${slug}/${version}/${relPath}`,
      body: fileBytes,
    });
  }
}

const callbackRes = await fetch(`${apiBaseUrl}/internal/submissions/${submissionId}/verified`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${webhookSecret}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    valid: result.valid,
    issues: result.issues,
    manifest: result.manifest,
    zipBytes: result.stats.zipBytes,
    unzippedBytes: result.stats.unzippedBytes,
    sizeTier: result.stats.sizeTier,
    bundleSha256: result.stats.bundleSha256,
  }),
});

if (!callbackRes.ok) {
  throw new Error(`Callback failed: ${callbackRes.status} ${await callbackRes.text()}`);
}
console.log(`Processed submission ${submissionId}: valid=${result.valid}`);
