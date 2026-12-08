import {
  buildSandboxOrigin,
  type Category,
  type ControlType,
  type GameI18n,
  type Orientation,
  type SizeTier,
} from '@gamelet/shared';
import fallbackGames from './games.json' with { type: 'json' };

export interface PublishedGameRecord {
  slug: string;
  version: string;
  issue_number: number;
  size_bytes: number;
  size_tier: SizeTier;
  category: Category;
  orientation: Orientation;
  controls: ControlType[];
  built_with: string;
  sdk_enabled: boolean;
  published_at: string;
  developer_login: string;
  receipt_id: string;
  bundle_sha256: string;
  i18n: GameI18n;
}

export async function getPublishedGames(): Promise<PublishedGameRecord[]> {
  const apiUrl = process.env.GAMELET_API_URL;
  if (apiUrl) {
    try {
      const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/games`);
      if (res.ok) {
        const data = (await res.json()) as {
          games: Array<{
            slug: string;
            version: string;
            issue_number: number | null;
            size_bytes: number;
            size_tier: SizeTier;
            category: Category;
            orientation: Orientation;
            controls_json: string;
            built_with: string | null;
            sdk_enabled: number;
            i18n_json: string;
            published_at: string | null;
            developer_login: string | null;
            receipt_id: string | null;
            bundle_sha256: string | null;
          }>;
        };
        if (Array.isArray(data.games) && data.games.length > 0) {
          return data.games.map((g) => ({
            slug: g.slug,
            version: g.version,
            issue_number: g.issue_number ?? 1,
            size_bytes: g.size_bytes,
            size_tier: g.size_tier,
            category: g.category,
            orientation: g.orientation,
            controls: JSON.parse(g.controls_json) as ControlType[],
            built_with: g.built_with ?? 'AI',
            sdk_enabled: g.sdk_enabled === 1,
            published_at: g.published_at ?? '2026-12-08T14:00:00Z',
            developer_login: g.developer_login ?? 'oncebench',
            receipt_id: g.receipt_id ?? '',
            bundle_sha256: g.bundle_sha256 ?? '',
            i18n: JSON.parse(g.i18n_json) as GameI18n,
          }));
        }
      }
    } catch {
      // Fallback to local static data snapshot when API is unreachable
    }
  }
  return fallbackGames as PublishedGameRecord[];
}

export function formatBundleSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getSandboxPlayUrl(slug: string): string {
  if (process.env.PUBLIC_LOCAL_SANDBOX === 'true') {
    return `/local-sandbox/${slug}/index.html`;
  }
  const domain = process.env.SANDBOX_DOMAIN ?? 'oncebench.com';
  const prefix = process.env.SANDBOX_SUBDOMAIN_PREFIX ?? 'g-';
  return `${buildSandboxOrigin(slug, domain, prefix)}/index.html`;
}

export function getSandboxOriginForGame(slug: string): string {
  if (process.env.PUBLIC_LOCAL_SANDBOX === 'true') {
    return '';
  }
  const domain = process.env.SANDBOX_DOMAIN ?? 'oncebench.com';
  const prefix = process.env.SANDBOX_SUBDOMAIN_PREFIX ?? 'g-';
  return buildSandboxOrigin(slug, domain, prefix);
}
