import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateEd25519KeyPair, sha256Hex } from '@gamelet/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const secretsPath = join(rootDir, '.env.secrets.local');

if (existsSync(secretsPath)) {
  console.log('.env.secrets.local already exists; keeping existing keys intact.');
  process.exit(0);
}

const { publicKeySpkiBase64, privateKeyPkcs8Base64 } = await generateEd25519KeyPair();
const pubFingerprint = (await sha256Hex(publicKeySpkiBase64)).slice(0, 16);

const lines = [
  `# Local secret store for Gamelet deployment (never commit, mode 0600)`,
  `PLATFORM_ED25519_PRIVATE_KEY=${privateKeyPkcs8Base64}`,
  `PLATFORM_ED25519_PUBLIC_KEY=${publicKeySpkiBase64}`,
  `INTERNAL_WEBHOOK_SECRET=${randomBytes(32).toString('hex')}`,
  `ADMIN_SECRET=${randomBytes(32).toString('hex')}`,
  `PREVIEW_HMAC_SECRET=${randomBytes(32).toString('hex')}`,
  `R2_ACCOUNT_ID=fc7deb38a9231fa92ca28674bad4c1c8`,
  `R2_BUCKET_NAME=gamelet-games`,
  `GITHUB_REPO=youyinian288/gamelet`,
  `# Optional / external credentials (fill in when ready):`,
  `# R2_ACCESS_KEY_ID=`,
  `# R2_SECRET_ACCESS_KEY=`,
  `# RESEND_API_KEY=`,
  `# GITHUB_TOKEN=`,
  `# GITHUB_CLIENT_ID=`,
  `# PAGES_DEPLOY_HOOK_URL=`,
];

await writeFile(secretsPath, lines.join('\n') + '\n', { mode: 0o600 });
console.log(`Generated .env.secrets.local (0600). Ed25519 pubkey fingerprint: ${pubFingerprint}`);
