import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { generateEd25519KeyPair } from '@gamelet/shared';
import type { ApiEnv } from '../src/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INIT_SQL = readFileSync(resolve(__dirname, '../migrations/0001_init.sql'), 'utf8');

export function createMemoryD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec(INIT_SQL);

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStmt(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...(params as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] as T) ?? null;
      return row as T;
    },
    async run() {
      const stmt = db.prepare(sql);
      const info = stmt.run(...(params as never[]));
      return {
        success: true,
        meta: {
          duration: 0,
          changes: Number(info.changes),
          last_row_id: Number(info.lastInsertRowid),
        },
        results: [],
      };
    },
    async all<T = Record<string, unknown>>() {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...(params as never[])) as T[];
      return {
        success: true,
        meta: { duration: 0 },
        results: rows,
      };
    },
    async raw() {
      const stmt = db.prepare(sql);
      return stmt.all(...(params as never[])) as never[];
    },
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql) as unknown as D1PreparedStatement;
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
    async batch(statements: D1PreparedStatement[]) {
      const out = [];
      for (const s of statements) {
        out.push(await s.all());
      }
      return out as never;
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

export function createMemoryR2(): R2Bucket & { store: Map<string, { bytes: Uint8Array; contentType?: string }> } {
  const store = new Map<string, { bytes: Uint8Array; contentType?: string }>();

  const toUint8 = async (val: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null) => {
    if (val === null) return new Uint8Array(0);
    if (typeof val === 'string') return new TextEncoder().encode(val);
    if (val instanceof Uint8Array) return new Uint8Array(val);
    if (ArrayBuffer.isView(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
    if (val instanceof ArrayBuffer) return new Uint8Array(val);
    if (val instanceof Blob) return new Uint8Array(await val.arrayBuffer());
    const reader = val.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  };

  return {
    store,
    async head(key: string) {
      const item = store.get(key);
      if (!item) return null;
      return {
        key,
        size: item.bytes.byteLength,
        httpMetadata: item.contentType ? { contentType: item.contentType } : {},
      } as unknown as R2Object;
    },
    async get(key: string) {
      const item = store.get(key);
      if (!item) return null;
      const bytes = item.bytes;
      return {
        key,
        size: bytes.byteLength,
        httpMetadata: item.contentType ? { contentType: item.contentType } : {},
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        async arrayBuffer() {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          return copy.buffer;
        },
        async text() {
          return new TextDecoder().decode(bytes);
        },
      } as unknown as R2ObjectBody;
    },
    async put(key: string, value: unknown, options?: R2PutOptions) {
      const bytes = await toUint8(value as never);
      const ct =
        options?.httpMetadata && !(options.httpMetadata instanceof Headers)
          ? options.httpMetadata.contentType
          : undefined;
      store.set(key, { bytes, contentType: ct });
      return { key, size: bytes.byteLength } as unknown as R2Object;
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
    async list() {
      return { objects: [], truncated: false, delimitedPrefixes: [] } as unknown as R2Objects;
    },
  } as unknown as R2Bucket & { store: Map<string, { bytes: Uint8Array; contentType?: string }> };
}

export async function createTestApiEnv(): Promise<{
  env: ApiEnv;
  db: D1Database;
  bucket: ReturnType<typeof createMemoryR2>;
  keys: { publicKeySpkiBase64: string; privateKeyPkcs8Base64: string };
}> {
  const db = createMemoryD1();
  const bucket = createMemoryR2();
  const keys = await generateEd25519KeyPair();

  const env: ApiEnv = {
    DB: db,
    GAMES_BUCKET: bucket,
    MAIN_ORIGIN: 'https://oncebench.com',
    SANDBOX_DOMAIN: 'oncebench.com',
    SANDBOX_SUBDOMAIN_PREFIX: 'g-',
    TERMS_VERSION: 'v1.0',
    DEVELOPER_SHARE: '0.70',
    PLATFORM_PUBKEY_ID: 'pk-2026-01',
    PLATFORM_ED25519_PRIVATE_KEY: keys.privateKeyPkcs8Base64,
    PLATFORM_ED25519_PUBLIC_KEY: keys.publicKeySpkiBase64,
    INTERNAL_WEBHOOK_SECRET: 'internal-secret',
    ADMIN_SECRET: 'admin-secret',
    PREVIEW_HMAC_SECRET: 'preview-hmac-secret',
    RESEND_API_KEY: 're_test_key',
    GITHUB_TOKEN: 'ghp_test_token',
    GITHUB_REPO: 'oncebench/gamelet',
    PAGES_DEPLOY_HOOK_URL: 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/test',
    INLINE_VALIDATE: 'true',
  };

  return { env, db, bucket, keys };
}
