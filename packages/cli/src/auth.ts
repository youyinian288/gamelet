import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface StoredAuthConfig {
  apiBaseUrl: string;
  token: string;
  developer: {
    id: string;
    github_id?: number | null;
    github_login?: string | null;
    email: string;
  };
  updatedAt: string;
}

export function getAuthConfigPath(): string {
  const dir = process.env.GAMELET_CONFIG_DIR ?? join(homedir(), '.config', 'gamelet');
  return join(dir, 'auth.json');
}

export async function loadAuthConfig(): Promise<StoredAuthConfig | null> {
  try {
    const raw = await readFile(getAuthConfigPath(), 'utf8');
    return JSON.parse(raw) as StoredAuthConfig;
  } catch {
    return null;
  }
}

export async function saveAuthConfig(config: StoredAuthConfig): Promise<string> {
  const path = getAuthConfigPath();
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  return path;
}

export async function startGithubAuth(
  apiBaseUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const res = await fetchFn(`${apiBaseUrl.replace(/\/+$/, '')}/api/auth/github/start`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`GitHub auth start failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as Record<string, unknown>;
}

export async function pollGithubAuth(
  apiBaseUrl: string,
  deviceCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<StoredAuthConfig | { pending: true; error: string }> {
  const base = apiBaseUrl.replace(/\/+$/, '');
  const res = await fetchFn(`${base}/api/auth/github/poll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceCode }),
  });
  const data = (await res.json()) as {
    pending?: boolean;
    error?: string;
    token?: string;
    developer?: StoredAuthConfig['developer'];
  };
  if (res.status === 202 || data.pending) {
    return { pending: true, error: data.error ?? 'authorization_pending' };
  }
  if (!res.ok || !data.token || !data.developer) {
    throw new Error(data.error ?? `GitHub auth poll failed (${res.status})`);
  }
  const stored: StoredAuthConfig = {
    apiBaseUrl: base,
    token: data.token,
    developer: data.developer,
    updatedAt: new Date().toISOString(),
  };
  await saveAuthConfig(stored);
  return stored;
}

export async function startEmailAuth(
  apiBaseUrl: string,
  email: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ sent: boolean; otpId: string }> {
  const res = await fetchFn(`${apiBaseUrl.replace(/\/+$/, '')}/api/auth/email/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`Email OTP start failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { sent: boolean; otpId: string };
}

export async function verifyEmailAuth(
  apiBaseUrl: string,
  email: string,
  code: string,
  fetchFn: typeof fetch = fetch,
): Promise<StoredAuthConfig> {
  const base = apiBaseUrl.replace(/\/+$/, '');
  const res = await fetchFn(`${base}/api/auth/email/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  if (!res.ok) throw new Error(`Email OTP verify failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as {
    token: string;
    developer: StoredAuthConfig['developer'];
  };
  const stored: StoredAuthConfig = {
    apiBaseUrl: base,
    token: data.token,
    developer: data.developer,
    updatedAt: new Date().toISOString(),
  };
  await saveAuthConfig(stored);
  return stored;
}
