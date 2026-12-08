import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { zipSync } from 'fflate';
import {
  GAMELET_SDK_INLINE_SCRIPT,
  MOBILE_HARDENING_CSS,
} from '@gamelet/sdk';
import {
  GameManifestSchema,
  sha256Hex,
  validateCoverWebp,
  validateZipBundle,
  type BundleValidationResult,
  type GameManifest,
} from '@gamelet/shared';
import { validateDirectoryBundle } from '@gamelet/shared/node';
import { captureGameCover, processCoverImage } from './cover.js';

const FORBIDDEN_BASENAMES = new Set([
  '.ds_store',
  'thumbs.db',
  '.env',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  '.platform-receipt.json',
]);

const FORBIDDEN_DIRS = new Set(['node_modules', '.git', '.svn', '.hg']);

function isForbiddenEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    FORBIDDEN_BASENAMES.has(lower) ||
    lower.startsWith('.env.') ||
    lower.endsWith('.map')
  );
}

async function copyFilteredDir(srcDir: string, destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (FORBIDDEN_DIRS.has(entry.name.toLowerCase())) continue;
      await copyFilteredDir(join(srcDir, entry.name), join(destDir, entry.name));
    } else if (entry.isFile()) {
      if (isForbiddenEntry(entry.name)) continue;
      await cp(join(srcDir, entry.name), join(destDir, entry.name));
    }
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function injectHeadHardening(html: string, sdkEnabled: boolean): string {
  // Strip any previous Gamelet markers to remain idempotent
  let out = html
    .replace(/<!--\s*gamelet:hardening\s*-->[\s\S]*?<\/style>/gi, '')
    .replace(/<!--\s*gamelet:sdk\s*-->[\s\S]*?<\/script>/gi, '');

  const injections: string[] = [];
  if (!/<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i.test(out)) {
    injections.push(
      '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">',
    );
  }
  injections.push(`<!-- gamelet:hardening --><style>${MOBILE_HARDENING_CSS}</style>`);
  if (sdkEnabled && GAMELET_SDK_INLINE_SCRIPT) {
    injections.push(`<!-- gamelet:sdk --><script>${GAMELET_SDK_INLINE_SCRIPT}</script>`);
  }

  const block = injections.join('\n');
  if (/<\/head>/i.test(out)) {
    return out.replace(/<\/head>/i, `${block}\n</head>`);
  }
  if (/<head[^>]*>/i.test(out)) {
    return out.replace(/<head[^>]*>/i, (m) => `${m}\n${block}`);
  }
  return `${block}\n${out}`;
}

async function collectBundleFileMap(
  rootDir: string,
  currentDir: string,
  map: Map<string, Uint8Array>,
): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = join(currentDir, entry.name);
    const rel = relative(rootDir, full).split('\\').join('/');
    if (entry.isDirectory()) {
      await collectBundleFileMap(rootDir, full, map);
    } else if (entry.isFile()) {
      const buf = await readFile(full);
      map.set(rel, new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    }
  }
}

export interface PrepareBundleOptions {
  sourceDir: string;
  outDir: string;
  captureCover?: boolean;
  coverSourcePath?: string;
  createZip?: boolean;
  zipOutPath?: string;
}

export interface PrepareBundleResult {
  outDir: string;
  zipPath?: string;
  manifest: GameManifest;
  validation: BundleValidationResult;
  movedLooseAssets: string[];
}

/**
 * Normalize an arbitrary game project directory into Gamelet's canonical
 * `<slug>/game.json, cover.webp, index.html, sw-assets.json, assets/` layout,
 * inject mobile hardening & <2KB GameSDK, capture/resize cover.webp, generate
 * sw-assets.json, build canonical ZIP, and run the 5-step validator.
 */
export async function prepareGameBundle(
  opts: PrepareBundleOptions,
): Promise<PrepareBundleResult> {
  const srcRoot = resolve(opts.sourceDir);
  const outRoot = resolve(opts.outDir);

  const rawManifestText = await readFile(join(srcRoot, 'game.json'), 'utf8');
  const manifest = GameManifestSchema.parse(JSON.parse(rawManifestText));

  await rm(outRoot, { recursive: true, force: true });
  await mkdir(join(outRoot, 'assets'), { recursive: true });

  await writeFile(join(outRoot, 'game.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const movedLooseAssets: string[] = [];
  const rootEntries = await readdir(srcRoot, { withFileTypes: true });

  for (const entry of rootEntries) {
    const name = entry.name;
    if (isForbiddenEntry(name)) continue;
    if (entry.isDirectory()) {
      if (FORBIDDEN_DIRS.has(name.toLowerCase())) continue;
      if (name === 'assets') {
        await copyFilteredDir(join(srcRoot, 'assets'), join(outRoot, 'assets'));
      } else {
        // Relocate non-assets root directories under assets/<dir>
        await copyFilteredDir(join(srcRoot, name), join(outRoot, 'assets', name));
        movedLooseAssets.push(name);
      }
      continue;
    }

    if (!entry.isFile()) continue;
    if (name === 'game.json' || name === 'cover.webp' || name === 'index.html' || name === 'sw-assets.json') {
      continue;
    }
    // Move loose root asset files (e.g. main.js, style.css) into assets/
    await cp(join(srcRoot, name), join(outRoot, 'assets', name));
    movedLooseAssets.push(name);
  }

  let html = await readFile(join(srcRoot, 'index.html'), 'utf8');
  for (const moved of movedLooseAssets) {
    const escaped = escapeRegExp(moved);
    html = html.replace(
      new RegExp(`((?:src|href|poster)\\s*=\\s*["'])(?:\\.\\/)?(${escaped}(?:[?#][^"']*)?)(["'])`, 'gi'),
      '$1./assets/$2$3',
    );
  }
  html = injectHeadHardening(html, manifest.sdk_enabled);
  await writeFile(join(outRoot, 'index.html'), html, 'utf8');

  // Cover handling
  const outCoverPath = join(outRoot, 'cover.webp');
  if (opts.coverSourcePath) {
    await processCoverImage(resolve(opts.coverSourcePath), outCoverPath);
  } else {
    let copiedExistingCover = false;
    try {
      const existingCoverPath = join(srcRoot, 'cover.webp');
      await stat(existingCoverPath);
      const rawCover = new Uint8Array(await readFile(existingCoverPath));
      if (validateCoverWebp(rawCover).valid) {
        await writeFile(outCoverPath, rawCover);
      } else {
        await processCoverImage(rawCover, outCoverPath);
      }
      copiedExistingCover = true;
    } catch {
      copiedExistingCover = false;
    }

    if (!copiedExistingCover) {
      if (opts.captureCover === false) {
        throw new Error('Missing cover.webp and captureCover is disabled');
      }
      await captureGameCover(outRoot, outCoverPath);
    }
  }

  // Generate sw-assets.json covering index.html and assets/*
  const runtimeFiles = new Map<string, Uint8Array>();
  await collectBundleFileMap(outRoot, outRoot, runtimeFiles);
  const swEntries: Array<{ path: string; size: number; sha256: string }> = [];
  for (const [relPath, bytes] of runtimeFiles.entries()) {
    if (relPath === 'index.html' || relPath.startsWith('assets/')) {
      swEntries.push({
        path: relPath,
        size: bytes.byteLength,
        sha256: await sha256Hex(bytes),
      });
    }
  }
  await writeFile(
    join(outRoot, 'sw-assets.json'),
    JSON.stringify({ slug: manifest.slug, version: manifest.version, files: swEntries }, null, 2) + '\n',
    'utf8',
  );

  let zipPath: string | undefined;
  let validation: BundleValidationResult;

  if (opts.createZip !== false) {
    const allFiles = new Map<string, Uint8Array>();
    await collectBundleFileMap(outRoot, outRoot, allFiles);
    const zipInput: Record<string, Uint8Array> = {};
    for (const [k, v] of allFiles.entries()) {
      zipInput[k] = v;
    }
    const zipBytes = zipSync(zipInput, { level: 9 });
    zipPath = opts.zipOutPath
      ? resolve(opts.zipOutPath)
      : join(dirname(outRoot), `${manifest.slug}-${manifest.version}.zip`);
    await writeFile(zipPath, zipBytes);
    validation = await validateZipBundle(zipBytes, { requireSwAssets: true });
  } else {
    validation = await validateDirectoryBundle(outRoot, { requireSwAssets: true });
  }

  return {
    outDir: outRoot,
    zipPath,
    manifest,
    validation,
    movedLooseAssets,
  };
}
