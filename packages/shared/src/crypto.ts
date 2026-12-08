import type { Receipt, ReceiptPayload } from './schema.js';

const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const raw = typeof input === 'string' ? encoder.encode(input) : input;
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : sortJsonValue(item)));
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = sortJsonValue(v);
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic JSON serialization with recursively sorted object keys.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

export async function generateEd25519KeyPair(): Promise<{
  publicKeySpkiBase64: string;
  privateKeyPkcs8Base64: string;
}> {
  const keyPair = (await globalThis.crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const spki = await globalThis.crypto.subtle.exportKey('spki', keyPair.publicKey);
  const pkcs8 = await globalThis.crypto.subtle.exportKey('pkcs8', keyPair.privateKey);

  return {
    publicKeySpkiBase64: bytesToBase64(new Uint8Array(spki)),
    privateKeyPkcs8Base64: bytesToBase64(new Uint8Array(pkcs8)),
  };
}

export async function signReceiptPayload(
  payload: ReceiptPayload,
  privateKeyPkcs8Base64: string,
): Promise<Receipt> {
  const pkcs8Bytes = base64ToBytes(privateKeyPkcs8Base64);
  const pkcs8Copy = new Uint8Array(pkcs8Bytes.byteLength);
  pkcs8Copy.set(pkcs8Bytes);

  const privateKey = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    pkcs8Copy.buffer,
    { name: 'Ed25519' },
    false,
    ['sign'],
  );

  const message = encoder.encode(canonicalJson(payload));
  const sig = await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, privateKey, message);

  return {
    ...payload,
    platform_signature: bytesToBase64(new Uint8Array(sig)),
  };
}

export async function verifyReceiptSignature(
  receipt: Receipt,
  publicKeySpkiBase64: string,
): Promise<boolean> {
  const spkiBytes = base64ToBytes(publicKeySpkiBase64);
  const spkiCopy = new Uint8Array(spkiBytes.byteLength);
  spkiCopy.set(spkiBytes);

  const publicKey = await globalThis.crypto.subtle.importKey(
    'spki',
    spkiCopy.buffer,
    { name: 'Ed25519' },
    false,
    ['verify'],
  );

  const { platform_signature, ...payload } = receipt;
  const sigBytes = base64ToBytes(platform_signature);
  const sigCopy = new Uint8Array(sigBytes.byteLength);
  sigCopy.set(sigBytes);

  const message = encoder.encode(canonicalJson(payload));
  return globalThis.crypto.subtle.verify(
    { name: 'Ed25519' },
    publicKey,
    sigCopy.buffer,
    message,
  );
}

export interface PreviewTokenPayload {
  slug: string;
  version: string;
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  return base64ToBytes(padded);
}

async function importPreviewHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function createPreviewToken(
  slug: string,
  version: string,
  secret: string,
  ttlSeconds = 3600,
): Promise<string> {
  const payload: PreviewTokenPayload = {
    slug,
    version,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importPreviewHmacKey(secret);
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64)),
  );
  return `${payloadB64}.${toBase64Url(sig)}`;
}

export async function verifyPreviewToken(
  token: string,
  secret: string,
  expectedSlug?: string,
): Promise<PreviewTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importPreviewHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const sigCopy = new Uint8Array(sigBytes.byteLength);
    sigCopy.set(sigBytes);
    const ok = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigCopy.buffer,
      encoder.encode(payloadB64),
    );
    if (!ok) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payloadB64)),
    ) as PreviewTokenPayload;
    if (!payload.slug || !payload.version || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (expectedSlug && payload.slug !== expectedSlug) return null;
    return payload;
  } catch {
    return null;
  }
}
