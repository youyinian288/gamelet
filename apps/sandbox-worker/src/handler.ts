import {
  RESERVED_SLUGS,
  SlugSchema,
  verifyPreviewToken,
} from '@gamelet/shared';

export interface SandboxEnv {
  DB: D1Database;
  GAMES_BUCKET: R2Bucket;
  MAIN_ORIGIN?: string;
  SANDBOX_DOMAIN?: string;
  SANDBOX_SUBDOMAIN_PREFIX?: string;
  PREVIEW_HMAC_SECRET: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot === -1 ? '' : path.slice(dot).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function extractSlugFromHost(
  hostHeader: string | null,
  sandboxDomain = 'oncebench.com',
  prefix = 'g-',
): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.split(':')[0]!.toLowerCase();
  const suffix = `.${sandboxDomain.toLowerCase()}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  if (label.includes('.')) return null; // Reject multi-level subdomains
  if (prefix) {
    if (!label.startsWith(prefix)) return null;
    const slug = label.slice(prefix.length);
    if (RESERVED_SLUGS.has(slug)) return null;
    return SlugSchema.safeParse(slug).success ? slug : null;
  }
  if (RESERVED_SLUGS.has(label)) return null;
  return SlugSchema.safeParse(label).success ? label : null;
}

function buildSecurityHeaders(mainOrigin: string): Record<string, string> {
  return {
    'Content-Security-Policy':
      `default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; ` +
      `connect-src 'self'; ` +
      `img-src 'self' blob: data:; ` +
      `media-src 'self' blob: data:; ` +
      `frame-ancestors ${mainOrigin};`,
    'X-Content-Type-Options': 'nosniff',
    'Origin-Agent-Cluster': '?1',
    'Referrer-Policy': 'no-referrer',
  };
}

function buildSandboxServiceWorker(slug: string, version: string): string {
  const cacheName = `gamelet-${slug}-${version}`;
  return `const CACHE_NAME = ${JSON.stringify(cacheName)};
const CACHE_PREFIX = ${JSON.stringify(`gamelet-${slug}-`)};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = ['./', './index.html', './sw-assets.json'];
    try {
      const res = await fetch('./sw-assets.json', { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        if (Array.isArray(manifest.files)) {
          for (const entry of manifest.files) {
            if (entry && typeof entry.path === 'string') {
              const p = entry.path.startsWith('./') ? entry.path : './' + entry.path;
              if (!urls.includes(p)) urls.push(p);
            }
          }
        }
      }
    } catch {}
    await cache.addAll(urls);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)),
    );
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) {
      client.postMessage({ channel: 'gamelet-sdk', v: 1, type: 'gamelet:offline_ready' });
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const net = await fetch(req);
    if (net.ok) cache.put(req, net.clone());
    return net;
  })());
});
`;
}

export async function handleSandboxRequest(
  request: Request,
  env: SandboxEnv,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const mainOrigin = env.MAIN_ORIGIN ?? 'https://oncebench.com';
  const sandboxDomain = env.SANDBOX_DOMAIN ?? 'oncebench.com';
  const prefix = env.SANDBOX_SUBDOMAIN_PREFIX ?? 'g-';
  const securityHeaders = buildSecurityHeaders(mainOrigin);

  const url = new URL(request.url);
  const slug = extractSlugFromHost(request.headers.get('host') ?? url.host, sandboxDomain, prefix);
  if (!slug) {
    return new Response('Sandbox host not found', { status: 404, headers: securityHeaders });
  }

  let version: string | null = null;
  const previewToken = url.searchParams.get('preview');
  if (previewToken) {
    const verified = await verifyPreviewToken(previewToken, env.PREVIEW_HMAC_SECRET, slug);
    if (!verified) {
      return new Response('Invalid or expired preview token', {
        status: 403,
        headers: securityHeaders,
      });
    }
    version = verified.version;
  } else {
    const row = await env.DB.prepare(
      `SELECT active_version FROM games WHERE slug = ? AND status = 'published'`,
    )
      .bind(slug)
      .first<{ active_version: string | null }>();
    if (!row?.active_version) {
      return new Response('Game not published', { status: 404, headers: securityHeaders });
    }
    version = row.active_version;
  }

  let relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!relPath) relPath = 'index.html';

  if (relPath.includes('..') || relPath.includes('\\') || relPath.includes('\0')) {
    return new Response('Forbidden path', { status: 403, headers: securityHeaders });
  }

  if (relPath === 'sw.js') {
    const swBody = buildSandboxServiceWorker(slug, version);
    return new Response(swBody, {
      status: 200,
      headers: {
        ...securityHeaders,
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  }

  const r2Key = `games/${slug}/${version}/${relPath}`;
  const obj = await env.GAMES_BUCKET.get(r2Key);
  if (!obj) {
    return new Response('Not Found', { status: 404, headers: securityHeaders });
  }

  const cacheControl = relPath.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=60';

  return new Response(request.method === 'HEAD' ? null : obj.body, {
    status: 200,
    headers: {
      ...securityHeaders,
      'Content-Type': obj.httpMetadata?.contentType ?? getMimeType(relPath),
      'Cache-Control': cacheControl,
    },
  });
}
