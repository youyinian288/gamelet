---
name: gamelet-publish
description: Standardize, validate, and publish an offline HTML5 mini-game to Gamelet (oncebench.com).
---

# Gamelet Publishing Skill (`SKILL.md`)

When a developer asks you to publish their web game to **Gamelet (`oncebench.com`)**, follow this exact workflow:

## 1. Inspect Source & Enforce Hard Constraints
- Verify the game runs 100% client-side (HTML5 / Canvas / WebGL / WASM) with **zero external URLs**, **zero backend APIs**, **zero runtime AI APIs**, and **zero external CDNs**.
- Verify player progress uses only `LocalStorage` / `IndexedDB` (no login).
- Check mobile touch support: if the game only listens to `keydown` or `mousedown`, add `pointerdown` / `touchstart` / swipe / virtual pad handlers and update `controls` to include `"touch"`.
- Ensure `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">` is present in `index.html`.
- Integrate `GameSDK` (`init()`, `ready()`, `gameplayStart()`, `gameplayEnd()`, `onMuteChange()`, `onPause()`, `onResume()`) where appropriate.

## 2. Generate 4-Language `game.json`
Read the game's source code, understand its mechanics, and write `game.json` with complete `en`, `zh`, `ja`, and `ko` translations (`title`, `tagline`, `what_is_it`, `how_to_play`):
- `category` must be one of: `puzzle`, `arcade`, `physics`, `roguelite`, `card`, `strategy`, `idle`, `rhythm`.
- `orientation` must be `portrait`, `landscape`, or `responsive`.
- `controls` must include `"touch"`.
- `offline` must be `true`.

## 3. Normalize & Validate Bundle
```bash
npx @gamelet/cli prepare . --out dist-submit
npx @gamelet/cli validate dist-submit --require-sw
```
This strips forbidden files (`package.json`, `node_modules`, `.env`, `.DS_Store`, `.map`), moves loose assets into `./assets/`, injects mobile hardening CSS & `<2KB` `GameSDK`, captures/crops `1280×800` `cover.webp` (`≤ 300 KB`), generates `sw-assets.json`, and creates the canonical `≤ 10 MB` ZIP.

## 4. Authenticate & Publish
1. Authenticate once via GitHub Device Flow (or email OTP fallback):
   ```bash
   npx @gamelet/cli auth --method github
   ```
2. Explicitly confirm revenue terms (`v1.0`: 70% developer / 30% platform future net ad revenue) with the developer, then publish:
   ```bash
   npx @gamelet/cli publish dist-submit --accept-terms v1.0
   ```
3. Confirm `.platform-receipt.json` is saved outside `dist-submit` and never packaged inside the submission bundle.
