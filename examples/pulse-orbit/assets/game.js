(() => {
  const BEST_KEY = 'gamelet_pulse_orbit_best_v1';
  const canvas = document.getElementById('arena');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score-badge');
  const bestEl = document.getElementById('best-badge');

  let audioCtx = null;
  let muted = false;
  let paused = false;

  const sdk = window.GameSDK;
  if (sdk) {
    sdk.init().then((cfg) => {
      muted = Boolean(cfg && cfg.muted);
    });
    sdk.onMuteChange((m) => {
      muted = m;
    });
    sdk.onPause(() => {
      paused = true;
    });
    sdk.onResume(() => {
      paused = false;
    });
  }

  function unlockAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function synth(freq, dur, type = 'triangle', vol = 0.08) {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + dur);
  }

  let best = Number(localStorage.getItem(BEST_KEY) || 0);
  bestEl.textContent = `BEST ${best}`;

  const INNER_R = 112;
  const OUTER_R = 196;
  const CX = 300;
  const CY = 300;

  let state = 'ready'; // ready | playing | dead
  let angle = -Math.PI / 2;
  let targetRing = 1; // 0 = inner, 1 = outer
  let radius = OUTER_R;
  let speed = 0.036;
  let score = 0;
  let combo = 1;
  let trail = [];
  let obstacles = [];
  let orbs = [];
  let sparks = [];
  let spawnTick = 0;

  function resetRun() {
    score = 0;
    combo = 1;
    speed = 0.036;
    targetRing = 1;
    radius = OUTER_R;
    angle = -Math.PI / 2;
    trail = [];
    obstacles = [];
    orbs = [{ angle: Math.PI / 2, ring: 0 }];
    sparks = [];
    spawnTick = 0;
    scoreEl.textContent = 'SCORE 0';
  }

  function startOrFlip() {
    unlockAudio();
    if (paused) return;
    if (state === 'ready') {
      resetRun();
      state = 'playing';
      sdk && sdk.gameplayStart();
      synth(440, 0.1, 'sine', 0.07);
      return;
    }
    if (state === 'dead') {
      sdk && sdk.restart();
      resetRun();
      state = 'playing';
      sdk && sdk.gameplayStart();
      synth(440, 0.1, 'sine', 0.07);
      return;
    }
    targetRing = targetRing === 0 ? 1 : 0;
    synth(targetRing === 1 ? 580 : 390, 0.08, 'triangle', 0.07);
  }

  function angleDiff(a, b) {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }

  function burst(x, y, color, count = 14) {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const v = 2 + Math.random() * 4;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color });
    }
  }

  function step() {
    if (state === 'playing' && !paused) {
      angle = (angle + speed) % (Math.PI * 2);
      const goalR = targetRing === 0 ? INNER_R : OUTER_R;
      radius += (goalR - radius) * 0.28;

      const px = CX + Math.cos(angle) * radius;
      const py = CY + Math.sin(angle) * radius;
      trail.push({ x: px, y: py, life: 1 });
      if (trail.length > 22) trail.shift();

      spawnTick += 1;
      if (spawnTick % 55 === 0) {
        const ring = Math.random() < 0.5 ? 0 : 1;
        const ahead = (angle + Math.PI * (0.75 + Math.random() * 0.5)) % (Math.PI * 2);
        obstacles.push({
          angle: ahead,
          span: 0.24 + Math.random() * 0.14,
          ring,
          ttl: 190,
        });
      }

      if (orbs.length < 2 && spawnTick % 35 === 0) {
        orbs.push({
          angle: (angle + Math.PI * (0.6 + Math.random() * 0.9)) % (Math.PI * 2),
          ring: Math.random() < 0.5 ? 0 : 1,
        });
      }

      for (let i = orbs.length - 1; i >= 0; i--) {
        const o = orbs[i];
        const or = o.ring === 0 ? INNER_R : OUTER_R;
        if (Math.abs(radius - or) < 22 && angleDiff(angle, o.angle) < 0.22) {
          orbs.splice(i, 1);
          score += 10 * combo;
          combo = Math.min(8, combo + 1);
          speed = Math.min(0.068, speed + 0.0009);
          scoreEl.textContent = `SCORE ${score}`;
          if (score > best) {
            best = score;
            bestEl.textContent = `BEST ${best}`;
            localStorage.setItem(BEST_KEY, String(best));
          }
          burst(CX + Math.cos(o.angle) * or, CY + Math.sin(o.angle) * or, '#f59e0b', 10);
          synth(440 + combo * 55, 0.12, 'triangle', 0.09);
        }
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const ob = obstacles[i];
        ob.ttl -= 1;
        if (ob.ttl <= 0) {
          obstacles.splice(i, 1);
          score += 1;
          scoreEl.textContent = `SCORE ${score}`;
          continue;
        }
        if (ob.ttl < 165) {
          const obr = ob.ring === 0 ? INNER_R : OUTER_R;
          if (Math.abs(radius - obr) < 18 && angleDiff(angle, ob.angle) < ob.span) {
            state = 'dead';
            burst(px, py, '#e8452c', 24);
            synth(110, 0.3, 'sawtooth', 0.12);
            sdk && sdk.gameplayEnd({ score, best });
            break;
          }
        }
      }
    }

    // Render
    ctx.clearRect(0, 0, 600, 600);

    // Core pulse
    const pulse = 36 + Math.sin(performance.now() * 0.006) * 5;
    ctx.fillStyle = '#181e2c';
    ctx.beginPath();
    ctx.arc(CX, CY, pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e8452c';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Rings
    [INNER_R, OUTER_R].forEach((r) => {
      ctx.strokeStyle = '#252c3e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(CX, CY, r, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Obstacles
    for (const ob of obstacles) {
      const r = ob.ring === 0 ? INNER_R : OUTER_R;
      const telegraph = ob.ttl >= 165;
      ctx.strokeStyle = telegraph ? 'rgba(232, 69, 44, 0.35)' : '#e8452c';
      ctx.lineWidth = telegraph ? 6 : 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(CX, CY, r, ob.angle - ob.span, ob.angle + ob.span);
      ctx.stroke();
    }

    // Orbs
    for (const o of orbs) {
      const r = o.ring === 0 ? INNER_R : OUTER_R;
      const ox = CX + Math.cos(o.angle) * r;
      const oy = CY + Math.sin(o.angle) * r;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(ox, oy, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    // Trail & Player
    for (let i = 0; i < trail.length; i++) {
      const tr = trail[i];
      ctx.globalAlpha = (i / trail.length) * 0.45;
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const px = CX + Math.cos(angle) * radius;
    const py = CY + Math.sin(angle) * radius;
    ctx.fillStyle = '#f8f6f1';
    ctx.beginPath();
    ctx.arc(px, py, 12, 0, Math.PI * 2);
    ctx.fill();

    // Sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.life -= 0.04;
      if (sp.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = sp.life;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (state !== 'playing') {
      ctx.fillStyle = 'rgba(11, 13, 18, 0.72)';
      ctx.fillRect(110, 250, 380, 100);
      ctx.strokeStyle = '#2b3344';
      ctx.strokeRect(110, 250, 380, 100);
      ctx.fillStyle = '#f8f6f1';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(state === 'ready' ? 'PULSE ORBIT' : `GAME OVER · ${score}`, CX, 288);
      ctx.fillStyle = '#f59e0b';
      ctx.font = '600 15px system-ui, sans-serif';
      ctx.fillText('TAP ANYWHERE OR PRESS SPACE', CX, 324);
    }

    requestAnimationFrame(step);
  }

  window.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    startOrFlip();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault();
      startOrFlip();
    }
  });

  resetRun();
  sdk && sdk.ready();
  requestAnimationFrame(step);
})();
