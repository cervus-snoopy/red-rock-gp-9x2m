// Red Rock GP — a top-down desert circuit racer, plain canvas 2D, no libraries, no network.
// Whole circuit visible on one screen: the track is the star of every screenshot.
// 8 cars (you + 7 AI rivals), 3 laps, checkpoints, drift + boost, skid marks, dust,
// synthesized engine/skid audio, keyboard + mouse, deterministic ?shot= scenes.
//
// Controls: Up/W accelerate, Down/S brake/reverse, Left/Right or A/D steer,
// Space handbrake/drift (release for a boost), P pause, R restart, M mute.
// Mouse: click Start / Resume / Race again, and the pause button.

const W = 1280;
const H = 720;
const LAPS = 3;
const TRACK_HALF = 46; // half width of the asphalt, px
const CAR_LEN = 30;
const CAR_WID = 16;
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = Number(params.get('seed') || '7') | 0;

// ---- deterministic RNG (mulberry32) ---------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- track: closed Catmull-Rom loop through control points -----------------
const CONTROL = [
  [250, 590], [550, 610], [850, 600], [1060, 555], [1140, 430], [1080, 300],
  [930, 250], [830, 330], [700, 240], [520, 210], [350, 250], [230, 340], [170, 460],
];
const SAMPLES = 720; // samples around the loop
const track = []; // {x, y, ang, curve} per sample
(function buildTrack() {
  const pts = CONTROL;
  const n = pts.length;
  const raw = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let j = 0; j < SAMPLES / n; j += 1) {
      const t = j / (SAMPLES / n);
      const t2 = t * t;
      const t3 = t2 * t;
      raw.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  for (let i = 0; i < SAMPLES; i += 1) {
    const a = raw[i];
    const b = raw[(i + 1) % SAMPLES];
    const c = raw[(i + 2) % SAMPLES];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ang2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = ang2 - ang;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    track.push({ x: a[0], y: a[1], ang, curve: d });
  }
})();
const TRACK_LEN = (() => {
  let len = 0;
  for (let i = 0; i < SAMPLES; i += 1) {
    const a = track[i];
    const b = track[(i + 1) % SAMPLES];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
})();
const KM_PER_PX = 2.4 / (TRACK_LEN / 1000); // show the lap as a 2.4 km circuit
const trackDist = (() => {
  const d = [0];
  for (let i = 1; i <= SAMPLES; i += 1) {
    const a = track[i - 1];
    const b = track[i % SAMPLES];
    d.push(d[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return d;
})();

/** Nearest track sample to (x, y), searching a window around a hint index. */
function nearestSample(x, y, hint) {
  let best = hint;
  let bestD = Infinity;
  for (let k = -48; k <= 48; k += 1) {
    const i = (hint + k + SAMPLES) % SAMPLES;
    const dx = track[i].x - x;
    const dy = track[i].y - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD) };
}

// ---- drivers ----------------------------------------------------------------
const DRIVERS = [
  { name: 'YOU', color: '#ffd21f', dark: '#c79a00', skill: 1.0, player: true },
  { name: 'ROXY', color: '#ff3b30', dark: '#a11a14', skill: 0.985 },
  { name: 'DUSTY', color: '#ff7a1a', dark: '#a34d00', skill: 0.97 },
  { name: 'SAGE', color: '#2fd673', dark: '#0f7a37', skill: 0.955 },
  { name: 'NOVA', color: '#b45cff', dark: '#6d1fb0', skill: 0.94 },
  { name: 'REEF', color: '#19b5ff', dark: '#0a6ea8', skill: 0.925 },
  { name: 'PEARL', color: '#f2f2f2', dark: '#9a9a9a', skill: 0.91 },
  { name: 'ONYX', color: '#3a3f4a', dark: '#14161c', skill: 0.895 },
];

function makeCar(driver, gridSlot) {
  const back = 26 + Math.floor(gridSlot / 2) * 34 + (gridSlot % 2) * 5; // rows behind the line, second car in a row staggered 5 px back so no two cars tie on progress
  const side = gridSlot % 2 === 0 ? -22 : 22;
  const idx = (SAMPLES - back + SAMPLES) % SAMPLES;
  const s = track[idx];
  const nx = -Math.sin(s.ang);
  const ny = Math.cos(s.ang);
  return {
    driver, x: s.x + nx * side, y: s.y + ny * side, ang: s.ang,
    vx: 0, vy: 0, speed: 0, sample: idx, lap: 0, along: trackDist[idx],
    checks: [false, false, false], lapStart: 0, lapTimes: [], bestLap: null,
    finished: false, finishTime: null, progress: idx, totalProgress: idx,
    offTrack: false, drifting: false, boost: 0, charge: 0,
    steerVis: 0, wrongWay: 0, aiOffset: 0, aiTarget: 1,
  };
}

// ---- game state ---------------------------------------------------------------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
let cars = [];
let screen = 'title'; // title | countdown | race | paused | finished
let raceTime = 0;
let countdownT = 0;
let countdownShown = 3;
let message = '';
let messageT = 0;
let skidMarks = []; // {x1,y1,x2,y2,life}
let dust = []; // {x,y,vx,vy,life,size}
let rng = mulberry32(SEED);
let bestLapStored = null;
try { bestLapStored = Number(localStorage.getItem('redrockgp.bestlap') || '0') || null; } catch (e) { /* private mode */ }
let pausedFrom = 'race';
let hoverBtn = null;

function fmtTime(t) {
  if (t === null || t === undefined || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
function kmh(car) { return Math.round(Math.abs(car.speed) * 0.55); }

function resetRace(seed) {
  rng = mulberry32(seed);
  // Grid: rivals ahead, you at the back (slot 7) so the race is a climb.
  cars = DRIVERS.map((d, i) => makeCar(d, i === 0 ? 7 : i - 1));
  screen = 'title';
  raceTime = 0;
  countdownT = 0;
  countdownShown = 3;
  message = '';
  messageT = 0;
  skidMarks = [];
  dust = [];
  for (const c of cars) { c.lapStart = 0; }
}

function startRace() {
  cars = DRIVERS.map((d, i) => makeCar(d, i === 0 ? 7 : i - 1));
  for (const c of cars) {
    c.lap = 0; c.checks = [false, false, false]; c.lapTimes = [];
    c.bestLap = null; c.finished = false; c.finishTime = null;
    c.lapStart = 0; c.vx = 0; c.vy = 0; c.speed = 0; c.boost = 0; c.charge = 0;
  }
  raceTime = 0;
  countdownT = 3.2;
  countdownShown = 3;
  screen = 'countdown';
  message = '';
  beep(440, 0.12);
  announce('Race starting. 3, 2, 1, go!');
}
function announce(text) { statusEl.textContent = text; }
function showMessage(text, seconds) { message = text; messageT = seconds; }

// ---- input --------------------------------------------------------------------
const keys = {};
const buttons = []; // {x,y,w,h,id,label} rebuilt each frame for mouse hit-testing
addEventListener('keydown', (e) => {
  ensureAudio();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  if (e.key === 'Enter' && (screen === 'title' || screen === 'finished')) startRace();
  if ((e.key === 'p' || e.key === 'P' || e.key === 'Escape') && (screen === 'race' || screen === 'paused')) {
    screen = screen === 'race' ? 'paused' : 'race';
  }
  if ((e.key === 'r' || e.key === 'R') && screen !== 'title') startRace();
  if (e.key === 'm' || e.key === 'M') toggleMute();
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
function mousePos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener('mousemove', (e) => {
  const p = mousePos(e);
  hoverBtn = null;
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) hoverBtn = b.id;
  }
  canvas.style.cursor = hoverBtn ? 'pointer' : 'default';
});
canvas.addEventListener('click', (e) => {
  ensureAudio();
  const p = mousePos(e);
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (b.id === 'start' || b.id === 'again') startRace();
      else if (b.id === 'resume') screen = 'race';
      else if (b.id === 'pause') { pausedFrom = 'race'; screen = 'paused'; }
      else if (b.id === 'mute') toggleMute();
      return;
    }
  }
  if (screen === 'title' || screen === 'finished') startRace();
});

// ---- audio (synthesized, no assets) -------------------------------------------
let audioCtx = null;
let engineOsc1 = null;
let engineOsc2 = null;
let engineGain = null;
let skidGain = null;
let muted = false;
function ensureAudio() {
  if (audioCtx || SHOT) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc1 = audioCtx.createOscillator();
    engineOsc2 = audioCtx.createOscillator();
    engineOsc1.type = 'sawtooth';
    engineOsc2.type = 'square';
    const filt = audioCtx.createBiquadFilter();
    filt.type = 'lowpass'; filt.frequency.value = 900;
    engineGain = audioCtx.createGain(); engineGain.gain.value = 0;
    engineOsc1.connect(filt); engineOsc2.connect(filt);
    filt.connect(engineGain); engineGain.connect(audioCtx.destination);
    engineOsc1.start(); engineOsc2.start();
    // Skid: looped noise through a bandpass.
    const len = audioCtx.sampleRate;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    const noise = audioCtx.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.8;
    skidGain = audioCtx.createGain(); skidGain.gain.value = 0;
    noise.connect(bp); bp.connect(skidGain); skidGain.connect(audioCtx.destination);
    noise.start();
  } catch (e) { audioCtx = null; }
}
function toggleMute() {
  muted = !muted;
  if (engineGain) engineGain.gain.value = 0;
  if (skidGain) skidGain.gain.value = 0;
  showMessage(muted ? 'SOUND OFF (M)' : 'SOUND ON (M)', 1.2);
}
function beep(freq, dur) {
  if (!audioCtx || muted || SHOT) return;
  try {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.18, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* audio unavailable */ }
}
function updateAudio(player, dt) {
  if (!audioCtx || muted || SHOT) return;
  const ratio = Math.min(1, Math.abs(player.speed) / 430);
  const f = 55 + ratio * 170 + (player.boost > 0 ? 40 : 0);
  const t = audioCtx.currentTime;
  engineOsc1.frequency.setTargetAtTime(f, t, 0.05);
  engineOsc2.frequency.setTargetAtTime(f * 1.5 + 3, t, 0.05);
  const target = screen === 'race' ? 0.05 + ratio * 0.05 : 0;
  engineGain.gain.setTargetAtTime(target, t, 0.1);
  skidGain.gain.setTargetAtTime(player.drifting && screen === 'race' ? 0.06 : 0, t, 0.05);
}

// ---- driving --------------------------------------------------------------------
function playerInput() {
  return {
    up: keys['arrowup'] || keys['w'],
    down: keys['arrowdown'] || keys['s'],
    left: keys['arrowleft'] || keys['a'],
    right: keys['arrowright'] || keys['d'],
    drift: !!keys[' '],
  };
}

/** Autopilot: steer toward a point ahead on the centreline, brake for corners. */
function autopilot(car, dt) {
  const look = 26 + Math.abs(car.speed) * 0.16;
  const ahead = track[(car.sample + Math.round(look / 4.7)) % SAMPLES];
  // Average curvature over the next stretch: tight bend ahead means brake.
  let curveSum = 0;
  const span = 90;
  for (let i = 0; i < span; i += 6) {
    curveSum += Math.abs(track[(car.sample + i) % SAMPLES].curve);
  }
  const bend = curveSum / (span / 6);
  const targetSpeed = Math.max(150, 430 * car.driver.skill - bend * 2600);
  const tx = ahead.x - Math.sin(ahead.ang) * car.aiOffset;
  const ty = ahead.y + Math.cos(ahead.ang) * car.aiOffset;
  const dx = tx - car.x;
  const dy = ty - car.y;
  const want = Math.atan2(dy, dx);
  let diff = want - car.ang;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  // Nudge the lateral offset away from a rival directly ahead.
  let brake = false;
  for (const other of cars) {
    if (other === car) continue;
    const ox = other.x - car.x;
    const oy = other.y - car.y;
    const along = ox * Math.cos(car.ang) + oy * Math.sin(car.ang);
    const side = -ox * Math.sin(car.ang) + oy * Math.cos(car.ang);
    if (along > 0 && along < 46 && Math.abs(side) < 26) {
      car.aiOffset = Math.abs(car.aiOffset) < 4 ? (side >= 0 ? -26 : 26) : car.aiOffset;
      if (Math.abs(side) < 18) brake = true;
    }
  }
  if (Math.abs(car.aiOffset) > 2 && rng() < 0.01) car.aiOffset *= 0.9;
  return {
    up: car.speed < targetSpeed && !brake,
    down: car.speed > targetSpeed + 40 || brake,
    left: diff < -0.04,
    right: diff > 0.04,
    drift: false,
  };
}

function stepCar(car, input, dt) {
  const maxSpeed = car.offTrack ? 190 : 430;
  const accel = car.offTrack ? 130 : 300;
  const boosting = car.boost > 0;
  if (car.boost > 0) car.boost -= dt;
  if (input.up) car.speed += accel * dt * (boosting ? 1.35 : 1);
  if (input.down) car.speed -= (car.speed > 12 ? 460 : 170) * dt;
  // Drag + rolling resistance; stronger off-throttle so the car coasts to a stop.
  car.speed *= (1 - (input.up ? 0.12 : 0.55) * dt);
  if (car.offTrack) car.speed *= (1 - 0.9 * dt);
  if (car.speed > maxSpeed * (boosting ? 1.18 : 1)) car.speed = maxSpeed * (boosting ? 1.18 : 1);
  if (car.speed < -90) car.speed = -90;
  if (Math.abs(car.speed) < 4 && !input.up && !input.down) car.speed = 0;

  // Steering scales with speed; handbrake cuts grip and builds a boost charge.
  const steerInput = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  const spd = Math.abs(car.speed);
  const steerRate = 2.5 * Math.min(1, spd / 130) * (car.speed < 0 ? -1 : 1);
  car.ang += steerInput * steerRate * dt;
  car.drifting = !!input.drift && spd > 150 && steerInput !== 0;
  if (car.drifting) {
    car.charge = Math.min(1.2, car.charge + dt);
    car.speed *= (1 - 0.25 * dt);
  } else if (car.charge > 0.25 && !input.drift) {
    car.boost = car.charge; // release the handbrake: spend the charge as boost
    car.charge = 0;
  } else if (!input.drift) {
    car.charge = Math.max(0, car.charge - dt * 2);
  }
  car.steerVis = steerInput;

  // Velocity: forward along heading + a lateral slide that grip bleeds away.
  const fx = Math.cos(car.ang);
  const fy = Math.sin(car.ang);
  let vx = car.vx + fx * (car.speed - (car.vx * fx + car.vy * fy));
  let vy = car.vy + fy * (car.speed - (car.vx * fx + car.vy * fy));
  // Re-split: forward component follows speed, lateral decays by grip.
  const fwd = vx * fx + vy * fy;
  let latX = vx - fx * fwd;
  let latY = vy - fy * fwd;
  const grip = car.drifting ? 1.6 : 7.5;
  const decay = Math.exp(-grip * dt);
  latX *= decay; latY *= decay;
  vx = fx * car.speed + latX;
  vy = fy * car.speed + latY;
  car.vx = vx; car.vy = vy;
  const px = car.x;
  const py = car.y;
  car.x += vx * dt;
  car.y += vy * dt;

  // Track position, sand, soft wall.
  const near = nearestSample(car.x, car.y, car.sample);
  car.sample = near.index;
  const s0 = track[near.index];
  car.along = trackDist[near.index] + (car.x - s0.x) * Math.cos(s0.ang) + (car.y - s0.y) * Math.sin(s0.ang);
  car.offTrack = near.dist > TRACK_HALF + 6;
  if (near.dist > TRACK_HALF + 30) {
    const s = track[near.index];
    const nx = (car.x - s.x) / near.dist;
    const ny = (car.y - s.y) / near.dist;
    const push = near.dist - (TRACK_HALF + 30);
    car.x -= nx * push;
    car.y -= ny * push;
    const out = car.vx * nx + car.vy * ny;
    if (out > 0) { car.vx -= nx * out * 1.4; car.vy -= ny * out * 1.4; }
    car.speed *= 0.94;
  }

  // Skid marks + dust while drifting or sliding on sand.
  const sliding = Math.hypot(latX, latY);
  if ((car.drifting || sliding > 90) && spd > 120) {
    const bx = car.x - fx * 12;
    const by = car.y - fy * 12;
    const rx = -fy;
    const ry = fx;
    skidMarks.push({ x1: bx + rx * 6, y1: by + ry * 6, x2: px - fx * 12 + rx * 6, y2: py - fy * 12 + ry * 6, life: 1 });
    skidMarks.push({ x1: bx - rx * 6, y1: by - ry * 6, x2: px - fx * 12 - rx * 6, y2: py - fy * 12 - ry * 6, life: 1 });
    if (skidMarks.length > 900) skidMarks.splice(0, skidMarks.length - 900);
  }
  if (car.offTrack && spd > 60 && rng() < 0.5) {
    dust.push({ x: car.x - fx * 14, y: car.y - fy * 14, vx: (rng() - 0.5) * 40, vy: (rng() - 0.5) * 40 - 12, life: 1, size: 5 + rng() * 7 });
  } else if (car.drifting && rng() < 0.4) {
    dust.push({ x: car.x - fx * 14, y: car.y - fy * 14, vx: (rng() - 0.5) * 30, vy: (rng() - 0.5) * 30, life: 0.8, size: 4 + rng() * 5 });
  }
  if (car.boost > 0 && rng() < 0.6) {
    dust.push({ x: car.x - fx * 16, y: car.y - fy * 16, vx: -fx * 60, vy: -fy * 60, life: 0.5, size: 3 + rng() * 3 });
  }
}

function collideCars() {
  for (let i = 0; i < cars.length; i += 1) {
    for (let j = i + 1; j < cars.length; j += 1) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 30;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          a.vx += nx * rel * 0.5; a.vy += ny * rel * 0.5;
          b.vx -= nx * rel * 0.5; b.vy -= ny * rel * 0.5;
        }
      }
    }
  }
}

// ---- laps, positions, race flow -------------------------------------------------
const CHECKPOINTS = [Math.floor(SAMPLES * 0.25), Math.floor(SAMPLES * 0.5), Math.floor(SAMPLES * 0.75)];
function updateLap(car, prevSample) {
  const idx = car.sample;
  // Crossed a checkpoint (forward over its index, wrap-aware).
  for (let c = 0; c < 3; c += 1) {
    const cp = CHECKPOINTS[c];
    const crossed = (prevSample < cp && idx >= cp) || (prevSample > SAMPLES - 40 && idx < 40 && cp < 40);
    if (crossed) car.checks[c] = true;
  }
  // Crossed the start/finish line forward: wrapped from high index to low.
  if (prevSample > SAMPLES * 0.85 && idx < SAMPLES * 0.15) {
    if (car.checks[0] && car.checks[1] && car.checks[2]) {
      car.lap += 1;
      const lapTime = raceTime - car.lapStart;
      car.lapTimes.push(lapTime);
      if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
      car.lapStart = raceTime;
      car.checks = [false, false, false];
      if (car.driver.player) {
        if (car.lap < LAPS) {
          showMessage(car.lap === LAPS - 1 ? 'FINAL LAP!' : `LAP ${car.lap + 1}/${LAPS}`, 2);
          beep(880, 0.15);
          announce(`Lap ${car.lap + 1} of ${LAPS}. Lap time ${fmtTime(lapTime)}.`);
        } else {
          car.finished = true;
          car.finishTime = raceTime;
          finishRace();
        }
      } else if (car.lap >= LAPS && !car.finished) {
        car.finished = true;
        car.finishTime = raceTime;
      }
    } else {
      // Cut the course (or spun across the line): no lap, checkpoints reset.
      car.checks = [false, false, false];
      if (car.driver.player) showMessage('MISSED A CHECKPOINT — LAP NOT COUNTED', 2);
    }
  }
  // Wrong-way watch for the player: progress falling for a full second.
  if (car.driver.player) {
    const prog = car.lap * TRACK_LEN + car.along;
    if (prog < car.totalProgress - 30) car.wrongWay += STEP;
    else car.wrongWay = Math.max(0, car.wrongWay - STEP * 2);
    car.totalProgress = Math.max(car.totalProgress, prog);
    if (car.wrongWay > 1) showMessage('WRONG WAY!', 1);
  } else {
    car.totalProgress = car.lap * TRACK_LEN + car.along;
  }
  car.progress = idx;
}

function positions() {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return (a.finishTime || 0) - (b.finishTime || 0);
    if (a.finished) return -1;
    if (b.finished) return 1;
    return (b.lap * TRACK_LEN + b.along) - (a.lap * TRACK_LEN + a.along);
  });
}
function playerPosition() {
  const order = positions();
  return order.findIndex((c) => c.driver.player) + 1;
}

function finishRace() {
  screen = 'finished';
  const player = cars.find((c) => c.driver.player);
  if (player.bestLap !== null) {
    if (bestLapStored === null || player.bestLap < bestLapStored) {
      bestLapStored = player.bestLap;
      try { localStorage.setItem('redrockgp.bestlap', String(bestLapStored)); } catch (e) { /* ignore */ }
    }
  }
  beep(660, 0.12); setTimeout(() => beep(880, 0.12), 130); setTimeout(() => beep(1320, 0.3), 260);
  const pos = playerPosition();
  announce(`Finished! Position ${pos} of ${cars.length}. Total time ${fmtTime(player.finishTime)}.`);
}

function stepRace(dt) {
  raceTime += dt;
  if (messageT > 0) messageT -= dt;
  for (const car of cars) {
    const prev = car.sample;
    const input = car.driver.player ? playerInput() : autopilot(car, dt);
    stepCar(car, input, dt);
    updateLap(car, prev);
  }
  collideCars();
  for (const m of skidMarks) m.life -= dt * 0.12;
  skidMarks = skidMarks.filter((m) => m.life > 0);
  for (const p of dust) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt * 1.4; }
  dust = dust.filter((p) => p.life > 0);
  const player = cars.find((c) => c.driver.player);
  updateAudio(player, dt);
}

// ---- rendering ------------------------------------------------------------------
// The desert + track are pre-rendered once to offscreen canvases: the frame then
// only draws cars, skid marks, dust and HUD, so it stays at 60 fps.
function renderBackdrop() {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const r = mulberry32(1234);
  // Sand.
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#dca964');
  grad.addColorStop(0.55, '#cf9450');
  grad.addColorStop(1, '#bd8143');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // Sand patches + speckles.
  for (let i = 0; i < 260; i += 1) {
    g.fillStyle = r() < 0.5 ? 'rgba(120,72,30,0.10)' : 'rgba(255,220,160,0.10)';
    g.beginPath();
    g.ellipse(r() * W, r() * H, 20 + r() * 70, 10 + r() * 30, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 2200; i += 1) {
    g.fillStyle = r() < 0.5 ? 'rgba(90,55,20,0.16)' : 'rgba(255,230,180,0.14)';
    g.fillRect(r() * W, r() * H, 2, 2);
  }
  // Distant mesas along the top edge.
  g.fillStyle = 'rgba(146,74,44,0.55)';
  g.beginPath();
  g.moveTo(0, 74);
  g.lineTo(120, 40); g.lineTo(210, 58); g.lineTo(300, 30); g.lineTo(430, 62);
  g.lineTo(560, 36); g.lineTo(690, 60); g.lineTo(820, 34); g.lineTo(950, 58);
  g.lineTo(1080, 38); g.lineTo(1180, 60); g.lineTo(1280, 44); g.lineTo(1280, 0); g.lineTo(0, 0);
  g.closePath(); g.fill();
  g.fillStyle = 'rgba(120,58,34,0.5)';
  g.beginPath();
  g.moveTo(0, 74); g.lineTo(1280, 44); g.lineTo(1280, 74); g.lineTo(0, 92);
  g.closePath(); g.fill();
  return cv;
}

function renderTrackLayer() {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  // Asphalt ribbon: stroke the centreline thick, then a darker inner stroke.
  const path = new Path2D();
  path.moveTo(track[0].x, track[0].y);
  for (let i = 1; i <= SAMPLES; i += 1) path.lineTo(track[i % SAMPLES].x, track[i % SAMPLES].y);
  path.closePath();
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.strokeStyle = '#3d3a38'; g.lineWidth = TRACK_HALF * 2 + 10; g.stroke(path);
  g.strokeStyle = '#4a4642'; g.lineWidth = TRACK_HALF * 2; g.stroke(path);
  // Centre dashes.
  g.strokeStyle = 'rgba(240,230,210,0.55)';
  g.lineWidth = 3;
  g.setLineDash([26, 34]);
  g.stroke(path);
  g.setLineDash([]);
  // Red/white kerbs on both edges.
  for (const side of [-1, 1]) {
    for (let i = 0; i < SAMPLES; i += 14) {
      const a = track[i];
      const b = track[(i + 14) % SAMPLES];
      const nx = -Math.sin(a.ang) * side;
      const ny = Math.cos(a.ang) * side;
      g.strokeStyle = (Math.floor(i / 14) % 2 === 0) ? '#e8e4da' : '#c62f28';
      g.lineWidth = 7;
      g.beginPath();
      g.moveTo(a.x + nx * (TRACK_HALF + 2), a.y + ny * (TRACK_HALF + 2));
      g.lineTo(b.x - Math.sin(b.ang) * side * (TRACK_HALF + 2), b.y + Math.cos(b.ang) * side * (TRACK_HALF + 2));
      g.stroke();
    }
  }
  // Start/finish: chequered band across the track at sample 0.
  const s0 = track[0];
  const nx = -Math.sin(s0.ang);
  const ny = Math.cos(s0.ang);
  const fx = Math.cos(s0.ang);
  const fy = Math.sin(s0.ang);
  const cell = 11.5;
  for (let row = -1; row <= 1; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const cx = s0.x + fx * (row * 12 - 6) + nx * (-TRACK_HALF + col * cell);
      const cy = s0.y + fy * (row * 12 - 6) + ny * (-TRACK_HALF + col * cell);
      g.fillStyle = (row + col) % 2 === 0 ? '#111' : '#f5f2ea';
      g.save();
      g.translate(cx, cy);
      g.rotate(s0.ang);
      g.fillRect(-6, -cell / 2, 12, cell);
      g.restore();
    }
  }
  // Desert props kept off the asphalt: rocks, cacti, dry bushes.
  const r = mulberry32(99);
  const isOnTrack = (x, y) => {
    const near = nearestSample(x, y, Math.floor((x / W) * SAMPLES));
    return near.dist < TRACK_HALF + 34;
  };
  for (let i = 0; i < 130; i += 1) {
    const x = 30 + r() * (W - 60);
    const y = 100 + r() * (H - 130);
    if (isOnTrack(x, y)) continue;
    const kind = r();
    if (kind < 0.45) {
      g.fillStyle = 'rgba(96,66,44,0.9)';
      g.beginPath(); g.ellipse(x, y, 7 + r() * 12, 5 + r() * 8, r() * 3, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,220,170,0.25)';
      g.beginPath(); g.ellipse(x - 3, y - 3, 5 + r() * 6, 3 + r() * 4, r() * 3, 0, Math.PI * 2); g.fill();
    } else if (kind < 0.75) {
      g.strokeStyle = '#3f7a34'; g.lineWidth = 5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y + 14); g.lineTo(x, y - 12); g.stroke();
      g.beginPath(); g.moveTo(x, y + 2); g.lineTo(x - 9, y - 2); g.lineTo(x - 9, y - 10); g.stroke();
      g.beginPath(); g.moveTo(x, y + 6); g.lineTo(x + 9, y + 2); g.lineTo(x + 9, y - 8); g.stroke();
    } else {
      g.strokeStyle = 'rgba(122,90,40,0.85)'; g.lineWidth = 2;
      for (let k = 0; k < 5; k += 1) {
        g.beginPath(); g.moveTo(x, y);
        g.lineTo(x + (r() - 0.5) * 26, y + (r() - 0.5) * 18); g.stroke();
      }
    }
  }
  return cv;
}

let backdrop = null;
let trackLayer = null;

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawCar(g, car) {
  const d = car.driver;
  g.save();
  g.translate(car.x, car.y);
  // Shadow.
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.beginPath(); g.ellipse(2, 4, CAR_LEN / 2 + 2, CAR_WID / 2 + 2, car.ang, 0, Math.PI * 2); g.fill();
  g.rotate(car.ang);
  // Body.
  g.fillStyle = d.dark;
  roundRect(g, -CAR_LEN / 2 - 1, -CAR_WID / 2 - 1, CAR_LEN + 2, CAR_WID + 2, 6);
  g.fill();
  g.fillStyle = d.color;
  roundRect(g, -CAR_LEN / 2, -CAR_WID / 2, CAR_LEN, CAR_WID, 6);
  g.fill();
  // Racing stripe + windshield + rear window.
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillRect(-2, -CAR_WID / 2 + 1, 4, CAR_WID - 2);
  g.fillStyle = '#18242e';
  roundRect(g, 4, -CAR_WID / 2 + 2, 7, CAR_WID - 4, 2); g.fill();
  roundRect(g, -12, -CAR_WID / 2 + 2, 5, CAR_WID - 4, 2); g.fill();
  // Headlights + boost flame.
  g.fillStyle = '#fff8c0';
  g.fillRect(CAR_LEN / 2 - 2, -CAR_WID / 2 + 2, 2, 3);
  g.fillRect(CAR_LEN / 2 - 2, CAR_WID / 2 - 5, 2, 3);
  if (car.boost > 0) {
    g.fillStyle = '#ff9a1f';
    g.beginPath();
    g.moveTo(-CAR_LEN / 2 - 2, -4); g.lineTo(-CAR_LEN / 2 - 12 - Math.random() * 8, 0); g.lineTo(-CAR_LEN / 2 - 2, 4);
    g.closePath(); g.fill();
  }
  // Number + player marker.
  if (d.player) {
    g.fillStyle = '#111';
    g.beginPath(); g.arc(0, 0, 6.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffd21f';
    g.font = 'bold 9px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('1', 0, 0.5);
    g.fillStyle = '#ffd21f';
    g.beginPath();
    g.moveTo(0, -CAR_WID / 2 - 12); g.lineTo(-5, -CAR_WID / 2 - 20); g.lineTo(5, -CAR_WID / 2 - 20);
    g.closePath(); g.fill();
  }
  g.restore();
}

function panel(g, x, y, w, h) {
  g.fillStyle = 'rgba(16,12,8,0.72)';
  roundRect(g, x, y, w, h, 10); g.fill();
  g.strokeStyle = 'rgba(255,210,31,0.35)';
  g.lineWidth = 1.5;
  roundRect(g, x, y, w, h, 10); g.stroke();
}

function drawHUD(g) {
  const player = cars.find((c) => c.driver.player);
  const pos = playerPosition();
  const order = positions();
  buttons.length = 0;
  // Top-left: lap + times.
  panel(g, 14, 12, 250, 92);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#ffd21f';
  g.font = 'bold 30px system-ui, sans-serif';
  const lapShown = player.finished ? LAPS : Math.min(player.lap + 1, LAPS);
  g.fillText(`LAP ${player.finished ? LAPS : lapShown}/${LAPS}`, 30, 46);
  g.fillStyle = '#fff';
  g.font = 'bold 17px system-ui, sans-serif';
  g.fillText(`TIME  ${fmtTime(raceTime)}`, 30, 72);
  g.fillStyle = '#ffb37a';
  g.font = '15px system-ui, sans-serif';
  g.fillText(`BEST  ${fmtTime(player.bestLap ?? bestLapStored)}`, 30, 94);
  // Top-centre: position.
  panel(g, W / 2 - 105, 12, 210, 92);
  g.textAlign = 'center';
  g.fillStyle = pos === 1 ? '#ffd21f' : '#fff';
  g.font = 'bold 40px system-ui, sans-serif';
  g.fillText(`P${pos}`, W / 2, 56);
  g.fillStyle = '#ffd21f';
  g.font = 'bold 15px system-ui, sans-serif';
  const stateWord = screen === 'title' ? 'READY' : screen === 'paused' ? 'PAUSED' : player.lap >= LAPS ? 'FINISHED' : 'RACING';
  g.fillText(`OF ${cars.length}  •  ${stateWord}`, W / 2, 84);
  // Top-right: speed + boost + buttons.
  panel(g, W - 264, 12, 250, 92);
  g.textAlign = 'right';
  g.fillStyle = '#fff';
  g.font = 'bold 40px system-ui, sans-serif';
  g.fillText(`${kmh(player)}`, W - 96, 56);
  g.fillStyle = '#ffd21f';
  g.font = 'bold 15px system-ui, sans-serif';
  g.fillText('km/h', W - 30, 54);
  // Boost bar.
  const boostFrac = player.boost > 0 ? 1 : player.charge / 1.2;
  g.fillStyle = 'rgba(255,255,255,0.25)';
  roundRect(g, W - 248, 74, 150, 12, 6); g.fill();
  g.fillStyle = player.boost > 0 ? '#ff9a1f' : '#ffd21f';
  if (boostFrac > 0) { roundRect(g, W - 248, 74, 150 * boostFrac, 12, 6); g.fill(); }
  g.fillStyle = '#fff';
  g.font = 'bold 12px system-ui, sans-serif';
  g.textAlign = 'left';
  g.fillText(player.boost > 0 ? 'BOOST!' : 'DRIFT', W - 88, 85);
  // Pause + mute buttons.
  const pauseBtn = { x: W - 264, y: 112, w: 46, h: 30, id: 'pause', label: 'II' };
  const muteBtn = { x: W - 210, y: 112, w: 46, h: 30, id: 'mute', label: muted ? 'SOUND OFF' : 'SOUND ON' };
  if (screen === 'race') buttons.push(pauseBtn);
  buttons.push(muteBtn);
  for (const b of [pauseBtn, muteBtn]) {
    if (b.id === 'pause' && screen !== 'race') continue;
    g.fillStyle = hoverBtn === b.id ? 'rgba(255,210,31,0.9)' : 'rgba(16,12,8,0.72)';
    roundRect(g, b.x, b.y, b.w, b.h, 8); g.fill();
    g.fillStyle = hoverBtn === b.id ? '#111' : '#ffd21f';
    g.font = 'bold 13px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(b.id === 'pause' ? '❚❚' : muted ? '♪✕' : '♪', b.x + b.w / 2, b.y + b.h / 2 + 1);
    g.textBaseline = 'alphabetic';
  }
  // Bottom: race progress strip — every car's lap progress as a dot on one bar.
  panel(g, 14, H - 44, W - 28, 30);
  const bx = 34;
  const bw = W - 28 - 68;
  g.fillStyle = 'rgba(255,255,255,0.25)';
  roundRect(g, bx, H - 31, bw, 5, 2.5); g.fill();
  g.fillStyle = '#fff';
  g.font = 'bold 11px system-ui, sans-serif';
  g.textAlign = 'left';
  g.fillText('RACE', 20, H - 22);
  for (const c of order) {
    const frac = Math.min(1, (c.lap * TRACK_LEN + c.along) / (LAPS * TRACK_LEN));
    const x = bx + frac * bw;
    g.fillStyle = c.driver.color;
    g.beginPath(); g.arc(x, H - 28.5, c.driver.player ? 7 : 5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#111'; g.lineWidth = 1.5; g.stroke();
  }
  // Centre message (countdown handled separately).
  if (message && messageT > 0 && screen === 'race') {
    g.textAlign = 'center';
    g.font = 'bold 34px system-ui, sans-serif';
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillText(message, W / 2 + 2, 182);
    g.fillStyle = '#ffd21f';
    g.fillText(message, W / 2, 180);
  }
}

function drawCountdown(g) {
  const n = Math.ceil(countdownT);
  const label = countdownT <= 0.4 ? 'GO!' : String(n);
  g.textAlign = 'center';
  g.font = 'bold 120px system-ui, sans-serif';
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.fillText(label, W / 2 + 4, H / 2 + 44);
  g.fillStyle = countdownT <= 0.4 ? '#2fd673' : '#ffd21f';
  g.fillText(label, W / 2, H / 2 + 40);
  g.font = 'bold 22px system-ui, sans-serif';
  g.fillStyle = '#fff';
  g.fillText('GET READY — UP TO ACCELERATE', W / 2, H / 2 + 90);
}

function drawTitle(g) {
  buttons.length = 0;
  g.fillStyle = 'rgba(20,10,6,0.45)';
  g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  g.fillStyle = '#ffd21f';
  g.font = 'bold 92px system-ui, sans-serif';
  g.fillText('RED ROCK GP', W / 2, 218);
  g.fillStyle = '#fff';
  g.font = 'bold 26px system-ui, sans-serif';
  g.fillText('DESERT CIRCUIT  •  3 LAPS  •  8 CARS  •  2.4 KM', W / 2, 262);
  g.fillStyle = '#ffd9a0';
  g.font = '19px system-ui, sans-serif';
  g.fillText('Out-drive 7 rivals around the canyon loop. Drift the hairpins,', W / 2, 306);
  g.fillText('hold the racing line, and take the chequered flag first.', W / 2, 332);
  if (bestLapStored) {
    g.fillStyle = '#ffd21f';
    g.font = 'bold 18px system-ui, sans-serif';
    g.fillText(`YOUR BEST LAP: ${fmtTime(bestLapStored)}`, W / 2, 368);
  }
  // Start button.
  const bw = 300;
  const bh = 64;
  const bx = W / 2 - bw / 2;
  const by = 400;
  buttons.push({ x: bx, y: by, w: bw, h: bh, id: 'start', label: 'START RACE' });
  g.fillStyle = hoverBtn === 'start' ? '#ffe14d' : '#ffd21f';
  roundRect(g, bx, by, bw, bh, 12); g.fill();
  g.fillStyle = '#1a1208';
  g.font = 'bold 30px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('▶  START RACE', W / 2, by + bh / 2 + 1);
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff';
  g.font = '17px system-ui, sans-serif';
  g.fillText('↑ / W accelerate   •   ↓ / S brake   •   ← → / A D steer   •   SPACE drift for boost', W / 2, 512);
  g.fillText('P pause   •   R restart   •   M mute   •   Mouse: click the buttons', W / 2, 540);
}

function drawPaused(g) {
  g.fillStyle = 'rgba(20,10,6,0.55)';
  g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  g.fillStyle = '#ffd21f';
  g.font = 'bold 64px system-ui, sans-serif';
  g.fillText('PAUSED', W / 2, 300);
  buttons.length = 0;
  const bw = 260;
  const bh = 58;
  buttons.push({ x: W / 2 - bw / 2, y: 350, w: bw, h: bh, id: 'resume', label: 'RESUME' });
  g.fillStyle = hoverBtn === 'resume' ? '#ffe14d' : '#ffd21f';
  roundRect(g, W / 2 - bw / 2, 350, bw, bh, 12); g.fill();
  g.fillStyle = '#1a1208';
  g.font = 'bold 26px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('RESUME', W / 2, 350 + bh / 2 + 1);
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff';
  g.font = '17px system-ui, sans-serif';
  g.fillText('P / Esc to resume   •   R to restart the race', W / 2, 460);
}

function drawResults(g) {
  buttons.length = 0;
  g.fillStyle = 'rgba(20,10,6,0.55)';
  g.fillRect(0, 0, W, H);
  const player = cars.find((c) => c.driver.player);
  const pos = playerPosition();
  const order = positions();
  g.textAlign = 'center';
  g.fillStyle = '#ffd21f';
  g.font = 'bold 58px system-ui, sans-serif';
  g.fillText(pos === 1 ? '🏆  YOU WIN THE RED ROCK GP!' : `FINISH — P${pos} OF ${cars.length}`, W / 2, 108);
  g.fillStyle = '#fff';
  g.font = 'bold 20px system-ui, sans-serif';
  g.fillText(`YOUR TIME  ${fmtTime(player.finishTime)}    •    BEST LAP  ${fmtTime(player.bestLap)}`, W / 2, 146);
  // Standings table.
  const tx = W / 2 - 330;
  const ty = 178;
  const rowH = 40;
  panel(g, tx - 16, ty - 8, 692, rowH * 8 + 34);
  g.font = 'bold 17px system-ui, sans-serif';
  for (let i = 0; i < order.length; i += 1) {
    const c = order[i];
    const y = ty + 24 + i * rowH;
    if (c.driver.player) {
      g.fillStyle = 'rgba(255,210,31,0.22)';
      roundRect(g, tx - 8, y - 22, 676, 34, 8); g.fill();
    }
    g.textAlign = 'left';
    g.fillStyle = i === 0 ? '#ffd21f' : '#fff';
    g.fillText(`P${i + 1}`, tx, y);
    g.fillStyle = c.driver.color;
    g.beginPath(); g.arc(tx + 62, y - 6, 9, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#111'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = '#fff';
    g.fillText(c.driver.name, tx + 84, y);
    g.textAlign = 'right';
    g.fillStyle = '#ffd9a0';
    g.fillText(c.finished ? fmtTime(c.finishTime) : `LAP ${Math.min(c.lap + 1, LAPS)}/${LAPS}`, tx + 660, y);
  }
  g.textAlign = 'center';
  g.fillStyle = '#fff';
  g.font = '17px system-ui, sans-serif';
  g.fillText('Press R or click below to race again', W / 2, ty + rowH * 8 + 58);
  const bw = 300;
  const bh = 58;
  buttons.push({ x: W / 2 - bw / 2, y: ty + rowH * 8 + 74, w: bw, h: bh, id: 'again', label: 'RACE AGAIN' });
  g.fillStyle = hoverBtn === 'again' ? '#ffe14d' : '#ffd21f';
  roundRect(g, W / 2 - bw / 2, ty + rowH * 8 + 74, bw, bh, 12); g.fill();
  g.fillStyle = '#1a1208';
  g.font = 'bold 26px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('↻  RACE AGAIN', W / 2, ty + rowH * 8 + 74 + bh / 2 + 1);
  g.textBaseline = 'alphabetic';
}

function drawSpeedLines(g, player) {
  if (Math.abs(player.speed) < 300 || screen !== 'race') return;
  const f = (Math.abs(player.speed) - 300) / 130;
  g.strokeStyle = `rgba(255,255,255,${0.25 * f})`;
  g.lineWidth = 2;
  const r = mulberry32((Math.floor(raceTime * 30) % 997) + 5);
  for (let i = 0; i < 10; i += 1) {
    const a = r() * Math.PI * 2;
    const d0 = 330 + r() * 120;
    const d1 = d0 + 40 + r() * 60;
    g.beginPath();
    g.moveTo(W / 2 + Math.cos(a) * d0, H / 2 + Math.sin(a) * d0 * 0.7);
    g.lineTo(W / 2 + Math.cos(a) * d1, H / 2 + Math.sin(a) * d1 * 0.7);
    g.stroke();
  }
}

function render() {
  ctx.drawImage(backdrop, 0, 0);
  ctx.drawImage(trackLayer, 0, 0);
  // Skid marks.
  for (const m of skidMarks) {
    ctx.strokeStyle = `rgba(20,16,12,${0.5 * m.life})`;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(m.x1, m.y1); ctx.lineTo(m.x2, m.y2); ctx.stroke();
  }
  // Dust.
  for (const p of dust) {
    ctx.fillStyle = `rgba(214,178,128,${0.5 * p.life})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.6 - p.life * 0.6), 0, Math.PI * 2); ctx.fill();
  }
  // Cars, back to front by race order so the leader draws last.
  const order = [...cars].sort((a, b) => (a.lap * TRACK_LEN + a.along) - (b.lap * TRACK_LEN + b.along));
  for (const c of order) drawCar(ctx, c);
  const player = cars.find((c) => c.driver.player);
  drawSpeedLines(ctx, player);
  if (screen === 'title') { drawHUD(ctx); drawTitle(ctx); return; }
  if (screen === 'finished') { drawResults(ctx); return; }
  drawHUD(ctx);
  if (screen === 'countdown') drawCountdown(ctx);
  else if (screen === 'paused') drawPaused(ctx);
}

// ---- main loop ------------------------------------------------------------------
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
let last = 0;
let acc = 0;
function frame(t) {
  requestAnimationFrame(frame);
  if (!last) last = t;
  let dt = (t - last) / 1000;
  last = t;
  if (dt > 0.25) dt = 0.25;
  if (screen === 'countdown') {
    const prev = countdownT;
    countdownT -= dt;
    const n = Math.ceil(countdownT);
    if (n !== countdownShown && n >= 1) { countdownShown = n; beep(440, 0.12); }
    if (prev > 0.4 && countdownT <= 0.4) beep(880, 0.3);
    if (countdownT <= 0) { screen = 'race'; showMessage('GO!', 0.8); }
    // Cars sit on the grid, engines warm: let them creep with no throttle.
  } else if (screen === 'race') {
    acc += dt;
    while (acc >= STEP) { stepRace(STEP); acc -= STEP; }
  }
  render();
}

// ---- deterministic screenshot scenes -------------------------------------------
// ?shot=cover  — title screen over the cars lined up on the grid.
// ?shot=race   — mid-race, lap 2, pack battling through the S-curves.
// ?shot=drift  — player drifting the hairpin, skid marks and dust everywhere.
// ?shot=finish — results screen after a full race.
// Each scene plays the real rules forward from a fresh world with a fixed seed and
// a simple autopilot for every car, so the frame is what a real game looks like.
function stageShot(name) {
  resetRace(SEED);
  const player = cars.find((c) => c.driver.player);
  if (name === 'cover') {
    screen = 'title';
    return;
  }
  // Drive every car with the autopilot for a fixed number of steps.
  // driftMode: the player also holds the handbrake through hard corners,
  // so the scene shows a real drift with skid marks instead of a crash.
  const drive = (steps, driftMode) => {
    screen = 'race';
    raceTime = 0;
    for (let i = 0; i < steps; i += 1) {
      raceTime += STEP;
      for (const car of cars) {
        const prev = car.sample;
        let input = autopilot(car, STEP);
        if (driftMode && car.driver.player) {
          const hardTurn = input.left || input.right;
          input = { ...input, drift: hardTurn && car.speed > 150 };
        }
        stepCar(car, input, STEP);
        updateLap(car, prev);
      }
      collideCars();
      for (const m of skidMarks) m.life -= STEP * 0.12;
      skidMarks = skidMarks.filter((m) => m.life > 0);
      for (const p of dust) { p.x += p.vx * STEP; p.y += p.vy * STEP; p.life -= STEP * 1.4; }
      dust = dust.filter((p) => p.life > 0);
    }
  };
  if (name === 'race') {
    drive(1500); // ~25 s: lap 3, pack spread through the S-curves
    showMessage(`LAP ${Math.min(player.lap + 1, LAPS)}/3`, 99);
    messageT = 99;
  } else if (name === 'drift') {
    drive(640, true); // ~10.5 s of racing with drifts through the corners
    // Keep stepping until the player is mid-drift, so the frame catches it.
    let extra = 0;
    while (!player.drifting && extra < 300) {
      raceTime += STEP;
      for (const car of cars) {
        const prev = car.sample;
        let input = autopilot(car, STEP);
        if (car.driver.player) {
          const hardTurn = input.left || input.right;
          input = { ...input, drift: hardTurn && car.speed > 150 };
        }
        stepCar(car, input, STEP);
        updateLap(car, prev);
      }
      collideCars();
      extra += 1;
    }
    showMessage('DRIFT!', 99);
    messageT = 99;
  } else if (name === 'finish') {
    screen = 'race';
    raceTime = 0;
    let guard = 0;
    while (player.lap < LAPS && guard < 60 * 240) {
      raceTime += STEP;
      for (const car of cars) {
        const prev = car.sample;
        stepCar(car, autopilot(car, STEP), STEP);
        updateLap(car, prev);
      }
      collideCars();
      guard += 1;
    }
    if (screen !== 'finished') {
      player.lap = LAPS;
      player.finished = true;
      player.finishTime = raceTime;
      player.bestLap = player.lapTimes[0] || raceTime / 3;
      finishRace();
    }
    screen = 'finished';
  } else {
    screen = 'title';
  }
}

// ---- boot ------------------------------------------------------------------------
function fit() {
  resize();
}
addEventListener('resize', fit);
resetRace(SEED);
backdrop = renderBackdrop();
trackLayer = renderTrackLayer();
fit();
window.__game = {
  track,
  get screen() { return screen; },
  get cars() { return cars; },
  get raceTime() { return raceTime; },
  get player() { return cars.find((c) => c.driver.player); },
  startRace,
  positions,
  playerPosition,
};
if (SHOT) {
  stageShot(SHOT);
  render();
  window.__shotReady = true;
} else {
  requestAnimationFrame(frame);
}
