// Gobble Run — Escape the Table
// An original side-scrolling runner: you are a turkey fleeing Thanksgiving
// dinner. Dodge ovens, carving knives, fences and the farmer's net, grab
// corn, and run 1,500 metres to freedom. Everything is drawn with canvas
// code and every sound is a WebAudio oscillator — no assets, no network.

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const W = 960;                 // canvas width  (logical pixels)
const H = 540;                 // canvas height (logical pixels)
const GROUND_Y = 452;          // y of the ground surface
const GOAL_M = 1500;           // metres to freedom
const PX_PER_M = 40;           // world pixels per metre
const GRAVITY = 2400;          // px/s^2
const JUMP_V = -880;           // initial jump velocity
const DOUBLE_JUMP_V = -760;    // second jump velocity
const MAX_FALL = 1500;         // terminal fall speed
const STEP = 1 / 60;           // fixed timestep (seconds)
const BEST_KEY = 'gobble-run-best';

// ---------------------------------------------------------------------------
// URL parameters: ?seed=1234 and ?shot=start|play|end
// ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = parseInt(params.get('seed') || '', 10);
if (!Number.isFinite(seed)) seed = (Math.random() * 0xffffffff) >>> 0;

// mulberry32 — small deterministic PRNG so runs (and screenshots) repeat.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(seed);
const rand = (lo, hi) => lo + rng() * (hi - lo);
const randInt = (lo, hi) => Math.floor(rand(lo, hi + 1));

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------------------------------------------------------------------------
// Audio — tiny WebAudio synth, created lazily on the first user gesture.
// ---------------------------------------------------------------------------

let audioCtx = null;
let muted = false;

function ensureAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) audioCtx = new AC();
}

function tone(freq, dur, type = 'square', vol = 0.12, slideTo = null, delay = 0) {
  if (!audioCtx || muted) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

const sfx = {
  jump()   { tone(420, 0.16, 'square', 0.10, 780); },
  double() { tone(560, 0.16, 'square', 0.10, 980); },
  corn()   { tone(880, 0.09, 'triangle', 0.14); tone(1320, 0.12, 'triangle', 0.12, null, 0.07); },
  feather(){ [660, 880, 1100, 1320].forEach((f, i) => tone(f, 0.12, 'sine', 0.14, null, i * 0.07)); },
  hit()    { tone(140, 0.22, 'sawtooth', 0.18, 60); },
  win()    { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, 'triangle', 0.15, null, i * 0.11)); },
  lose()   { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.22, 'triangle', 0.15, null, i * 0.14)); },
};

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

let state = 'title';           // title | play | paused | caught | escaped
let time = 0;                  // seconds since load (drives animations)
let worldX = 0;                // total pixels scrolled
let distanceM = 0;             // metres run
let score = 0;
let lives = 3;
let speed = 320;               // current scroll speed px/s
let invuln = 0;                // seconds of post-hit invulnerability left
let shake = 0;                 // screen-shake magnitude (decays)
let flash = 0;                 // red hit-flash alpha (decays)
let spawnTimer = 0;            // seconds until next obstacle
let pickupTimer = 0;           // seconds until next pickup
let endTimer = 0;              // time spent on an end screen
let best = 0;
try { best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { best = 0; }

const turkey = {
  x: 150, y: GROUND_Y,         // y is the feet position
  vy: 0,
  jumps: 0,                    // jumps used since leaving the ground
  ducking: false,
  runPhase: 0,                 // leg animation phase
  flapPhase: 0,                // wing animation phase
  onGround: true,
};

let obstacles = [];            // {kind, x, w, h, yOff, bob}
let pickups = [];              // {kind: 'corn'|'feather', x, y, taken}
let leaves = [];               // drifting background leaves {x,y,vx,vy,rot,vr,size}
let particles = [];            // burst particles {x,y,vx,vy,life,color,size}

function resetRun() {
  rng = mulberry32(seed);
  worldX = 0; distanceM = 0; score = 0; scorePickups = 0; lives = 3;
  speed = 320; invuln = 0; shake = 0; flash = 0;
  spawnTimer = 1.4; pickupTimer = 0.8; endTimer = 0;
  obstacles = []; pickups = []; particles = [];
  turkey.y = GROUND_Y; turkey.vy = 0; turkey.jumps = 0;
  turkey.ducking = false; turkey.onGround = true;
  state = 'play';
}

function saveBest() {
  const final = Math.floor(score);
  if (final > best) {
    best = final;
    try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* private mode */ }
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const keys = { jumpHeld: false, duckHeld: false };

function pressJump() {
  ensureAudio();
  if (state === 'title') { resetRun(); return; }
  if (state === 'caught' || state === 'escaped') {
    if (endTimer > 0.6) resetRun();
    return;
  }
  if (state !== 'play') return;
  if (turkey.onGround) {
    turkey.vy = JUMP_V; turkey.jumps = 1; turkey.onGround = false;
    sfx.jump();
    burst(turkey.x, turkey.y, 6, '#d9a05b');
  } else if (turkey.jumps === 1) {
    turkey.vy = DOUBLE_JUMP_V; turkey.jumps = 2;
    sfx.double();
    burst(turkey.x, turkey.y - 20, 8, '#f2c879');
  }
}

function togglePause() {
  if (state === 'play') state = 'paused';
  else if (state === 'paused') state = 'play';
}

window.addEventListener('keydown', (e) => {
  const k = e.code;
  if (k === 'Space' || k === 'ArrowUp' || k === 'KeyW') {
    e.preventDefault();
    if (!keys.jumpHeld) pressJump();
    keys.jumpHeld = true;
  } else if (k === 'ArrowDown' || k === 'KeyS') {
    e.preventDefault();
    keys.duckHeld = true;
  } else if (k === 'KeyP') {
    togglePause();
  } else if (k === 'KeyM') {
    muted = !muted;
  } else if (k === 'KeyR') {
    if (state === 'caught' || state === 'escaped' || state === 'paused') resetRun();
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.code;
  if (k === 'Space' || k === 'ArrowUp' || k === 'KeyW') {
    keys.jumpHeld = false;
    // Releasing jump early cuts the rise — variable jump height.
    if (turkey.vy < -320) turkey.vy = -320;
  } else if (k === 'ArrowDown' || k === 'KeyS') {
    keys.duckHeld = false;
  }
});

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!keys.jumpHeld) pressJump();
  keys.jumpHeld = true;
});
window.addEventListener('pointerup', () => {
  keys.jumpHeld = false;
  if (turkey.vy < -320) turkey.vy = -320;
});
window.addEventListener('blur', () => {
  if (state === 'play') state = 'paused';
  keys.jumpHeld = false; keys.duckHeld = false;
});

// ---------------------------------------------------------------------------
// Spawning
// ---------------------------------------------------------------------------

const OBSTACLE_KINDS = ['oven', 'knife', 'farmer', 'fence'];

function spawnObstacle() {
  const kind = OBSTACLE_KINDS[randInt(0, OBSTACLE_KINDS.length - 1)];
  const base = { kind, x: W + 60, bob: rand(0, Math.PI * 2) };
  if (kind === 'oven')   Object.assign(base, { w: 74, h: 78 });
  if (kind === 'knife')  Object.assign(base, { w: 86, h: 22 });
  if (kind === 'farmer') Object.assign(base, { w: 62, h: 148 });
  if (kind === 'fence')  Object.assign(base, { w: 92, h: 46 });
  obstacles.push(base);
  // Gap shrinks a little as speed rises, but always stays survivable.
  const density = Math.min(1, distanceM / GOAL_M);
  spawnTimer = rand(1.15, 1.9) - density * 0.45;
}

function spawnPickup() {
  const feather = rng() < 0.14 && lives < 5;
  const arc = randInt(0, 2);   // 0 = ground line, 1 = low arc, 2 = high arc
  if (feather) {
    pickups.push({ kind: 'feather', x: W + 40, y: GROUND_Y - rand(60, 130), taken: false });
  } else {
    const n = randInt(3, 5);
    for (let i = 0; i < n; i++) {
      const lift = arc === 0 ? 26 : arc === 1 ? 60 + Math.sin((i / (n - 1)) * Math.PI) * 40
                                              : 110 + Math.sin((i / (n - 1)) * Math.PI) * 50;
      pickups.push({ kind: 'corn', x: W + 40 + i * 34, y: GROUND_Y - lift, taken: false });
    }
  }
  pickupTimer = rand(1.6, 3.2);
}

function burst(x, y, n, color) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x, y,
      vx: rand(-90, 90), vy: rand(-160, -20),
      life: rand(0.3, 0.7), color, size: rand(2, 4.5),
    });
  }
}

function seedLeaves() {
  leaves = [];
  for (let i = 0; i < 22; i++) {
    leaves.push({
      x: rand(0, W), y: rand(0, H - 120),
      vx: rand(-40, -12), vy: rand(8, 30),
      rot: rand(0, Math.PI * 2), vr: rand(-1.6, 1.6),
      size: rand(5, 10),
    });
  }
}
seedLeaves();

// ---------------------------------------------------------------------------
// Update (fixed timestep)
// ---------------------------------------------------------------------------

function turkeyBox() {
  // Collision box, tighter than the drawing. Ducking lowers and widens it.
  if (turkey.ducking && turkey.onGround) {
    return { x: turkey.x - 34, y: turkey.y - 34, w: 68, h: 34 };
  }
  return { x: turkey.x - 26, y: turkey.y - 74, w: 52, h: 74 };
}

function obstacleBox(o) {
  if (o.kind === 'knife') {
    // Flies at head height — duck under it.
    const y = GROUND_Y - 86 + Math.sin(time * 3 + o.bob) * 5;
    return { x: o.x, y, w: o.w, h: o.h };
  }
  return { x: o.x, y: GROUND_Y - o.h, w: o.w, h: o.h };
}

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function onHit() {
  lives -= 1;
  invuln = 1.4;
  shake = 10;
  flash = 0.55;
  sfx.hit();
  burst(turkey.x, turkey.y - 40, 14, '#e8b04b');
  if (lives <= 0) {
    state = 'caught';
    endTimer = 0;
    saveBest();
    sfx.lose();
  }
}

function update(dt) {
  time += dt;
  shake = Math.max(0, shake - dt * 26);
  flash = Math.max(0, flash - dt * 1.6);

  // Leaves drift in every state.
  for (const l of leaves) {
    l.x += l.vx * dt - (state === 'play' ? speed * 0.12 * dt : 0);
    l.y += l.vy * dt;
    l.rot += l.vr * dt;
    if (l.x < -20) { l.x = W + 20; l.y = rand(0, H - 160); }
    if (l.y > GROUND_Y - 4) { l.y = rand(-10, 60); l.x = rand(0, W); }
  }
  for (const p of particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; p.life -= dt;
  }
  particles = particles.filter((p) => p.life > 0);

  if (state === 'caught' || state === 'escaped') { endTimer += dt; return; }
  if (state !== 'play') return;

  // --- scrolling, distance, score, speed curve ---
  worldX += speed * dt;
  distanceM = worldX / PX_PER_M;
  score = distanceM + scorePickups;
  speed = Math.min(640, 320 + distanceM * 0.22);

  if (distanceM >= GOAL_M) {
    state = 'escaped';
    endTimer = 0;
    saveBest();
    sfx.win();
    return;
  }

  // --- turkey physics ---
  turkey.ducking = keys.duckHeld;
  const grav = turkey.ducking && !turkey.onGround ? GRAVITY * 2.1 : GRAVITY;
  turkey.vy = Math.min(MAX_FALL, turkey.vy + grav * dt);
  turkey.y += turkey.vy * dt;
  if (turkey.y >= GROUND_Y) {
    turkey.y = GROUND_Y;
    turkey.vy = 0;
    turkey.jumps = 0;
    turkey.onGround = true;
  } else {
    turkey.onGround = false;
  }
  turkey.runPhase += dt * (turkey.onGround ? speed / 26 : 2);
  turkey.flapPhase += dt * (turkey.onGround ? 2 : 16);

  // --- spawning ---
  spawnTimer -= dt;
  if (spawnTimer <= 0) spawnObstacle();
  pickupTimer -= dt;
  if (pickupTimer <= 0) spawnPickup();

  // --- move world objects ---
  for (const o of obstacles) o.x -= speed * dt;
  obstacles = obstacles.filter((o) => o.x + o.w > -80);
  for (const p of pickups) p.x -= speed * dt;
  pickups = pickups.filter((p) => !p.taken && p.x > -60);

  // --- collisions ---
  if (invuln > 0) invuln -= dt;
  const tb = turkeyBox();
  if (invuln <= 0) {
    for (const o of obstacles) {
      if (overlap(tb, obstacleBox(o))) { onHit(); break; }
    }
  }
  for (const p of pickups) {
    const pb = { x: p.x - 13, y: p.y - 13, w: 26, h: 26 };
    if (overlap(tb, pb)) {
      p.taken = true;
      if (p.kind === 'corn') {
        scorePickups += 25;
        sfx.corn();
        burst(p.x, p.y, 6, '#ffd23e');
      } else {
        lives = Math.min(5, lives + 1);
        sfx.feather();
        burst(p.x, p.y, 12, '#ffcf4d');
      }
    }
  }
}

let scorePickups = 0;

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

function rr(x, y, w, h, r) {
  // Rounded-rectangle path.
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function ellipse(x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
}

// ---------------------------------------------------------------------------
// Background — parallax farm scene, all procedural
// ---------------------------------------------------------------------------

function drawBackground() {
  // Sky: warm autumn gradient.
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, '#f7b267');
  sky.addColorStop(0.45, '#f4845f');
  sky.addColorStop(0.8, '#e76f51');
  sky.addColorStop(1, '#d95d39');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, GROUND_Y);

  // Sun with a soft halo.
  const sunX = 790, sunY = 96;
  const halo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 130);
  halo.addColorStop(0, 'rgba(255,236,170,0.9)');
  halo.addColorStop(0.35, 'rgba(255,200,110,0.35)');
  halo.addColorStop(1, 'rgba(255,190,100,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - 140, sunY - 140, 280, 280);
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, Math.PI * 2); ctx.fill();

  // Far hills (slowest parallax layer).
  ctx.fillStyle = '#b5563c';
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y);
  const hillOff = (worldX * 0.08) % 480;
  for (let x = -480; x <= W + 480; x += 480) {
    ctx.quadraticCurveTo(x - hillOff + 120, GROUND_Y - 120, x - hillOff + 240, GROUND_Y - 58);
    ctx.quadraticCurveTo(x - hillOff + 360, GROUND_Y - 96, x - hillOff + 480, GROUND_Y - 40);
  }
  ctx.lineTo(W, GROUND_Y);
  ctx.closePath(); ctx.fill();

  // Barn silhouette (mid parallax), tiled every 720 px.
  const barnOff = (worldX * 0.25) % 720;
  for (let bx = -720; bx <= W + 720; bx += 720) {
    const x = bx - barnOff + 90;
    ctx.fillStyle = '#7a2e22';
    ctx.fillRect(x, GROUND_Y - 118, 150, 118);                    // walls
    ctx.beginPath();                                              // gambrel roof
    ctx.moveTo(x - 12, GROUND_Y - 118);
    ctx.lineTo(x + 28, GROUND_Y - 156);
    ctx.lineTo(x + 122, GROUND_Y - 156);
    ctx.lineTo(x + 162, GROUND_Y - 118);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5d2118';
    ctx.fillRect(x + 52, GROUND_Y - 66, 46, 66);                  // door
    ctx.strokeStyle = '#8f4433'; ctx.lineWidth = 3;
    ctx.strokeRect(x + 52, GROUND_Y - 66, 46, 66);
    ctx.beginPath();
    ctx.moveTo(x + 52, GROUND_Y - 66); ctx.lineTo(x + 98, GROUND_Y);
    ctx.moveTo(x + 98, GROUND_Y - 66); ctx.lineTo(x + 52, GROUND_Y);
    ctx.stroke();
    ctx.fillStyle = '#f2c879';                                    // loft window
    ctx.fillRect(x + 64, GROUND_Y - 104, 22, 22);
  }

  // Fence line (faster parallax).
  const fenceOff = (worldX * 0.55) % 56;
  ctx.strokeStyle = '#6e3b1e';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y - 34); ctx.lineTo(W, GROUND_Y - 34);
  ctx.moveTo(0, GROUND_Y - 16); ctx.lineTo(W, GROUND_Y - 16);
  ctx.stroke();
  ctx.fillStyle = '#7c4522';
  for (let x = -56; x <= W + 56; x += 56) {
    ctx.fillRect(x - fenceOff, GROUND_Y - 44, 7, 44);
  }

  // Hay bales (fast layer, tiled).
  const hayOff = (worldX * 0.8) % 430;
  for (let hx = -430; hx <= W + 430; hx += 430) {
    const x = hx - hayOff + 300;
    ctx.fillStyle = '#e0a83e';
    ellipse(x, GROUND_Y - 16, 30, 17); ctx.fill();
    ctx.strokeStyle = '#b97f24'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, GROUND_Y - 16, 19, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, GROUND_Y - 16, 9, 0, Math.PI * 2); ctx.stroke();
  }

  // Ground.
  const gnd = ctx.createLinearGradient(0, GROUND_Y, 0, H);
  gnd.addColorStop(0, '#8a5a2b');
  gnd.addColorStop(1, '#5e3a17');
  ctx.fillStyle = gnd;
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.fillStyle = '#a4713a';
  ctx.fillRect(0, GROUND_Y, W, 5);
  // Ground texture ticks scrolling at full speed.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  const tickOff = worldX % 46;
  for (let x = -46; x <= W + 46; x += 46) {
    ctx.fillRect(x - tickOff, GROUND_Y + 16 + ((x * 7) % 23), 16, 3);
  }

  // Drifting leaves.
  for (const l of leaves) {
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(l.rot);
    ctx.fillStyle = 'rgba(214,120,40,0.85)';
    ellipse(0, 0, l.size, l.size * 0.55); ctx.fill();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// The turkey
// ---------------------------------------------------------------------------

function drawTurkey() {
  const blink = invuln > 0 && Math.floor(time * 14) % 2 === 0;
  if (blink && state === 'play') return;      // invulnerability flicker

  const duck = turkey.ducking && turkey.onGround;
  const feetY = turkey.y;
  const bodyY = feetY - (duck ? 26 : 40);
  const bodyRx = duck ? 40 : 34;
  const bodyRy = duck ? 20 : 26;

  ctx.save();
  ctx.translate(turkey.x, 0);

  // Legs — animated run cycle on the ground, tucked in the air.
  ctx.strokeStyle = '#c96f2e';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  if (turkey.onGround && !duck) {
    const s1 = Math.sin(turkey.runPhase) * 13;
    const s2 = Math.sin(turkey.runPhase + Math.PI) * 13;
    ctx.beginPath();
    ctx.moveTo(-4, bodyY + 16); ctx.lineTo(-4 + s1, feetY - 2);
    ctx.moveTo(8, bodyY + 16); ctx.lineTo(8 + s2, feetY - 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-4, bodyY + 16); ctx.lineTo(-10, bodyY + 30);
    ctx.moveTo(8, bodyY + 16); ctx.lineTo(2, bodyY + 32);
    ctx.stroke();
  }

  // Tail fan — layered feathers behind the body.
  const fan = duck ? 0.5 : 1;
  for (let i = -3; i <= 3; i++) {
    const ang = Math.PI * 0.92 + i * 0.24 * fan;
    const fx = -bodyRx * 0.55 + Math.cos(ang) * 26;
    const fy = bodyY - 6 + Math.sin(ang) * 26 - Math.abs(i) * 2;
    ctx.fillStyle = i % 2 === 0 ? '#8a5a2b' : '#a06a33';
    ellipse(fx, fy, 20, 9, ang + Math.PI / 2);
    ctx.fill();
    ctx.fillStyle = '#5e3a17';
    ellipse(fx + Math.cos(ang) * 12, fy + Math.sin(ang) * 12, 7, 4, ang + Math.PI / 2);
    ctx.fill();
  }

  // Body.
  ctx.fillStyle = '#7a4a21';
  ellipse(0, bodyY, bodyRx, bodyRy, duck ? 0.06 : -0.08);
  ctx.fill();
  ctx.fillStyle = '#8f5a2b';
  ellipse(2, bodyY - 6, bodyRx * 0.78, bodyRy * 0.66, -0.08);
  ctx.fill();

  // Wing — flaps when airborne, folded while running.
  const flap = turkey.onGround ? 0.25 : Math.sin(turkey.flapPhase) * 0.7;
  ctx.fillStyle = '#6b3f1c';
  ellipse(-4, bodyY + 2, 22, 11, -0.5 - flap);
  ctx.fill();

  // Neck + head (tucked low when ducking).
  const headX = duck ? 30 : 26;
  const headY = duck ? bodyY - 8 : bodyY - 34;
  ctx.strokeStyle = '#7a4a21';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(bodyRx * 0.55, bodyY - 8);
  ctx.quadraticCurveTo(headX - 4, headY + 12, headX, headY);
  ctx.stroke();
  ctx.fillStyle = '#8f5a2b';
  ctx.beginPath(); ctx.arc(headX, headY, 12, 0, Math.PI * 2); ctx.fill();
  // Beak.
  ctx.fillStyle = '#e8a33d';
  ctx.beginPath();
  ctx.moveTo(headX + 9, headY - 3);
  ctx.lineTo(headX + 22, headY + 1);
  ctx.lineTo(headX + 9, headY + 5);
  ctx.closePath(); ctx.fill();
  // Wattle.
  ctx.fillStyle = '#c0392b';
  ellipse(headX + 6, headY + 10, 4.5, 8, 0.2);
  ctx.fill();
  // Eye — wide with panic.
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(headX + 3, headY - 3, 4.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1d1206';
  ctx.beginPath(); ctx.arc(headX + 4.4, headY - 3, 2.3, 0, Math.PI * 2); ctx.fill();

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Obstacles
// ---------------------------------------------------------------------------

function drawOven(o) {
  const y = GROUND_Y - o.h;
  ctx.fillStyle = '#3d3d46';
  rr(o.x, y, o.w, o.h, 6); ctx.fill();
  ctx.fillStyle = '#2c2c33';
  ctx.fillRect(o.x, y, o.w, 16);                       // stovetop
  ctx.fillStyle = '#17171c';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.arc(o.x + 14 + i * 22, y + 8, 6, 0, Math.PI * 2); ctx.fill();
  }
  // Glowing door window — it's preheating!
  const glow = 0.55 + Math.sin(time * 5 + o.bob) * 0.15;
  ctx.fillStyle = `rgba(255,120,30,${glow})`;
  rr(o.x + 10, y + 28, o.w - 20, 34, 4); ctx.fill();
  ctx.strokeStyle = '#55555f'; ctx.lineWidth = 3;
  rr(o.x + 10, y + 28, o.w - 20, 34, 4); ctx.stroke();
  ctx.fillStyle = '#c9c9d1';                            // handle
  ctx.fillRect(o.x + 8, y + 21, o.w - 16, 5);
}

function drawKnife(o) {
  const b = obstacleBox(o);
  const cy = b.y + b.h / 2;
  ctx.save();
  ctx.translate(o.x, cy);
  ctx.rotate(Math.sin(time * 3 + o.bob) * 0.08);
  // Blade.
  const blade = ctx.createLinearGradient(0, -9, 0, 9);
  blade.addColorStop(0, '#e8edf2');
  blade.addColorStop(0.5, '#b9c2cc');
  blade.addColorStop(1, '#8d97a3');
  ctx.fillStyle = blade;
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(o.w - 26, -8);
  ctx.quadraticCurveTo(o.w - 6, -2, o.w - 24, 7);
  ctx.lineTo(0, 7);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(4, -6, o.w - 34, 3);
  // Handle.
  ctx.fillStyle = '#5e3a17';
  rr(o.w - 24, -6, 24, 12, 4); ctx.fill();
  ctx.fillStyle = '#d9d9d9';
  ctx.beginPath(); ctx.arc(o.w - 17, 0, 2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(o.w - 8, 0, 2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawFarmer(o) {
  const x = o.x, feetY = GROUND_Y, top = feetY - o.h;
  const stride = Math.sin(time * 7 + o.bob) * 8;
  // Legs (overalls).
  ctx.strokeStyle = '#33506e';
  ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 24, top + 74); ctx.lineTo(x + 24 + stride, feetY - 2);
  ctx.moveTo(x + 38, top + 74); ctx.lineTo(x + 38 - stride, feetY - 2);
  ctx.stroke();
  // Boots.
  ctx.strokeStyle = '#2b1a0c'; ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x + 24 + stride, feetY - 2); ctx.lineTo(x + 30 + stride, feetY - 2);
  ctx.moveTo(x + 38 - stride, feetY - 2); ctx.lineTo(x + 44 - stride, feetY - 2);
  ctx.stroke();
  // Torso: shirt + overalls bib.
  ctx.fillStyle = '#b3402e';
  rr(x + 14, top + 34, 36, 44, 6); ctx.fill();
  ctx.fillStyle = '#33506e';
  ctx.fillRect(x + 20, top + 52, 24, 26);
  // Arm reaching forward with the net pole.
  ctx.strokeStyle = '#b3402e'; ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(x + 18, top + 42);
  ctx.lineTo(x - 14, top + 58);
  ctx.stroke();
  ctx.strokeStyle = '#6e4a22'; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x - 14, top + 58);
  ctx.lineTo(x - 30, top + 6);
  ctx.stroke();
  // Net hoop + mesh.
  ctx.strokeStyle = '#d9d9d9'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x - 34, top - 4, 17, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(230,230,230,0.55)'; ctx.lineWidth = 1;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(x - 34 + i * 7, top - 19);
    ctx.lineTo(x - 34 + i * 7, top + 11);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 49, top - 4 + i * 7);
    ctx.lineTo(x - 19, top - 4 + i * 7);
    ctx.stroke();
  }
  // Head + hat.
  ctx.fillStyle = '#e8b48a';
  ctx.beginPath(); ctx.arc(x + 32, top + 22, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e0a83e';
  ctx.fillRect(x + 12, top + 12, 40, 5);
  rr(x + 20, top - 2, 24, 15, 4); ctx.fill();
  // Determined eyes.
  ctx.fillStyle = '#1d1206';
  ctx.beginPath(); ctx.arc(x + 27, top + 22, 2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + 36, top + 22, 2, 0, Math.PI * 2); ctx.fill();
}

function drawFence(o) {
  const y = GROUND_Y - o.h;
  ctx.fillStyle = '#8a5a2b';
  for (let i = 0; i < 4; i++) {
    const px = o.x + 4 + i * 24;
    ctx.beginPath();
    ctx.moveTo(px, y + 8);
    ctx.lineTo(px + 5, y);
    ctx.lineTo(px + 10, y + 8);
    ctx.lineTo(px + 10, GROUND_Y);
    ctx.lineTo(px, GROUND_Y);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#a06a33';
  ctx.fillRect(o.x, y + 12, o.w, 7);
  ctx.fillRect(o.x, y + 28, o.w, 7);
}

function drawObstacles() {
  for (const o of obstacles) {
    if (o.kind === 'oven') drawOven(o);
    else if (o.kind === 'knife') drawKnife(o);
    else if (o.kind === 'farmer') drawFarmer(o);
    else drawFence(o);
  }
}

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

function drawCorn(p) {
  const bobY = Math.sin(time * 4 + p.x * 0.05) * 3;
  ctx.save();
  ctx.translate(p.x, p.y + bobY);
  ctx.rotate(0.5);
  ctx.fillStyle = '#ffd23e';
  ellipse(0, 0, 8, 13); ctx.fill();
  ctx.fillStyle = '#f0a81e';
  for (let r = -2; r <= 2; r++) {
    for (let c = -1; c <= 1; c++) {
      ctx.beginPath();
      ctx.arc(c * 4.5, r * 4.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#7fae3f';                       // husk
  ctx.beginPath();
  ctx.moveTo(-7, 10); ctx.quadraticCurveTo(0, 20, 7, 10);
  ctx.quadraticCurveTo(0, 13, -7, 10);
  ctx.fill();
  ctx.restore();
}

function drawFeather(p) {
  const bobY = Math.sin(time * 3 + p.x * 0.05) * 4;
  ctx.save();
  ctx.translate(p.x, p.y + bobY);
  ctx.rotate(-0.6 + Math.sin(time * 2 + p.x) * 0.12);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
  glow.addColorStop(0, 'rgba(255,215,90,0.55)');
  glow.addColorStop(1, 'rgba(255,215,90,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-28, -28, 56, 56);
  ctx.fillStyle = '#ffcf4d';
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.quadraticCurveTo(12, -6, 6, 10);
  ctx.quadraticCurveTo(2, 16, 0, 18);
  ctx.quadraticCurveTo(-2, 16, -6, 10);
  ctx.quadraticCurveTo(-12, -6, 0, -18);
  ctx.fill();
  ctx.strokeStyle = '#c9961e'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, 18); ctx.stroke();
  ctx.restore();
}

function drawPickups() {
  for (const p of pickups) {
    if (p.kind === 'corn') drawCorn(p);
    else drawFeather(p);
  }
}

function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// HUD and screens
// ---------------------------------------------------------------------------

function drawHeart(x, y, filled) {
  ctx.fillStyle = filled ? '#e8452c' : 'rgba(60,30,20,0.55)';
  ctx.beginPath();
  ctx.moveTo(x, y + 6);
  ctx.bezierCurveTo(x - 9, y - 4, x - 4, y - 12, x, y - 6);
  ctx.bezierCurveTo(x + 4, y - 12, x + 9, y - 4, x, y + 6);
  ctx.fill();
}

function drawHUD() {
  ctx.save();
  // Panel.
  ctx.fillStyle = 'rgba(43,20,6,0.62)';
  rr(14, 12, 330, 86, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,184,77,0.5)'; ctx.lineWidth = 1.5;
  rr(14, 12, 330, 86, 10); ctx.stroke();

  ctx.fillStyle = '#ffd9a0';
  ctx.font = 'bold 20px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE ${Math.floor(score)}`, 28, 40);
  ctx.font = '15px Georgia, serif';
  ctx.fillStyle = '#f5e6cf';
  ctx.fillText(`${Math.floor(distanceM)} m  ·  ${Math.round(speed / PX_PER_M * 3.6)} km/h`, 28, 62);

  // Progress bar to the goal.
  const frac = Math.min(1, distanceM / GOAL_M);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  rr(28, 72, 302, 12, 6); ctx.fill();
  ctx.fillStyle = '#ffb84d';
  if (frac > 0.01) { rr(28, 72, Math.max(12, 302 * frac), 12, 6); ctx.fill(); }
  ctx.fillStyle = '#2a1608';
  ctx.font = 'bold 10px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${GOAL_M} m TO FREEDOM`, 28 + 151, 82);

  // Hearts (top right).
  for (let i = 0; i < 5; i++) {
    if (i < Math.max(3, lives)) drawHeart(W - 30 - i * 26, 36, i < lives);
  }
  if (muted) {
    ctx.fillStyle = 'rgba(245,230,207,0.8)';
    ctx.font = '13px Georgia, serif';
    ctx.textAlign = 'right';
    ctx.fillText('MUTED (M)', W - 18, 66);
  }
  ctx.restore();
}

function centerText(text, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.fillText(text, W / 2, y);
}

function drawTitle() {
  ctx.save();
  ctx.fillStyle = 'rgba(43,20,6,0.45)';
  ctx.fillRect(0, 0, W, H);
  centerText('GOBBLE RUN', 150, 'bold 64px Georgia, serif', '#ffb84d');
  centerText('— Escape the Table —', 192, 'italic 26px Georgia, serif', '#ffd9a0');
  centerText('Thanksgiving is coming. You are the main course. RUN.', 232, '17px Georgia, serif', '#f5e6cf');

  // The hero, front and centre.
  const keepX = turkey.x, keepY = turkey.y;
  turkey.x = W / 2; turkey.y = 340;
  drawTurkey();
  turkey.x = keepX; turkey.y = keepY;

  const pulse = 0.75 + Math.sin(time * 3.2) * 0.25;
  ctx.globalAlpha = pulse;
  centerText('Press SPACE or click to run', 408, 'bold 22px Georgia, serif', '#ffffff');
  ctx.globalAlpha = 1;
  centerText('SPACE/W jump (×2) · S duck · hold click for a higher jump', 442, '15px Georgia, serif', '#e8d5b5');
  centerText('Dodge the oven, knife, fence and farmer — grab corn, reach 1,500 m!', 466, '15px Georgia, serif', '#e8d5b5');
  if (best > 0) centerText(`Best score: ${best}`, 502, '15px Georgia, serif', '#ffb84d');
  ctx.restore();
}

function drawEnd(escaped) {
  ctx.save();
  ctx.fillStyle = escaped ? 'rgba(30,50,10,0.55)' : 'rgba(50,10,6,0.6)';
  ctx.fillRect(0, 0, W, H);
  centerText(escaped ? 'ESCAPED!' : 'CAUGHT!', 170, 'bold 62px Georgia, serif', escaped ? '#b8e986' : '#ff8a70');
  centerText(escaped ? 'You outran Thanksgiving!' : 'The farmer got you!', 212, 'italic 24px Georgia, serif', '#ffd9a0');

  const keepX = turkey.x, keepY = turkey.y;
  turkey.x = W / 2; turkey.y = 330;
  drawTurkey();
  turkey.x = keepX; turkey.y = keepY;

  centerText(`Score: ${Math.floor(score)}   ·   Distance: ${Math.floor(distanceM)} m`, 392, 'bold 22px Georgia, serif', '#ffffff');
  centerText(`Best score: ${best}`, 424, '17px Georgia, serif', '#ffb84d');
  if (endTimer > 0.6) {
    const pulse = 0.75 + Math.sin(time * 3.2) * 0.25;
    ctx.globalAlpha = pulse;
    centerText('Press R, SPACE or click to run again', 470, 'bold 19px Georgia, serif', '#ffffff');
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawPaused() {
  ctx.save();
  ctx.fillStyle = 'rgba(20,10,4,0.55)';
  ctx.fillRect(0, 0, W, H);
  centerText('PAUSED', 250, 'bold 44px Georgia, serif', '#ffd9a0');
  centerText('Press P to keep running', 290, '17px Georgia, serif', '#f5e6cf');
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function render() {
  ctx.save();
  if (shake > 0) {
    ctx.translate(rand(-shake, shake) * 0.6, rand(-shake, shake) * 0.6);
  }
  drawBackground();
  drawPickups();
  drawObstacles();
  // Title/end screens draw their own centred turkey instead.
  if (state === 'play' || state === 'paused') drawTurkey();
  drawParticles();
  ctx.restore();

  if (state === 'play' || state === 'paused') drawHUD();
  if (state === 'title') drawTitle();
  if (state === 'caught') drawEnd(false);
  if (state === 'escaped') drawEnd(true);
  if (state === 'paused') drawPaused();

  if (flash > 0) {
    ctx.fillStyle = `rgba(220,40,20,${flash * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------------------
// Shot mode — deterministic scenes for screenshots
// ---------------------------------------------------------------------------

function setupShot(kind) {
  rng = mulberry32(seed);
  seedLeaves();
  if (kind === 'start') {
    state = 'title';
    time = 1.2;
    turkey.y = GROUND_Y;
    turkey.runPhase = 0.8;
  } else if (kind === 'play') {
    state = 'play';
    time = 3.4;
    worldX = 620 * PX_PER_M;
    distanceM = 620;
    scorePickups = 175;
    score = distanceM + scorePickups;
    lives = 3;
    speed = 320 + 620 * 0.22;
    turkey.y = GROUND_Y;
    turkey.runPhase = 1.1;
    obstacles = [
      { kind: 'oven', x: 520, w: 74, h: 78, bob: 1.2 },
      { kind: 'knife', x: 760, w: 86, h: 22, bob: 2.4 },
      { kind: 'fence', x: 250, w: 92, h: 46, bob: 0.4 },
    ];
    pickups = [
      { kind: 'corn', x: 380, y: GROUND_Y - 26, taken: false },
      { kind: 'corn', x: 414, y: GROUND_Y - 26, taken: false },
      { kind: 'corn', x: 448, y: GROUND_Y - 26, taken: false },
      { kind: 'feather', x: 660, y: GROUND_Y - 110, taken: false },
    ];
  } else if (kind === 'end') {
    state = 'escaped';
    time = 2.0;
    endTimer = 1.0;
    worldX = GOAL_M * PX_PER_M;
    distanceM = GOAL_M;
    scorePickups = 425;
    score = distanceM + scorePickups;
    best = Math.max(best, Math.floor(score));
    lives = 2;
    turkey.y = GROUND_Y;
    turkey.runPhase = 0.6;
    obstacles = [{ kind: 'farmer', x: 700, w: 62, h: 148, bob: 0.9 }];
  }
}

// ---------------------------------------------------------------------------
// Main loop — fixed timestep with an accumulator
// ---------------------------------------------------------------------------

let lastTs = 0;
let acc = 0;

function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  dt = Math.min(dt, 0.1);               // clamp big gaps (tab switches)
  acc += dt;
  while (acc >= STEP) {
    update(STEP);
    acc -= STEP;
  }
  render();
}

if (SHOT === 'start' || SHOT === 'play' || SHOT === 'end') {
  setupShot(SHOT);
  render();
  render();                              // paint twice so shot tools see a stable frame
  window.__shotReady = true;
} else {
  requestAnimationFrame(frame);
}
