import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { COVER_HEIGHT, COVER_WIDTH, MAX_COVER_BYTES } from '@gamelet/shared';

const execFileAsync = promisify(execFile);

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome',
  'chromium',
  'chromium-browser',
].filter((x): x is string => Boolean(x));

async function findChromeBinary(): Promise<string | null> {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate.startsWith('/')) {
      try {
        await access(candidate);
        return candidate;
      } catch {
        continue;
      }
    } else {
      try {
        await execFileAsync('which', [candidate]);
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * Resize and encode an image buffer/path into a strict 1280x800 WebP <= 300 KB.
 */
export async function processCoverImage(
  input: string | Uint8Array,
  outWebpPath: string,
): Promise<{ bytes: number; quality: number }> {
  const qualities = [86, 76, 66, 56, 46];
  for (const quality of qualities) {
    const buf = await sharp(input)
      .resize(COVER_WIDTH, COVER_HEIGHT, { fit: 'cover', position: 'centre' })
      .webp({ quality })
      .toBuffer();
    if (buf.byteLength <= MAX_COVER_BYTES || quality === qualities[qualities.length - 1]) {
      if (buf.byteLength > MAX_COVER_BYTES) {
        throw new Error(
          `Processed cover.webp is ${buf.byteLength} bytes, exceeding ${MAX_COVER_BYTES} bytes`,
        );
      }
      await writeFile(outWebpPath, buf);
      return { bytes: buf.byteLength, quality };
    }
  }
  throw new Error('Failed to process cover.webp');
}

/**
 * Launch a local ephemeral HTTP server and capture a 1280x800 screenshot of index.html
 * using local headless Chrome/Chromium, then convert to cover.webp.
 */
export async function captureGameCover(
  bundleDir: string,
  outWebpPath: string,
): Promise<{ bytes: number; quality: number }> {
  const chromeBin = await findChromeBinary();
  if (!chromeBin) {
    throw new Error(
      'No Chrome/Chromium binary found for automatic cover capture. Provide cover.webp or set CHROME_PATH.',
    );
  }

  const root = resolve(bundleDir);
  const server = http.createServer(async (req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0]!;
    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const full = resolve(root, rel);
    if (!full.startsWith(root)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const data = await readFile(full);
      res.writeHead(200, {
        'Content-Type': MIME_MAP[extname(full).toLowerCase()] ?? 'application/octet-stream',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral cover server');
  }

  const workTmp = await mkdtemp(join(tmpdir(), 'gamelet-cover-'));
  const rawPng = join(workTmp, 'capture.png');
  const userDataDir = join(workTmp, 'profile');

  try {
    await execFileAsync(
      chromeBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--hide-scrollbars',
        `--user-data-dir=${userDataDir}`,
        `--window-size=${COVER_WIDTH},${COVER_HEIGHT}`,
        '--virtual-time-budget=1500',
        `--screenshot=${rawPng}`,
        `http://127.0.0.1:${addr.port}/index.html`,
      ],
      { timeout: 20000 },
    );
    const pngBytes = await readFile(rawPng);
    return await processCoverImage(pngBytes, outWebpPath);
  } finally {
    server.close();
    await rm(workTmp, { recursive: true, force: true });
  }
}
