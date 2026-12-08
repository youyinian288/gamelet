import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  GAMELET_SDK_CHANNEL,
  GAMELET_SDK_INLINE_SCRIPT,
  MAX_SDK_BYTES_TEST_REF,
} from './test-helpers.js';
import { MOBILE_HARDENING_CSS } from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const minBundlePath = resolve(__dirname, '../dist/gamelet-sdk.min.js');

describe('@gamelet/sdk', () => {
  it('produces a minified browser bundle strictly under 2048 bytes', async () => {
    const info = await stat(minBundlePath);
    const code = await readFile(minBundlePath, 'utf8');
    expect(info.size).toBeGreaterThan(100);
    expect(Buffer.byteLength(code, 'utf8')).toBeLessThan(MAX_SDK_BYTES_TEST_REF);
    expect(GAMELET_SDK_INLINE_SCRIPT).toBe(code.trim());
  });

  it('implements lifecycle, phase-1 ad stubs, and host mute/pause/resume handlers', async () => {
    const code = await readFile(minBundlePath, 'utf8');
    const posted: Array<{ msg: unknown; origin: string }> = [];
    const listeners: Record<string, Array<(ev: unknown) => void>> = {};

    const windowStub: Record<string, unknown> = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        (listeners[type] ??= []).push(fn);
      },
      parent: {
        postMessage(msg: unknown, origin: string) {
          posted.push({ msg, origin });
        },
      },
    };
    windowStub.window = windowStub;

    const context = vm.createContext({
      window: windowStub,
      navigator: { language: 'zh-CN' },
      Promise,
      Set,
    });
    vm.runInContext(code, context);

    const sdk = windowStub.GameSDK as {
      init: () => Promise<{ muted: boolean; locale: string; adsEnabled: boolean }>;
      ready: () => void;
      gameplayStart: () => void;
      gameplayEnd: (meta?: Record<string, unknown>) => void;
      restart: () => void;
      showInterstitial: () => Promise<void>;
      showRewarded: () => Promise<{ enabled: boolean; rewarded: boolean }>;
      isMuted: () => boolean;
      onMuteChange: (cb: (m: boolean) => void) => () => void;
      onPause: (cb: () => void) => () => void;
      onResume: (cb: () => void) => () => void;
    };

    expect(sdk).toBeDefined();
    expect(windowStub.GameletSDK).toBe(sdk);

    const initResult = await sdk.init();
    expect(initResult).toEqual({ muted: false, locale: 'zh', adsEnabled: false });

    sdk.ready();
    sdk.gameplayStart();
    sdk.gameplayEnd({ score: 42 });
    sdk.restart();
    await sdk.showInterstitial();
    const rewarded = await sdk.showRewarded();
    expect(rewarded).toEqual({ enabled: false, rewarded: false });

    expect(posted.map((p) => (p.msg as { type: string }).type)).toEqual([
      'gamelet:init',
      'gamelet:ready',
      'gamelet:gameplay_start',
      'gamelet:gameplay_end',
      'gamelet:restart',
      'gamelet:ad_interstitial',
      'gamelet:ad_rewarded',
    ]);

    const muteEvents: boolean[] = [];
    let pauseCount = 0;
    let resumeCount = 0;
    const unsubMute = sdk.onMuteChange((m) => muteEvents.push(m));
    sdk.onPause(() => {
      pauseCount += 1;
    });
    sdk.onResume(() => {
      resumeCount += 1;
    });

    const emitHost = (data: unknown) => {
      for (const fn of listeners.message ?? []) {
        fn({ data });
      }
    };

    emitHost({
      channel: GAMELET_SDK_CHANNEL,
      v: 1,
      type: 'gamelet:set_mute',
      payload: { muted: true },
    });
    expect(sdk.isMuted()).toBe(true);
    expect(muteEvents).toEqual([true]);

    emitHost({ channel: GAMELET_SDK_CHANNEL, v: 1, type: 'gamelet:pause' });
    emitHost({ channel: GAMELET_SDK_CHANNEL, v: 1, type: 'gamelet:resume' });
    expect(pauseCount).toBe(1);
    expect(resumeCount).toBe(1);

    unsubMute();
    emitHost({
      channel: GAMELET_SDK_CHANNEL,
      v: 1,
      type: 'gamelet:set_mute',
      payload: { muted: false },
    });
    expect(sdk.isMuted()).toBe(false);
    expect(muteEvents).toEqual([true]);
  });

  it('exports mobile hardening CSS with required anti-gesture rules', () => {
    expect(MOBILE_HARDENING_CSS).toContain('touch-action:none');
    expect(MOBILE_HARDENING_CSS).toContain('overscroll-behavior:none');
    expect(MOBILE_HARDENING_CSS).toContain('user-select:none');
    expect(MOBILE_HARDENING_CSS).toContain('-webkit-touch-callout:none');
  });
});
