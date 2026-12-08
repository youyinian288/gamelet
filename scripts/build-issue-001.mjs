import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareGameBundle, processCoverImage } from '@gamelet/cli';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

function makeFallbackSvg(slug) {
  if (slug === 'gravity-loop') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">
      <rect width="1280" height="800" fill="#0b0d12"/>
      <rect x="260" y="100" width="760" height="600" rx="28" fill="#11151e" stroke="#252c3b" stroke-width="4"/>
      <g fill="#232a3b" stroke="#333d54" stroke-width="2">
        <rect x="340" y="180" width="120" height="120" rx="14"/>
        <rect x="600" y="300" width="120" height="120" rx="14"/>
        <rect x="780" y="460" width="120" height="120" rx="14"/>
      </g>
      <circle cx="840" cy="240" r="46" fill="none" stroke="#22d3ee" stroke-width="8"/>
      <rect x="485" y="485" width="52" height="52" transform="rotate(45 511 511)" fill="#f59e0b"/>
      <circle cx="400" cy="510" r="44" fill="#f8f6f1"/>
      <text x="80" y="740" fill="#f8f6f1" font-family="system-ui, sans-serif" font-size="38" font-weight="800">GRAVITY LOOP · ISSUE #001</text>
    </svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">
    <rect width="1280" height="800" fill="#0b0d12"/>
    <circle cx="640" cy="400" r="280" fill="none" stroke="#252c3e" stroke-width="6"/>
    <circle cx="640" cy="400" r="170" fill="none" stroke="#252c3e" stroke-width="6"/>
    <circle cx="640" cy="400" r="56" fill="#181e2c" stroke="#e8452c" stroke-width="5"/>
    <path d="M 882 255 A 280 280 0 0 1 882 545" fill="none" stroke="#e8452c" stroke-width="18" stroke-linecap="round"/>
    <circle cx="470" cy="400" r="22" fill="#f59e0b"/>
    <circle cx="640" cy="120" r="24" fill="#f8f6f1"/>
    <text x="80" y="740" fill="#f8f6f1" font-family="system-ui, sans-serif" font-size="38" font-weight="800">PULSE ORBIT · ISSUE #001</text>
  </svg>`;
}

const slugs = [
  { slug: 'gravity-loop', receiptId: 'RCP-202612-000001' },
  { slug: 'pulse-orbit', receiptId: 'RCP-202612-000002' },
];

const coversDir = join(rootDir, 'apps/web/public/covers');
const sandboxDir = join(rootDir, 'apps/web/public/local-sandbox');
await mkdir(coversDir, { recursive: true });
await mkdir(sandboxDir, { recursive: true });

const records = [];

for (const item of slugs) {
  const srcDir = join(rootDir, 'examples', item.slug);
  const outDir = join(rootDir, 'examples/.dist', item.slug);
  let res;
  try {
    res = await prepareGameBundle({
      sourceDir: srcDir,
      outDir,
      captureCover: true,
    });
  } catch (err) {
    console.warn(`Chrome capture failed for ${item.slug}, using SVG fallback:`, err?.message ?? err);
    const fallbackCover = join(rootDir, 'examples/.dist', `${item.slug}-fallback.webp`);
    await mkdir(dirname(fallbackCover), { recursive: true });
    await processCoverImage(Buffer.from(makeFallbackSvg(item.slug)), fallbackCover);
    res = await prepareGameBundle({
      sourceDir: srcDir,
      outDir,
      coverSourcePath: fallbackCover,
    });
  }

  if (!res.validation.valid || !res.validation.stats.zipBytes || !res.validation.stats.bundleSha256) {
    throw new Error(
      `Bundle validation failed for ${item.slug}: ${JSON.stringify(res.validation.issues)}`,
    );
  }
  if (res.validation.stats.zipBytes >= 1024 * 1024) {
    throw new Error(`Expected < 1MB bundle for ${item.slug}, got ${res.validation.stats.zipBytes}`);
  }

  await cp(join(outDir, 'cover.webp'), join(coversDir, `${item.slug}.webp`));
  const localGameDir = join(sandboxDir, item.slug);
  await rm(localGameDir, { recursive: true, force: true });
  await cp(outDir, localGameDir, { recursive: true });

  records.push({
    slug: res.manifest.slug,
    version: res.manifest.version,
    issue_number: 1,
    size_bytes: res.validation.stats.zipBytes,
    size_tier: res.validation.stats.sizeTier,
    category: res.manifest.category,
    orientation: res.manifest.orientation,
    controls: res.manifest.controls,
    built_with: res.manifest.built_with,
    sdk_enabled: res.manifest.sdk_enabled,
    published_at: '2026-12-08T14:00:00Z',
    developer_login: 'oncebench',
    receipt_id: item.receiptId,
    bundle_sha256: res.validation.stats.bundleSha256,
    i18n: res.manifest.i18n,
  });

  console.log(
    `Prepared ${item.slug}: ${res.validation.stats.zipBytes} bytes (${res.validation.stats.sizeTier}), sha256=${res.validation.stats.bundleSha256}`,
  );
}

await writeFile(
  join(rootDir, 'apps/web/src/data/games.json'),
  JSON.stringify(records, null, 2) + '\n',
  'utf8',
);

const issueMd = `# Gamelet Weekly — Issue #001 (2026-12-08)

> Pure Web · Mobile-First · Zero Login · 100% Offline Self-Contained

Welcome to the inaugural issue of **Gamelet** (\`oncebench.com\`). Every game in this issue is strictly under 1 MB, runs offline after first load, requires zero login, and carries an Ed25519 cryptographic receipt archived in [\`weekly/ledger/receipts.jsonl\`](./ledger/receipts.jsonl).

## Featured Games

${records
  .map(
    (g) => `### ${g.i18n.en.title} / ${g.i18n.zh.title} (\`${g.slug}\`)
- **Category**: \`${g.category}\` · **Orientation**: \`${g.orientation}\` · **Controls**: \`${g.controls.join(', ')}\`
- **Size**: \`${g.size_bytes} bytes\` (\`${g.size_tier.toUpperCase()}\`)
- **Version**: \`v${g.version}\` · **Built With**: ${g.built_with}
- **Receipt ID**: \`${g.receipt_id}\`
- **Bundle SHA-256**: \`${g.bundle_sha256}\`
- **Play**: [EN](https://oncebench.com/en/play/${g.slug}/) · [中文](https://oncebench.com/zh/play/${g.slug}/) · [日本語](https://oncebench.com/ja/play/${g.slug}/) · [한국어](https://oncebench.com/ko/play/${g.slug}/)
- **EN**: ${g.i18n.en.tagline}
- **中文**: ${g.i18n.zh.tagline}
`,
  )
  .join('\n')}
`;

await writeFile(join(rootDir, 'weekly/issue-001.md'), issueMd, 'utf8');
console.log('Generated weekly/issue-001.md and updated apps/web/src/data/games.json');
