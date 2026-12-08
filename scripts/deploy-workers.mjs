import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const secretsRaw = await readFile(join(rootDir, '.env.secrets.local'), 'utf8');

const envMap = {};
for (const line of secretsRaw.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq === -1) continue;
  const key = trimmed.slice(0, eq).trim();
  const val = trimmed.slice(eq + 1).trim();
  if (val) envMap[key] = val;
}

function putSecret(workerDir, key, value) {
  const res = spawnSync(
    'pnpm',
    ['--dir', workerDir, 'exec', 'wrangler', 'secret', 'put', key],
    { input: value, stdio: ['pipe', 'inherit', 'inherit'], encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`Failed setting secret ${key} in ${workerDir}`);
  }
}

function deployWorker(workerDir) {
  const res = spawnSync(
    'pnpm',
    ['--dir', workerDir, 'exec', 'wrangler', 'deploy'],
    { stdio: 'inherit', encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`Failed deploying worker in ${workerDir}`);
  }
}

const apiDir = join(rootDir, 'apps/api-worker');
const sandboxDir = join(rootDir, 'apps/sandbox-worker');

const apiSecretKeys = [
  'PLATFORM_ED25519_PRIVATE_KEY',
  'PLATFORM_ED25519_PUBLIC_KEY',
  'INTERNAL_WEBHOOK_SECRET',
  'ADMIN_SECRET',
  'PREVIEW_HMAC_SECRET',
  'R2_ACCOUNT_ID',
  'R2_BUCKET_NAME',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'RESEND_API_KEY',
  'GITHUB_TOKEN',
  'GITHUB_CLIENT_ID',
  'PAGES_DEPLOY_HOOK_URL',
];

for (const key of apiSecretKeys) {
  if (envMap[key]) {
    console.log(`Uploading api-worker secret: ${key}`);
    putSecret(apiDir, key, envMap[key]);
  }
}

if (envMap.PREVIEW_HMAC_SECRET) {
  console.log('Uploading sandbox-worker secret: PREVIEW_HMAC_SECRET');
  putSecret(sandboxDir, 'PREVIEW_HMAC_SECRET', envMap.PREVIEW_HMAC_SECRET);
}

console.log('Deploying gamelet-api...');
deployWorker(apiDir);

console.log('Deploying gamelet-sandbox...');
deployWorker(sandboxDir);
