# Gamelet — Implementation Specification (`SPEC.md`)

> Lightweight AI-powered creative HTML5 mini-game weekly & hosting platform (`oncebench.com`).

## 1. Core Positioning & Hard Constraints

1. **Web-Only & Mobile-First**: Pure browser experience; no native iOS/Android packaging. Mobile viewport & touch ergonomics take top priority.
2. **Zero Player Login**: Players open and play immediately without registration or login. Progress is stored solely in browser `LocalStorage` / `IndexedDB`.
3. **100% Offline Self-Contained**: Games must run completely client-side (HTML5 / Canvas / WebGL / WASM). External APIs, runtime AI APIs, external CDNs, WebSockets, EventSource, and beacons are forbidden.
4. **Strict Size Caps & Tiers**:
   - Compressed ZIP bundle: `<= 10 MB` (`10,485,760` bytes)
   - Unzipped total size: `<= 25 MB` (`26,214,400` bytes)
   - Max files in bundle: `<= 300`
   - Size tiers (based on ZIP bytes):
     - `< 100 KB`: `micro`
     - `< 1 MB`: `tiny`
     - `< 5 MB`: `mini`
     - `<= 10 MB`: `standard`
5. **Mandatory 4-Language Support**: All platform UI and every game's `game.json` metadata (`title`, `tagline`, `what_is_it`, `how_to_play`) must provide `en`, `zh`, `ja`, and `ko`.
6. **Fixed 8 Categories**:
   - `puzzle` | `arcade` | `physics` | `roguelite` | `card` | `strategy` | `idle` | `rhythm`
7. **Phase 1 Zero Ads**: No ads shown to players during launch phase. Only the `<2KB` stub `GameSDK` and anonymous aggregate play telemetry (`loads`, `starts`, `total_play_seconds`, `restarts`) are enabled.

---

## 2. Domain & $0 Infrastructure Architecture (`oncebench.com`)

| Surface | Host / Target | Technology |
| :--- | :--- | :--- |
| Main Site (Pure Static SSG) | `oncebench.com` (`www.oncebench.com` redirects) | Astro + Tailwind CSS on Cloudflare Pages (`/en/`, `/zh/`, `/ja/`, `/ko/`) |
| Backend API | `api.oncebench.com` | Cloudflare Workers (TypeScript + Hono) + D1 + R2 |
| Isolated Game Sandbox | `g-<slug>.oncebench.com` | Cloudflare Workers serving R2 `games/<slug>/<active_version>/*` |
| Cloud Validation Runner | GitHub Actions | Free runner executing `@gamelet/shared` 5-step validator |
| Email Receipts & Digest | Resend | Signed receipt email + weekly digest |
| Public Weekly & Ledger | GitHub Repo `weekly/` | Weekly Markdown issues + `weekly/ledger/receipts.jsonl` |

### Why `g-<slug>.oncebench.com`?
- Cloudflare Free Universal SSL covers single-level wildcards (`*.oncebench.com`) at `$0`, whereas second-level wildcards (`*.play.oncebench.com`) require paid ACM.
- The `g-` prefix prevents collisions with reserved subdomains (`www`, `api`, `admin`, `mail`, etc.).
- Paired with `Origin-Agent-Cluster: ?1` and **zero root-domain `.oncebench.com` cookies** (all auth uses Bearer tokens), each game gets an isolated origin.
- Configurable via `SANDBOX_DOMAIN` and `SANDBOX_SUBDOMAIN_PREFIX` env vars for seamless migration to a dedicated sandbox domain later.

### Workers Free Plan ($0) Upload & Verification Pipeline
Because Cloudflare Workers Free limits requests to 10ms CPU and 50 subrequests:
1. **CLI Local Preparation**: Injects mobile hardening CSS + `<2KB` `GameSDK`, generates `sw-assets.json`, runs local 5-step validation, and creates canonical `bundle.zip`.
2. **Presigned R2 Direct PUT**: `api.oncebench.com` issues a presigned R2 URL (`Content-Length <= 10485760`) targeting `staging/<submission-id>.zip`.
3. **GitHub Actions Cloud Re-Verification**: `api-worker` (<3ms CPU) triggers a GitHub Actions workflow. The runner downloads `staging/<submission-id>.zip`, executes the exact same `@gamelet/shared` streaming unzip + 5-step validator, computes authoritative `bundle_sha256`, writes extracted files 1:1 to `games/<slug>/<version>/`, and calls back `api-worker`.
4. **Cryptographic Receipt & D1 Write**: `api-worker` signs `ReceiptPayload` using WebCrypto Ed25519 (<1ms CPU), inserts `game_versions` (`pending_review`), appends a sanitized line (no raw email) to `weekly/ledger/receipts.jsonl`, and sends the full receipt + terms email via Resend.

---

## 3. Canonical Bundle Layout & `game.json` Schema

Canonical ZIP root layout (no outer `<slug>/` wrapper folder inside the ZIP):

```text
<zip-root>/
├── game.json        # Strict schema validated metadata
├── cover.webp       # 1280x800 (16:10), WebP (VP8/VP8L/VP8X), <= 300 KB
├── index.html       # Entry point (relative ./assets/... paths only, viewport meta)
├── sw-assets.json   # Generated offline precache manifest (slug, version, files[])
└── assets/          # All JS/CSS/images/audio/fonts/WASM (may be empty for single-file games)
```

Forbidden files anywhere in the bundle: `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `node_modules/`, `.git/`, `.env`, `.env.*`, `*.map`, `.DS_Store`, `Thumbs.db`, `.platform-receipt.json`.

Note: `.platform-receipt.json` is stored locally in the developer's project root outside the submission bundle.

### Reproducible `bundle_sha256`
Local CLI performs CSS/SDK injection and `sw-assets.json` generation **before** building `bundle.zip`. Cloud verification validates without mutating source files, guaranteeing `bundle_sha256` matches bit-for-bit on both sides.

---

## 4. Sandbox Security Headers & Offline PWA Fix

### Sandbox Response Headers (`sandbox-worker`)
```http
Content-Security-Policy: default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; connect-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: data:; frame-ancestors https://oncebench.com;
X-Content-Type-Options: nosniff
Origin-Agent-Cluster: ?1
```

- `connect-src 'self'` blocks 100% of external network origins while allowing same-origin `fetch('./assets/...')`, `WebAssembly.instantiateStreaming`, and Service Worker precaching of `sw-assets.json`.
- Because a parent-origin Service Worker (`oncebench.com`) cannot intercept cross-origin `<iframe>` requests, `sandbox-worker` serves a unified `/sw.js` at `https://g-<slug>.oncebench.com/sw.js` that precaches all entries in `sw-assets.json` and notifies the host via `postMessage` (`gamelet:offline_ready`).

---

## 5. `GameSDK` Contract (`@gamelet/sdk`, `< 2048` bytes minified)

Channel: `gamelet-sdk` (`v: 1`) over `window.parent.postMessage`.

- **Lifecycle & Telemetry**:
  - `GameSDK.init()` -> `Promise<{ muted: boolean; locale: string; adsEnabled: false }>`
  - `GameSDK.ready()`
  - `GameSDK.gameplayStart()`
  - `GameSDK.gameplayEnd(meta?)`
  - `GameSDK.restart()`
- **Phase 1 Ad Stubs**:
  - `GameSDK.showInterstitial()` -> `Promise<void>` (resolves immediately)
  - `GameSDK.showRewarded()` -> `Promise<{ enabled: false; rewarded: false }>`
- **Host Controls (Audio / Ad Pause)**:
  - `GameSDK.isMuted()` -> `boolean`
  - `GameSDK.onMuteChange(cb)` -> `() => void` (unsubscribe)
  - `GameSDK.onPause(cb)` -> `() => void`
  - `GameSDK.onResume(cb)` -> `() => void`

---

## 6. Versioning, Auth & Review Policy

- **Identity (`developers` table)**: Supports GitHub Device Flow (`github_id`, `github_login`) and email OTP fallback (`email_sha256`), binding immutable ownership of a `slug` to its creator.
- **Version Isolation (`games` + `game_versions`)**:
  - Every submission—including patch updates like `1.0.1`—enters `pending_review` in `game_versions` and R2 `games/<slug>/<version>/`.
  - The currently live `active_version` on `oncebench.com` continues serving uninterrupted until the curator tests the new version (via signed preview token) and approves the switch.
  - Approval updates `games.active_version`, publishes/updates the weekly Markdown archive, and triggers the Cloudflare Pages Deploy Hook to rebuild the static Astro site.

---

## 7. Monorepo Layout & Milestones

```text
Gamelet/
├── packages/
│   ├── shared/      # @gamelet/shared (edge-safe schemas, 5-step validator, WebP, crypto + ./node)
│   ├── sdk/         # @gamelet/sdk (<2KB browser bundle, postMessage protocol, mobile hardening CSS)
│   ├── cli/         # @gamelet/cli + SKILL.md (Milestone 4)
│   └── mcp-server/  # @gamelet/mcp-server (Milestone 4)
├── apps/
│   ├── api-worker/      # Milestone 2
│   ├── sandbox-worker/  # Milestone 2
│   └── web/             # Milestone 3
└── weekly/
    └── ledger/receipts.jsonl
```
