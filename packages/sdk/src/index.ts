export * from './protocol.js';
export * from './hardening.js';
export { GAMELET_SDK_INLINE_SCRIPT } from './generated-inline.js';

import {
  GAMELET_SDK_CHANNEL,
  GAMELET_SDK_PROTOCOL_VERSION,
  isGameToHostMessage,
  type GameToHostMessage,
  type HostToGameMessage,
} from './protocol.js';

export interface GameletHostHandlers {
  onInit?: () => void;
  onReady?: () => void;
  onGameplayStart?: () => void;
  onGameplayEnd?: (payload?: Record<string, unknown>) => void;
  onRestart?: () => void;
  onOfflineReady?: () => void;
  onUnknownMessage?: (msg: GameToHostMessage) => void;
}

export interface GameletHostBridge {
  sendConfig: (config: { muted: boolean; locale: string }) => void;
  setMuted: (muted: boolean) => void;
  pause: () => void;
  resume: () => void;
  destroy: () => void;
}

/**
 * Lightweight parent-side bridge for the Astro play page to communicate with
 * an isolated sandboxed game <iframe>.
 */
export function createGameletHostBridge(
  iframe: HTMLIFrameElement,
  targetOrigin: string,
  handlers: GameletHostHandlers = {},
): GameletHostBridge {
  const postToGame = (message: HostToGameMessage) => {
    iframe.contentWindow?.postMessage(message, targetOrigin);
  };

  const listener = (event: MessageEvent) => {
    if (event.origin !== targetOrigin) return;
    if (event.source !== iframe.contentWindow) return;
    if (!isGameToHostMessage(event.data)) return;

    const msg = event.data;
    switch (msg.type) {
      case 'gamelet:init':
        handlers.onInit?.();
        break;
      case 'gamelet:ready':
        handlers.onReady?.();
        break;
      case 'gamelet:gameplay_start':
        handlers.onGameplayStart?.();
        break;
      case 'gamelet:gameplay_end':
        handlers.onGameplayEnd?.(msg.payload);
        break;
      case 'gamelet:restart':
        handlers.onRestart?.();
        break;
      case 'gamelet:offline_ready':
        handlers.onOfflineReady?.();
        break;
      default:
        handlers.onUnknownMessage?.(msg);
        break;
    }
  };

  window.addEventListener('message', listener);

  return {
    sendConfig(config) {
      postToGame({
        channel: GAMELET_SDK_CHANNEL,
        v: GAMELET_SDK_PROTOCOL_VERSION,
        type: 'gamelet:config',
        payload: { ...config, adsEnabled: false },
      });
    },
    setMuted(muted) {
      postToGame({
        channel: GAMELET_SDK_CHANNEL,
        v: GAMELET_SDK_PROTOCOL_VERSION,
        type: 'gamelet:set_mute',
        payload: { muted },
      });
    },
    pause() {
      postToGame({
        channel: GAMELET_SDK_CHANNEL,
        v: GAMELET_SDK_PROTOCOL_VERSION,
        type: 'gamelet:pause',
      });
    },
    resume() {
      postToGame({
        channel: GAMELET_SDK_CHANNEL,
        v: GAMELET_SDK_PROTOCOL_VERSION,
        type: 'gamelet:resume',
      });
    },
    destroy() {
      window.removeEventListener('message', listener);
    },
  };
}
