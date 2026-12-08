(() => {
  const CH = 'gamelet-sdk';
  let muted = false;
  let locale = (navigator.language || 'en').slice(0, 2);
  let bound = false;
  const muteSubs = new Set<(m: boolean) => void>();
  const pauseSubs = new Set<() => void>();
  const resumeSubs = new Set<() => void>();

  function post(type: string, payload?: unknown) {
    const p = window.parent;
    if (p && p !== window) {
      p.postMessage(
        payload === undefined ? { channel: CH, v: 1, type } : { channel: CH, v: 1, type, payload },
        '*',
      );
    }
  }

  function setMuted(next: boolean) {
    const b = !!next;
    if (b !== muted) {
      muted = b;
      muteSubs.forEach((fn) => fn(muted));
    }
  }

  function onMsg(ev: MessageEvent) {
    const d = ev.data;
    if (!d || d.channel !== CH || d.v !== 1) return;
    if (d.type === 'gamelet:config' && d.payload) {
      if (typeof d.payload.locale === 'string') locale = d.payload.locale;
      if (typeof d.payload.muted === 'boolean') setMuted(d.payload.muted);
    } else if (d.type === 'gamelet:set_mute' && d.payload) {
      setMuted(d.payload.muted);
    } else if (d.type === 'gamelet:pause') {
      pauseSubs.forEach((fn) => fn());
    } else if (d.type === 'gamelet:resume') {
      resumeSubs.forEach((fn) => fn());
    }
  }

  function sub<T extends Function>(set: Set<T>, fn: T): () => void {
    set.add(fn);
    return () => set.delete(fn);
  }

  const sdk = {
    init() {
      if (!bound) {
        bound = true;
        window.addEventListener('message', onMsg);
      }
      post('gamelet:init');
      return Promise.resolve({ muted, locale, adsEnabled: false as const });
    },
    ready() {
      post('gamelet:ready');
    },
    gameplayStart() {
      post('gamelet:gameplay_start');
    },
    gameplayEnd(meta?: Record<string, unknown>) {
      post('gamelet:gameplay_end', meta);
    },
    restart() {
      post('gamelet:restart');
    },
    showInterstitial() {
      post('gamelet:ad_interstitial');
      return Promise.resolve();
    },
    showRewarded() {
      post('gamelet:ad_rewarded');
      return Promise.resolve({ enabled: false as const, rewarded: false as const });
    },
    isMuted() {
      return muted;
    },
    onMuteChange(fn: (m: boolean) => void) {
      return sub(muteSubs, fn);
    },
    onPause(fn: () => void) {
      return sub(pauseSubs, fn);
    },
    onResume(fn: () => void) {
      return sub(resumeSubs, fn);
    },
  };

  const w = window as unknown as Record<string, unknown>;
  w.GameSDK = sdk;
  w.GameletSDK = sdk;
})();
