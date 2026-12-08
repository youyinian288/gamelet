(() => {
  const LEVELS = [
    [
      '#######',
      '#.E...#',
      '###.#*#',
      '#.....#',
      '#..#.##',
      '#...S##',
      '#######',
    ],
    [
      '#######',
      '#^##E.#',
      '#....*#',
      '#..#.*#',
      '#.....#',
      '#S.#.##',
      '#######',
    ],
    [
      '########',
      '##.#..##',
      '#.##E..#',
      '#.....*#',
      '##*S..##',
      '#.^#..##',
      '########',
    ],
    [
      '########',
      '#....###',
      '##.#..##',
      '#..S#..#',
      '#.E.*..#',
      '##....^#',
      '#^##.*.#',
      '########',
    ],
    [
      '########',
      '#^.^...#',
      '#S..#..#',
      '##..*.##',
      '#.##E..#',
      '#...*#.#',
      '##.#.#.#',
      '########',
    ],
    [
      '#########',
      '##*.#...#',
      '###E.####',
      '##...^#.#',
      '#..*...*#',
      '####..#.#',
      '#^.#..S.#',
      '#########',
    ],
    [
      '#########',
      '#.*..#..#',
      '#.#...*E#',
      '#...#..##',
      '#*.#.#S##',
      '#..^^.#.#',
      '#.###...#',
      '#########',
    ],
    [
      '#########',
      '#..*..#.#',
      '#*^.....#',
      '#.^..E.##',
      '#.#...*.#',
      '###.^.#.#',
      '#.....S.#',
      '#..#....#',
      '#########',
    ],
    [
      '#########',
      '#.#...###',
      '#..#....#',
      '#...#..^#',
      '#.^#*.*S#',
      '#^.#.#*.#',
      '##....###',
      '##E...#.#',
      '#########',
    ],
    [
      '##########',
      '#..^S....#',
      '##...*...#',
      '#.*#...#.#',
      '#.....#.##',
      '#.*###.^.#',
      '#....#^..#',
      '#E##.#..##',
      '##########',
    ],
    [
      '##########',
      '##..*..#.#',
      '#.^.#...##',
      '#*.#....##',
      '#.....#^##',
      '#*...E.S##',
      '#....^...#',
      '#...#..^.#',
      '##########',
    ],
    [
      '##########',
      '#..#.^..##',
      '#*...^.#.#',
      '#.##.#...#',
      '#..#..S###',
      '##..##...#',
      '#.**#..^.#',
      '#..^#..#E#',
      '#...*....#',
      '##########',
    ],
  ];

  const STORAGE_KEY = 'gamelet_gravity_loop_save_v1';
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const lvlLabel = document.getElementById('lvl-label');
  const shardLabel = document.getElementById('shard-label');
  const movesLabel = document.getElementById('moves-label');
  const prevBtn = document.getElementById('prev-lvl');
  const nextBtn = document.getElementById('next-lvl');
  const resetBtn = document.getElementById('reset-btn');

  let audioCtx = null;
  let muted = false;
  let paused = false;
  let startedRun = false;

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

  function playTone(freq, duration, type = 'sine', gainVal = 0.08) {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function loadSave() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { unlocked: 0, cleared: {} };
  }

  function writeSave(save) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
    } catch {}
  }

  let save = loadSave();
  let levelIdx = Math.min(save.unlocked || 0, LEVELS.length - 1);
  let grid = [];
  let rows = 0;
  let cols = 0;
  let player = { x: 1, y: 1, vx: 1, vy: 1 };
  let exitPos = { x: 1, y: 1 };
  let shards = new Set();
  let totalShards = 0;
  let moves = 0;
  let sliding = false;
  let slideTarget = null;
  let slideDir = { dx: 0, dy: 0 };
  let particles = [];
  let statusBanner = '';
  let bannerTimer = 0;

  function parseLevel(idx) {
    const raw = LEVELS[idx];
    rows = raw.length;
    cols = raw[0].length;
    grid = raw.map((r) => r.split(''));
    shards = new Set();
    moves = 0;
    sliding = false;
    slideTarget = null;
    particles = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const ch = grid[y][x];
        if (ch === 'S') {
          player = { x, y, vx: x, vy: y };
          grid[y][x] = '.';
        } else if (ch === 'E') {
          exitPos = { x, y };
        } else if (ch === '*') {
          shards.add(`${x},${y}`);
          grid[y][x] = '.';
        }
      }
    }
    totalShards = shards.size;
    updateHud();
  }

  function updateHud() {
    const collected = totalShards - shards.size;
    lvlLabel.textContent = `${String(levelIdx + 1).padStart(2, '0')} / ${String(LEVELS.length).padStart(2, '0')}`;
    shardLabel.textContent = `★ ${collected}/${totalShards}`;
    movesLabel.textContent = `${moves} MOVES`;
  }

  function spawnBurst(gx, gy, color, count = 10) {
    const cell = Math.min(canvas.width / cols, canvas.height / rows);
    const ox = (canvas.width - cols * cell) / 2;
    const oy = (canvas.height - rows * cell) / 2;
    const px = ox + (gx + 0.5) * cell;
    const py = oy + (gy + 0.5) * cell;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 1.5 + Math.random() * 3.5;
      particles.push({
        x: px,
        y: py,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 1,
        color,
      });
    }
  }

  function moveGravity(dx, dy) {
    if (paused || sliding) return;
    unlockAudio();
    if (!startedRun) {
      startedRun = true;
      sdk && sdk.gameplayStart();
    }

    let cx = player.x;
    let cy = player.y;
    let stepped = false;
    let hitHazard = false;

    while (true) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (ny < 0 || ny >= rows || nx < 0 || nx >= cols) break;
      const cell = grid[ny][nx];
      if (cell === '#') break;
      cx = nx;
      cy = ny;
      stepped = true;
      if (cell === '^') {
        hitHazard = true;
        break;
      }
      const key = `${cx},${cy}`;
      if (shards.has(key)) {
        shards.delete(key);
        spawnBurst(cx, cy, '#f59e0b', 12);
        playTone(660 + (totalShards - shards.size) * 90, 0.14, 'triangle', 0.1);
      }
      if (cx === exitPos.x && cy === exitPos.y && shards.size === 0) {
        break;
      }
    }

    if (!stepped) {
      playTone(130, 0.06, 'square', 0.04);
      return;
    }

    moves += 1;
    updateHud();
    playTone(240, 0.09, 'sine', 0.06);
    sliding = true;
    slideDir = { dx, dy };
    slideTarget = { x: cx, y: cy, hitHazard };
  }

  function finishSlide() {
    if (!slideTarget) return;
    player.x = slideTarget.x;
    player.y = slideTarget.y;
    player.vx = player.x;
    player.vy = player.y;
    const hitHazard = slideTarget.hitHazard;
    sliding = false;
    slideTarget = null;

    if (hitHazard) {
      spawnBurst(player.x, player.y, '#e8452c', 18);
      playTone(110, 0.25, 'sawtooth', 0.11);
      statusBanner = 'SPIKE HIT!';
      bannerTimer = 45;
      setTimeout(() => parseLevel(levelIdx), 280);
      return;
    }

    if (player.x === exitPos.x && player.y === exitPos.y && shards.size === 0) {
      spawnBurst(player.x, player.y, '#22d3ee', 20);
      playTone(523.25, 0.12, 'triangle', 0.1);
      setTimeout(() => playTone(783.99, 0.22, 'triangle', 0.1), 90);
      save.cleared[levelIdx] = Math.min(save.cleared[levelIdx] || 999, moves);
      if (levelIdx + 1 > (save.unlocked || 0)) {
        save.unlocked = Math.min(levelIdx + 1, LEVELS.length - 1);
      }
      writeSave(save);
      statusBanner = levelIdx === LEVELS.length - 1 ? 'ALL 12 CHAMBERS CLEARED!' : 'CHAMBER CLEARED!';
      bannerTimer = 60;
      sdk && sdk.gameplayEnd({ level: levelIdx + 1, moves });
      setTimeout(() => {
        if (levelIdx < LEVELS.length - 1) {
          levelIdx += 1;
        } else {
          levelIdx = 0;
        }
        startedRun = false;
        parseLevel(levelIdx);
      }, 650);
    }
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (sliding && slideTarget) {
      const speed = 0.42;
      const dist = Math.hypot(slideTarget.x - player.vx, slideTarget.y - player.vy);
      if (dist <= speed) {
        finishSlide();
      } else {
        player.vx += slideDir.dx * speed;
        player.vy += slideDir.dy * speed;
      }
    }

    const cell = Math.min(canvas.width / cols, canvas.height / rows);
    const ox = (canvas.width - cols * cell) / 2;
    const oy = (canvas.height - rows * cell) / 2;
    const portalOpen = shards.size === 0;
    const t = performance.now() * 0.004;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const px = ox + x * cell;
        const py = oy + y * cell;
        const ch = grid[y][x];
        if (ch === '#') {
          ctx.fillStyle = '#232a3b';
          ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4);
          ctx.strokeStyle = '#333d54';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 2, py + 2, cell - 4, cell - 4);
        } else {
          ctx.fillStyle = '#141925';
          ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4);
          if (ch === '^') {
            ctx.fillStyle = '#e8452c';
            ctx.beginPath();
            ctx.moveTo(px + cell * 0.5, py + cell * 0.18);
            ctx.lineTo(px + cell * 0.82, py + cell * 0.8);
            ctx.lineTo(px + cell * 0.18, py + cell * 0.8);
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    }

    // Draw portal
    const ex = ox + (exitPos.x + 0.5) * cell;
    const ey = oy + (exitPos.y + 0.5) * cell;
    ctx.strokeStyle = portalOpen ? '#22d3ee' : '#475569';
    ctx.lineWidth = portalOpen ? 4 : 2.5;
    ctx.beginPath();
    ctx.arc(ex, ey, cell * (0.28 + (portalOpen ? Math.sin(t * 2) * 0.03 : 0)), 0, Math.PI * 2);
    ctx.stroke();

    // Draw shards
    for (const key of shards) {
      const [sx, sy] = key.split(',').map(Number);
      const cx = ox + (sx + 0.5) * cell;
      const cy = oy + (sy + 0.5) * cell;
      const r = cell * 0.2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t + sx);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }

    // Draw player orb
    const plx = ox + (player.vx + 0.5) * cell;
    const ply = oy + (player.vy + 0.5) * cell;
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#f8f6f1';
    ctx.beginPath();
    ctx.arc(plx, ply, cell * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 0.045;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (bannerTimer > 0) {
      bannerTimer -= 1;
      ctx.fillStyle = 'rgba(11,13,18,0.78)';
      ctx.fillRect(0, canvas.height * 0.42, canvas.width, 62);
      ctx.fillStyle = '#f8f6f1';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(statusBanner, canvas.width / 2, canvas.height * 0.42 + 31);
    }

    requestAnimationFrame(draw);
  }

  // Touch swipe & pointer gestures
  let startPtr = null;
  canvas.addEventListener('pointerdown', (e) => {
    unlockAudio();
    startPtr = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', (e) => {
    if (!startPtr) return;
    const dx = e.clientX - startPtr.x;
    const dy = e.clientY - startPtr.y;
    startPtr = null;
    if (Math.hypot(dx, dy) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      moveGravity(dx > 0 ? 1 : -1, 0);
    } else {
      moveGravity(0, dy > 0 ? 1 : -1);
    }
  });

  document.querySelectorAll('.dpad button').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const [dx, dy] = btn.getAttribute('data-dir').split(',').map(Number);
      moveGravity(dx, dy);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      e.preventDefault();
      moveGravity(0, -1);
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      e.preventDefault();
      moveGravity(0, 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      moveGravity(-1, 0);
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      moveGravity(1, 0);
    } else if (e.key === 'r' || e.key === 'R') {
      parseLevel(levelIdx);
    }
  });

  prevBtn.addEventListener('click', () => {
    levelIdx = (levelIdx - 1 + LEVELS.length) % LEVELS.length;
    parseLevel(levelIdx);
  });
  nextBtn.addEventListener('click', () => {
    levelIdx = (levelIdx + 1) % LEVELS.length;
    parseLevel(levelIdx);
  });
  resetBtn.addEventListener('click', () => {
    sdk && sdk.restart();
    parseLevel(levelIdx);
  });

  parseLevel(levelIdx);
  sdk && sdk.ready();
  requestAnimationFrame(draw);
})();
