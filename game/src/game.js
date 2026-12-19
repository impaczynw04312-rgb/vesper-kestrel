// Vesper Kestrel — The Stormpost Run. An original flight game: chase view over
// the Vesper Isles, thread the mail rings, land the satchel. Canvas 2D with a
// projected terrain mesh; everything procedural, zero network requests.
import { clamp, lerp, DEG, angDiff, rr, panel, text, textShadow, wrap, mix, shade, fmt, compassName, mulberry32, hashStr, hash2 } from './util.js';
import { STRIPS, TOWNS, LIGHTHOUSE, WINDMILLS, WEATHERS, LEGS, DIFFICULTIES, LIVERIES, ACHIEVEMENTS, terrainHeight, terrainColor, runwayEnds, buildScatter, makeRings, WORLD } from './world.js';
import { AudioEngine } from './audio.js';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = W; canvas.height = H;
function fitCanvas() {
  const s = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = `${Math.floor(W * s)}px`;
  canvas.style.height = `${Math.floor(H * s)}px`;
}
window.addEventListener('resize', fitCanvas); fitCanvas();
const statusEl = document.getElementById('status');
const announce = (s) => { if (statusEl) statusEl.textContent = s; };

const audio = new AudioEngine();
const scatter = buildScatter();

// ---------- save ----------
const SAVE_KEY = 'vesper-kestrel-save-v1';
let save = { unlocked: 1, stars: {}, best: {}, achievements: [], ringsTotal: 0, deliveries: 0,
  difficulty: 1, livery: 0, muted: false, mouseSteer: true, dailyDone: '' };
try { const raw = localStorage.getItem(SAVE_KEY); if (raw) save = { ...save, ...JSON.parse(raw) }; } catch (e) { /* fresh */ }
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode */ } }
audio.setMuted(save.muted);
const totalStars = () => Object.values(save.stars).reduce((a, b) => a + b, 0);

// ---------- game state ----------
const G = {
  screen: 'title', // title | map | flight | pause | help | results | achievements
  prevScreen: 'title',
  time: 0, buttons: [], hover: null, mouse: { x: W / 2, y: H / 2, down: false },
  keys: {}, toasts: [], floaters: [], particles: [], banners: [],
  legIndex: 0, mode: 'campaign', // campaign | daily | free
  weatherKey: 'dusk', weather: WEATHERS.dusk,
  flight: null, result: null, shot: null, shotFreeze: false,
  titleCam: { x: -5050, y: -3450, alt: 400, hdg: 52 },
  lightning: 0, thunderAt: 0,
};
const diff = () => DIFFICULTIES[save.difficulty];
const livery = () => LIVERIES[clamp(save.livery, 0, LIVERIES.length - 1)];

function toast(msg, color = '#fde68a') {
  G.toasts.push({ msg, color, t: 0 });
  if (G.toasts.length > 4) G.toasts.shift();
}
function unlock(id) {
  if (save.achievements.includes(id)) return;
  save.achievements.push(id); persist();
  const a = ACHIEVEMENTS.find((x) => x[0] === id);
  if (a) { toast(`★ Achievement — ${a[1]}`, '#fde68a'); audio.unlock(); }
}
function banner(big, small, color = '#ffffff') {
  G.banners.push({ big, small, color, t: 0 });
}
function floater(x, y, s, color) { G.floaters.push({ x, y, s, color, t: 0 }); }

// ---------- flight setup ----------
function newFlight(opts) {
  const from = STRIPS[opts.from], to = STRIPS[opts.to];
  const d = diff();
  const rings = opts.rings;
  const ends = runwayEnds(from);
  const start = opts.airStart
    ? { x: from.x - Math.sin(from.hdg * DEG) * 1600, y: from.y - Math.cos(from.hdg * DEG) * 1600, alt: from.elev + 420, speed: 68, throttle: 0.72, airborne: true }
    : { x: ends.a.x + ends.f.x * 90, y: ends.a.y + ends.f.y * 90, alt: from.elev + 3, speed: 0, throttle: 0, airborne: false };
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  G.flight = {
    mode: opts.mode, legIndex: opts.legIndex ?? -1, from: opts.from, to: opts.to,
    weatherKey: opts.weather, par: opts.par || 300,
    x: start.x, y: start.y, alt: start.alt, hdg: from.hdg, pitch: 0, roll: 0,
    speed: start.speed, throttle: start.throttle, vspeed: 0, airborne: start.airborne,
    fuel: clamp(dist / 95, 55, 130) * d.fuelMul, fuelMax: clamp(dist / 95, 55, 130) * d.fuelMul,
    damage: 0, flaps: false, brakes: false, camera: 'chase',
    rings, ringIdx: 0, ringsHit: 0, ringsMissed: 0, combo: 0, bestCombo: 0, ringScore: 0,
    score: 0, elapsed: 0, windDir: (hashStr(opts.weather + opts.from) % 360), windBase: WEATHERS[opts.weather].wind * d.windMul,
    gustPhase: Math.random() * 100, stallWarned: 0, lowFuelWarned: false, maxAlt: start.alt, maxSpeed: start.speed,
    objective: start.airborne ? 'ring' : 'takeoff', landed: false, crashed: false, endTimer: -1,
    touchdown: null, propAngle: 0, shake: 0, prevRingDist: 1e9, finalCalled: false,
  };
  G.weatherKey = opts.weather; G.weather = WEATHERS[opts.weather];
  G.screen = 'flight';
  announce(`Flight started: ${from.name} to ${to.name}. ${start.airborne ? 'Thread the gold rings.' : 'Throttle up with Shift, rotate with the Up arrow.'}`);
}
function startLeg(i, airStart = false) {
  const leg = LEGS[i];
  newFlight({ mode: 'campaign', legIndex: i, from: leg.from, to: leg.to, weather: leg.weather,
    par: leg.par, airStart, rings: makeRings(STRIPS[leg.from], STRIPS[leg.to], leg.rings, 5000 + i * 131) });
  banner(leg.name, `${STRIPS[leg.from].name} → ${STRIPS[leg.to].name} · ${WEATHERS[leg.weather].name} · ${leg.rings} rings`, '#fde68a');
}
function startDaily() {
  const today = new Date().toISOString().slice(0, 10);
  const rng = mulberry32(hashStr('vesper-daily-' + today));
  const from = Math.floor(rng() * 6);
  let to = Math.floor(rng() * 6); if (to === from) to = (to + 1) % 6;
  const wk = ['noon', 'dusk', 'storm', 'aurora', 'dawn'][Math.floor(rng() * 5)];
  const count = 6 + Math.floor(rng() * 4);
  newFlight({ mode: 'daily', from, to, weather: wk, par: 300, airStart: false,
    rings: makeRings(STRIPS[from], STRIPS[to], count, hashStr(today)) });
  banner('The Daily Run', `${today} · ${STRIPS[from].name} → ${STRIPS[to].name} · ${WEATHERS[wk].name}`, '#a5f3fc');
}
function startFree() {
  const rng = mulberry32((Math.random() * 1e9) | 0);
  const from = Math.floor(rng() * 6);
  let to = Math.floor(rng() * 6); if (to === from) to = (to + 2) % 6;
  const wk = ['noon', 'dusk', 'dawn', 'aurora'][Math.floor(rng() * 4)];
  newFlight({ mode: 'free', from, to, weather: wk, par: 9999, airStart: true,
    rings: makeRings(STRIPS[from], STRIPS[to], 8, (Math.random() * 1e9) | 0) });
  banner('Free Flight', `${STRIPS[from].name} → ${STRIPS[to].name} · rings optional, landing graded`, '#bbf7d0');
}

// ---------- physics ----------
function windAt(f, t) {
  const gust = Math.sin(t * 0.55 + f.gustPhase) * 0.6 + Math.sin(t * 1.7 + f.gustPhase * 2) * 0.4;
  const w = G.weather;
  return { dir: f.windDir + Math.sin(t * 0.11 + f.gustPhase) * 24,
    speed: Math.max(0, f.windBase + gust * w.gust * diff().windMul) };
}
function stepFlight(dt) {
  const f = G.flight;
  if (!f || f.landed || f.crashed) return;
  const k = G.keys, d = diff();
  f.elapsed += dt;
  // throttle: Shift/Ctrl, R/F, wheel handled in input, digits set %
  if (k.ShiftLeft || k.ShiftRight || k.KeyR) f.throttle = clamp(f.throttle + dt * 0.55, 0, 1);
  if (k.ControlLeft || k.ControlRight || k.KeyV) f.throttle = clamp(f.throttle - dt * 0.55, 0, 1);
  f.brakes = !!(k.KeyB || k.Space);
  // steering input
  let rollIn = 0, pitchIn = 0;
  if (k.ArrowLeft || k.KeyA) rollIn -= 1;
  if (k.ArrowRight || k.KeyD) rollIn += 1;
  if (k.ArrowUp || k.KeyW) pitchIn += 1;   // nose up (casual convention, documented)
  if (k.ArrowDown || k.KeyS) pitchIn -= 1;
  if (save.mouseSteer && G.mouse.active) {
    const mx = (G.mouse.x - W / 2) / (W / 2), my = (G.mouse.y - H / 2) / (H / 2);
    if (Math.abs(mx) > 0.14) rollIn += clamp(mx * 1.5, -1, 1);
    if (Math.abs(my) > 0.16) pitchIn += clamp(-my * 1.3, -1, 1);
  }
  rollIn = clamp(rollIn, -1, 1); pitchIn = clamp(pitchIn, -1, 1);
  const authority = clamp(f.speed / 55, 0.25, 1.15);
  f.roll = lerp(f.roll, rollIn * 0.95, 1 - Math.exp(-dt * 3.2));
  if (f.airborne) {
    f.pitch = clamp(f.pitch + pitchIn * dt * 0.55 * authority, -0.62, 0.55);
    if (!pitchIn) f.pitch = lerp(f.pitch, 0, 1 - Math.exp(-dt * 0.38));
  } else {
    f.pitch = f.speed > 40 ? clamp(f.pitch + pitchIn * dt * 0.5, 0, 0.4) : 0;
  }
  const wind = windAt(f, G.time);
  f.windNow = wind;
  if (f.airborne) {
    f.hdg = (f.hdg + Math.tan(f.roll) * 26 * dt * clamp(60 / Math.max(30, f.speed), 0.6, 1.4) + 360) % 360;
    // speed: thrust vs drag vs gravity component
    const thrust = f.fuel > 0 ? f.throttle * 26 : 0;
    const drag = 0.0038 * f.speed * f.speed * (f.flaps ? 1.3 : 1) + (Math.abs(f.roll) * 1.6);
    f.speed = clamp(f.speed + (thrust - drag - Math.sin(f.pitch) * 22) * dt, 0, 135);
    const stallSpeed = f.flaps ? 30 : 37;
    const lift = clamp((f.speed - stallSpeed + 6) / 24, -0.6, 1);
    let vs = Math.sin(f.pitch) * f.speed * 0.82 + (lift - 0.85) * 14;
    if (f.speed < stallSpeed) {
      vs -= (stallSpeed - f.speed) * 0.55;
      f.pitch = lerp(f.pitch, -0.28, dt * 1.4);
      if (G.time - f.stallWarned > 1.6) { f.stallWarned = G.time; audio.warning(); }
      f.stalling = true;
    } else f.stalling = false;
    // storm turbulence
    if (G.weather.rain) vs += Math.sin(G.time * 3.1 + f.gustPhase) * 2.6 * d.windMul;
    f.vspeed = lerp(f.vspeed, vs, 1 - Math.exp(-dt * 2.4));
    f.alt += f.vspeed * dt;
    const fx = Math.sin(f.hdg * DEG), fy = Math.cos(f.hdg * DEG);
    const wx = Math.sin(wind.dir * DEG) * wind.speed, wy = Math.cos(wind.dir * DEG) * wind.speed;
    f.x += (fx * f.speed + wx * 0.55) * dt;
    f.y += (fy * f.speed + wy * 0.55) * dt;
    f.x = clamp(f.x, WORLD.minX - 800, WORLD.maxX + 800);
    f.y = clamp(f.y, WORLD.minY - 800, WORLD.maxY + 800);
    if (f.fuel > 0) f.fuel = Math.max(0, f.fuel - dt * (0.10 + f.throttle * 0.30));
    if (f.fuel < f.fuelMax * 0.18 && !f.lowFuelWarned) { f.lowFuelWarned = true; toast('⚠ Low fuel — plan your landing', '#fca5a5'); audio.warning(); }
    f.maxAlt = Math.max(f.maxAlt, f.alt);
    f.maxSpeed = Math.max(f.maxSpeed, f.speed);
    if (f.maxAlt > 1200) unlock('high-flyer');
    if (f.speed > 95) unlock('speedster');
    checkRings(dt);
    checkGroundContact();
  } else {
    // ground roll
    const thrust = f.fuel > 0 ? f.throttle * 21 : 0;
    const drag = 0.0022 * f.speed * f.speed + (f.brakes ? 9 : 0.7);
    f.speed = clamp(f.speed + (thrust - drag) * dt, 0, 90);
    const fx = Math.sin(f.hdg * DEG), fy = Math.cos(f.hdg * DEG);
    f.x += fx * f.speed * dt; f.y += fy * f.speed * dt;
    const ground = Math.max(terrainHeight(f.x, f.y), 0) + 3;
    f.alt = ground; f.vspeed = 0; f.stalling = false;
    if (f.fuel > 0) f.fuel = Math.max(0, f.fuel - dt * (0.04 + f.throttle * 0.22));
    if (f.speed > 42 && f.pitch > 0.06) {
      f.airborne = true; f.vspeed = 4.2; f.alt += 2.5; f.liftoffGrace = 1.4;
      if (f.objective === 'takeoff') { f.objective = 'ring'; banner('Airborne!', 'Thread the gold rings — follow the arrow', '#bbf7d0'); }
    } else if (f.speed > 64) { f.airborne = true; f.vspeed = 3; f.alt += 2.5; f.liftoffGrace = 1.4; f.objective = 'ring'; }
  }
  f.propAngle += dt * (4 + f.throttle * 46) * (f.fuel > 0 ? 1 : 0.25);
  f.shake = Math.max(0, f.shake - dt * 2.2);
  audio.flight(f.throttle, f.speed, true);
  // exhaust puffs
  if (f.throttle > 0.25 && Math.random() < dt * 22) {
    G.particles.push({ x: W / 2 + (Math.random() - 0.5) * 30, y: H * 0.66, vx: (Math.random() - 0.5) * 26, vy: 46 + Math.random() * 30, t: 0, life: 0.7, r: 4 + Math.random() * 6, color: 'rgba(226,232,240,', kind: 'puff' });
  }
  // objective transitions
  if (f.objective === 'ring' && f.ringIdx >= f.rings.length) {
    f.objective = 'land';
    banner('Satchel run complete', `Land at ${STRIPS[f.to].name} — follow the approach lights`, '#fde68a');
    audio.ring(6);
  }
  if (f.objective === 'land' && !f.finalCalled) {
    const s = STRIPS[f.to];
    if (Math.hypot(f.x - s.x, f.y - s.y) < 2600) { f.finalCalled = true; toast(`${s.name} in sight — gear down, flaps when slow (F)`, '#a5f3fc'); }
  }
}

function checkRings() {
  const f = G.flight;
  if (f.ringIdx >= f.rings.length) return;
  const r = f.rings[f.ringIdx];
  const dist = Math.hypot(f.x - r.x, f.y - r.y, (f.alt - r.alt) * 0.9);
  const R = diff().ringR;
  if (dist < R) {
    const acc = clamp(1 - dist / R, 0, 1);
    r.done = true; f.ringsHit++; f.combo++; f.bestCombo = Math.max(f.bestCombo, f.combo);
    const pts = Math.round((500 + acc * 500 + Math.min(f.combo - 1, 6) * 60) * diff().scoreMul);
    f.ringScore += pts; f.score += pts;
    save.ringsTotal++; persist();
    if (save.ringsTotal >= 10) unlock('ring-runner');
    if (save.ringsTotal >= 50) unlock('ring-ace');
    if (dist < 12) unlock('bullseye');
    if (f.combo >= 5) unlock('combo-5');
    floater(W / 2, H * 0.34, `+${fmt(pts)}  ${acc > 0.8 ? 'BULLSEYE!' : acc > 0.5 ? 'Clean through!' : 'Through!'}${f.combo > 1 ? `  ×${f.combo} chain` : ''}`, '#fde68a');
    burst(W / 2, H * 0.42, '#facc15', 26);
    audio.ring(f.combo);
    f.ringIdx++; f.prevRingDist = 1e9;
    return;
  }
  // missed: flew well past the ring plane
  const toRing = Math.atan2(r.x - f.x, r.y - f.y) / DEG;
  if (f.prevRingDist < 420 && dist > f.prevRingDist + 260 && Math.abs(angDiff(f.hdg, toRing)) > 105) {
    r.missed = true; f.ringsMissed++; f.combo = 0;
    floater(W / 2, H * 0.34, 'Ring missed — the post must go on', '#fca5a5');
    audio.miss();
    f.ringIdx++; f.prevRingDist = 1e9;
    return;
  }
  f.prevRingDist = Math.min(f.prevRingDist, dist);
}

function checkGroundContact() {
  const f = G.flight;
  if (f.liftoffGrace > 0) { f.liftoffGrace -= 1 / 60; return; }
  const ground = Math.max(terrainHeight(f.x, f.y), 0);
  if (f.alt > ground + 3.2 || f.vspeed > 1.2) return;
  // touchdown / impact
  const sink = -f.vspeed;
  const dest = STRIPS[f.to];
  const ends = runwayEnds(dest);
  const relX = f.x - dest.x, relY = f.y - dest.y;
  const along = relX * ends.f.x + relY * ends.f.y;
  const across = relX * ends.r.x + relY * ends.r.y;
  const onRunway = Math.abs(along) < dest.len / 2 && Math.abs(across) < 42;
  const alignErr = Math.min(Math.abs(angDiff(f.hdg, dest.hdg)), Math.abs(angDiff(f.hdg, dest.hdg + 180)));
  const water = terrainHeight(f.x, f.y) < 0;
  f.touchdown = { sink, speed: f.speed, onRunway, across, along, alignErr, water,
    atDest: Math.hypot(relX, relY) < 900, fuelOut: f.fuel <= 0 };
  f.alt = ground + 3;
  if (water || sink > 13 || (f.speed > 88 && sink > 7) || Math.abs(f.roll) > 0.85) {
    crash(water ? 'Ditched in the sea' : 'Hard impact');
    return;
  }
  // survivable touchdown
  f.airborne = false;
  const dmg = clamp((sink - 3.2) * 7, 0, 60) * diff().dmgMul + (onRunway ? 0 : 12);
  f.damage = clamp(f.damage + dmg, 0, 100);
  f.shake = clamp(sink / 9, 0.25, 1);
  audio.thud(clamp(sink / 12, 0.15, 1));
  burst(W / 2, H * 0.72, onRunway ? '#e2e8f0' : '#a3a380', 30);
  if (f.damage >= 100) { crash('Airframe written off'); return; }
  if (onRunway && f.touchdown.atDest && f.objective !== 'takeoff') {
    finishLanding(true);
  } else if (f.objective === 'takeoff') {
    // bounced back onto the departure runway: keep rolling
    f.objective = 'takeoff';
    toast('Bounced — keep her rolling, rotate gently', '#fde68a');
  } else {
    finishLanding(false);
  }
}
function crash(reason) {
  const f = G.flight;
  f.crashed = true; f.shake = 1.4;
  audio.crash(); audio.flight(0, 0, false);
  burst(W / 2, H * 0.6, '#fb923c', 60); burst(W / 2, H * 0.6, '#475569', 40);
  finishRun(false, reason);
}
function landingScore(td) {
  if (!td) return 0;
  let s = 2000;
  s -= clamp((td.sink - 0.8) * 190, 0, 1150);
  s -= clamp(Math.abs(td.across) * 9, 0, 380);
  s -= clamp(td.alignErr * 16, 0, 420);
  s -= clamp((td.speed - 52) * 9, 0, 380);
  if (!td.onRunway) s = Math.min(s, 420);
  return Math.max(0, Math.round(s * diff().scoreMul));
}
function finishLanding(atDest) {
  const f = G.flight;
  f.landed = true;
  audio.flight(0, 0, false);
  const ls = landingScore(f.touchdown);
  f.landingScore = ls; f.score += ls;
  if (f.touchdown.sink < 1.2 && atDest) unlock('butter');
  if (ls >= 1800) unlock('greased');
  if (f.touchdown.fuelOut && atDest) unlock('glider');
  finishRun(atDest, atDest ? 'Delivered' : (f.touchdown.onRunway ? 'Landed at the wrong strip' : 'Forced landing'));
}
function finishRun(delivered, reason) {
  const f = G.flight;
  const timeBonus = delivered ? Math.max(0, Math.round((f.par - f.elapsed) * 6)) : 0;
  const fuelBonus = delivered ? Math.round(f.fuel * 4) : 0;
  const dmgPenalty = Math.round(f.damage * 9);
  const total = Math.max(0, f.score + timeBonus + fuelBonus - dmgPenalty);
  let stars = 0;
  if (delivered && f.mode === 'campaign') {
    stars = 1 + (f.ringsHit >= Math.ceil(f.rings.length * 0.75) ? 1 : 0) + ((f.landingScore || 0) >= 1300 && f.damage < 25 ? 1 : 0);
  }
  const grade = !delivered ? (f.crashed ? '—' : 'D') : total >= 8500 ? 'S' : total >= 6800 ? 'A' : total >= 5000 ? 'B' : total >= 3400 ? 'C' : 'D';
  G.result = { delivered, reason, total, grade, stars, timeBonus, fuelBonus, dmgPenalty,
    ringScore: f.ringScore, landingScore: f.landingScore || 0, ringsHit: f.ringsHit,
    ringsTotal: f.rings.length, bestCombo: f.bestCombo, elapsed: f.elapsed, damage: f.damage,
    touchdown: f.touchdown, mode: f.mode, legIndex: f.legIndex, from: f.from, to: f.to, newUnlock: false };
  if (delivered) {
    save.deliveries++;
    unlock('first-post');
    if (f.mode === 'campaign') {
      const i = f.legIndex;
      save.stars[i] = Math.max(save.stars[i] || 0, stars);
      save.best[i] = Math.max(save.best[i] || 0, total);
      if (i + 1 < LEGS.length && save.unlocked < i + 2) { save.unlocked = i + 2; G.result.newUnlock = true; }
      if (LEGS[f.legIndex].weather === 'aurora') unlock('night-owl');
      if (LEGS[f.legIndex].weather === 'storm') unlock('storm-rider');
      if (Object.keys(save.stars).length >= 6) unlock('circuit');
      if (stars >= 3) unlock('three-stars');
      if (totalStars() >= 12) unlock('star-collector');
    }
    if (f.mode === 'daily') { save.dailyDone = new Date().toISOString().slice(0, 10); unlock('daily'); }
    if (f.mode === 'free') unlock('freebird');
    if (save.difficulty === 2) unlock('ace-pilot');
    persist();
    audio.fanfare(true);
  } else {
    audio.fanfare(false);
  }
  f.endTimer = 1.15; // brief pause on the scene, then results
}
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 190;
    G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, t: 0, life: 0.6 + Math.random() * 0.6, r: 2 + Math.random() * 4, color, kind: 'spark' });
  }
}

// ---------- projection ----------
let CAM = null;
function makeCam(x, y, alt, hdg, pitch) {
  const fx = Math.sin(hdg * DEG), fy = Math.cos(hdg * DEG);
  CAM = { x: x - fx * 58, y: y - fy * 58, alt: alt + 17, fx, fy, rx: fy, ry: -fx,
    pitch: pitch * 0.55 - 0.075, focal: 640 };
  return CAM;
}
function project(wx, wy, walt) {
  const dx = wx - CAM.x, dy = wy - CAM.y;
  const fwd = dx * CAM.fx + dy * CAM.fy;
  if (fwd < 6) return null;
  const right = dx * CAM.rx + dy * CAM.ry;
  const up = (walt - CAM.alt) - Math.tan(CAM.pitch) * fwd;
  return { x: W / 2 + (right / fwd) * CAM.focal, y: H * 0.46 - (up / fwd) * CAM.focal,
    fwd, scale: CAM.focal / fwd };
}
const fogMix = (color, dist) => mix(color, G.weather.fog, clamp(1 - Math.exp(-dist / 6800), 0, 0.88));
const hdgText = (h) => String(((Math.round(h) % 360) + 360) % 360).padStart(3, '0');

// ---------- sky ----------
function drawSky(camHdg) {
  const w = G.weather;
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  g.addColorStop(0, w.skyTop); g.addColorStop(0.55, w.skyMid); g.addColorStop(1, w.horizon);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const dark = w.dark;
  // stars
  if (dark > 0.15) {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 150; i++) {
      const sx = hash2(i, 7) * W, sy = hash2(i, 13) * H * 0.5;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(G.time * 0.8 + i));
      ctx.globalAlpha = dark * tw * (1 - sy / (H * 0.55));
      ctx.fillRect(sx, sy, hash2(i, 3) > 0.85 ? 2.4 : 1.4, hash2(i, 3) > 0.85 ? 2.4 : 1.4);
    }
    ctx.globalAlpha = 1;
  }
  // aurora ribbons
  if (G.weatherKey === 'aurora') {
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let x = -40; x <= W + 40; x += 32) {
        const y = 60 + band * 44 + Math.sin(x / 210 + G.time * 0.24 + band * 1.7) * 34 + Math.sin(x / 67 - G.time * 0.4) * 9;
        if (x === -40) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let x = W + 40; x >= -40; x -= 32) {
        const y = 150 + band * 44 + Math.sin(x / 210 + G.time * 0.24 + band * 1.7) * 34;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      const ag = ctx.createLinearGradient(0, 30, 0, 260);
      const cols = [['rgba(52,255,170,0)', 'rgba(52,255,170,.5)', 'rgba(120,90,255,0)'],
        ['rgba(64,224,255,0)', 'rgba(64,224,255,.4)', 'rgba(64,255,170,0)'],
        ['rgba(190,110,255,0)', 'rgba(190,110,255,.32)', 'rgba(52,255,170,0)']][band];
      ag.addColorStop(0, cols[0]); ag.addColorStop(0.5, cols[1]); ag.addColorStop(1, cols[2]);
      ctx.fillStyle = ag; ctx.fill();
    }
  }
  // sun / moon, placed by heading so it tracks as you turn
  const sunHdg = G.weatherKey === 'aurora' ? 40 : G.weatherKey === 'dusk' ? 262 : G.weatherKey === 'dawn' ? 96 : 168;
  const rel = angDiff(camHdg, sunHdg);
  if (Math.abs(rel) < 78) {
    const sx = W / 2 + Math.tan(rel * DEG) * CAM.focal;
    const sy = H * (G.weatherKey === 'noon' ? 0.13 : G.weatherKey === 'aurora' ? 0.16 : 0.40);
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, G.weatherKey === 'aurora' ? 90 : 240);
    glow.addColorStop(0, G.weatherKey === 'aurora' ? 'rgba(220,232,255,.55)' : 'rgba(255,214,140,.75)');
    glow.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = glow; ctx.fillRect(sx - 260, sy - 260, 520, 520);
    ctx.beginPath(); ctx.arc(sx, sy, G.weatherKey === 'aurora' ? 24 : 34, 0, Math.PI * 2);
    ctx.fillStyle = w.sun; ctx.fill();
    if (G.weatherKey === 'aurora') { // crescent shadow
      ctx.beginPath(); ctx.arc(sx + 11, sy - 5, 21, 0, Math.PI * 2);
      ctx.fillStyle = w.skyTop; ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
    }
  }
  if (G.lightning > 0) {
    ctx.fillStyle = `rgba(230,238,255,${G.lightning * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------- terrain mesh ----------
function drawTerrain(px, py) {
  const rows = [];
  let d = -90;
  while (d < 7200) { rows.push(d); d += d < 300 ? 42 : d < 900 ? 85 : d < 2400 ? 190 : 420; }
  const COLS = 44;
  const grid = rows.map((dist) => {
    const half = Math.abs(dist) * 1.28 + 130;
    const pts = [];
    for (let c = 0; c <= COLS; c++) {
      const lat = -half + (2 * half * c) / COLS;
      const wx = px + CAM.fx * dist + CAM.rx * lat;
      const wy = py + CAM.fy * dist + CAM.ry * lat;
      const h = terrainHeight(wx, wy);
      pts.push({ wx, wy, h, p: project(wx, wy, Math.max(h, -2)) });
    }
    return { dist, pts };
  });
  for (let r = grid.length - 2; r >= 0; r--) {
    const near = grid[r], far = grid[r + 1];
    for (let c = 0; c < COLS; c++) {
      const a = near.pts[c], b = near.pts[c + 1], c2 = far.pts[c + 1], d2 = far.pts[c];
      if (!a.p || !b.p || !c2.p || !d2.p) continue;
      if (a.p.x < -420 && b.p.x < -420) continue;
      if (a.p.x > W + 420 && b.p.x > W + 420) continue;
      const hAvg = (a.h + b.h + c2.h + d2.h) / 4;
      let col = terrainColor((a.wx + c2.wx) / 2, (a.wy + c2.wy) / 2, hAvg);
      // slope shading from height delta across the quad
      const slope = clamp(((c2.h + d2.h) - (a.h + b.h)) / 130, -0.32, 0.32);
      const tone = 0.92 + hash2(Math.floor(a.wx / 190), Math.floor(a.wy / 190)) * 0.16;
      col = shade(col.startsWith('#') ? col : '#69a84f', (1 + slope) * tone);
      if (hAvg < 1.5 && ((hash2(Math.floor(a.wx / 180), Math.floor(a.wy / 180)) + G.time * 0.02) % 1) < 0.12)
        col = shade('#7fd4f2', 1); // water sparkle
      ctx.beginPath();
      ctx.moveTo(a.p.x, a.p.y); ctx.lineTo(b.p.x, b.p.y); ctx.lineTo(c2.p.x, c2.p.y); ctx.lineTo(d2.p.x, d2.p.y);
      ctx.closePath();
      ctx.fillStyle = fogMix(col, Math.max(0, near.dist));
      ctx.fill();
      // darken with weather
      if (G.weather.dark > 0.02) {
        ctx.fillStyle = `rgba(8,12,38,${G.weather.dark * 0.30})`;
        ctx.fill();
      }
    }
  }
}

// ---------- ground objects ----------
function drawObjects(px, py) {
  const items = [];
  const R = 2900;
  for (const t of scatter.trees) {
    const dd = Math.hypot(t.x - px, t.y - py);
    if (dd < R) items.push({ kind: 'tree', o: t, dd });
  }
  for (const h of scatter.houses) {
    const dd = Math.hypot(h.x - px, h.y - py);
    if (dd < R) items.push({ kind: 'house', o: h, dd });
  }
  for (const b of scatter.boats) {
    const dd = Math.hypot(b.x - px, b.y - py);
    if (dd < R) items.push({ kind: 'boat', o: b, dd });
  }
  for (const s of STRIPS) {
    const dd = Math.hypot(s.x - px, s.y - py);
    if (dd < 5200) items.push({ kind: 'runway', o: s, dd: dd + 400 }); // runways under objects
  }
  items.push({ kind: 'lighthouse', o: LIGHTHOUSE, dd: Math.hypot(LIGHTHOUSE.x - px, LIGHTHOUSE.y - py) });
  for (const wm of WINDMILLS) items.push({ kind: 'windmill', o: wm, dd: Math.hypot(wm.x - px, wm.y - py) });
  items.sort((a, b) => b.dd - a.dd);
  for (const it of items) {
    if (it.kind === 'tree') drawTree(it.o);
    else if (it.kind === 'house') drawHouse(it.o);
    else if (it.kind === 'boat') drawBoat(it.o);
    else if (it.kind === 'runway') drawRunway(it.o);
    else if (it.kind === 'lighthouse') drawLighthouse();
    else if (it.kind === 'windmill') drawWindmill(it.o);
  }
}
function quad3(pts, fill) {
  const ps = pts.map((p) => project(p[0], p[1], p[2]));
  if (ps.some((p) => !p)) return false;
  ctx.beginPath();
  ps.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  return true;
}
function drawTree(t) {
  const base = project(t.x, t.y, t.h);
  if (!base || base.fwd < 95 || base.x < -60 || base.x > W + 60) return;
  const s = base.scale * 15 * t.s;
  if (s < 1.2) return;
  const dark = G.weather.dark;
  ctx.fillStyle = fogMix('#5b4632', base.fwd);
  ctx.fillRect(base.x - s * 0.07, base.y - s * 0.5, s * 0.14, s * 0.5);
  if (t.pine) {
    for (let i = 0; i < 3; i++) {
      const wdt = s * (0.95 - i * 0.24), y0 = base.y - s * (0.35 + i * 0.5);
      ctx.beginPath();
      ctx.moveTo(base.x - wdt / 2, y0); ctx.lineTo(base.x + wdt / 2, y0); ctx.lineTo(base.x, y0 - s * 0.95);
      ctx.closePath();
      ctx.fillStyle = fogMix(i % 2 ? '#2c6630' : '#35793a', base.fwd);
      ctx.fill();
      if (dark) { ctx.fillStyle = `rgba(8,12,38,${dark * 0.4})`; ctx.fill(); }
    }
  } else {
    ctx.beginPath(); ctx.arc(base.x, base.y - s * 1.05, s * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = fogMix('#4c8a3d', base.fwd); ctx.fill();
    ctx.beginPath(); ctx.arc(base.x - s * 0.3, base.y - s * 0.8, s * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = fogMix('#5da04a', base.fwd); ctx.fill();
    if (dark) { ctx.beginPath(); ctx.arc(base.x, base.y - s, s * 0.66, 0, Math.PI * 2); ctx.fillStyle = `rgba(8,12,38,${dark * 0.4})`; ctx.fill(); }
  }
}
function drawHouse(h) {
  const centre = project(h.x, h.y, h.h);
  if (!centre || centre.fwd < 130 || centre.x < -260 || centre.x > W + 260) return;
  const c = Math.cos(h.rot), s = Math.sin(h.rot);
  const corner = (lx, ly, alt) => [h.x + lx * c - ly * s, h.y + lx * s + ly * c, alt];
  const w2 = h.w / 2, d2 = h.w * 0.38, top = h.h + h.ht, roofTop = top + h.ht * 0.55;
  const dark = G.weather.dark;
  // walls (two visible-ish faces + roof) — painter order handled by distance sort
  quad3([corner(-w2, -d2, h.h), corner(w2, -d2, h.h), corner(w2, -d2, top), corner(-w2, -d2, top)], fogMix(shade(h.wall, 0.82), 900));
  quad3([corner(w2, -d2, h.h), corner(w2, d2, h.h), corner(w2, d2, top), corner(w2, -d2, top)], fogMix(shade(h.wall, 0.68), 900));
  quad3([corner(-w2, d2, h.h), corner(-w2, -d2, h.h), corner(-w2, -d2, top), corner(-w2, d2, top)], fogMix(h.wall, 900));
  quad3([corner(-w2 - 3, -d2 - 3, top), corner(w2 + 3, -d2 - 3, top), corner(w2 + 3, 0, roofTop), corner(-w2 - 3, 0, roofTop)], fogMix(h.roof, 900));
  quad3([corner(-w2 - 3, 0, roofTop), corner(w2 + 3, 0, roofTop), corner(w2 + 3, d2 + 3, top), corner(-w2 - 3, d2 + 3, top)], fogMix(shade(h.roof, 0.78), 900));
  if (dark > 0.1) { // lit windows
    const p = project(h.x, h.y, h.h + h.ht * 0.55);
    if (p && p.scale > 0.16) {
      ctx.fillStyle = `rgba(255,205,110,${0.55 + dark * 0.45})`;
      const ws = Math.max(1.6, p.scale * 4.2);
      for (let i = 0; i < 4; i++) {
        if (hash2(Math.floor(h.x) + i, Math.floor(h.y)) < 0.35) continue;
        ctx.fillRect(p.x + (i - 1.5) * ws * 2.1, p.y + (i % 2) * ws * 1.8, ws, ws * 1.25);
      }
    }
  }
}
function drawBoat(b) {
  const p = project(b.x, b.y, 0);
  if (!p || p.x < -80 || p.x > W + 80 || p.scale < 0.05) return;
  const s = p.scale * 26;
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.beginPath(); ctx.ellipse(0, s * 0.18, s * 1.5, s * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fogMix(b.hue, p.fwd);
  ctx.beginPath();
  ctx.moveTo(-s, 0); ctx.lineTo(s, 0); ctx.lineTo(s * 0.66, s * 0.42); ctx.lineTo(-s * 0.66, s * 0.42);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#5b4632'; ctx.lineWidth = Math.max(1, s * 0.08);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s * 1.7); ctx.stroke();
  ctx.fillStyle = fogMix('#fbf6e9', p.fwd);
  ctx.beginPath(); ctx.moveTo(0, -s * 1.7); ctx.lineTo(s * 0.85, -s * 0.12); ctx.lineTo(0, -s * 0.12); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawLighthouse() {
  const { x, y } = LIGHTHOUSE;
  const h = Math.max(terrainHeight(x, y), 2);
  const base = project(x, y, h), top = project(x, y, h + 95);
  if (!base || !top) return;
  const wdt = Math.max(2, base.scale * 17);
  for (let i = 0; i < 5; i++) {
    const y0 = lerp(base.y, top.y, i / 5), y1 = lerp(base.y, top.y, (i + 1) / 5);
    const w0 = lerp(wdt, wdt * 0.62, i / 5), w1 = lerp(wdt, wdt * 0.62, (i + 1) / 5);
    ctx.beginPath();
    ctx.moveTo(base.x - w0 / 2, y0); ctx.lineTo(base.x + w0 / 2, y0);
    ctx.lineTo(base.x + w1 / 2, y1); ctx.lineTo(base.x - w1 / 2, y1);
    ctx.closePath();
    ctx.fillStyle = fogMix(i % 2 ? '#c63b2e' : '#fbf6e9', base.fwd); ctx.fill();
  }
  ctx.fillStyle = '#2e3440';
  ctx.fillRect(top.x - wdt * 0.42, top.y - wdt * 0.5, wdt * 0.84, wdt * 0.5);
  const lampOn = G.weather.dark > 0.12;
  ctx.beginPath(); ctx.arc(top.x, top.y - wdt * 0.25, Math.max(2, wdt * 0.22), 0, Math.PI * 2);
  ctx.fillStyle = lampOn ? '#ffe9a3' : '#cbd5e1'; ctx.fill();
  if (lampOn) { // rotating beam
    const a = G.time * 0.5;
    const bx = top.x + Math.cos(a) * 340, by = top.y + Math.sin(a) * 46;
    const bg = ctx.createLinearGradient(top.x, top.y, bx, by);
    bg.addColorStop(0, 'rgba(255,233,163,.5)'); bg.addColorStop(1, 'rgba(255,233,163,0)');
    ctx.beginPath(); ctx.moveTo(top.x, top.y - wdt * 0.25);
    ctx.lineTo(bx, by - 26); ctx.lineTo(bx, by + 26); ctx.closePath();
    ctx.fillStyle = bg; ctx.fill();
  }
}
function drawWindmill(wm) {
  const h = Math.max(terrainHeight(wm.x, wm.y), 2);
  const base = project(wm.x, wm.y, h), hub = project(wm.x, wm.y, h + 62);
  if (!base || !hub || base.scale < 0.03) return;
  const wdt = Math.max(2, base.scale * 20);
  ctx.beginPath();
  ctx.moveTo(base.x - wdt / 2, base.y); ctx.lineTo(base.x + wdt / 2, base.y);
  ctx.lineTo(hub.x + wdt * 0.2, hub.y); ctx.lineTo(hub.x - wdt * 0.2, hub.y);
  ctx.closePath(); ctx.fillStyle = fogMix('#e8dcc0', base.fwd); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(hub.x - wdt * 0.34, hub.y); ctx.lineTo(hub.x + wdt * 0.34, hub.y); ctx.lineTo(hub.x, hub.y - wdt * 0.62);
  ctx.closePath(); ctx.fillStyle = fogMix('#a63d2e', base.fwd); ctx.fill();
  const bl = base.scale * 44;
  ctx.strokeStyle = fogMix('#fbf6e9', base.fwd); ctx.lineWidth = Math.max(1.4, base.scale * 4.5);
  for (let i = 0; i < 4; i++) {
    const a = G.time * 0.9 + i * Math.PI / 2 + wm.x;
    ctx.beginPath(); ctx.moveTo(hub.x, hub.y);
    ctx.lineTo(hub.x + Math.cos(a) * bl, hub.y + Math.sin(a) * bl); ctx.stroke();
  }
}
function drawRunway(s) {
  const { f, r, a, b } = runwayEnds(s);
  const W2 = 34, alt = s.elev + 0.6;
  const corner = (p, side) => [p.x + r.x * W2 * side, p.y + r.y * W2 * side, alt];
  quad3([corner(a, -1), corner(a, 1), corner(b, 1), corner(b, -1)], fogMix('#3c4350', 1200));
  // threshold bars + centreline dashes + touchdown zone
  for (let i = 0; i < 8; i++) {
    const t0 = 0.015 + i * 0.012;
    const p0 = { x: lerp(a.x, b.x, t0), y: lerp(a.y, b.y, t0) };
    const p1 = { x: lerp(a.x, b.x, t0 + 0.007), y: lerp(a.y, b.y, t0 + 0.007) };
    quad3([[p0.x - r.x * 26, p0.y - r.y * 26, alt + 0.3], [p0.x + r.x * 26, p0.y + r.y * 26, alt + 0.3],
      [p1.x + r.x * 26, p1.y + r.y * 26, alt + 0.3], [p1.x - r.x * 26, p1.y - r.y * 26, alt + 0.3]], fogMix('#f8fafc', 1200));
  }
  for (let i = 0; i < 12; i++) {
    const t0 = 0.06 + i * 0.078;
    const p0 = { x: lerp(a.x, b.x, t0), y: lerp(a.y, b.y, t0) };
    const p1 = { x: lerp(a.x, b.x, t0 + 0.038), y: lerp(a.y, b.y, t0 + 0.038) };
    quad3([[p0.x - r.x * 2.4, p0.y - r.y * 2.4, alt + 0.3], [p0.x + r.x * 2.4, p0.y + r.y * 2.4, alt + 0.3],
      [p1.x + r.x * 2.4, p1.y + r.y * 2.4, alt + 0.3], [p1.x - r.x * 2.4, p1.y - r.y * 2.4, alt + 0.3]], fogMix('#fde68a', 1200));
  }
  // edge + approach lights (always lit, brighter at dark)
  const lamp = (x, y, altL, color, size = 5) => {
    const p = project(x, y, altL);
    if (!p) return;
    const rad = clamp(p.scale * size, 1.1, 7);
    const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 3.4);
    gl.addColorStop(0, color); gl.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.arc(p.x, p.y, rad * 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, rad * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = '#fffbe8'; ctx.fill();
  };
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const px = lerp(a.x, b.x, t), py = lerp(a.y, b.y, t);
    lamp(px - r.x * (W2 + 7), py - r.y * (W2 + 7), alt + 2, 'rgba(147,197,253,.85)', 4);
    lamp(px + r.x * (W2 + 7), py + r.y * (W2 + 7), alt + 2, 'rgba(147,197,253,.85)', 4);
  }
  // approach light row extending before threshold a
  for (let i = 1; i <= 8; i++) {
    const px = a.x - f.x * i * 95, py = a.y - f.y * i * 95;
    lamp(px, py, Math.max(terrainHeight(px, py), 0) + 4, 'rgba(255,214,120,.95)', 6);
    if (i % 2 === 0) {
      lamp(px - r.x * 26, py - r.y * 26, Math.max(terrainHeight(px, py), 0) + 4, 'rgba(255,214,120,.8)', 4.5);
      lamp(px + r.x * 26, py + r.y * 26, Math.max(terrainHeight(px, py), 0) + 4, 'rgba(255,214,120,.8)', 4.5);
    }
  }
  // PAPI glide-slope lights beside touchdown zone
  const fl = G.flight;
  let papiWhite = 2;
  if (fl) {
    const relX = fl.x - a.x, relY = fl.y - a.y;
    const distTo = Math.hypot(relX, relY);
    const ideal = s.elev + Math.tan(3.2 * DEG) * distTo;
    const dev = fl.alt - ideal;
    papiWhite = dev > 55 ? 4 : dev > 14 ? 3 : dev > -14 ? 2 : dev > -55 ? 1 : 0;
  }
  for (let i = 0; i < 4; i++) {
    const px = a.x + f.x * 150 - r.x * (W2 + 20 + i * 13);
    const py = a.y + f.y * 150 - r.y * (W2 + 20 + i * 13);
    lamp(px, py, alt + 2.5, i < papiWhite ? 'rgba(255,255,255,.95)' : 'rgba(248,80,80,.95)', 5.5);
  }
  // hangar + tower + windsock
  const hx = s.x + r.x * 150, hy = s.y + r.y * 150;
  const hang = (lx, ly, la) => [hx + f.x * lx + r.x * ly, hy + f.y * lx + r.y * ly, s.elev + la];
  quad3([hang(-70, -34, 0), hang(70, -34, 0), hang(70, -34, 34), hang(-70, -34, 34)], fogMix('#7a4a2b', 1200));
  quad3([hang(-76, -38, 34), hang(76, -38, 34), hang(76, 0, 52), hang(-76, 0, 52)], fogMix('#a63d2e', 1200));
  quad3([hang(-76, 0, 52), hang(76, 0, 52), hang(76, 38, 34), hang(-76, 38, 34)], fogMix('#8e3427', 1200));
  const tx = s.x - r.x * 130, ty = s.y - r.y * 130;
  const tp = project(tx, ty, s.elev), tt = project(tx, ty, s.elev + 58);
  if (tp && tt) {
    const wdt = Math.max(2, tp.scale * 22);
    ctx.fillStyle = fogMix('#e8dcc0', tp.fwd);
    ctx.fillRect(tp.x - wdt / 2, tt.y, wdt, tp.y - tt.y);
    ctx.fillStyle = fogMix('#1e3a5f', tp.fwd);
    ctx.fillRect(tp.x - wdt * 0.72, tt.y - wdt * 0.5, wdt * 1.44, wdt * 0.52);
    ctx.fillStyle = G.weather.dark > 0.1 ? '#ffe9a3' : '#93c5fd';
    ctx.fillRect(tp.x - wdt * 0.6, tt.y - wdt * 0.42, wdt * 1.2, wdt * 0.34);
    if (Math.sin(G.time * 2.4) > 0.2) {
      ctx.beginPath(); ctx.arc(tp.x, tt.y - wdt * 0.72, Math.max(1.6, wdt * 0.16), 0, Math.PI * 2);
      ctx.fillStyle = '#4ade80'; ctx.fill();
    }
  }
  // windsock
  const sx2 = a.x + r.x * 90, sy2 = a.y + r.y * 90;
  const sp = project(sx2, sy2, s.elev), st = project(sx2, sy2, s.elev + 30);
  if (sp && st && sp.scale > 0.04) {
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = Math.max(1, sp.scale * 2);
    ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(st.x, st.y); ctx.stroke();
    const windDir = fl?.windNow?.dir ?? 200;
    const rel = angDiff(CAM ? Math.atan2(CAM.fx, CAM.fy) / DEG : 0, windDir) * DEG;
    const len = sp.scale * 26;
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.moveTo(st.x, st.y - sp.scale * 3);
    ctx.lineTo(st.x + Math.sin(rel) * len, st.y + Math.cos(rel) * len * 0.18 + sp.scale * 2);
    ctx.lineTo(st.x, st.y + sp.scale * 3);
    ctx.closePath(); ctx.fill();
  }
}

// ---------- clouds, rings, traffic ----------
function drawClouds(px, py) {
  const cell = 1500;
  const cx0 = Math.floor(px / cell), cy0 = Math.floor(py / cell);
  const items = [];
  for (let ix = cx0 - 3; ix <= cx0 + 3; ix++) for (let iy = cy0 - 3; iy <= cy0 + 3; iy++) {
    if (hash2(ix, iy) < 0.32) continue;
    const x = ix * cell + hash2(ix, iy + 9) * cell + G.time * 6 % cell * 0.14;
    const y = iy * cell + hash2(ix + 5, iy) * cell;
    const alt = 780 + hash2(ix + 2, iy + 3) * 460;
    items.push({ x, y, alt, s: 0.75 + hash2(ix + 8, iy) * 0.9, dd: Math.hypot(x - px, y - py) });
  }
  items.sort((a, b) => b.dd - a.dd);
  const dark = G.weather.dark, storm = G.weather.rain;
  for (const c of items) {
    const p = project(c.x, c.y, c.alt);
    if (!p || p.x < -420 || p.x > W + 420 || p.y < -220 || p.y > H) continue;
    const wdt = clamp(p.scale * 400 * c.s, 26, 430);
    const base = storm ? '#5a6a7d' : dark > 0.4 ? '#46598c' : '#ffffff';
    const shadeC = storm ? '#42505f' : dark > 0.4 ? '#33477a' : '#dbeafe';
    ctx.globalAlpha = storm ? 0.9 : 0.8;
    for (let i = 0; i < 6; i++) {
      const ox = (hash2(Math.floor(c.x) + i, Math.floor(c.y)) - 0.5) * wdt * 0.72;
      const oy = (hash2(Math.floor(c.x), Math.floor(c.y) + i) - 0.5) * wdt * 0.16;
      const r = wdt * (0.20 + hash2(i, Math.floor(c.x)) * 0.15);
      ctx.beginPath(); ctx.ellipse(p.x + ox, p.y + oy, r, r * 0.52, 0, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 ? base : shadeC; ctx.fill();
    }
    // lit underside at dusk
    if (G.weatherKey === 'dusk') {
      ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.ellipse(p.x, p.y + wdt * 0.10, wdt * 0.42, wdt * 0.09, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffb36b'; ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
function drawRings() {
  const f = G.flight;
  if (!f) return;
  const R = diff().ringR;
  const order = f.rings.map((r, i) => ({ r, i, dd: Math.hypot(r.x - f.x, r.y - f.y) }))
    .sort((a, b) => b.dd - a.dd);
  for (const { r, i } of order) {
    if (r.done || r.missed || i > f.ringIdx + 2) continue;
    const isNext = i === f.ringIdx;
    const fx = Math.sin(r.hdg * DEG), fy = Math.cos(r.hdg * DEG);
    const rx = fy, ry = -fx;
    const pts = [];
    let ok = true;
    for (let sIdx = 0; sIdx <= 36; sIdx++) {
      const a = (sIdx / 36) * Math.PI * 2;
      const wx = r.x + rx * Math.cos(a) * R;
      const wy = r.y + ry * Math.cos(a) * R;
      const p = project(wx, wy, r.alt + Math.sin(a) * R);
      if (!p) { ok = false; break; }
      pts.push(p);
    }
    const centre = project(r.x, r.y, r.alt);
    // beacon column so the next ring reads from far away
    if (isNext && centre) {
      const groundP = project(r.x, r.y, Math.max(terrainHeight(r.x, r.y), 0));
      if (groundP) {
        const bg = ctx.createLinearGradient(0, centre.y, 0, groundP.y);
        bg.addColorStop(0, 'rgba(250,204,21,.34)'); bg.addColorStop(1, 'rgba(250,204,21,0)');
        ctx.fillStyle = bg;
        const bw = clamp(centre.scale * 26, 3, 30);
        ctx.fillRect(centre.x - bw / 2, centre.y, bw, groundP.y - centre.y);
      }
    }
    if (!ok || !centre) continue;
    const pulse = isNext ? 1 + Math.sin(G.time * 4) * 0.05 : 1;
    ctx.save();
    ctx.translate(centre.x, centre.y); ctx.scale(pulse, pulse); ctx.translate(-centre.x, -centre.y);
    ctx.beginPath();
    pts.forEach((p, j) => (j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.strokeStyle = isNext ? 'rgba(250,204,21,.28)' : 'rgba(45,212,191,.18)';
    ctx.lineWidth = clamp(centre.scale * 30, 3, 30); ctx.stroke();
    ctx.strokeStyle = isNext ? '#facc15' : '#2dd4bf';
    ctx.lineWidth = clamp(centre.scale * 11, 1.6, 13); ctx.stroke();
    ctx.strokeStyle = isNext ? '#fff7cc' : '#ccfbf1';
    ctx.lineWidth = clamp(centre.scale * 3.4, 0.8, 4); ctx.stroke();
    // chevrons pointing through
    if (isNext && centre.scale > 0.05) {
      ctx.fillStyle = '#facc15';
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        const a = cIdx * Math.PI / 2 + G.time * 0.7;
        const p = pts[Math.floor(((a % (Math.PI * 2)) / (Math.PI * 2)) * 36) % 36];
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(centre.scale * 8, 2, 8), 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    if (centre.scale > 0.09) {
      panel(ctx, centre.x - 21, centre.y - clamp(centre.scale * R, 8, 300) - 30, 42, 24, 12,
        isNext ? 'rgba(120,80,0,.85)' : 'rgba(8,60,55,.8)', isNext ? '#facc15' : '#2dd4bf', 1.6);
      text(ctx, `${i + 1}`, centre.x, centre.y - clamp(centre.scale * R, 8, 300) - 17, 15, '#ffffff');
    }
  }
}
function drawTraffic(px, py) {
  // circling birds
  for (let flock = 0; flock < 3; flock++) {
    const cx = px + Math.sin(G.time * 0.021 + flock * 2.2) * 1500;
    const cy = py + Math.cos(G.time * 0.017 + flock * 1.9) * 1500;
    for (let i = 0; i < 7; i++) {
      const a = G.time * 0.35 + i * 0.9 + flock;
      const bx = cx + Math.cos(a) * (120 + i * 26), by = cy + Math.sin(a) * (120 + i * 26);
      const p = project(bx, by, 330 + flock * 90 + Math.sin(G.time + i) * 14);
      if (!p || p.scale < 0.02) continue;
      const s = clamp(p.scale * 15, 1.5, 13);
      const flap = Math.sin(G.time * 9 + i * 1.7) * s * 0.55;
      ctx.strokeStyle = G.weather.dark > 0.4 ? '#0f172a' : '#334155';
      ctx.lineWidth = Math.max(1, s * 0.18);
      ctx.beginPath();
      ctx.moveTo(p.x - s, p.y - flap); ctx.quadraticCurveTo(p.x - s * 0.3, p.y + s * 0.25, p.x, p.y);
      ctx.quadraticCurveTo(p.x + s * 0.3, p.y + s * 0.25, p.x + s, p.y - flap);
      ctx.stroke();
    }
  }
  // hot-air balloon drifting
  const bx = px + Math.sin(G.time * 0.008 + 2) * 2300, by = py + 1900 + Math.cos(G.time * 0.006) * 500;
  const bp = project(bx, by, 560 + Math.sin(G.time * 0.24) * 26);
  if (bp && bp.scale > 0.03) {
    const s = clamp(bp.scale * 60, 4, 62);
    const stripes = ['#c63b2e', '#f2e8cf', '#14707e', '#f2e8cf', '#d9930d'];
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(bp.x, bp.y, s * (1 - Math.abs(i - 2) * 0.30), s * 1.12, 0, 0, Math.PI * 2);
      ctx.fillStyle = fogMix(stripes[i], bp.fwd); ctx.fill();
    }
    ctx.strokeStyle = '#5b4632'; ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(bp.x - s * 0.4, bp.y + s * 0.9); ctx.lineTo(bp.x - s * 0.22, bp.y + s * 1.45);
    ctx.moveTo(bp.x + s * 0.4, bp.y + s * 0.9); ctx.lineTo(bp.x + s * 0.22, bp.y + s * 1.45);
    ctx.stroke();
    ctx.fillStyle = fogMix('#8a5a33', bp.fwd);
    ctx.fillRect(bp.x - s * 0.26, bp.y + s * 1.42, s * 0.52, s * 0.4);
  }
}
function drawRain() {
  if (!G.weather.rain) return;
  ctx.strokeStyle = 'rgba(191,219,254,.5)'; ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let i = 0; i < 190; i++) {
    const x = (hash2(i, Math.floor(G.time * 2.4)) * W + G.time * 190) % W;
    const y = (hash2(i + 40, Math.floor(G.time * 2.4)) * H + G.time * 980) % H;
    ctx.moveTo(x, y); ctx.lineTo(x - 7, y + 24);
  }
  ctx.stroke();
}

// ---------- the aircraft ----------
function drawAircraft(cx, cy, scale, roll, pitch, propAngle, opts = {}) {
  const liv = livery();
  ctx.save();
  ctx.translate(cx, cy + pitch * 90 * scale);
  ctx.rotate(roll * 0.88);
  ctx.scale(scale, scale);
  // soft shadow blob handled by caller; here: tail, wings, fuselage
  const ail = clamp(roll * 26, -20, 20);
  // horizontal tail
  ctx.beginPath();
  ctx.moveTo(-96, 34); ctx.quadraticCurveTo(-104, 16, -78, 14); ctx.lineTo(-16, 22);
  ctx.lineTo(16, 22); ctx.lineTo(78, 14); ctx.quadraticCurveTo(104, 16, 96, 34);
  ctx.quadraticCurveTo(50, 44, 0, 42); ctx.quadraticCurveTo(-50, 44, -96, 34);
  ctx.closePath(); ctx.fillStyle = liv.wing; ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = liv.trim;
  ctx.fillRect(-96, 28, 34, 7); ctx.fillRect(62, 28, 34, 7);
  // vertical fin + rudder
  ctx.beginPath();
  ctx.moveTo(-7, 38); ctx.quadraticCurveTo(-9, -38, 2, -58); ctx.quadraticCurveTo(16, -60, 17, -40);
  ctx.lineTo(13, 36); ctx.closePath();
  ctx.fillStyle = liv.body; ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.4)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(4, -34, 9, 0, Math.PI * 2);
  ctx.fillStyle = '#fde68a'; ctx.fill();
  text(ctx, '✉', 4, -33, 12, '#7a5205');
  // main wing (behind fuselage top, big and readable)
  const wingGrad = ctx.createLinearGradient(0, -6, 0, 40);
  wingGrad.addColorStop(0, shade(liv.wing, 1.06)); wingGrad.addColorStop(1, shade(liv.wing, 0.82));
  ctx.beginPath();
  ctx.moveTo(-238, 6 + ail * 0.35);
  ctx.quadraticCurveTo(-242, -14 + ail * 0.35, -208, -16 + ail * 0.3);
  ctx.lineTo(-38, -4); ctx.lineTo(38, -4); ctx.lineTo(208, -16 - ail * 0.3);
  ctx.quadraticCurveTo(242, -14 - ail * 0.35, 238, 6 - ail * 0.35);
  ctx.quadraticCurveTo(150, 26, 40, 24); ctx.lineTo(-40, 24);
  ctx.quadraticCurveTo(-150, 26, -238, 6 + ail * 0.35);
  ctx.closePath(); ctx.fillStyle = wingGrad; ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.45)'; ctx.lineWidth = 2.4; ctx.stroke();
  // wing stripes + roundels + aileron lines
  ctx.fillStyle = liv.body;
  ctx.save(); ctx.clip();
  ctx.fillRect(-238, -20, 44, 52); ctx.fillRect(194, -20, 44, 52);
  ctx.fillStyle = liv.trim;
  ctx.fillRect(-186, -20, 13, 52); ctx.fillRect(173, -20, 13, 52);
  ctx.restore();
  for (const sx of [-128, 128]) {
    ctx.beginPath(); ctx.arc(sx, 4, 17, 0, Math.PI * 2); ctx.fillStyle = liv.body; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, 4, 10.5, 0, Math.PI * 2); ctx.fillStyle = '#fbf6e9'; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, 4, 5, 0, Math.PI * 2); ctx.fillStyle = liv.trim; ctx.fill();
  }
  ctx.strokeStyle = 'rgba(30,30,50,.3)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(-210, 15 + ail * 0.3); ctx.lineTo(-96, 18); ctx.moveTo(210, 15 - ail * 0.3); ctx.lineTo(96, 18); ctx.stroke();
  // registration on wing
  text(ctx, 'VK-7', -72, 7, 17, shade(liv.trim, 1), 'center', 900);
  text(ctx, 'VK-7', 72, 7, 17, shade(liv.trim, 1), 'center', 900);
  // struts
  ctx.strokeStyle = shade(liv.trim, 0.9); ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(-24, 44); ctx.lineTo(-118, 16); ctx.moveTo(24, 44); ctx.lineTo(118, 16);
  ctx.moveTo(-24, 52); ctx.lineTo(-118, 20); ctx.moveTo(24, 52); ctx.lineTo(118, 20);
  ctx.stroke();
  // landing gear
  ctx.strokeStyle = '#334155'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-26, 52); ctx.lineTo(-46, 92); ctx.moveTo(26, 52); ctx.lineTo(46, 92); ctx.stroke();
  for (const gx of [-50, 50]) {
    ctx.beginPath(); ctx.ellipse(gx, 98, 13, 17, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(gx, 98, 6, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(gx, 84, 15, 8, 0, Math.PI, Math.PI * 2);
    ctx.fillStyle = liv.body; ctx.fill();
  }
  // fuselage
  const fus = ctx.createLinearGradient(-34, 0, 34, 0);
  fus.addColorStop(0, shade(liv.body, 0.72)); fus.addColorStop(0.38, shade(liv.body, 1.14));
  fus.addColorStop(0.62, shade(liv.body, 1.02)); fus.addColorStop(1, shade(liv.body, 0.66));
  ctx.beginPath();
  ctx.moveTo(-17, 52);
  ctx.quadraticCurveTo(-30, 6, -27, -34);
  ctx.quadraticCurveTo(-24, -66, 0, -72);
  ctx.quadraticCurveTo(24, -66, 27, -34);
  ctx.quadraticCurveTo(30, 6, 17, 52);
  ctx.quadraticCurveTo(0, 62, -17, 52);
  ctx.closePath(); ctx.fillStyle = fus; ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.45)'; ctx.lineWidth = 2.2; ctx.stroke();
  // cheatline + mail satchel
  ctx.fillStyle = liv.trim;
  ctx.fillRect(-27, 30, 54, 6);
  panel(ctx, -15, 38, 30, 20, 4, '#8a5a33', '#5b3a1e', 1.6);
  ctx.beginPath(); ctx.moveTo(-15, 44); ctx.lineTo(0, 53); ctx.lineTo(15, 44);
  ctx.strokeStyle = '#5b3a1e'; ctx.lineWidth = 1.8; ctx.stroke();
  text(ctx, '✉', 0, 47, 11, '#fde68a');
  // cockpit + pilot + scarf
  ctx.beginPath(); ctx.ellipse(0, -16, 19, 30, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#3a2a1c'; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -24, 12.5, 0, Math.PI * 2);
  ctx.fillStyle = '#e8b48c'; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -29, 13, Math.PI * 1.02, Math.PI * 1.98);
  ctx.lineTo(13, -24); ctx.lineTo(-13, -24); ctx.closePath();
  ctx.fillStyle = '#6b4423'; ctx.fill(); // leather cap
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-11, -27, 22, 5); // goggles strap
  ctx.beginPath(); ctx.arc(-5.5, -24.5, 4, 0, Math.PI * 2); ctx.arc(5.5, -24.5, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#bae6fd'; ctx.fill();
  ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(-5.5, -24.5, 4, 0, Math.PI * 2); ctx.arc(5.5, -24.5, 4, 0, Math.PI * 2); ctx.stroke();
  const scarfWave = Math.sin(G.time * 11) * 5;
  ctx.beginPath();
  ctx.moveTo(-8, -10); ctx.quadraticCurveTo(-26, 2 + scarfWave, -34, 20 + scarfWave * 1.6);
  ctx.lineTo(-22, 24 + scarfWave); ctx.quadraticCurveTo(-14, 8, -2, -4);
  ctx.closePath(); ctx.fillStyle = '#facc15'; ctx.fill();
  // windshield
  ctx.beginPath(); ctx.ellipse(0, -44, 17, 12, 0, Math.PI, Math.PI * 2);
  ctx.fillStyle = 'rgba(186,230,253,.55)'; ctx.fill();
  ctx.strokeStyle = 'rgba(30,41,59,.6)'; ctx.lineWidth = 2; ctx.stroke();
  // engine cowling + exhausts
  ctx.beginPath(); ctx.ellipse(0, -64, 24, 15, 0, 0, Math.PI * 2);
  ctx.fillStyle = shade(liv.trim, 1.05); ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.5)'; ctx.stroke();
  ctx.fillStyle = '#475569';
  ctx.fillRect(-30, -52, 7, 16); ctx.fillRect(23, -52, 7, 16);
  // propeller disc + blades (in front of cowling, seen from behind-above)
  ctx.save(); ctx.translate(0, -72);
  ctx.beginPath(); ctx.ellipse(0, 0, 88, 30, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(226,232,240,.13)'; ctx.fill();
  ctx.strokeStyle = 'rgba(226,232,240,.35)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const a = propAngle + i * Math.PI;
    ctx.save(); ctx.rotate(a); ctx.scale(1, 0.34);
    ctx.beginPath(); ctx.ellipse(46, 0, 46, 11, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(91,58,30,.82)'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(80, 0, 12, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250,204,21,.9)'; ctx.fill();
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fillStyle = '#facc15'; ctx.fill();
  ctx.strokeStyle = '#7a5205'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
  // nav lights
  const blink = Math.sin(G.time * 5.2) > 0.55;
  ctx.beginPath(); ctx.arc(-240, 2 + ail * 0.35, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#ef4444'; ctx.fill();
  ctx.beginPath(); ctx.arc(240, 2 - ail * 0.35, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#22c55e'; ctx.fill();
  if (blink) {
    ctx.beginPath(); ctx.arc(0, 58, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; ctx.fill();
    const gl = ctx.createRadialGradient(0, 58, 0, 0, 58, 26);
    gl.addColorStop(0, 'rgba(255,255,255,.7)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(0, 58, 26, 0, Math.PI * 2); ctx.fill();
  }
  if (opts.damage > 45) { // smoke trail hint on the airframe
    ctx.fillStyle = 'rgba(51,65,85,.5)';
    ctx.beginPath(); ctx.ellipse(14, -58, 12, 7, 0.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

// ---------- HUD ----------
function gauge(cx, cy, r, label, valueText, frac, color, ticks = 9) {
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#101828'; ctx.fill();
  ctx.strokeStyle = '#8a94a6'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(250,204,21,.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  for (let i = 0; i < ticks; i++) {
    const a = Math.PI * 0.75 + (i / (ticks - 1)) * Math.PI * 1.5;
    const inner = i % 2 === 0 ? r - 11 : r - 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = i % 2 === 0 ? 2.2 : 1.2; ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * (r - 9), cy + Math.sin(a) * (r - 9));
  ctx.strokeStyle = color; ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fillStyle = '#facc15'; ctx.fill();
  text(ctx, label, cx, cy + r * 0.52, 9.5, '#94a3b8');
  text(ctx, valueText, cx, cy - r * 0.46, 13, '#ffffff');
}
function attitudeGauge(cx, cy, r, pitch, roll) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(-roll);
  const py = pitch * r * 1.5;
  ctx.fillStyle = '#3d8fd1'; ctx.fillRect(-r * 1.6, -r * 1.6 + py, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a5a33'; ctx.fillRect(-r * 1.6, py, r * 3.2, r * 1.6);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(-r * 1.6, py - 1.4, r * 3.2, 2.8);
  ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.6;
  for (const off of [-0.45, -0.22, 0.22, 0.45]) {
    ctx.beginPath(); ctx.moveTo(-r * 0.34, py + off * r); ctx.lineTo(r * 0.34, py + off * r); ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = '#8a94a6'; ctx.lineWidth = 2.4; ctx.stroke();
  // fixed aircraft symbol
  ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.2, cy); ctx.lineTo(cx - r * 0.2, cy + r * 0.16);
  ctx.moveTo(cx + r * 0.62, cy); ctx.lineTo(cx + r * 0.2, cy); ctx.lineTo(cx + r * 0.2, cy + r * 0.16);
  ctx.stroke(); ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.arc(cx, cy, 3.4, 0, Math.PI * 2); ctx.fillStyle = '#facc15'; ctx.fill();
  text(ctx, 'HORIZON', cx, cy + r * 0.72, 9.5, '#ffffff');
}
function drawMinimap(x, y, w, h) {
  const f = G.flight;
  panel(ctx, x, y, w, h, 12, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.7)', 1.8);
  const mx = (wx) => x + 10 + ((wx - WORLD.minX) / (WORLD.maxX - WORLD.minX)) * (w - 20);
  const my = (wy) => y + h - 12 - ((wy - WORLD.minY) / (WORLD.maxY - WORLD.minY)) * (h - 34);
  // landmass dots
  for (let ix = 0; ix < 34; ix++) for (let iy = 0; iy < 24; iy++) {
    const wx = WORLD.minX + (ix / 33) * (WORLD.maxX - WORLD.minX);
    const wy = WORLD.minY + (iy / 23) * (WORLD.maxY - WORLD.minY);
    const th = terrainHeight(wx, wy);
    if (th < 1) continue;
    ctx.fillStyle = th > 240 ? '#e2e8f0' : th > 110 ? '#7d8b6f' : '#4c8a4d';
    ctx.fillRect(mx(wx) - 3.2, my(wy) - 3.2, 6.4, 6.4);
  }
  // route
  if (f) {
    ctx.strokeStyle = 'rgba(250,204,21,.85)'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(mx(STRIPS[f.from].x), my(STRIPS[f.from].y));
    for (const r of f.rings) ctx.lineTo(mx(r.x), my(r.y));
    ctx.lineTo(mx(STRIPS[f.to].x), my(STRIPS[f.to].y));
    ctx.stroke(); ctx.setLineDash([]);
    f.rings.forEach((r, i) => {
      ctx.beginPath(); ctx.arc(mx(r.x), my(r.y), i === f.ringIdx ? 5.5 : 3.6, 0, Math.PI * 2);
      ctx.fillStyle = r.done ? '#4ade80' : r.missed ? '#64748b' : i === f.ringIdx ? '#facc15' : '#2dd4bf';
      ctx.fill(); ctx.strokeStyle = '#0b1526'; ctx.lineWidth = 1.2; ctx.stroke();
    });
  }
  STRIPS.forEach((s, i) => {
    const dest = f && i === f.to;
    ctx.save(); ctx.translate(mx(s.x), my(s.y)); ctx.rotate(s.hdg * DEG);
    ctx.fillStyle = dest ? '#facc15' : '#e2e8f0';
    ctx.fillRect(-2, -7, 4, 14);
    ctx.restore();
    if (dest) {
      ctx.beginPath(); ctx.arc(mx(s.x), my(s.y), 9 + Math.sin(G.time * 4) * 1.6, 0, Math.PI * 2);
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.stroke();
    }
  });
  if (f) { // own ship
    ctx.save(); ctx.translate(mx(f.x), my(f.y)); ctx.rotate(f.hdg * DEG);
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6, 7);
    ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.strokeStyle = '#c63b2e'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.restore();
  }
  text(ctx, 'VESPER ISLES', x + w / 2, y + 13, 10.5, '#bfdbfe');
  text(ctx, 'N ↑', x + w - 20, y + 13, 10.5, '#fde68a');
}
function tape(x, y, w, h, value, step, label, unit, color) {
  panel(ctx, x, y, w, h, 10, 'rgba(8,20,38,.78)', 'rgba(147,197,253,.65)', 1.6);
  ctx.save(); rr(ctx, x, y, w, h, 10); ctx.clip();
  const pxPer = h / (step * 4.4);
  const base = Math.floor(value / step) * step;
  for (let v = base - step * 3; v <= base + step * 3; v += step) {
    const yy = y + h / 2 - (v - value) * pxPer;
    if (yy < y + 8 || yy > y + h - 8) continue;
    ctx.strokeStyle = 'rgba(226,232,240,.8)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x + w - 16, yy); ctx.lineTo(x + w - 5, yy); ctx.stroke();
    text(ctx, `${v}`, x + w / 2 - 6, yy, 11.5, '#cbd5e1');
  }
  ctx.restore();
  panel(ctx, x - 3, y + h / 2 - 17, w + 6, 34, 8, 'rgba(10,26,48,.95)', color, 2.2);
  text(ctx, fmt(value), x + w / 2, y + h / 2 - 3, 19, '#ffffff');
  text(ctx, unit, x + w / 2, y + h / 2 + 11, 9, '#94a3b8');
  text(ctx, label, x + w / 2, y - 12, 10.5, '#e2e8f0');
}
function drawHUD() {
  const f = G.flight;
  if (!f) return;
  const dest = STRIPS[f.to];
  // compass tape (top centre)
  const cw = 430, cx0 = W / 2 - cw / 2;
  panel(ctx, cx0, 12, cw, 46, 12, 'rgba(8,20,38,.8)', 'rgba(147,197,253,.65)', 1.6);
  ctx.save(); rr(ctx, cx0, 12, cw, 46, 12); ctx.clip();
  for (let dgr = -70; dgr <= 70; dgr += 5) {
    const h = ((Math.round(f.hdg / 5) * 5 + dgr) % 360 + 360) % 360;
    const xx = W / 2 + (dgr - (f.hdg - Math.round(f.hdg / 5) * 5)) * 3.1;
    if (xx < cx0 + 6 || xx > cx0 + cw - 6) continue;
    const major = h % 30 === 0;
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = major ? 2.2 : 1.2;
    ctx.beginPath(); ctx.moveTo(xx, 16); ctx.lineTo(xx, major ? 28 : 23); ctx.stroke();
    if (major) text(ctx, h === 0 ? 'N' : h === 90 ? 'E' : h === 180 ? 'S' : h === 270 ? 'W' : String(h).padStart(3, '0'),
      xx, 42, 12, h % 90 === 0 ? '#fde68a' : '#cbd5e1');
  }
  // destination bug
  const brg = Math.atan2(dest.x - f.x, dest.y - f.y) / DEG;
  const relB = angDiff(f.hdg, brg);
  if (Math.abs(relB) < 68) {
    const xx = W / 2 + relB * 3.1;
    ctx.beginPath(); ctx.moveTo(xx, 14); ctx.lineTo(xx - 6, 25); ctx.lineTo(xx + 6, 25);
    ctx.closePath(); ctx.fillStyle = '#4ade80'; ctx.fill();
  }
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(W / 2, 58); ctx.lineTo(W / 2 - 8, 70); ctx.lineTo(W / 2 + 8, 70);
  ctx.closePath(); ctx.fillStyle = '#facc15'; ctx.fill();
  panel(ctx, W / 2 - 52, 72, 104, 30, 8, 'rgba(10,26,48,.92)', '#facc15', 1.8);
  text(ctx, `${hdgText(f.hdg)}° ${compassName(f.hdg)}`, W / 2, 87, 16, '#ffffff');
  // objective panel (top left)
  panel(ctx, 16, 12, 318, 104, 14, 'rgba(8,20,38,.82)', 'rgba(250,204,21,.65)', 1.8);
  const legName = f.mode === 'campaign' ? LEGS[f.legIndex].name : f.mode === 'daily' ? 'The Daily Run' : 'Free Flight';
  text(ctx, `✉ ${legName}`, 32, 32, 16, '#fde68a', 'left');
  text(ctx, `${STRIPS[f.from].name} → ${dest.name} · ${G.weather.name}`, 32, 54, 12.5, '#bfdbfe', 'left', 700);
  let obj = '';
  if (f.objective === 'takeoff') obj = 'Take off: Shift = throttle, Up = rotate';
  else if (f.objective === 'ring') obj = `Ring ${Math.min(f.ringIdx + 1, f.rings.length)} of ${f.rings.length} — thread the gold ring`;
  else obj = `Land at ${dest.name} — approach lights + PAPI`;
  text(ctx, obj, 32, 76, 12.5, '#ffffff', 'left', 700);
  // ring pips
  f.rings.forEach((r, i) => {
    ctx.beginPath(); ctx.arc(40 + i * 24, 98, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = r.done ? '#4ade80' : r.missed ? '#475569' : i === f.ringIdx ? '#facc15' : 'rgba(45,212,191,.55)';
    ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    if (r.done) text(ctx, '✓', 40 + i * 24, 98, 10, '#052e16');
  });
  // score / time / wind (under minimap handled right side)
  drawMinimap(W - 246, 12, 230, 168);
  panel(ctx, W - 246, 188, 230, 76, 12, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.6)', 1.6);
  const mm = Math.floor(f.elapsed / 60), ss = Math.floor(f.elapsed % 60);
  text(ctx, `SCORE ${fmt(f.score)}`, W - 230, 208, 17, '#fde68a', 'left');
  text(ctx, `${mm}:${String(ss).padStart(2, '0')}${f.mode !== 'free' ? ` / par ${Math.floor(f.par / 60)}:${String(f.par % 60).padStart(2, '0')}` : ''}`, W - 230, 230, 12.5, '#bfdbfe', 'left', 700);
  const wind = f.windNow || { dir: f.windDir, speed: f.windBase };
  text(ctx, `Wind ${hdgText(wind.dir)}° at ${wind.speed.toFixed(0)} m/s${f.combo > 1 ? ` · chain ×${f.combo}` : ''}`, W - 230, 250, 12.5, '#bfdbfe', 'left', 700);
  // tapes
  tape(18, 196, 76, 252, Math.max(0, f.alt), 50, 'ALTITUDE m', 'metres', '#38bdf8');
  tape(W - 94, 290, 76, 252, f.speed * 1.944, 10, 'SPEED kt', 'knots', '#4ade80');
  // target arrow + distance
  let tx, ty, talt, tlabel;
  if (f.objective === 'ring' && f.ringIdx < f.rings.length) {
    const r = f.rings[f.ringIdx]; tx = r.x; ty = r.y; talt = r.alt; tlabel = `Ring ${f.ringIdx + 1}`;
  } else { tx = dest.x; ty = dest.y; talt = dest.elev; tlabel = dest.name; }
  const tDist = Math.hypot(tx - f.x, ty - f.y);
  const tBrg = Math.atan2(tx - f.x, ty - f.y) / DEG;
  const rel = angDiff(f.hdg, tBrg);
  panel(ctx, W / 2 - 118, 112, 236, 34, 17, 'rgba(8,20,38,.8)', 'rgba(250,204,21,.7)', 1.6);
  ctx.save(); ctx.translate(W / 2 - 88, 129); ctx.rotate(rel * DEG);
  ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 8); ctx.lineTo(0, 3); ctx.lineTo(-8, 8);
  ctx.closePath(); ctx.fillStyle = '#facc15'; ctx.fill(); ctx.restore();
  const dalt = Math.round(talt - f.alt);
  text(ctx, `${tlabel} · ${tDist > 1000 ? (tDist / 1000).toFixed(1) + ' km' : Math.round(tDist) + ' m'} · ${dalt >= 0 ? '▲' : '▼'}${Math.abs(dalt)} m`,
    W / 2 + 16, 129, 14, '#ffffff');
  // glide-slope diamond on final
  if (f.objective === 'land' && tDist < 4200) {
    const ends = runwayEnds(dest);
    const distToThr = Math.hypot(f.x - ends.a.x, f.y - ends.a.y);
    const ideal = dest.elev + Math.tan(3.2 * DEG) * distToThr;
    const dev = clamp((f.alt - ideal) / 90, -1.4, 1.4);
    const gx = W - 138, gy = 416;
    panel(ctx, gx - 24, gy - 104, 48, 208, 12, 'rgba(8,20,38,.8)', 'rgba(147,197,253,.6)', 1.6);
    text(ctx, 'GLIDE', gx, gy - 88, 10, '#bfdbfe');
    ctx.strokeStyle = 'rgba(226,232,240,.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(gx, gy - 70); ctx.lineTo(gx, gy + 70); ctx.stroke();
    for (const o of [-70, -35, 0, 35, 70]) {
      ctx.beginPath(); ctx.arc(gx, gy + o, o === 0 ? 5 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = o === 0 ? '#4ade80' : '#94a3b8'; ctx.fill();
    }
    const dy = gy - dev * 58;
    ctx.save(); ctx.translate(gx, dy); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = Math.abs(dev) < 0.35 ? '#4ade80' : '#facc15';
    ctx.fillRect(-8, -8, 16, 16);
    ctx.strokeStyle = '#0b1526'; ctx.lineWidth = 2; ctx.strokeRect(-8, -8, 16, 16);
    ctx.restore();
    text(ctx, Math.abs(dev) < 0.35 ? 'ON GLIDE' : dev > 0 ? 'HIGH' : 'LOW', gx, gy + 90, 10.5,
      Math.abs(dev) < 0.35 ? '#4ade80' : '#facc15');
  }
  // warnings
  const ground = Math.max(terrainHeight(f.x, f.y), 0);
  const agl = f.alt - ground;
  let warn = null;
  if (f.stalling) warn = ['⚠ STALL — nose down, add power', '#ef4444'];
  else if (f.airborne && agl < 55 && f.vspeed < -6) warn = ['⚠ PULL UP', '#ef4444'];
  else if (f.fuel <= 0 && f.airborne) warn = ['ENGINE STARVED — glide her in', '#fb923c'];
  else if (f.damage > 65) warn = ['⚠ AIRFRAME CRITICAL', '#ef4444'];
  if (warn && Math.sin(G.time * 7) > -0.35) {
    panel(ctx, W / 2 - 210, 158, 420, 40, 12, 'rgba(60,8,8,.88)', warn[1], 2.4);
    text(ctx, warn[0], W / 2, 178, 19, '#ffffff');
  }
  // bottom instrument panel
  const py = H - 118;
  const pg = ctx.createLinearGradient(0, py, 0, H);
  pg.addColorStop(0, 'rgba(16,24,40,.94)'); pg.addColorStop(1, 'rgba(8,13,26,.97)');
  ctx.fillStyle = pg; ctx.fillRect(0, py, W, 118);
  ctx.fillStyle = '#facc15'; ctx.fillRect(0, py, W, 3);
  // rivets
  ctx.fillStyle = 'rgba(226,232,240,.5)';
  for (let i = 0; i < 24; i++) { ctx.beginPath(); ctx.arc(26 + i * 54, py + 12, 2.4, 0, Math.PI * 2); ctx.fill(); }
  const gy = py + 60, gr = 40;
  gauge(96, gy, gr, 'SPEED kt', `${Math.round(f.speed * 1.944)}`, f.speed / 120, '#4ade80');
  attitudeGauge(216, gy, gr + 4, f.pitch, f.roll);
  gauge(336, gy, gr, 'ALT m', `${Math.round(Math.max(0, f.alt))}`, (f.alt % 1000) / 1000, '#38bdf8');
  gauge(456, gy, gr, 'HDG', `${hdgText(f.hdg)}°`, f.hdg / 360, '#facc15', 13);
  gauge(576, gy, gr, 'VERT', `${f.vspeed >= 0 ? '+' : ''}${f.vspeed.toFixed(1)}`, (clamp(f.vspeed, -18, 18) + 18) / 36, '#c084fc');
  // throttle quadrant
  panel(ctx, 650, py + 22, 150, 84, 12, '#101828', '#8a94a6', 2);
  text(ctx, 'THROTTLE', 725, py + 36, 10.5, '#94a3b8');
  panel(ctx, 668, py + 48, 114, 20, 10, '#1e293b', null);
  panel(ctx, 668, py + 48, Math.max(14, 114 * f.throttle), 20, 10,
    f.throttle > 0.85 ? '#fb923c' : '#4ade80', null);
  text(ctx, `${Math.round(f.throttle * 100)}%`, 725, py + 58, 14, '#0b1526');
  text(ctx, f.flaps ? 'FLAPS ▼ DOWN' : 'FLAPS — up (F)', 725, py + 88, 11, f.flaps ? '#4ade80' : '#64748b');
  gauge(872, gy, gr, 'FUEL', `${Math.round(f.fuel)}`, f.fuel / Math.max(1, f.fuelMax),
    f.fuel < f.fuelMax * 0.18 ? '#ef4444' : '#fb923c');
  // damage + gear + controls reminder
  panel(ctx, 944, py + 22, 150, 84, 12, '#101828', '#8a94a6', 2);
  text(ctx, 'AIRFRAME', 1019, py + 36, 10.5, '#94a3b8');
  panel(ctx, 962, py + 48, 114, 16, 8, '#1e293b', null);
  panel(ctx, 962, py + 48, Math.max(10, 114 * (1 - f.damage / 100)), 16, 8,
    f.damage > 65 ? '#ef4444' : f.damage > 35 ? '#fb923c' : '#4ade80', null);
  text(ctx, f.damage < 1 ? 'PRISTINE' : `${Math.round(100 - f.damage)}% sound`, 1019, py + 56, 11.5, '#0b1526');
  text(ctx, f.airborne ? 'GEAR ▼ fixed' : 'ON THE GROUND', 1019, py + 84, 11, '#bfdbfe');
  text(ctx, 'A/D roll · W/S pitch', 1186, py + 38, 12, '#cbd5e1');
  text(ctx, 'Shift/Ctrl throttle', 1186, py + 60, 12, '#cbd5e1');
  text(ctx, 'F flaps · C camera · H help', 1186, py + 82, 11, '#94a3b8');
  text(ctx, save.mouseSteer ? 'mouse steers too' : 'mouse steer off', 1186, py + 100, 10.5, '#64748b');
}

// ---------- scene ----------
function renderWorld(px, py, alt, hdg, pitch, roll, propAngle, planeScale = 1, damage = 0) {
  makeCam(px, py, alt, hdg, pitch);
  drawSky(hdg);
  drawTerrain(px, py);
  drawObjects(px, py);
  drawRings();
  drawTraffic(px, py);
  drawClouds(px, py);
  // ground shadow
  const ground = Math.max(terrainHeight(px, py), 0);
  const sp = project(px, py, ground);
  if (sp && alt - ground < 900) {
    const s = clamp(sp.scale * 210, 6, 300) * planeScale;
    ctx.globalAlpha = clamp(0.4 - (alt - ground) / 2600, 0.06, 0.4);
    ctx.fillStyle = '#0b1526';
    ctx.beginPath(); ctx.ellipse(sp.x, sp.y, s, s * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }
  drawRain();
  if (planeScale > 0) {
    const shakeX = G.flight ? (Math.random() - 0.5) * G.flight.shake * 14 : 0;
    const shakeY = G.flight ? (Math.random() - 0.5) * G.flight.shake * 10 : 0;
    drawAircraft(W / 2 + shakeX, H * 0.635 + shakeY, planeScale, roll, pitch, propAngle, { damage });
  }
}
function drawCockpit() {
  const f = G.flight;
  // windshield frame + nose + prop, gauges stay in the bottom panel
  ctx.fillStyle = 'rgba(10,16,30,.92)';
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, 66);
  ctx.quadraticCurveTo(W / 2, 118, 0, 66); ctx.closePath(); ctx.fill();
  ctx.fillRect(0, 0, 54, H); ctx.fillRect(W - 54, 0, 54, H);
  ctx.save();
  ctx.translate(W / 2, H - 96);
  const liv = livery();
  ctx.beginPath(); ctx.ellipse(0, 30, 210, 96, 0, Math.PI, Math.PI * 2);
  ctx.fillStyle = shade(liv.body, 0.9); ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,50,.5)'; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, -38, 250, 62, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(226,232,240,.12)'; ctx.fill();
  ctx.strokeStyle = 'rgba(226,232,240,.4)'; ctx.lineWidth = 3; ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const a = f.propAngle + i * Math.PI;
    ctx.save(); ctx.translate(0, -38); ctx.rotate(a); ctx.scale(1, 0.25);
    ctx.beginPath(); ctx.ellipse(128, 0, 128, 26, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(91,58,30,.8)'; ctx.fill();
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(0, -38, 17, 0, Math.PI * 2);
  ctx.fillStyle = '#facc15'; ctx.fill();
  ctx.restore();
  text(ctx, 'COCKPIT VIEW — C for chase', W / 2, 40, 13, '#fde68a');
}

// ---------- UI helpers ----------
function button(x, y, w, h, label, action, opts = {}) {
  const hover = G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  const disabled = !!opts.disabled;
  const bg = disabled ? 'rgba(51,65,85,.75)' : hover ? (opts.bgHover || '#b45309') : (opts.bg || 'rgba(146,64,14,.92)');
  panel(ctx, x, y, w, h, opts.r ?? 14, bg, disabled ? 'rgba(148,163,184,.5)' : (opts.stroke || '#fde68a'), 2.2);
  if (opts.sub) {
    text(ctx, label, x + w / 2, y + h / 2 - 11, opts.size || 18, disabled ? '#94a3b8' : '#ffffff');
    text(ctx, opts.sub, x + w / 2, y + h / 2 + 15, 12, disabled ? '#64748b' : '#fde68a', 'center', 700);
  } else {
    text(ctx, label, x + w / 2, y + h / 2 + 1, opts.size || 18, disabled ? '#94a3b8' : '#ffffff');
  }
  if (!disabled) G.buttons.push({ x, y, w, h, label, action });
  return hover;
}
function drawToastsBanners(dt) {
  G.toasts = G.toasts.filter((t) => (t.t += dt) < 4.2);
  G.toasts.forEach((t, i) => {
    const a = t.t > 3.6 ? 1 - (t.t - 3.6) / 0.6 : 1;
    ctx.globalAlpha = a;
    ctx.font = '800 15px Verdana, Geneva, sans-serif';
    const w = ctx.measureText(t.msg).width + 44;
    panel(ctx, W / 2 - w / 2, 196 + i * 44, w, 36, 18, 'rgba(8,20,38,.92)', t.color, 2);
    text(ctx, t.msg, W / 2, 214 + i * 44, 15, t.color);
    ctx.globalAlpha = 1;
  });
  G.banners = G.banners.filter((b) => (b.t += dt) < 3.4);
  const b = G.banners[G.banners.length - 1];
  if (b) {
    const a = b.t < 0.3 ? b.t / 0.3 : b.t > 2.8 ? 1 - (b.t - 2.8) / 0.6 : 1;
    ctx.globalAlpha = clamp(a, 0, 1);
    textShadow(ctx, b.big, W / 2, 252, 44, b.color);
    textShadow(ctx, b.small, W / 2, 290, 17, '#e2e8f0', 'center', 700);
    ctx.globalAlpha = 1;
  }
  G.floaters = G.floaters.filter((fl) => (fl.t += dt) < 1.7);
  for (const fl of G.floaters) {
    ctx.globalAlpha = 1 - fl.t / 1.7;
    textShadow(ctx, fl.s, fl.x, fl.y - fl.t * 52, 26, fl.color);
    ctx.globalAlpha = 1;
  }
  G.particles = G.particles.filter((p) => (p.t += dt) < p.life);
  for (const p of G.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.kind === 'spark' ? 130 : -26) * dt;
    const a = 1 - p.t / p.life;
    if (p.kind === 'puff') {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r + p.t * 16, 0, Math.PI * 2);
      ctx.fillStyle = `${p.color}${a * 0.35})`; ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.globalAlpha = a; ctx.fillStyle = p.color; ctx.fill(); ctx.globalAlpha = 1;
    }
  }
}

// ---------- screens ----------
function titleBackdrop(dt) {
  const c = G.titleCam;
  if (!G.shotFreeze) {
    c.hdg = (c.hdg + dt * 2.6) % 360;
    c.x += Math.sin(c.hdg * DEG) * dt * 62;
    c.y += Math.cos(c.hdg * DEG) * dt * 62;
    c.alt = 430 + Math.sin(G.time * 0.16) * 70;
    if (Math.abs(c.x) > 5200 || Math.abs(c.y) > 3800) { c.x = -5050; c.y = -3450; c.hdg = 52; }
  }
  G.weatherKey = G.titleWeather || 'dusk'; G.weather = WEATHERS[G.weatherKey];
  renderWorld(c.x, c.y, c.alt, c.hdg, Math.sin(G.time * 0.3) * 0.05, Math.sin(G.time * 0.42) * 0.30,
    G.time * 38, 1.06);
}
function drawTitle(dt) {
  titleBackdrop(dt);
  // title block
  panel(ctx, 44, 40, 560, 196, 22, 'rgba(8,20,38,.78)', 'rgba(250,204,21,.75)', 2.4);
  text(ctx, '✉ STORMPOST OF THE VESPER ISLES', 324, 72, 14, '#fde68a');
  textShadow(ctx, 'VESPER KESTREL', 324, 116, 52, '#ffffff');
  text(ctx, '— The Stormpost Run —', 324, 156, 21, '#fbbf24');
  wrap(ctx, 'Fly the mail between six island airstrips: thread the gold rings, ride the weather, and put her down gently on the approach lights.',
    324, 188, 500, 14.5, '#dbeafe', 20, 700);
  // season stats pills
  const pills = [`★ ${totalStars()} / 18 stars`, `✉ ${save.deliveries} delivered`, `◎ ${save.ringsTotal} rings`,
    `★ ${save.achievements.length} / ${ACHIEVEMENTS.length}`];
  let px = 52;
  ctx.font = '800 13.5px Verdana, Geneva, sans-serif';
  for (const p of pills) {
    const w = ctx.measureText(p).width + 30;
    panel(ctx, px, 252, w, 34, 17, 'rgba(8,20,38,.85)', 'rgba(147,197,253,.7)', 1.8);
    text(ctx, p, px + w / 2, 269, 13.5, '#e2e8f0');
    px += w + 10;
  }
  const nextLeg = Math.min(save.unlocked - 1, LEGS.length - 1);
  button(52, 306, 330, 62, save.deliveries ? '▶  CONTINUE THE POST' : '▶  START THE POST',
    () => startLeg(nextLeg), { sub: `${LEGS[nextLeg].name} · ${STRIPS[LEGS[nextLeg].from].name} → ${STRIPS[LEGS[nextLeg].to].name}`, size: 20 });
  button(398, 306, 206, 62, 'ROUTE MAP', () => { G.screen = 'map'; }, { size: 18 });
  const today = new Date().toISOString().slice(0, 10);
  button(52, 382, 262, 54, save.dailyDone === today ? 'DAILY RUN ✓ done' : 'DAILY RUN',
    () => startDaily(), { bg: 'rgba(8,90,110,.92)', bgHover: '#0e7490', stroke: '#a5f3fc', size: 17 });
  button(328, 382, 276, 54, 'FREE FLIGHT', () => startFree(),
    { bg: 'rgba(20,90,50,.92)', bgHover: '#15803d', stroke: '#bbf7d0', size: 17 });
  button(52, 450, 168, 48, '★ Trophies', () => { G.prevScreen = 'title'; G.screen = 'achievements'; },
    { bg: 'rgba(60,40,110,.92)', bgHover: '#6d28d9', stroke: '#ddd6fe', size: 16 });
  button(232, 450, 168, 48, '✈ How to fly', () => { G.prevScreen = 'title'; G.screen = 'help'; },
    { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 16 });
  button(412, 450, 192, 48, save.muted ? 'Sound: off' : 'Sound: on', () => {
    save.muted = !save.muted; audio.setMuted(save.muted); persist();
  }, { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 16 });
  // difficulty + livery selectors
  panel(ctx, 52, 514, 552, 118, 18, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.6)', 1.8);
  text(ctx, 'DIFFICULTY', 76, 538, 12, '#94a3b8', 'left');
  DIFFICULTIES.forEach((d, i) => {
    button(76 + i * 128, 552, 120, 38, d.name, () => { save.difficulty = i; persist(); },
      { size: 15, bg: save.difficulty === i ? '#b45309' : 'rgba(51,65,85,.9)',
        bgHover: '#92400e', stroke: save.difficulty === i ? '#fde68a' : '#64748b' });
  });
  text(ctx, diff().desc, 76, 606, 12.5, '#bfdbfe', 'left', 700);
  text(ctx, 'LIVERY', 472, 538, 12, '#94a3b8', 'left');
  LIVERIES.forEach((l, i) => {
    const locked = totalStars() < l.stars;
    const bx = 470 + i * 27;
    ctx.beginPath(); ctx.arc(bx + 12, 571, 11.5, 0, Math.PI * 2);
    ctx.fillStyle = locked ? '#334155' : l.body; ctx.fill();
    ctx.strokeStyle = save.livery === i ? '#fde68a' : 'rgba(255,255,255,.6)';
    ctx.lineWidth = save.livery === i ? 3.4 : 1.6; ctx.stroke();
    if (locked) text(ctx, '×', bx + 12, 571, 13, '#94a3b8');
    if (!locked) G.buttons.push({ x: bx, y: 556, w: 27, h: 30, label: l.name,
      action: () => { save.livery = i; persist(); toast(`Livery: ${l.name}`, '#fde68a'); } });
  });
  text(ctx, `${livery().name}${totalStars() < 16 ? ` · next at ${LIVERIES.find((l) => totalStars() < l.stars)?.stars ?? ''}★` : ''}`,
    472, 606, 11.5, '#bfdbfe', 'left', 700);
  // controls strip
  panel(ctx, 700, 646, 536, 52, 14, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.55)', 1.6);
  text(ctx, 'A/D or arrow keys roll · W/S pitch · Shift/Ctrl throttle · F flaps · C camera', 968, 664, 13, '#e2e8f0');
  text(ctx, save.mouseSteer ? 'Mouse steers too · wheel = throttle · M mute · P pause' : 'Mouse steer OFF (T toggles) · M mute · P pause',
    968, 686, 12, '#94a3b8', 'center', 700);
}
function drawMap(dt) {
  titleBackdrop(dt);
  panel(ctx, 36, 30, 720, 660, 22, 'rgba(8,20,38,.9)', 'rgba(250,204,21,.7)', 2.4);
  text(ctx, 'THE STORMPOST ROUTE', 396, 66, 27, '#fde68a');
  text(ctx, `Six airstrips · ★ ${totalStars()} / 18 · ${save.deliveries} satchels delivered`, 396, 96, 14, '#bfdbfe', 'center', 700);
  const x0 = 76, y0 = 128, w = 640, h = 470;
  panel(ctx, x0, y0, w, h, 16, '#0d2c4d', 'rgba(147,197,253,.6)', 1.8);
  const mx = (wx) => x0 + 18 + ((wx - WORLD.minX) / (WORLD.maxX - WORLD.minX)) * (w - 36);
  const my = (wy) => y0 + h - 18 - ((wy - WORLD.minY) / (WORLD.maxY - WORLD.minY)) * (h - 36);
  for (let ix = 0; ix < 64; ix++) for (let iy = 0; iy < 46; iy++) {
    const wx = WORLD.minX + (ix / 63) * (WORLD.maxX - WORLD.minX);
    const wy = WORLD.minY + (iy / 45) * (WORLD.maxY - WORLD.minY);
    const th = terrainHeight(wx, wy);
    if (th < 1) continue;
    ctx.fillStyle = th > 300 ? '#f1f5f9' : th > 170 ? '#8d8fa3' : th > 90 ? '#5b9455' : '#69a84f';
    ctx.fillRect(mx(wx) - 4.6, my(wy) - 4.6, 9.2, 9.2);
  }
  // route chain
  ctx.strokeStyle = 'rgba(250,204,21,.9)'; ctx.lineWidth = 3; ctx.setLineDash([9, 7]);
  ctx.beginPath();
  LEGS.forEach((leg, i) => {
    const a = STRIPS[leg.from], b = STRIPS[leg.to];
    if (i === 0) ctx.moveTo(mx(a.x), my(a.y));
    ctx.quadraticCurveTo(mx((a.x + b.x) / 2 + 500), my((a.y + b.y) / 2 - 500), mx(b.x), my(b.y));
  });
  ctx.stroke(); ctx.setLineDash([]);
  STRIPS.forEach((s, i) => {
    const x = mx(s.x), y = my(s.y);
    ctx.save(); ctx.translate(x, y); ctx.rotate(s.hdg * DEG);
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(-3.4, -13, 6.8, 26);
    ctx.restore();
    ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fillStyle = s.hue; ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.6; ctx.stroke();
    text(ctx, `${i + 1}`, x, y + 1, 15, '#0b1526');
    panel(ctx, x - 58, y + 20, 116, 24, 12, 'rgba(8,20,38,.88)', 'rgba(255,255,255,.45)', 1.2);
    text(ctx, s.name, x, y + 32, 12.5, '#ffffff');
  });
  // little plane on the route
  const t = (G.time * 0.014) % 1;
  const legF = t * LEGS.length, li = Math.floor(legF) % LEGS.length, lt = legF - Math.floor(legF);
  const la = STRIPS[LEGS[li].from], lb = STRIPS[LEGS[li].to];
  const pxx = mx(lerp(la.x, lb.x, lt)), pyy = my(lerp(la.y, lb.y, lt));
  ctx.save(); ctx.translate(pxx, pyy); ctx.rotate(Math.atan2(lb.x - la.x, -(lb.y - la.y)));
  text(ctx, '✈', 0, 0, 26, '#fde68a'); ctx.restore();
  text(ctx, 'N ↑', x0 + w - 34, y0 + 26, 15, '#fde68a');
  button(76, 618, 200, 50, 'Title', () => { G.screen = 'title'; },
    { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 17 });
  button(292, 618, 200, 50, 'Daily Run', () => startDaily(),
    { bg: 'rgba(8,90,110,.92)', bgHover: '#0e7490', stroke: '#a5f3fc', size: 17 });
  button(508, 618, 200, 50, 'Free Flight', () => startFree(),
    { bg: 'rgba(20,90,50,.92)', bgHover: '#15803d', stroke: '#bbf7d0', size: 17 });
  // leg cards
  panel(ctx, 780, 30, 464, 660, 22, 'rgba(8,20,38,.9)', 'rgba(147,197,253,.65)', 2.2);
  text(ctx, 'CAMPAIGN LEGS', 1012, 62, 21, '#ffffff');
  LEGS.forEach((leg, i) => {
    const y = 88 + i * 97;
    const locked = i + 1 > save.unlocked;
    const stars = save.stars[i] || 0;
    panel(ctx, 800, y, 424, 86, 16, locked ? 'rgba(30,41,59,.85)' : 'rgba(16,42,72,.92)',
      locked ? 'rgba(100,116,139,.6)' : STRIPS[leg.to].hue, 2);
    text(ctx, `${i + 1}. ${leg.name}`, 820, y + 22, 16.5, locked ? '#94a3b8' : '#ffffff', 'left');
    for (let si = 0; si < 3; si++) text(ctx, '★', 1152 + si * 24, y + 22, 19, si < stars ? '#facc15' : '#3f4c63');
    text(ctx, `${STRIPS[leg.from].name} → ${STRIPS[leg.to].name} · ${WEATHERS[leg.weather].name} · ${leg.rings} rings`,
      820, y + 46, 12.5, '#bfdbfe', 'left', 700);
    text(ctx, locked ? 'Locked — deliver the previous leg to unlock'
      : save.best[i] ? `Best ${fmt(save.best[i])} · par ${Math.floor(leg.par / 60)}:${String(leg.par % 60).padStart(2, '0')}`
      : `Par ${Math.floor(leg.par / 60)}:${String(leg.par % 60).padStart(2, '0')} · not yet delivered`,
      820, y + 68, 12, '#94a3b8', 'left', 700);
    if (!locked) G.buttons.push({ x: 800, y, w: 424, h: 86, label: leg.name, action: () => startLeg(i) });
  });
}
function drawHelp() {
  titleBackdrop(0);
  panel(ctx, 190, 44, 900, 632, 24, 'rgba(8,20,38,.94)', 'rgba(250,204,21,.75)', 2.4);
  text(ctx, '✈  HOW TO FLY THE STORMPOST', 640, 86, 30, '#fde68a');
  const lines = [
    ['The job', 'Take off, thread every gold ring in order (the arrow + minimap point the way), then land at the destination strip. Score comes from ring accuracy and chains, a gentle touchdown, time under par and fuel to spare.'],
    ['Controls', 'Arrow keys or A / D — roll (bank to turn)      W / S or Up / Down — pitch (Up climbs)\nShift / Ctrl (or R / V, mouse wheel, 0–9) — throttle      F — flaps (slow, floaty landings)\nB or Space — brakes on the ground      C — chase / cockpit camera      T — mouse steering on/off\nP / Esc — pause      H — this help      M — mute'],
    ['Takeoff', 'Full throttle (Shift), let her roll past ~85 kt, then ease Up to rotate. Climb away and chase ring 1.'],
    ['Landing', 'Slow to ~95 kt, flaps down (F), line up with the approach lights. Keep the GLIDE diamond centred and the PAPI lights two-white-two-red. Flare just above the runway: a sink under 1.2 m/s is a "butter" landing. Too fast, too steep or sideways bends the airframe — or worse.'],
    ['Weather & wind', 'Dusk and aurora legs light the towns and runways; storms bring rain, gusts and turbulence. The wind readout and windsock tell you the crosswind — crab into it on final.'],
    ['Stall & fuel', 'Too slow with the nose high and she stalls: nose down, power on. Fuel burns with throttle; run dry and you glide — pick a field and pray.'],
    ['Progression', 'Deliver legs to unlock the next, earn up to 3 stars each (deliver · most rings · smooth landing) and unlock liveries at 3 / 7 / 12 / 16 stars. The Daily Run is seeded by date; Free Flight is an air-start sandbox with a graded landing.'],
  ];
  let y = 128;
  for (const [head, body] of lines) {
    text(ctx, head, 240, y, 16, '#fbbf24', 'left');
    const n = wrap(ctx, body, 240, y + 24, 800, 13.5, '#dbeafe', 19, 700, 'left');
    y += 30 + n * 19 + 14;
  }
  button(490, 612, 300, 50, G.prevScreen === 'flight' ? '▶ Back to the flight' : '← Back',
    () => { G.screen = G.prevScreen === 'flight' ? 'flight' : G.prevScreen; }, { size: 17 });
}
function drawAchievements() {
  titleBackdrop(0);
  panel(ctx, 140, 40, 1000, 640, 24, 'rgba(8,20,38,.94)', 'rgba(221,214,254,.7)', 2.4);
  text(ctx, `🏆  STORMPOST TROPHIES  ·  ${save.achievements.length} / ${ACHIEVEMENTS.length}`, 640, 82, 28, '#ddd6fe');
  ACHIEVEMENTS.forEach(([id, name, desc], i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 176 + col * 316, y = 122 + row * 78;
    const got = save.achievements.includes(id);
    panel(ctx, x, y, 300, 66, 14, got ? 'rgba(80,60,10,.9)' : 'rgba(30,41,59,.85)',
      got ? '#facc15' : 'rgba(100,116,139,.55)', 1.8);
    text(ctx, got ? '★' : '☆', x + 28, y + 33, 26, got ? '#facc15' : '#64748b');
    text(ctx, name, x + 56, y + 22, 15, got ? '#ffffff' : '#94a3b8', 'left');
    wrap(ctx, desc, x + 56, y + 44, 232, 11.5, got ? '#fde68a' : '#64748b', 15, 700, 'left');
  });
  button(490, 612, 300, 50, '← Back', () => { G.screen = G.prevScreen; }, { size: 17 });
}
function drawPause() {
  drawFlightScene(0);
  ctx.fillStyle = 'rgba(4,10,24,.62)'; ctx.fillRect(0, 0, W, H);
  panel(ctx, 440, 150, 400, 420, 24, 'rgba(8,20,38,.96)', 'rgba(250,204,21,.8)', 2.6);
  text(ctx, '⏸  PAUSED', 640, 202, 34, '#fde68a');
  const f = G.flight;
  if (f) text(ctx, `${STRIPS[f.from].name} → ${STRIPS[f.to].name} · score ${fmt(f.score)}`, 640, 240, 14, '#bfdbfe', 'center', 700);
  button(500, 272, 280, 54, '▶  Resume', () => { G.screen = 'flight'; }, { size: 19 });
  button(500, 340, 280, 54, '↻  Restart leg', () => restartFlight(),
    { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 18 });
  button(500, 408, 280, 54, '✈  How to fly', () => { G.prevScreen = 'flight'; G.screen = 'help'; },
    { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 18 });
  button(500, 476, 280, 54, 'Abandon to map', () => { audio.flight(0, 0, false); G.screen = 'map'; },
    { bg: 'rgba(90,30,30,.92)', bgHover: '#b91c1c', stroke: '#fecaca', size: 18 });
}
function restartFlight() {
  const f = G.flight;
  if (!f) { G.screen = 'map'; return; }
  if (f.mode === 'campaign') startLeg(f.legIndex);
  else if (f.mode === 'daily') startDaily();
  else startFree();
}
function drawResults(dt) {
  const r = G.result, f = G.flight;
  if (f) renderWorld(f.x, f.y, Math.max(f.alt, STRIPS[f.to].elev + 160), f.hdg, 0, 0, G.time * 20, 1.02, f.damage);
  else titleBackdrop(dt);
  ctx.fillStyle = 'rgba(4,10,24,.45)'; ctx.fillRect(0, 0, W, H);
  panel(ctx, 300, 36, 680, 648, 26, 'rgba(8,20,38,.94)', r.delivered ? 'rgba(74,222,128,.85)' : 'rgba(248,113,113,.8)', 2.8);
  text(ctx, r.delivered ? '✉  SATCHEL DELIVERED!' : r.reason === 'Hard impact' || r.reason === 'Ditched in the sea' || r.reason === 'Airframe written off' ? 'CRASHED' : '✉  POST NOT DELIVERED',
    640, 84, 34, r.delivered ? '#4ade80' : '#fca5a5');
  text(ctx, `${STRIPS[r.from].name} → ${STRIPS[r.to].name} · ${r.reason}`, 640, 118, 15, '#bfdbfe', 'center', 700);
  // grade medallion
  ctx.beginPath(); ctx.arc(430, 196, 56, 0, Math.PI * 2);
  const gg = ctx.createRadialGradient(412, 178, 8, 430, 196, 58);
  gg.addColorStop(0, '#fde68a'); gg.addColorStop(1, '#b45309');
  ctx.fillStyle = gg; ctx.fill();
  ctx.strokeStyle = '#fff7cc'; ctx.lineWidth = 3.4; ctx.stroke();
  text(ctx, r.grade, 430, 198, 58, '#451a03');
  text(ctx, 'GRADE', 430, 266, 12, '#94a3b8');
  if (r.mode === 'campaign') {
    for (let si = 0; si < 3; si++) text(ctx, '★', 592 + si * 48, 182, 46, si < r.stars ? '#facc15' : '#3f4c63');
    text(ctx, r.newUnlock ? 'Next leg unlocked!' : r.delivered ? 'Leg delivered' : 'No stars — deliver to earn them',
      640, 222, 15, r.newUnlock ? '#4ade80' : '#bfdbfe', 'center', 700);
  } else {
    text(ctx, r.mode === 'daily' ? 'Daily Run' : 'Free Flight', 640, 190, 24, '#a5f3fc');
  }
  text(ctx, fmt(r.total), 828, 190, 46, '#ffffff');
  text(ctx, 'TOTAL SCORE', 828, 228, 12, '#94a3b8');
  const mm = Math.floor(r.elapsed / 60), ss = Math.floor(r.elapsed % 60);
  const rows = [
    [`◎ Rings threaded  ${r.ringsHit}/${r.ringsTotal}  (best chain ×${r.bestCombo})`, fmt(r.ringScore)],
    [`Landing ${r.touchdown ? `· sink ${r.touchdown.sink.toFixed(1)} m/s · ${Math.round(r.touchdown.speed * 1.944)} kt${r.touchdown.onRunway ? '' : ' · off-runway'}` : ''}`, fmt(r.landingScore)],
    ['Time bonus', `+${fmt(r.timeBonus)}`],
    ['Fuel to spare', `+${fmt(r.fuelBonus)}`],
    [`Airframe damage ${Math.round(r.damage)}%`, `−${fmt(r.dmgPenalty)}`],
    [`Flight time ${mm}:${String(ss).padStart(2, '0')}`, ''],
  ];
  rows.forEach(([label, val], i) => {
    const y = 306 + i * 40;
    if (i % 2 === 0) panel(ctx, 356, y - 17, 568, 36, 10, 'rgba(30,50,90,.55)', null);
    text(ctx, label, 376, y, 15, '#dbeafe', 'left', 700);
    if (val) text(ctx, val, 904, y, 16, '#fde68a', 'right');
  });
  const tip = r.delivered
    ? (r.landingScore < 900 ? 'Tip: flaps (F) and a slower final make for a softer, richer touchdown.'
      : r.ringsHit < r.ringsTotal ? 'Tip: the gold ring pulses — line up early and fly the arrow.'
      : 'A proper stormpost run. The isles thank you.')
    : 'Tip: slow down early, flaps down, keep the GLIDE diamond centred and flare at the threshold.';
  wrap(ctx, tip, 640, 562, 580, 13.5, '#94a3b8', 18, 700);
  const hasNext = r.mode === 'campaign' && r.delivered && r.legIndex + 1 < LEGS.length;
  if (hasNext) {
    button(356, 596, 272, 56, `▶ Next: ${LEGS[r.legIndex + 1].name.split(' ').slice(0, 2).join(' ')}…`,
      () => startLeg(r.legIndex + 1), { size: 17 });
    button(644, 596, 130, 56, '↻ Retry', () => restartFlight(),
      { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 17 });
    button(790, 596, 134, 56, 'Map', () => { G.screen = 'map'; },
      { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 17 });
  } else {
    button(356, 596, 272, 56, '↻  Fly it again', () => restartFlight(), { size: 18 });
    button(644, 596, 280, 56, 'Route map', () => { G.screen = 'map'; },
      { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 18 });
  }
}
function drawFlightScene(dt) {
  const f = G.flight;
  if (!f) { drawTitle(dt); return; }
  if (f.camera === 'cockpit') {
    renderWorld(f.x, f.y, f.alt, f.hdg, f.pitch, 0, f.propAngle, 0, f.damage);
    drawCockpit();
  } else {
    renderWorld(f.x, f.y, f.alt, f.hdg, f.pitch, f.roll, f.propAngle, 1, f.damage);
  }
  drawHUD();
}

// ---------- input ----------
function canvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) / rect.width * W, y: (e.clientY - rect.top) / rect.height * H };
}
canvas.addEventListener('mousemove', (e) => {
  const p = canvasPos(e);
  G.mouse.x = p.x; G.mouse.y = p.y; G.mouse.lastMove = performance.now();
});
canvas.addEventListener('mousedown', (e) => {
  audio.ensure();
  const p = canvasPos(e);
  G.mouse.x = p.x; G.mouse.y = p.y; G.mouse.down = true;
  const b = [...G.buttons].reverse().find((btn) => p.x >= btn.x && p.x <= btn.x + btn.w && p.y >= btn.y && p.y <= btn.y + btn.h);
  if (b) { audio.click(); b.action(); }
});
window.addEventListener('mouseup', () => { G.mouse.down = false; });
canvas.addEventListener('wheel', (e) => {
  if (G.screen === 'flight' && G.flight) {
    e.preventDefault();
    G.flight.throttle = clamp(G.flight.throttle - Math.sign(e.deltaY) * 0.06, 0, 1);
  }
}, { passive: false });
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  audio.ensure();
  if (e.repeat) { G.keys[e.code] = true; return; }
  G.keys[e.code] = true;
  const f = G.flight;
  if (e.code === 'KeyM') { save.muted = !save.muted; audio.setMuted(save.muted); persist(); toast(save.muted ? 'Sound: off' : 'Sound: on', '#cbd5e1'); }
  if (e.code === 'KeyT' && G.screen === 'flight') {
    save.mouseSteer = !save.mouseSteer; persist();
    toast(save.mouseSteer ? 'Mouse steering ON' : 'Mouse steering OFF — keys only', '#bfdbfe');
  }
  if ((e.code === 'KeyP' || e.code === 'Escape')) {
    if (G.screen === 'flight') G.screen = 'pause';
    else if (G.screen === 'pause') G.screen = 'flight';
    else if (G.screen === 'help' || G.screen === 'achievements') G.screen = G.prevScreen;
    else if (G.screen === 'map') G.screen = 'title';
  }
  if (e.code === 'KeyH') {
    if (G.screen === 'flight' || G.screen === 'title') { G.prevScreen = G.screen; G.screen = 'help'; }
    else if (G.screen === 'help') G.screen = G.prevScreen;
  }
  if (G.screen === 'flight' && f) {
    if (e.code === 'KeyC') { f.camera = f.camera === 'chase' ? 'cockpit' : 'chase'; toast(f.camera === 'cockpit' ? 'Cockpit view' : 'Chase view', '#bfdbfe'); }
    if (e.code === 'KeyF') { f.flaps = !f.flaps; toast(f.flaps ? 'Flaps down' : 'Flaps up', '#bfdbfe'); audio.click(); }
    if (/^Digit[0-9]$/.test(e.code)) f.throttle = Number(e.code.slice(5)) / 9;
  }
  if (e.code === 'Enter') {
    if (G.screen === 'title') startLeg(Math.min(save.unlocked - 1, LEGS.length - 1));
    else if (G.screen === 'results') restartFlight();
  }
});
window.addEventListener('keyup', (e) => { G.keys[e.code] = false; });
window.addEventListener('blur', () => { G.keys = {}; if (G.screen === 'flight' && !G.shot) G.screen = 'pause'; });

// ---------- screenshot staging ----------
function stageShot(name) {
  G.shot = name; G.shotFreeze = true;
  G.banners = []; G.toasts = [];
  if (name === 'cover') {
    startLeg(0, true);
    const f = G.flight, r = f.rings[0];
    // 750 m short of ring 1, banked over the Gullhaven coast at dusk
    f.x = r.x - Math.sin(r.hdg * DEG) * 650;
    f.y = r.y - Math.cos(r.hdg * DEG) * 650;
    f.alt = r.alt + 12; f.hdg = r.hdg; f.roll = -0.34; f.pitch = 0.05;
    f.speed = 71; f.throttle = 0.78; f.score = 1450; f.elapsed = 64;
    f.windNow = { dir: 235, speed: 6 };
  } else if (name === 'approach') {
    startLeg(0, true);
    const f = G.flight, dest = STRIPS[f.to], ends = runwayEnds(dest);
    f.rings.forEach((r) => { r.done = true; });
    f.ringIdx = f.rings.length; f.ringsHit = f.rings.length; f.objective = 'land';
    const dist = 950;
    f.x = ends.a.x - ends.f.x * dist + ends.r.x * 60;
    f.y = ends.a.y - ends.f.y * dist + ends.r.y * 60;
    f.alt = dest.elev + Math.tan(3.2 * DEG) * dist + 34;
    f.hdg = dest.hdg - 2; f.roll = 0.07; f.pitch = -0.045;
    f.speed = 47; f.throttle = 0.34; f.flaps = true; f.vspeed = -2.6;
    f.score = 5920; f.elapsed = 196; f.fuel = f.fuelMax * 0.42;
    f.windNow = { dir: 250, speed: 5 };
  } else if (name === 'aurora') {
    startLeg(3, true);
    const f = G.flight;
    f.rings[0].done = true; f.rings[1].done = true;
    f.ringIdx = 2; f.ringsHit = 2; f.combo = 2; f.bestCombo = 2;
    const r = f.rings[2];
    f.x = r.x - Math.sin(r.hdg * DEG) * 720;
    f.y = r.y - Math.cos(r.hdg * DEG) * 720;
    f.alt = r.alt + 18; f.hdg = r.hdg; f.roll = 0.30; f.pitch = 0.03;
    f.speed = 74; f.throttle = 0.82; f.score = 2875; f.elapsed = 118;
    f.windNow = { dir: 310, speed: 4 };
  } else if (name === 'storm') {
    startLeg(2, true);
    const f = G.flight, r = f.rings[1];
    f.rings[0].done = true; f.ringIdx = 1; f.ringsHit = 1; f.combo = 1;
    f.x = r.x - Math.sin(r.hdg * DEG) * 820;
    f.y = r.y - Math.cos(r.hdg * DEG) * 820;
    f.alt = r.alt + 10; f.hdg = r.hdg; f.roll = -0.22; f.pitch = 0.02;
    f.speed = 69; f.throttle = 0.88; f.score = 1730; f.elapsed = 92;
    f.windNow = { dir: 200, speed: 14 };
  } else if (name === 'map') {
    save.unlocked = 5; save.stars = { 0: 3, 1: 3, 2: 2, 3: 2 };
    save.best = { 0: 7240, 1: 6890, 2: 5410, 3: 6020 };
    save.deliveries = 9; save.ringsTotal = 58;
    G.screen = 'map';
  } else if (name === 'title') {
    save.stars = { 0: 3, 1: 2 }; save.deliveries = 6; save.ringsTotal = 41;
    save.achievements = ACHIEVEMENTS.slice(0, 7).map((a) => a[0]);
    G.screen = 'title';
  } else if (name === 'results') {
    startLeg(0, true);
    const f = G.flight;
    f.rings.forEach((r) => { r.done = true; });
    f.ringIdx = f.rings.length; f.ringsHit = f.rings.length; f.bestCombo = 6;
    f.ringScore = 5120; f.score = 5120; f.elapsed = 188; f.damage = 4;
    f.touchdown = { sink: 0.9, speed: 44, onRunway: true, across: 6, along: 40, alignErr: 2, water: false, atDest: true, fuelOut: false };
    f.landingScore = 1760; f.score += 1760; f.landed = true;
    G.result = { delivered: true, reason: 'Delivered', total: 7412, grade: 'A', stars: 3,
      timeBonus: 132, fuelBonus: 96, dmgPenalty: 36, ringScore: 5120, landingScore: 1760,
      ringsHit: 6, ringsTotal: 6, bestCombo: 6, elapsed: 188, damage: 4,
      touchdown: f.touchdown, mode: 'campaign', legIndex: 0, from: f.from, to: f.to, newUnlock: true };
    G.screen = 'results';
  }
  G.banners = []; G.toasts = []; G.floaters = [];
  if (G.flight) G.flight.propAngle = 0.7;
  requestAnimationFrame(() => { window.__shotReady = true; });
}

// ---------- main loop ----------
let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  G.time += dt;
  G.buttons = [];
  G.mouse.active = performance.now() - (G.mouse.lastMove || 0) < 5000;
  // storm lightning
  G.lightning = Math.max(0, G.lightning - dt * 5);
  if (G.weather.rain && G.screen === 'flight' && Math.random() < dt * 0.14) {
    G.lightning = 0.8 + Math.random() * 0.5;
    setTimeout(() => audio.thunder(), 350 + Math.random() * 900);
  }
  if (G.screen === 'flight') {
    if (!G.shotFreeze) stepFlight(dt);
    else if (G.flight) G.flight.propAngle += dt * 34;
    drawFlightScene(dt);
    const f = G.flight;
    if (f && f.endTimer > 0 && !G.shotFreeze) {
      f.endTimer -= dt;
      if (f.endTimer <= 0) { G.screen = 'results'; announce(G.result.delivered ? 'Satchel delivered.' : G.result.reason); }
    }
  } else if (G.screen === 'title') drawTitle(dt);
  else if (G.screen === 'map') drawMap(dt);
  else if (G.screen === 'help') drawHelp();
  else if (G.screen === 'achievements') drawAchievements();
  else if (G.screen === 'pause') drawPause();
  else if (G.screen === 'results') drawResults(dt);
  drawToastsBanners(G.shotFreeze ? 0 : dt);
  requestAnimationFrame(frame);
}

const shotParam = new URLSearchParams(location.search).get('shot');
if (shotParam) stageShot(shotParam);
announce('Vesper Kestrel — The Stormpost Run. Press Enter to start the post, or choose a leg on the route map.');
requestAnimationFrame(frame);

// test / automation handle
window.__game = {
  get screen() { return G.screen; },
  get flight() { return G.flight; },
  get result() { return G.result; },
  get buttons() { return G.buttons; },
  get save() { return save; },
  legs: LEGS.length, strips: STRIPS.length, achievements: ACHIEVEMENTS.length,
  startLeg, startDaily, startFree, stageShot,
  goto(s) { G.screen = s; },
  state() {
    const f = G.flight;
    return { screen: G.screen, mode: f?.mode, objective: f?.objective,
      x: f?.x, y: f?.y, alt: f?.alt, hdg: f?.hdg, speed: f?.speed, throttle: f?.throttle,
      airborne: f?.airborne, ringIdx: f?.ringIdx, ringsHit: f?.ringsHit, score: f?.score,
      fuel: f?.fuel, damage: f?.damage, landed: f?.landed, crashed: f?.crashed,
      result: G.result ? { delivered: G.result.delivered, total: G.result.total, grade: G.result.grade } : null };
  },
};
