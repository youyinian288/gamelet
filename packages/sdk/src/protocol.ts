export const GAMELET_SDK_CHANNEL = 'gamelet-sdk' as const;
export const GAMELET_SDK_PROTOCOL_VERSION = 1 as const;

export type GameToHostMessage =
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:init' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:ready' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:gameplay_start' }
  | {
      channel: typeof GAMELET_SDK_CHANNEL;
      v: 1;
      type: 'gamelet:gameplay_end';
      payload?: Record<string, unknown>;
    }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:restart' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:ad_interstitial' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:ad_rewarded' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:offline_ready' };

export type HostToGameMessage =
  | {
      channel: typeof GAMELET_SDK_CHANNEL;
      v: 1;
      type: 'gamelet:config';
      payload: { muted: boolean; locale: string; adsEnabled: false };
    }
  | {
      channel: typeof GAMELET_SDK_CHANNEL;
      v: 1;
      type: 'gamelet:set_mute';
      payload: { muted: boolean };
    }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:pause' }
  | { channel: typeof GAMELET_SDK_CHANNEL; v: 1; type: 'gamelet:resume' };

const GAME_TO_HOST_TYPES = new Set<string>([
  'gamelet:init',
  'gamelet:ready',
  'gamelet:gameplay_start',
  'gamelet:gameplay_end',
  'gamelet:restart',
  'gamelet:ad_interstitial',
  'gamelet:ad_rewarded',
  'gamelet:offline_ready',
]);

const HOST_TO_GAME_TYPES = new Set<string>([
  'gamelet:config',
  'gamelet:set_mute',
  'gamelet:pause',
  'gamelet:resume',
]);

function isBaseEnvelope(
  data: unknown,
): data is { channel: string; v: number; type: string; payload?: unknown } {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>).channel === GAMELET_SDK_CHANNEL &&
    (data as Record<string, unknown>).v === GAMELET_SDK_PROTOCOL_VERSION &&
    typeof (data as Record<string, unknown>).type === 'string'
  );
}

export function isGameToHostMessage(data: unknown): data is GameToHostMessage {
  return isBaseEnvelope(data) && GAME_TO_HOST_TYPES.has(data.type);
}

export function isHostToGameMessage(data: unknown): data is HostToGameMessage {
  return isBaseEnvelope(data) && HOST_TO_GAME_TYPES.has(data.type);
}
