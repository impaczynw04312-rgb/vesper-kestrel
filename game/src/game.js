// Vesper Kestrel — The Stormpost Run. An original flight game: chase view over
// the Vesper Isles, thread the mail rings, land the satchel. Canvas 2D with a
// projected terrain mesh; everything procedural, zero network requests.
import { clamp, lerp, DEG, angDiff, rr, panel, text, textShadow, wrap, mix, shade, fmt, compassName, mulberry32, hashStr, hash2 } from './util.js';
import { STRIPS, TOWNS, LIGHTHOUSE, WINDMILLS, WEATHERS, LEGS, DIFFICULTIES, LIVERIES, ACHIEVEMENTS, CARGO, CONTRACT_KINDS, UPGRADES, HARBORS, BRIDGES, RAIL_LOOP, SHIP_LANE, TRAFFIC_CALLSIGNS, PAINT_COLORS, DECALS, RESCUE_CALLS, terrainHeight, terrainColor, runwayEnds, buildScatter, makeRings, WORLD } from './world.js';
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
  difficulty: 1, livery: 0, muted: false, mouseSteer: true, dailyDone: '',
  coins: 150, earnedTotal: 0, contractsDone: 0, eventsHandled: 0, nearMisses: 0,
  upgrades: { engine: 0, wing: 0, tank: 0, armor: 0 }, log: [], bestTrial: 0,
  paint: { body: null, trim: null, decal: 0 }, decalsOwned: [0],
  rescues: 0, choicesMade: 0, bestLanding: null, bestDrop: 0, deckLandings: 0, gateBest: 0 };
try { const raw = localStorage.getItem(SAVE_KEY);
  if (raw) { const p = JSON.parse(raw); save = { ...save, ...p,
    upgrades: { ...save.upgrades, ...(p.upgrades || {}) },
    paint: { ...save.paint, ...(p.paint || {}) } }; }
} catch (e) { /* fresh */ }
const upg = (id) => clamp(save.upgrades[id] || 0, 0, 3);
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
  traffic: [], stormCells: [], radio: [], radioAt: 0, sunDrop: 0,
};
const diff = () => DIFFICULTIES[save.difficulty];
// base livery (star-unlocked) with paint-shop overrides on top
const livery = () => {
  const base = LIVERIES[clamp(save.livery, 0, LIVERIES.length - 1)];
  return { ...base, body: save.paint.body || base.body, trim: save.paint.trim || base.trim,
    decal: save.paint.decal || 0 };
};
// dynamic light: the clock slides on as you fly, so dusk deepens into night
// and dawn brightens — town/runway lamps answer to this, not the static table
const darkLevel = () => clamp(G.weather.dark + (G.screen === 'flight' || G.flight ? G.sunDrop * 0.34 : 0)
  - (G.weatherKey === 'dawn' ? G.sunDrop * 0.30 : 0), 0, 0.95);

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

// ---------- v2 systems: contracts, traffic, storm cells, radio, emergencies ----------
function makeContracts() {
  const today = new Date().toISOString().slice(0, 10);
  const rng = mulberry32(hashStr('vesper-contracts-' + today));
  const list = [];
  for (let i = 0; i < 5; i++) {
    const from = Math.floor(rng() * 6);
    let to = Math.floor(rng() * 6); if (to === from) to = (to + 1 + Math.floor(rng() * 5)) % 6;
    const kind = CONTRACT_KINDS[Math.floor(rng() * CONTRACT_KINDS.length)];
    const cargo = CARGO[Math.floor(rng() * CARGO.length)];
    const dist = Math.hypot(STRIPS[to].x - STRIPS[from].x, STRIPS[to].y - STRIPS[from].y);
    const rings = 5 + Math.floor(rng() * 4);
    const wk = ['noon', 'dusk', 'storm', 'aurora', 'dawn'][Math.floor(rng() * 5)];
    list.push({ id: i, from, to, kind: kind.id, kindName: kind.name, note: kind.note,
      cargo: cargo[0], icon: cargo[1], rings, weather: wk,
      pay: Math.round((55 + dist / 42) * kind.payMul / 5) * 5,
      par: Math.round(dist / 34 + rings * 22), dist });
  }
  return list;
}
let contractBoard = makeContracts();
function radioSay(msg) {
  G.radio.push({ msg, t: 0 });
  if (G.radio.length > 3) G.radio.shift();
  audio.radio();
}
function initTraffic(seed) {
  const rng = mulberry32(seed);
  G.traffic = TRAFFIC_CALLSIGNS.map((callsign, i) => {
    const a = Math.floor(rng() * 6);
    let b = Math.floor(rng() * 6); if (b === a) b = (b + 2) % 6;
    return { callsign, a, b, phase: rng(), speed: 52 + rng() * 26,
      alt: 380 + rng() * 520, hue: ['#38bdf8', '#f59e0b', '#a3e635', '#fb7185', '#c084fc', '#facc15'][i % 6],
      nearCool: 0 };
  });
}
function trafficPos(tp, t) {
  if (tp.fixed) return tp.fixed; // screenshot staging pins a plane in frame
  const A = STRIPS[tp.a], B = STRIPS[tp.b];
  const len = Math.hypot(B.x - A.x, B.y - A.y);
  const cycle = (len * 2) / tp.speed;
  let u = ((t / cycle + tp.phase) % 1 + 1) % 1;
  const back = u > 0.5;
  if (back) u = 1 - u;
  u *= 2;
  const sway = Math.sin(u * Math.PI) * 420;
  const px = -(B.y - A.y) / len, py = (B.x - A.x) / len;
  return { x: lerp(A.x, B.x, u) + px * sway, y: lerp(A.y, B.y, u) + py * sway,
    alt: tp.alt + Math.sin(u * Math.PI) * 160,
    hdg: (Math.atan2((B.x - A.x) * (back ? -1 : 1), (B.y - A.y) * (back ? -1 : 1)) / DEG + 360) % 360 };
}
function initStormCells(from, to, weatherKey, seed, fromPt) {
  const rng = mulberry32(seed ^ 0x9e37);
  const count = weatherKey === 'storm' ? 3 : weatherKey === 'aurora' ? 1 : 2;
  const A = fromPt || STRIPS[from], B = STRIPS[to];
  G.stormCells = [];
  for (let i = 0; i < count; i++) {
    const u = 0.25 + rng() * 0.55;
    const off = (rng() - 0.5) * 2600;
    const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
    let cx = lerp(A.x, B.x, u) + (-dy / len) * off;
    let cy = lerp(A.y, B.y, u) + (dx / len) * off;
    // keep cells off the destination final approach (fair landing, still en route)
    const dDest = Math.hypot(cx - B.x, cy - B.y);
    if (dDest < 1900) {
      const push = (1900 - dDest) / (dDest || 1);
      cx += (cx - B.x) * push; cy += (cy - B.y) * push;
    }
    G.stormCells.push({ x: cx, y: cy,
      r: 850 + rng() * 500, drift: rng() * Math.PI * 2, flash: rng() * 6, inside: 0, announced: false });
  }
}
const EVENT_TYPES = {
  sputter: { title: '⚠ ENGINE SPUTTER', hint: 'Press E — switch tank & prime the pump', radio: 'Tower: VK-7, we hear that cough from here. Switch tanks!' },
  birds: { title: '⚠ BIRD FLOCK AHEAD', hint: 'Press E — climb & scatter them', radio: 'Tower: VK-7, gulls on your nose, climb!' },
  gust: { title: '⚠ GUST FRONT', hint: 'Press E — reef in & ride it out', radio: 'Tower: VK-7, gust front crossing the isles, brace!' },
  compass: { title: '⚠ COMPASS SPINNING', hint: 'Press E — tap the glass & reset', radio: 'Tower: VK-7, steer by the coast until she settles.' },
};
function triggerEvent(f, type) {
  if (f.event) return;
  const kinds = Object.keys(EVENT_TYPES);
  const kind = type || kinds[Math.floor(Math.random() * kinds.length)];
  f.event = { kind, phase: 'warn', t: 5, ...EVENT_TYPES[kind] };
  radioSay(EVENT_TYPES[kind].radio);
  audio.alarm();
  announce(`${EVENT_TYPES[kind].title}. ${EVENT_TYPES[kind].hint}`);
}
function handleEvent() {
  const f = G.flight;
  if (!f || !f.event || f.event.phase !== 'warn') return;
  const kind = f.event.kind;
  f.event = null;
  f.score += 150;
  save.eventsHandled++; persist();
  if (save.eventsHandled >= 3) unlock('troubleshooter');
  toast(`✓ Checklist done — +150 (${kind} handled)`, '#4ade80');
  radioSay('VK-7: handled, tower. Post flies on.');
  audio.coin();
}
function buyUpgrade(id) {
  const u = UPGRADES.find((x) => x.id === id);
  const lvl = upg(id);
  if (!u || lvl >= 3) return false;
  const cost = u.costs[lvl];
  if (save.coins < cost) { toast(`Need ¤${cost} — fly contracts to earn postmarks`, '#fca5a5'); return false; }
  save.coins -= cost;
  save.upgrades[id] = lvl + 1;
  persist();
  unlock('upgraded');
  if (UPGRADES.every((x) => upg(x.id) >= 3)) unlock('full-hangar');
  toast(`${u.icon} ${u.name} → level ${lvl + 1}`, '#4ade80');
  audio.coin();
  return true;
}

// ---------- v3 systems: paint shop, winch rescue, co-pilot choices ----------
function setPaint(part, value) {
  save.paint[part] = value; persist();
  unlock('paint-shop'); audio.click();
}
function buyDecal(i) {
  const d = DECALS[i];
  if (!d) return false;
  if (!save.decalsOwned.includes(i)) {
    if (save.coins < d.cost) { toast(`Need ¤${d.cost} for the ${d.name} decal`, '#fca5a5'); return false; }
    save.coins -= d.cost; save.decalsOwned.push(i);
    toast(`${d.icon} ${d.name} decal bought`, '#4ade80'); audio.coin();
  }
  save.paint.decal = i; persist(); unlock('paint-shop');
  return true;
}
// today's distress call: deterministic boat position on open water off a harbour
function rescueSite() {
  const today = new Date().toISOString().slice(0, 10);
  const rng = mulberry32(hashStr('vesper-rescue-' + today));
  const call = RESCUE_CALLS[Math.floor(rng() * RESCUE_CALLS.length)];
  const hb = HARBORS[call.harbor];
  for (let k = 0; k < 40; k++) {
    const a = rng() * Math.PI * 2, d = 650 + rng() * 900;
    const x = hb.x + Math.cos(a) * d, y = hb.y + Math.sin(a) * d;
    if (terrainHeight(x, y) < -6) return { ...call, x, y, name: hb.name };
  }
  return { ...call, x: hb.x - 800, y: hb.y - 500, name: hb.name };
}
// co-pilot Mara occasionally offers a real trade-off; keys 1 / 2 answer
function triggerChoice(f) {
  f.choice = { t: 14,
    title: '🎧 Mara (co-pilot): “Shortcut or safe?”',
    a: '1 · Rush the shortcut — +300 pts, +¤60, stronger wind',
    b: '2 · Fly safe — +15 fuel, patch 10% airframe, +100 pts' };
  radioSay('Mara: shortcut over the cell, or the safe way round? Your call, VK-7.');
  audio.choice();
}
function answerChoice(which) {
  const f = G.flight;
  if (!f || !f.choice) return;
  f.choice = null; save.choicesMade++; persist();
  if (which === 1) {
    f.score += 300; f.rushBonus = 60; f.windBase += 3.2;
    // the shortcut really does put a cell in your face
    const fx = Math.sin(f.hdg * DEG), fy = Math.cos(f.hdg * DEG);
    G.stormCells.push({ x: f.x + fx * 2400, y: f.y + fy * 2400, r: 950, drift: 1,
      flash: 0.5, inside: 0, announced: false });
    toast('⚡ Shortcut! +300 · storm cell ahead, wind rising', '#fde68a');
    radioSay('Mara: hold on to your hat, then. Cell dead ahead.');
  } else {
    f.score += 100; f.fuel = Math.min(f.fuelMax, f.fuel + 15);
    f.damage = Math.max(0, f.damage - 10);
    toast('✓ Safe way round — +15 fuel, airframe patched', '#4ade80');
    radioSay('Mara: sensible. Topped the tank from the reserve can.');
  }
  audio.coin();
}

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
    fuel: clamp(dist / 95, 55, 130) * d.fuelMul * (1 + upg('tank') * 0.18),
    fuelMax: clamp(dist / 95, 55, 130) * d.fuelMul * (1 + upg('tank') * 0.18),
    damage: 0, flaps: false, brakes: false, camera: 'chase',
    rings, ringIdx: 0, ringsHit: 0, ringsMissed: 0, combo: 0, bestCombo: 0, ringScore: 0,
    score: 0, elapsed: 0, windDir: (hashStr(opts.weather + opts.from) % 360), windBase: WEATHERS[opts.weather].wind * d.windMul,
    gustPhase: Math.random() * 100, stallWarned: 0, lowFuelWarned: false, maxAlt: start.alt, maxSpeed: start.speed,
    objective: start.airborne ? 'ring' : 'takeoff', landed: false, crashed: false, endTimer: -1,
    touchdown: null, propAngle: 0, shake: 0, prevRingDist: 1e9, finalCalled: false,
    contract: opts.contract || null, airshow: !!opts.airshow, trial: !!opts.trial,
    rescue: opts.rescue ? { ...opts.rescue, progress: 0, aboard: false } : null,
    gates: !!opts.gates, gateSplit: null, gateLastAt: 0,
    drop: opts.drop ? { ...opts.drop, cratesLeft: 3, landed: 0, best: null, score: 0, cool: 0 } : null,
    crates: [],
    barge: opts.barge ? { ...opts.barge } : null,
    choice: null, choiceAt: 17 + Math.random() * 12, choiceDone: false, rushBonus: 0,
    trace: [], traceAt: 0,
    event: null, eventAt: 34 + Math.random() * 42, eventDone: false,
    sputterT: 0, gustT: 0, compassT: 0, stormTime: 0, inStorm: false, clock0: { noon: 12 * 60, dusk: 18 * 60 + 38, storm: 15 * 60 + 20, aurora: 23 * 60 + 5, dawn: 5 * 60 + 52 }[opts.weather] || 720,
  };
  if (G.flight.contract?.kind === 'heavy') { G.flight.fuel *= 0.88; }
  if (G.flight.rescue) G.flight.objective = 'rescue';
  if (G.flight.drop) G.flight.objective = 'drop';
  G.weatherKey = opts.weather; G.weather = WEATHERS[opts.weather];
  G.sunDrop = 0; G.radio = []; G.radioAt = 6;
  initTraffic(hashStr(opts.mode + opts.from + '-' + opts.to + opts.weather));
  initStormCells(opts.from, opts.to, opts.weather, hashStr('cells' + opts.from + opts.to + opts.weather), opts.rescue);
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
function startContract(c) {
  newFlight({ mode: 'contract', from: c.from, to: c.to, weather: c.weather, par: c.par,
    airStart: false, contract: c,
    rings: makeRings(STRIPS[c.from], STRIPS[c.to], c.rings, hashStr('contract' + c.id + c.cargo + c.from)) });
  banner(`${c.icon} ${c.cargo}`, `${c.kindName} · ${STRIPS[c.from].name} → ${STRIPS[c.to].name} · pays ¤${c.pay} · deadline ${Math.floor(c.par / 60)}:${String(c.par % 60).padStart(2, '0')}`, '#fde68a');
  radioSay(`Tower: VK-7 cleared for ${STRIPS[c.to].name}, ${c.cargo.toLowerCase()} aboard.`);
}
function startAirshow(weather = 'dusk') {
  const leg = weather === 'aurora' ? LEGS[3] : LEGS[0];
  newFlight({ mode: 'airshow', legIndex: weather === 'aurora' ? 3 : 0, from: leg.from, to: leg.to,
    weather, par: leg.par, airStart: true, airshow: true,
    rings: makeRings(STRIPS[leg.from], STRIPS[leg.to], 7, 9100) });
  banner('✈ Airshow Formation', 'Two wingmen on your shoulders — thread the rings, smoke on!', '#fda4af');
  radioSay('Wingman: Kestrel-5 in position, smoke on. Lead the way, VK-7.');
}
function startTrial() {
  const leg = LEGS[Math.min(save.unlocked - 1, LEGS.length - 1)];
  newFlight({ mode: 'trial', legIndex: LEGS.indexOf(leg), from: leg.from, to: leg.to,
    weather: leg.weather, par: leg.par, airStart: true, trial: true,
    rings: makeRings(STRIPS[leg.from], STRIPS[leg.to], leg.rings, 5000 + LEGS.indexOf(leg) * 131) });
  banner('⏱ Time Trial', `Race the par ghost to ${STRIPS[leg.to].name} — beat ${Math.floor(leg.par / 60)}:${String(leg.par % 60).padStart(2, '0')}`, '#a5f3fc');
  radioSay('Tower: ghost is away, VK-7. Catch her if you can.');
}
function startRescue(weather = 'dusk') {
  const site = rescueSite();
  const dest = STRIPS[site.strip];
  newFlight({ mode: 'rescue', from: site.strip, to: site.strip, weather, par: 330,
    airStart: true, rescue: site,
    rings: makeRings({ x: site.x, y: site.y }, dest, 5, hashStr('rescue' + site.boat)) });
  const f = G.flight;
  // start 2.6 km out from the boat, pointed at her, low enough to work
  const brg = Math.atan2(site.x - dest.x, site.y - dest.y);
  f.x = site.x - Math.sin(brg) * 2600; f.y = site.y - Math.cos(brg) * 2600;
  f.hdg = (brg / DEG + 360) % 360; f.alt = 330; f.speed = 64; f.throttle = 0.68;
  f.objective = 'rescue';
  banner('🛟 MAYDAY — WINCH RESCUE', `${site.boat} off ${site.name} · slow & low over the boat to winch ${site.who} aboard`, '#fda4af');
  radioSay(`Tower: VK-7, mayday relay — ${site.boat} is taking water off ${site.name}.`);
  announce(`Rescue flight: winch the survivor off ${site.boat}, then land at ${dest.name}.`);
}
// ---------- v4 modes: gate run, cargo drop, barge deck ----------
// Gate Run: a low pylon slalom at clear noon — split timer vs par pace.
function startGates() {
  const rings = makeRings(STRIPS[0], STRIPS[1], 10, 20261220);
  rings.forEach((r) => { r.alt = Math.max(195, Math.max(0, terrainHeight(r.x, r.y)) + 175); });
  newFlight({ mode: 'gates', from: 0, to: 1, weather: 'noon', par: 165,
    airStart: true, gates: true, rings });
  const f = G.flight;
  f.speed = 76; f.throttle = 0.85;
  banner('🏁 GATE RUN', '10 pylons, low and fast — splits vs par pace, then land at Brinewick', '#fde68a');
  radioSay('Race control: course is hot, VK-7. Gate 1 ahead — send it!');
  announce('Gate Run: thread all 10 pylons between the striped posts, then land at Brinewick.');
}
// Cargo Drop: three parachute crates onto a bullseye field, then land.
function dropSite() {
  const today = new Date().toISOString().slice(0, 10);
  const rng = mulberry32(hashStr('vesper-drop-' + today));
  const base = STRIPS[2]; // Tallowmere fields
  for (let k = 0; k < 80; k++) {
    const a = rng() * Math.PI * 2, d = 1500 + rng() * 1300;
    const x = base.x + Math.cos(a) * d, y = base.y + Math.sin(a) * d;
    const h = terrainHeight(x, y);
    if (h > 8 && h < 65) return { x, y, ground: h, name: 'Tallowmere drop field' };
  }
  return { x: base.x + 1500, y: base.y - 600, ground: Math.max(0, terrainHeight(base.x + 1500, base.y - 600)), name: 'Tallowmere drop field' };
}
function startDrop(weather = 'dawn') {
  const site = dropSite();
  newFlight({ mode: 'drop', from: 2, to: 2, weather, par: 300,
    airStart: true, drop: site, rings: [] });
  const f = G.flight;
  f.x = site.x - 2700; f.y = site.y + 500;
  f.hdg = (Math.atan2(site.x - f.x, site.y - f.y) / DEG + 360) % 360;
  f.alt = site.ground + 330; f.speed = 62; f.throttle = 0.66; f.objective = 'drop';
  banner('📦 CARGO DROP', '3 crates, one bullseye — X (or click) to drop, watch the impact sight', '#bbf7d0');
  radioSay('Ground crew: drop field is marked and smoking, VK-7. Mind the drift!');
  announce('Cargo Drop: press X to drop each crate over the bullseye, then land at Tallowmere.');
}
function dropCrate() {
  const f = G.flight;
  if (!f || f.mode !== 'drop' || !f.drop || f.objective !== 'drop') return false;
  if (!f.airborne || f.drop.cratesLeft <= 0 || f.drop.cool > 0) return false;
  f.drop.cratesLeft--; f.drop.cool = 1.4;
  const fx = Math.sin(f.hdg * DEG), fy = Math.cos(f.hdg * DEG);
  f.crates.push({ x: f.x, y: f.y, alt: f.alt - 6, vx: fx * f.speed, vy: fy * f.speed,
    vs: Math.min(0, f.vspeed), t: 0, landed: false, dist: null, pts: 0 });
  audio.dropWhistle();
  radioSay(`Mara: crate away! ${f.drop.cratesLeft} left in the hold.`);
  return true;
}
// predicted impact point if a crate left the hold right now (the drop sight)
function predictDrop(f) {
  if (!f.drop) return null;
  const wind = f.windNow || { dir: f.windDir, speed: f.windBase };
  const wx = Math.sin(wind.dir * DEG) * wind.speed, wy = Math.cos(wind.dir * DEG) * wind.speed;
  let x = f.x, y = f.y, alt = f.alt - 6;
  let vx = Math.sin(f.hdg * DEG) * f.speed, vy = Math.cos(f.hdg * DEG) * f.speed;
  let vs = Math.min(0, f.vspeed), t = 0;
  const dt = 0.12;
  while (t < 40) {
    t += dt;
    const chute = t > 0.7;
    vs += ((chute ? -18 : -38) - vs) * Math.min(1, dt * (chute ? 1.6 : 0.8));
    const drag = chute ? 0.35 : 0.08;
    vx += (wx - vx) * Math.min(1, dt * drag); vy += (wy - vy) * Math.min(1, dt * drag);
    x += vx * dt; y += vy * dt; alt += vs * dt;
    if (alt <= Math.max(terrainHeight(x, y), 0) + 2) break;
  }
  return { x, y, dist: Math.hypot(x - f.drop.x, y - f.drop.y) };
}
// Barge Deck: land on the moving post-barge in the south lane.
function deckPos(f) {
  const b = f.barge;
  if (!b) return null;
  const t = f.elapsed;
  return { x: b.baseX + Math.sin(t * 0.014 + b.phase) * 420,
    y: b.baseY + Math.sin(t * 0.009 + b.phase) * 90,
    vx: Math.cos(t * 0.014 + b.phase) * 420 * 0.014,
    vy: Math.cos(t * 0.009 + b.phase) * 90 * 0.009,
    hdg: b.hdg, alt: b.alt, len: b.len, wid: b.wid };
}
function startBarge(weather = 'dusk') {
  const barge = { baseX: -2600, baseY: -4250, hdg: 92, alt: 14, len: 560, wid: 124, phase: 0.8 };
  const rings = makeRings({ x: barge.baseX - 2800, y: barge.baseY + 1000 },
    { x: barge.baseX, y: barge.baseY }, 4, 424242);
  rings.forEach((r, i) => { r.alt = 400 - i * 45; });
  newFlight({ mode: 'barge', from: 1, to: 1, weather, par: 300,
    airStart: true, barge, rings });
  const f = G.flight;
  f.x = barge.baseX - 3400; f.y = barge.baseY + 1150;
  f.hdg = (Math.atan2(rings[0].x - f.x, rings[0].y - f.y) / DEG + 360) % 360;
  f.alt = 460; f.speed = 68; f.throttle = 0.72;
  banner('⚓ BARGE DECK', 'Thread 4 rings, then trap on the moving MV Postbarge — aim for the wires', '#a5f3fc');
  radioSay('Deck officer: Postbarge is steaming east, VK-7. Deck is yours when ready.');
  announce('Barge Deck: fly the rings, then land on the moving barge deck in the south lane.');
}
function ghostPos(f) {
  const pts = [{ x: STRIPS[f.from].x, y: STRIPS[f.from].y, alt: STRIPS[f.from].elev + 300 },
    ...f.rings.map((r) => ({ x: r.x, y: r.y, alt: r.alt })),
    { x: STRIPS[f.to].x, y: STRIPS[f.to].y, alt: STRIPS[f.to].elev + 120 }];
  const segs = []; let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segs.push(l); total += l;
  }
  let d = clamp(f.elapsed / Math.max(1, f.par), 0, 1) * total;
  for (let i = 0; i < segs.length; i++) {
    if (d <= segs[i] || i === segs.length - 1) {
      const u = segs[i] ? clamp(d / segs[i], 0, 1) : 0;
      return { x: lerp(pts[i].x, pts[i + 1].x, u), y: lerp(pts[i].y, pts[i + 1].y, u),
        alt: lerp(pts[i].alt, pts[i + 1].alt, u),
        hdg: (Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) / DEG + 360) % 360,
        progress: clamp(f.elapsed / Math.max(1, f.par), 0, 1) };
    }
    d -= segs[i];
  }
  return { ...pts[pts.length - 1], hdg: 0, progress: 1 };
}

// ---------- physics ----------
function windAt(f, t) {
  const gust = Math.sin(t * 0.55 + f.gustPhase) * 0.6 + Math.sin(t * 1.7 + f.gustPhase * 2) * 0.4;
  const w = G.weather;
  const front = f.gustT > 0 ? 2.1 : 1;
  return { dir: f.windDir + Math.sin(t * 0.11 + f.gustPhase) * 24,
    speed: Math.max(0, (f.windBase + gust * w.gust * diff().windMul) * front) };
}
function stepFlight(dt) {
  const f = G.flight;
  if (!f || f.landed || f.crashed) return;
  const k = G.keys, d = diff();
  f.elapsed += dt;
  G.sunDrop = clamp(f.elapsed / 420, 0, 1); // light slides toward evening/night as you fly
  // emergencies: one scheduled surprise per flight, E handles it in the warn window
  if (!f.eventDone && f.airborne && f.elapsed > f.eventAt && f.objective === 'ring' && f.mode !== 'gates') {
    f.eventDone = true; triggerEvent(f);
  }
  if (f.event && f.event.phase === 'warn') {
    f.event.t -= dt;
    if (f.event.t <= 0) {
      const kind = f.event.kind; f.event = null;
      if (kind === 'sputter') { f.sputterT = 7; audio.sputter(); toast('Engine coughing — thrust cut for a few seconds!', '#fca5a5'); }
      else if (kind === 'birds') {
        const dmg = 9 * (1 - upg('armor') * 0.2);
        f.damage = clamp(f.damage + dmg, 0, 100); f.shake = 1;
        burst(W / 2, H * 0.42, '#e2e8f0', 34); audio.thud(0.7);
        toast('Bird strike! Airframe dented — she still flies', '#fca5a5');
      } else if (kind === 'gust') { f.gustT = 11; toast('Gust front hits — wind doubled!', '#fca5a5'); }
      else if (kind === 'compass') { f.compassT = 14; toast('Compass spinning — steer by the coast!', '#fca5a5'); }
    }
  }
  // co-pilot choice: once per flight, on the ring run, never during an emergency
  if (!f.choiceDone && f.airborne && f.objective === 'ring' && f.mode !== 'gates' && !f.event && f.elapsed > f.choiceAt) {
    f.choiceDone = true; triggerChoice(f);
  }
  if (f.choice) {
    f.choice.t -= dt;
    if (f.choice.t <= 0) { f.choice = null; radioSay('Mara: no answer — safe way it is, then.'); }
  }
  // winch rescue: hold slow & low over the boat and the cable does the rest
  if (f.rescue && !f.rescue.aboard && f.airborne) {
    const r = f.rescue;
    const dist = Math.hypot(f.x - r.x, f.y - r.y);
    r.dist = dist;
    r.lowOk = f.alt > 42 && f.alt < 215;
    r.slowOk = f.speed < 52;
    r.overOk = dist < 340;
    if (r.lowOk && r.slowOk && r.overOk) {
      if (r.progress === 0) { radioSay(`${r.boat}: we see you, VK-7! Winch away!`); audio.winch(); }
      r.progress = clamp(r.progress + dt / 6, 0, 1);
      if (Math.random() < dt * 8) burst(W / 2 + (Math.random() - 0.5) * 60, H * 0.74, '#fda4af', 3);
      if (r.progress >= 1) {
        r.aboard = true; f.objective = 'ring'; f.score += 800;
        banner('🛟 SURVIVOR ABOARD!', `+800 · now thread the rings home to ${STRIPS[f.to].name}`, '#4ade80');
        radioSay(`Mara: got them! ${r.who} is aboard, wet but grinning.`);
        audio.rescue(); announce('Survivor aboard. Fly the rings and land.');
      }
    } else {
      r.progress = clamp(r.progress - dt / 14, 0, 1);
    }
  }
  // cargo-drop crates: ballistic, then parachute drift with the wind
  if (f.drop) {
    f.drop.cool = Math.max(0, f.drop.cool - dt);
    const windNow = f.windNow || { dir: f.windDir, speed: f.windBase };
    const wx = Math.sin(windNow.dir * DEG) * windNow.speed;
    const wy = Math.cos(windNow.dir * DEG) * windNow.speed;
    for (const c of f.crates) {
      if (c.landed) continue;
      c.t += dt;
      const chute = c.t > 0.7;
      c.vs += ((chute ? -18 : -38) - c.vs) * Math.min(1, dt * (chute ? 1.6 : 0.8));
      const drag = chute ? 0.35 : 0.08;
      c.vx += (wx - c.vx) * Math.min(1, dt * drag);
      c.vy += (wy - c.vy) * Math.min(1, dt * drag);
      c.x += c.vx * dt; c.y += c.vy * dt; c.alt += c.vs * dt;
      const gnd = Math.max(terrainHeight(c.x, c.y), 0);
      if (c.alt <= gnd + 2) {
        c.alt = gnd + 2; c.landed = true;
        c.dist = Math.hypot(c.x - f.drop.x, c.y - f.drop.y);
        c.pts = c.dist < 60 ? 1500 : c.dist < 150 ? 1000 : c.dist < 300 ? 600 : c.dist < 550 ? 300 : 50;
        f.drop.landed++; f.drop.score += c.pts; f.score += c.pts;
        if (f.drop.best === null || c.dist < f.drop.best) f.drop.best = c.dist;
        if (c.dist < 60) unlock('bullseye-drop');
        floater(W / 2, H * 0.34, `📦 ${c.dist < 60 ? 'BULLSEYE!' : 'Crate down'} ${Math.round(c.dist)} m · +${fmt(c.pts)}`,
          c.dist < 150 ? '#4ade80' : '#fde68a');
        burst(W / 2, H * 0.55, '#4ade80', 22);
        audio.thud(0.35); audio.coin();
        radioSay(`Ground crew: crate ${f.drop.landed} down, ${Math.round(c.dist)} metres from the bullseye!`);
        if (f.drop.landed >= 3 && f.objective === 'drop') {
          f.objective = 'land';
          banner('📦 ALL CRATES AWAY', `Best ${Math.round(f.drop.best)} m · now land at ${STRIPS[f.to].name}`, '#bbf7d0');
        }
      }
    }
  }
  // approach trace for the landing replay / best-landing ghost
  if (f.airborne && (f.objective === 'land' || Math.hypot(f.x - STRIPS[f.to].x, f.y - STRIPS[f.to].y) < 3600)) {
    f.traceAt -= dt;
    if (f.traceAt <= 0) {
      f.traceAt = 0.3;
      const ends = runwayEnds(STRIPS[f.to]);
      f.trace.push([Math.round(Math.hypot(f.x - ends.a.x, f.y - ends.a.y)),
        Math.round(f.alt - STRIPS[f.to].elev), Math.round(f.speed * 1.944)]);
      if (f.trace.length > 130) f.trace.shift();
    }
  }
  f.sputterT = Math.max(0, f.sputterT - dt);
  f.gustT = Math.max(0, f.gustT - dt);
  f.compassT = Math.max(0, f.compassT - dt);
  // ambient radio chatter from the traffic around you
  G.radioAt -= dt;
  if (G.radioAt <= 0 && f.airborne) {
    G.radioAt = 16 + Math.random() * 14;
    const tp = G.traffic[Math.floor(Math.random() * G.traffic.length)];
    const lines = [
      `${tp.callsign}: ${STRIPS[tp.b].name} tower, inbound with the evening post.`,
      `${tp.callsign}: smooth air over the Silverthread tonight.`,
      `Tower: ${tp.callsign}, traffic is a Kestrel on the mail run, keep clear.`,
      `${tp.callsign}: anyone else see that storm cell building?`,
      `Tower: wind ${hdgText(f.windDir)} at ${Math.round(f.windBase)}, runway lights bright.`,
    ];
    radioSay(lines[Math.floor(Math.random() * lines.length)]);
  }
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
    // speed: thrust vs drag vs gravity component (engine upgrade + sputter + heavy cargo)
    const heavyMul = f.contract?.kind === 'heavy' ? 0.86 : 1;
    const thrust = f.fuel > 0 ? f.throttle * 26 * (1 + upg('engine') * 0.12) * heavyMul * (f.sputterT > 0 ? 0.32 : 1) : 0;
    const drag = 0.0038 * f.speed * f.speed * (f.flaps ? 1.3 : 1) + (Math.abs(f.roll) * 1.6);
    f.speed = clamp(f.speed + (thrust - drag - Math.sin(f.pitch) * 22) * dt, 0, 135 + upg('engine') * 9);
    const stallSpeed = (f.flaps ? 30 : 37) - upg('wing') * 3;
    const lift = clamp((f.speed - stallSpeed + 6) / 24, -0.6, 1);
    let vs = Math.sin(f.pitch) * f.speed * 0.82 + (lift - 0.85) * 14;
    if (f.speed < stallSpeed) {
      vs -= (stallSpeed - f.speed) * 0.55;
      f.pitch = lerp(f.pitch, -0.28, dt * 1.4);
      if (G.time - f.stallWarned > 1.6) { f.stallWarned = G.time; audio.warning(); }
      f.stalling = true;
    } else f.stalling = false;
    // storm turbulence + storm-cell cores (downdraft, shake, survival credit)
    if (G.weather.rain) vs += Math.sin(G.time * 3.1 + f.gustPhase) * 2.6 * d.windMul;
    let inCell = false;
    for (const cell of G.stormCells) {
      const cd = Math.hypot(f.x - cell.x, f.y - cell.y);
      if (cd < cell.r) {
        inCell = true;
        const core = 1 - cd / cell.r;
        vs += Math.sin(G.time * 4.3 + cell.drift) * 7 * core - 3.2 * core;
        f.shake = Math.max(f.shake, 0.35 + core * 0.55);
        cell.inside += dt;
        if (!cell.announced) {
          cell.announced = true;
          toast('⚡ Inside a storm cell — ride it out!', '#c4b5fd');
          radioSay('Tower: VK-7, you are in the cell. Wings level, power on.');
        }
      }
    }
    if (inCell) f.stormTime += dt;
    if (f.inStorm && !inCell && f.stormTime > 2.5) {
      unlock('storm-surfer');
      f.score += 300;
      toast('⚡ Through the storm cell! +300', '#c4b5fd');
      f.stormTime = 0;
    }
    f.inStorm = inCell;
    // traffic near-miss
    for (const tp of G.traffic) {
      tp.nearCool = Math.max(0, tp.nearCool - dt);
      if (tp.nearCool > 0) continue;
      const p = trafficPos(tp, G.time);
      const dd = Math.hypot(f.x - p.x, f.y - p.y, f.alt - p.alt);
      if (dd < 170) {
        tp.nearCool = 25;
        f.score += 250; save.nearMisses++; persist();
        unlock('near-miss');
        floater(W / 2, H * 0.30, `✈ Near miss with ${tp.callsign}! +250`, '#a5f3fc');
        radioSay(`${tp.callsign}: whoa, VK-7! Close company today.`);
        audio.whoosh();
      }
    }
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
    const thrust = f.fuel > 0 ? f.throttle * 21 * (1 + upg('engine') * 0.12) * (f.contract?.kind === 'heavy' ? 0.86 : 1) : 0;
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
  // airshow wingmen smoke trails (red / white / teal)
  if (f.airshow && f.airborne) {
    const cols = ['rgba(248,113,113,', 'rgba(45,212,191,'];
    [-308, 308].forEach((ox, i) => {
      G.particles.push({ x: W / 2 + ox + (Math.random() - 0.5) * 14, y: H * 0.70,
        vx: (Math.random() - 0.5) * 16, vy: 62 + Math.random() * 26, t: 0, life: 1.15,
        r: 5 + Math.random() * 6, color: cols[i], kind: 'puff' });
    });
  }
  if (f.sputterT > 0 && Math.random() < dt * 30) {
    G.particles.push({ x: W / 2 + (Math.random() - 0.5) * 36, y: H * 0.60, vx: (Math.random() - 0.5) * 30,
      vy: 30 + Math.random() * 30, t: 0, life: 0.9, r: 7 + Math.random() * 8, color: 'rgba(51,65,85,', kind: 'puff' });
  }
  // exhaust puffs
  if (f.throttle > 0.25 && Math.random() < dt * 22) {
    G.particles.push({ x: W / 2 + (Math.random() - 0.5) * 30, y: H * 0.66, vx: (Math.random() - 0.5) * 26, vy: 46 + Math.random() * 30, t: 0, life: 0.7, r: 4 + Math.random() * 6, color: 'rgba(226,232,240,', kind: 'puff' });
  }
  // objective transitions
  if (f.objective === 'ring' && f.ringIdx >= f.rings.length) {
    f.objective = 'land';
    if (f.mode === 'barge') banner('⚓ DECK IS YOURS', 'MV Postbarge steaming east — slow, flaps, aim for the arrestor wires', '#a5f3fc');
    else if (f.mode === 'gates') banner('🏁 COURSE COMPLETE', `Land at ${STRIPS[f.to].name} to stop the clock`, '#fde68a');
    else banner('Satchel run complete', `Land at ${STRIPS[f.to].name} — follow the approach lights`, '#fde68a');
    audio.ring(6);
  }
  if (f.objective === 'land' && !f.finalCalled && f.mode !== 'barge') {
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
  // gates are wide and low: pass between the pylons, near gate height
  const gatePass = f.gates && Math.hypot(f.x - r.x, f.y - r.y) < 115 && Math.abs(f.alt - r.alt) < 90;
  if (dist < R || gatePass) {
    const acc = clamp(1 - dist / R, 0, 1);
    r.done = true; f.ringsHit++; f.combo++; f.bestCombo = Math.max(f.bestCombo, f.combo);
    const pts = Math.round((500 + acc * 500 + Math.min(f.combo - 1, 6) * 60) * diff().scoreMul);
    f.ringScore += pts; f.score += pts;
    save.ringsTotal++; persist();
    if (save.ringsTotal >= 10) unlock('ring-runner');
    if (save.ringsTotal >= 50) unlock('ring-ace');
    if (dist < 12) unlock('bullseye');
    if (f.combo >= 5) unlock('combo-5');
    if (f.gates) {
      const parAtGate = f.par * (f.ringIdx + 1) / f.rings.length;
      f.gateSplit = f.elapsed - parAtGate;
      f.gateLastAt = f.elapsed;
      floater(W / 2, H * 0.34, `🏁 Gate ${f.ringIdx + 1} · split ${f.gateSplit <= 0 ? '−' : '+'}${Math.abs(f.gateSplit).toFixed(1)}s vs par · +${fmt(pts)}`,
        f.gateSplit <= 0 ? '#4ade80' : '#fde68a');
      if (f.ringsHit >= 8) unlock('gate-ace');
      audio.gate();
    } else {
      floater(W / 2, H * 0.34, `+${fmt(pts)}  ${acc > 0.8 ? 'BULLSEYE!' : acc > 0.5 ? 'Clean through!' : 'Through!'}${f.combo > 1 ? `  ×${f.combo} chain` : ''}`, '#fde68a');
      audio.ring(f.combo);
    }
    burst(W / 2, H * 0.42, '#facc15', 26);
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
  // barge deck: a moving runway 14 m over the sea — trap on it, don't ditch
  if (f.mode === 'barge' && f.barge && f.vspeed <= 1.2) {
    const deck = deckPos(f);
    const fx = Math.sin(deck.hdg * DEG), fy = Math.cos(deck.hdg * DEG);
    const relX = f.x - deck.x, relY = f.y - deck.y;
    const along = relX * fx + relY * fy;
    const across = relX * fy - relY * fx;
    if (Math.abs(along) < deck.len / 2 && Math.abs(across) < deck.wid / 2 && f.alt <= deck.alt + 3.4) {
      const sink = -f.vspeed;
      const alignErr = Math.min(Math.abs(angDiff(f.hdg, deck.hdg)), Math.abs(angDiff(f.hdg, deck.hdg + 180)));
      f.touchdown = { sink, speed: f.speed, onRunway: true, across, along, alignErr,
        water: false, atDest: true, fuelOut: f.fuel <= 0, deck: true };
      f.alt = deck.alt + 3;
      if (sink > 13 || (f.speed > 95 && sink > 7) || Math.abs(f.roll) > 0.85) {
        crash('Hard impact'); return;
      }
      f.airborne = false;
      const dmg = clamp((sink - 3.2) * 7, 0, 60) * diff().dmgMul * (1 - upg('armor') * 0.2);
      f.damage = clamp(f.damage + dmg, 0, 100);
      f.shake = clamp(sink / 9, 0.25, 1);
      audio.deck();
      burst(W / 2, H * 0.72, '#e2e8f0', 34);
      if (f.damage >= 100) { crash('Airframe written off'); return; }
      finishLanding(true);
      return;
    }
  }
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
  const dmg = (clamp((sink - 3.2) * 7, 0, 60) * diff().dmgMul + (onRunway ? 0 : 12)) * (1 - upg('armor') * 0.2);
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
// landing grade breakdown: four readable components that sum to the score
function landingParts(td) {
  if (!td) return [];
  const sink = clamp(1 - clamp((td.sink - 0.8) * 190, 0, 1150) / 1150, 0, 1);
  const centre = clamp(1 - clamp(Math.abs(td.across) * 9, 0, 380) / 380, 0, 1);
  const align = clamp(1 - clamp(td.alignErr * 16, 0, 420) / 420, 0, 1);
  const speed = clamp(1 - clamp((td.speed - 52) * 9, 0, 380) / 380, 0, 1);
  return [
    ['Sink rate', `${td.sink.toFixed(1)} m/s`, sink],
    ['Centreline', `${Math.abs(Math.round(td.across))} m ${td.across >= 0 ? 'R' : 'L'}`, centre],
    ['Alignment', `${Math.round(td.alignErr)}° off`, align],
    ['Touchdown speed', `${Math.round(td.speed * 1.944)} kt`, speed],
  ];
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
  if (f.mode === 'rescue' && delivered && !f.rescue?.aboard) {
    delivered = false; reason = 'Landed — but the survivor is still waiting';
  }
  if (f.mode === 'drop' && delivered && (!f.drop || f.drop.landed === 0)) {
    delivered = false; reason = 'Landed — but every crate is still aboard';
  }
  if (f.mode === 'barge' && delivered && !f.touchdown?.deck) {
    delivered = false; reason = 'Landed ashore — the deck was the destination';
  }
  const timeBonus = delivered ? Math.max(0, Math.round((f.par - f.elapsed) * 6)) : 0;
  const fuelBonus = delivered ? Math.round(f.fuel * 4) : 0;
  const dmgPenalty = Math.round(f.damage * 9);
  const total = Math.max(0, f.score + timeBonus + fuelBonus - dmgPenalty);
  let stars = 0;
  if (delivered && f.mode === 'campaign') {
    stars = 1 + (f.ringsHit >= Math.ceil(f.rings.length * 0.75) ? 1 : 0) + ((f.landingScore || 0) >= 1300 && f.damage < 25 ? 1 : 0);
  }
  const grade = !delivered ? (f.crashed ? '—' : 'D') : total >= 8500 ? 'S' : total >= 6800 ? 'A' : total >= 5000 ? 'B' : total >= 3400 ? 'C' : 'D';
  // earnings in postmarks: contract pay (+kind bonuses) or a satchel fee
  let earnings = 0, earnNote = '';
  if (delivered && f.contract) {
    earnings = f.contract.pay;
    if (f.contract.kind === 'fragile' && f.damage < 5) { earnings += 45; earnNote = 'fragile bonus'; unlock('fragile'); }
    if (f.contract.kind === 'urgent' && f.elapsed <= f.par) { earnings += 40; earnNote = 'on-time bonus'; }
    if (f.elapsed > f.par) { earnings = Math.round(earnings * 0.7); earnNote = 'late — 30% docked'; }
  } else if (delivered && f.mode === 'rescue') {
    earnings = 240 + (f.damage < 5 ? 50 : 0);
    earnNote = f.damage < 5 ? 'rescue reward + gentle bonus' : 'rescue reward';
  } else if (delivered && f.mode === 'drop') {
    earnings = 60 + Math.round((f.drop?.score || 0) / 20);
    earnNote = `drop pay · best crate ${f.drop?.best != null ? Math.round(f.drop.best) + ' m' : '—'}`;
  } else if (delivered && f.mode === 'barge') {
    earnings = 190 + Math.round((f.landingScore || 0) / 10);
    earnNote = 'deck trap bonus';
  } else if (delivered && f.mode === 'gates') {
    earnings = 45 + f.ringsHit * 12 + Math.max(0, Math.round((f.par - f.elapsed) * 1.5));
    earnNote = `gate purse · ${f.ringsHit}/${f.rings.length} pylons`;
  } else if (delivered) {
    earnings = 35 + stars * 15 + f.ringsHit * 4;
    earnNote = 'satchel fee';
  }
  if (delivered && f.rushBonus) { earnings += f.rushBonus; earnNote += ' + Mara shortcut'; }
  G.result = { delivered, reason, total, grade, stars, timeBonus, fuelBonus, dmgPenalty,
    ringScore: f.ringScore, landingScore: f.landingScore || 0, ringsHit: f.ringsHit,
    ringsTotal: f.rings.length, bestCombo: f.bestCombo, elapsed: f.elapsed, damage: f.damage,
    touchdown: f.touchdown, mode: f.mode, legIndex: f.legIndex, from: f.from, to: f.to, newUnlock: false,
    earnings, earnNote, contract: f.contract, rescue: f.rescue,
    drop: f.drop, barge: !!f.barge, gates: !!f.gates,
    landingParts: landingParts(f.touchdown), trace: f.trace.slice(),
    bestLanding: save.bestLanding };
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
    if (f.mode === 'contract') {
      save.contractsDone++;
      if (save.contractsDone >= 5) unlock('contractor');
      contractBoard = makeContracts();
    }
    if (f.mode === 'airshow') unlock('formation');
    if (f.mode === 'trial') {
      if (f.elapsed <= f.par) unlock('ghost-beater');
      if (!save.bestTrial || f.elapsed < save.bestTrial) save.bestTrial = Math.round(f.elapsed);
    }
    if (save.difficulty === 2) unlock('ace-pilot');
    if (f.mode === 'rescue') {
      save.rescues++; unlock('rescue');
      if (save.rescues >= 3) unlock('rescue-ace');
    }
    if (f.mode === 'barge') { save.deckLandings++; unlock('deck-landing'); }
    if (f.mode === 'drop' && f.drop?.best != null)
      save.bestDrop = save.bestDrop ? Math.min(save.bestDrop, Math.round(f.drop.best)) : Math.round(f.drop.best);
    if (f.mode === 'gates') save.gateBest = Math.max(save.gateBest || 0, f.ringsHit);
    if ((f.landingScore || 0) > 0 && f.trace.length > 4) {
      if (save.bestLanding && f.landingScore > save.bestLanding.score) unlock('best-landing');
      if (!save.bestLanding || f.landingScore > save.bestLanding.score) {
        save.bestLanding = { score: f.landingScore, sink: f.touchdown?.sink ?? 0,
          trace: f.trace.slice(-90) };
        G.result.newBestLanding = true;
      }
    }
    save.coins += earnings;
    save.earnedTotal += earnings;
    if (save.earnedTotal >= 1000) unlock('tycoon');
    save.log.unshift({ route: `${STRIPS[f.from].name} → ${STRIPS[f.to].name}`,
      what: f.contract ? `${f.contract.icon} ${f.contract.cargo}`
        : f.mode === 'rescue' ? `🛟 Rescue ${f.rescue.boat}`
        : f.mode === 'gates' ? `🏁 Gate Run ${f.ringsHit}/${f.rings.length}`
        : f.mode === 'drop' ? `📦 Cargo Drop · best ${f.drop?.best != null ? Math.round(f.drop.best) + ' m' : '—'}`
        : f.mode === 'barge' ? '⚓ Barge deck trap' : f.mode,
      grade, score: total, pay: earnings, date: new Date().toISOString().slice(0, 10) });
    save.log = save.log.slice(0, 14);
    persist();
    audio.fanfare(true);
    if (earnings > 0) setTimeout(() => audio.coin(), 500);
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
  const dark = darkLevel();
  if (G.sunDrop > 0.02 && G.weatherKey !== 'aurora' && G.weatherKey !== 'dawn') {
    ctx.fillStyle = `rgba(20,16,64,${G.sunDrop * 0.22})`; ctx.fillRect(0, 0, W, H * 0.72);
  }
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
      const cols = [['rgba(52,255,170,0)', 'rgba(52,255,170,.72)', 'rgba(120,90,255,0)'],
        ['rgba(64,224,255,0)', 'rgba(64,224,255,.58)', 'rgba(64,255,170,0)'],
        ['rgba(190,110,255,0)', 'rgba(190,110,255,.48)', 'rgba(52,255,170,0)']][band];
      ag.addColorStop(0, cols[0]); ag.addColorStop(0.5, cols[1]); ag.addColorStop(1, cols[2]);
      ctx.fillStyle = ag; ctx.fill();
    }
  }
  // sun / moon, placed by heading so it tracks as you turn
  const sunHdg = G.weatherKey === 'aurora' ? 40 : G.weatherKey === 'dusk' ? 262 : G.weatherKey === 'dawn' ? 96 : 168;
  const rel = angDiff(camHdg, sunHdg);
  if (Math.abs(rel) < 78) {
    const sx = W / 2 + Math.tan(rel * DEG) * CAM.focal;
    const sy = H * (G.weatherKey === 'noon' ? 0.13 : G.weatherKey === 'aurora' ? 0.16 : 0.40) + G.sunDrop * 74;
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
      if (darkLevel() > 0.02) {
        ctx.fillStyle = `rgba(8,12,38,${darkLevel() * 0.30})`;
        ctx.fill();
      }
    }
  }
}

// town light-glow pools + destination searchlight beams after dark
function drawTownGlow() {
  const dark = darkLevel();
  if (dark < 0.14) return;
  for (const t of TOWNS) {
    const p = project(t.x, t.y, Math.max(terrainHeight(t.x, t.y), 0) + 30);
    if (!p || p.x < -420 || p.x > W + 420) continue;
    const r = clamp(p.scale * t.r * 1.5, 30, 460);
    const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    gl.addColorStop(0, `rgba(255,196,96,${0.30 * dark + 0.08})`);
    gl.addColorStop(1, 'rgba(255,196,96,0)');
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.42, 0, 0, Math.PI * 2); ctx.fill();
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
  for (const t of scatter.towers) {
    const dd = Math.hypot(t.x - px, t.y - py);
    if (dd < R + 600) items.push({ kind: 'tower', o: t, dd });
  }
  for (const hb of HARBORS) {
    const dd = Math.hypot(hb.x - px, hb.y - py);
    if (dd < 4200) items.push({ kind: 'harbor', o: hb, dd: dd + 200 });
  }
  for (const br of BRIDGES) {
    const dd = Math.hypot((br.ax + br.bx) / 2 - px, (br.ay + br.by) / 2 - py);
    if (dd < 5200) items.push({ kind: 'bridge', o: br, dd: dd + 300 });
  }
  items.push({ kind: 'train', o: null, dd: 1500 });
  items.push({ kind: 'ship', o: null, dd: 2600 });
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
    else if (it.kind === 'tower') drawTower(it.o);
    else if (it.kind === 'harbor') drawHarbor(it.o);
    else if (it.kind === 'bridge') drawBridge(it.o);
    else if (it.kind === 'train') drawTrain();
    else if (it.kind === 'ship') drawShip();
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
  const dark = darkLevel();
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
  const dark = darkLevel();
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
  const lampOn = darkLevel() > 0.12;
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
function drawTower(t) {
  const centre = project(t.x, t.y, t.h);
  if (!centre || centre.fwd < 150 || centre.x < -200 || centre.x > W + 200) return;
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  const corner = (lx, ly, alt) => [t.x + lx * c - ly * s, t.y + lx * s + ly * c, alt];
  const w2 = t.w / 2, top = t.h + t.ht;
  quad3([corner(-w2, -w2, t.h), corner(w2, -w2, t.h), corner(w2, -w2, top), corner(-w2, -w2, top)], fogMix(shade(t.wall, 0.78), centre.fwd));
  quad3([corner(w2, -w2, t.h), corner(w2, w2, t.h), corner(w2, w2, top), corner(w2, -w2, top)], fogMix(shade(t.wall, 0.62), centre.fwd));
  quad3([corner(-w2, -w2, top), corner(w2, -w2, top), corner(w2, w2, top), corner(-w2, w2, top)], fogMix(shade(t.wall, 0.92), centre.fwd));
  // window grid — a sheet of city lights after dark
  const dark = darkLevel();
  const rows = Math.max(3, Math.floor(t.ht / 16)), cols = 4;
  for (let rI = 0; rI < rows; rI++) for (let cI = 0; cI < cols; cI++) {
    const lit = hash2(Math.floor(t.seed * 10) + cI * 7, rI * 13 + Math.floor(t.x)) > (dark > 0.1 ? 0.38 : 0.75);
    if (!lit) continue;
    const lx = -w2 + (cI + 0.5) * (t.w / cols);
    const alt = t.h + (rI + 0.5) * (t.ht / rows);
    const p = project(t.x + lx * c + w2 * s, t.y + lx * s - w2 * c, alt);
    if (!p) continue;
    const ws = clamp(p.scale * 5, 1.2, 6);
    ctx.fillStyle = dark > 0.1 ? 'rgba(255,214,120,.95)' : 'rgba(147,197,253,.8)';
    ctx.fillRect(p.x - ws / 2, p.y - ws / 2, ws, ws * 1.3);
  }
  if (dark > 0.1 && Math.sin(G.time * 2 + t.seed) > 0.3) { // rooftop beacon
    const p = project(t.x, t.y, top + 4);
    if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 4, 1.4, 4), 0, Math.PI * 2); ctx.fillStyle = '#f87171'; ctx.fill(); }
  }
}
function drawHarbor(hb) {
  const base = project(hb.x, hb.y, 4);
  if (!base || base.x < -500 || base.x > W + 500) return;
  const fx = Math.sin(hb.rot), fy = Math.cos(hb.rot), rx = fy, ry = -fx;
  const P = (along, side, alt) => [hb.x + fx * along + rx * side, hb.y + fy * along + ry * side, alt];
  // pier deck out over the water
  quad3([P(-260, -46, 6), P(340, -46, 6), P(340, 46, 6), P(-260, 46, 6)], fogMix('#8a6a4a', base.fwd));
  quad3([P(-260, -46, 0), P(340, -46, 0), P(340, -46, 6), P(-260, -46, 6)], fogMix('#6b4f33', base.fwd));
  // stacked shipping containers
  const cols = ['#c63b2e', '#14707e', '#d9930d', '#3c7a3a', '#5b3a9e', '#e8dcc0'];
  for (let i = 0; i < 14; i++) {
    const along = -200 + (i % 5) * 92, side = -28 + Math.floor(i / 5) * 30;
    const lvl = hash2(i, Math.floor(hb.x)) > 0.55 ? 2 : 1;
    for (let l = 0; l < lvl; l++) {
      const alt = 6 + l * 17;
      quad3([P(along, side, alt), P(along + 78, side, alt), P(along + 78, side, alt + 16), P(along, side, alt + 16)],
        fogMix(cols[(i + l) % cols.length], base.fwd));
      quad3([P(along, side, alt + 16), P(along + 78, side, alt + 16), P(along + 78, side + 24, alt + 16), P(along, side + 24, alt + 16)],
        fogMix(shade(cols[(i + l) % cols.length], 1.18), base.fwd));
    }
  }
  // gantry crane with a hanging crate, slowly slewing
  const slew = Math.sin(G.time * 0.14 + hb.x) * 60;
  const leg = (along, side) => {
    const a = project(...P(along, side, 6)), b = project(...P(along, side, 118));
    if (a && b) { ctx.strokeStyle = fogMix('#b45309', base.fwd); ctx.lineWidth = clamp(a.scale * 7, 1.6, 7);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    return b;
  };
  const t1 = leg(120, -52), t2 = leg(120, 52);
  if (t1 && t2) {
    ctx.strokeStyle = fogMix('#d97706', base.fwd); ctx.lineWidth = clamp(base.scale * 8, 2, 8);
    ctx.beginPath(); ctx.moveTo(t1.x, t1.y); ctx.lineTo(t2.x, t2.y); ctx.stroke();
    const hook = project(...P(120 + slew, 0, 118));
    const crate = project(...P(120 + slew, 0, 52));
    if (hook && crate) {
      ctx.strokeStyle = 'rgba(30,41,59,.8)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(hook.x, hook.y); ctx.lineTo(crate.x, crate.y); ctx.stroke();
      const cs = clamp(crate.scale * 56, 3, 60);
      ctx.fillStyle = fogMix('#14707e', base.fwd);
      ctx.fillRect(crate.x - cs / 2, crate.y, cs, cs * 0.34);
    }
  }
  // dock lamps
  if (darkLevel() > 0.08) {
    for (let i = 0; i < 6; i++) {
      const p = project(...P(-220 + i * 105, -50, 30));
      if (!p) continue;
      const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, clamp(p.scale * 30, 4, 30));
      gl.addColorStop(0, 'rgba(255,214,120,.8)'); gl.addColorStop(1, 'rgba(255,214,120,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 30, 4, 30), 0, Math.PI * 2); ctx.fill();
    }
  }
}
function drawBridge(br) {
  const mid = project((br.ax + br.bx) / 2, (br.ay + br.by) / 2, br.deck);
  if (!mid || mid.x < -700 || mid.x > W + 700) return;
  const dx = br.bx - br.ax, dy = br.by - br.ay, len = Math.hypot(dx, dy);
  const rx = dy / len, ry = -dx / len, hw = 26;
  // deck + roadway stripes
  quad3([[br.ax - rx * hw, br.ay - ry * hw, br.deck], [br.bx - rx * hw, br.by - ry * hw, br.deck],
    [br.bx + rx * hw, br.by + ry * hw, br.deck], [br.ax + rx * hw, br.ay + ry * hw, br.deck]], fogMix('#4b5563', mid.fwd));
  for (let i = 0; i < 16; i++) {
    const u0 = i / 16, u1 = u0 + 0.028;
    quad3([[lerp(br.ax, br.bx, u0) - rx * 2.4, lerp(br.ay, br.by, u0) - ry * 2.4, br.deck + 0.4],
      [lerp(br.ax, br.bx, u1) - rx * 2.4, lerp(br.ay, br.by, u1) - ry * 2.4, br.deck + 0.4],
      [lerp(br.ax, br.bx, u1) + rx * 2.4, lerp(br.ay, br.by, u1) + ry * 2.4, br.deck + 0.4],
      [lerp(br.ax, br.bx, u0) + rx * 2.4, lerp(br.ay, br.by, u0) + ry * 2.4, br.deck + 0.4]], fogMix('#fde68a', mid.fwd));
  }
  // two towers + suspension cables + hangers + deck lamps
  const towerTops = [];
  for (const u of [0.3, 0.7]) {
    const tx = lerp(br.ax, br.bx, u), ty = lerp(br.ay, br.by, u);
    for (const side of [-1, 1]) {
      const bx2 = tx + rx * hw * side, by2 = ty + ry * hw * side;
      const a = project(bx2, by2, 0), b = project(bx2, by2, br.deck + 92);
      if (a && b) {
        ctx.strokeStyle = fogMix('#c63b2e', mid.fwd); ctx.lineWidth = clamp(a.scale * 10, 2, 10);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        if (side === -1) towerTops.push(b);
      }
    }
  }
  const ends = [project(br.ax, br.ay, br.deck + 6), project(br.bx, br.by, br.deck + 6)];
  if (towerTops.length === 2 && ends[0] && ends[1]) {
    ctx.strokeStyle = 'rgba(248,250,252,.85)'; ctx.lineWidth = clamp(mid.scale * 3.4, 1.2, 3.6);
    ctx.beginPath();
    ctx.moveTo(ends[0].x, ends[0].y); ctx.lineTo(towerTops[0].x, towerTops[0].y);
    ctx.quadraticCurveTo(mid.x, mid.y - clamp(mid.scale * 26, 4, 40), towerTops[1].x, towerTops[1].y);
    ctx.lineTo(ends[1].x, ends[1].y); ctx.stroke();
  }
  if (darkLevel() > 0.08) {
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      const p = project(lerp(br.ax, br.bx, u), lerp(br.ay, br.by, u), br.deck + 12);
      if (!p) continue;
      ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 4.4, 1.3, 4.4), 0, Math.PI * 2);
      ctx.fillStyle = '#ffe9a3'; ctx.fill();
    }
  }
}
function railPoint(dist) {
  const pts = RAIL_LOOP;
  const segs = []; let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push(l); total += l;
  }
  let d = ((dist % total) + total) % total;
  for (let i = 0; i < pts.length; i++) {
    if (d <= segs[i]) {
      const a = pts[i], b = pts[(i + 1) % pts.length], u = segs[i] ? d / segs[i] : 0;
      const x = lerp(a[0], b[0], u), y = lerp(a[1], b[1], u);
      return { x, y, alt: Math.max(terrainHeight(x, y), 2) + 7,
        hdg: Math.atan2(b[0] - a[0], b[1] - a[1]) };
    }
    d -= segs[i];
  }
  return { x: pts[0][0], y: pts[0][1], alt: 30, hdg: 0 };
}
function drawTrain() {
  const head = G.time * 46;
  const cols = ['#c63b2e', '#14707e', '#d9930d', '#3c7a3a', '#5b3a9e'];
  for (let car = 5; car >= 0; car--) {
    const p0 = railPoint(head - car * 74);
    const p = project(p0.x, p0.y, p0.alt);
    if (!p || p.x < -160 || p.x > W + 160 || p.scale < 0.035) continue;
    const wdt = clamp(p.scale * 64, 5, 96), hgt = wdt * 0.34;
    ctx.save(); ctx.translate(p.x, p.y);
    ctx.fillStyle = 'rgba(11,21,38,.35)';
    ctx.beginPath(); ctx.ellipse(0, hgt * 0.55, wdt * 0.55, hgt * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fogMix(car === 0 ? '#232c4a' : cols[car % cols.length], p.fwd);
    rr(ctx, -wdt / 2, -hgt, wdt, hgt, Math.min(6, hgt * 0.3)); ctx.fill();
    ctx.fillStyle = darkLevel() > 0.1 ? '#ffe9a3' : '#bae6fd';
    for (let wi = 0; wi < 5; wi++) ctx.fillRect(-wdt / 2 + wdt * (0.1 + wi * 0.18), -hgt * 0.78, wdt * 0.11, hgt * 0.34);
    if (car === 0) { // headlight beam
      const gl = ctx.createRadialGradient(wdt / 2, -hgt * 0.5, 0, wdt / 2, -hgt * 0.5, wdt * 0.9);
      gl.addColorStop(0, 'rgba(255,240,200,.75)'); gl.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(wdt / 2, -hgt * 0.5, wdt * 0.9, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}
function drawShip() {
  const u = (G.time * 0.0042) % 1;
  const x = lerp(SHIP_LANE.ax, SHIP_LANE.bx, u), y = lerp(SHIP_LANE.ay, SHIP_LANE.by, u);
  const p = project(x, y, 4);
  if (!p || p.x < -400 || p.x > W + 400 || p.scale < 0.03) return;
  const s = clamp(p.scale * 300, 14, 330);
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  ctx.beginPath(); ctx.ellipse(-s * 0.75, s * 0.10, s * 0.85, s * 0.07, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fogMix('#232c4a', p.fwd);
  ctx.beginPath();
  ctx.moveTo(-s * 0.62, 0); ctx.lineTo(s * 0.52, 0); ctx.lineTo(s * 0.66, -s * 0.10);
  ctx.lineTo(s * 0.44, s * 0.13); ctx.lineTo(-s * 0.5, s * 0.13);
  ctx.closePath(); ctx.fill();
  const cols = ['#c63b2e', '#14707e', '#d9930d', '#3c7a3a', '#5b3a9e', '#e8dcc0'];
  for (let i = 0; i < 6; i++) for (let l = 0; l < 2; l++) {
    if (l === 1 && i % 2) continue;
    ctx.fillStyle = fogMix(cols[(i + l * 2) % cols.length], p.fwd);
    ctx.fillRect(-s * 0.52 + i * s * 0.145, -s * (0.10 + l * 0.085), s * 0.13, s * 0.08);
  }
  ctx.fillStyle = fogMix('#fbf6e9', p.fwd);
  ctx.fillRect(s * 0.34, -s * 0.30, s * 0.13, s * 0.30);
  ctx.fillStyle = darkLevel() > 0.1 ? '#ffe9a3' : '#334155';
  ctx.fillRect(s * 0.36, -s * 0.27, s * 0.09, s * 0.07);
  ctx.restore();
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
    ctx.fillStyle = darkLevel() > 0.1 ? '#ffe9a3' : '#93c5fd';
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
  // searchlight beams sweeping from the tower after dark (destination strip)
  if (darkLevel() > 0.18 && fl && STRIPS[fl.to] === s && tt) {
    for (let i = 0; i < 2; i++) {
      const a = G.time * (i ? -0.34 : 0.42) + i * 2.4 + s.x * 0.001;
      const bx = tt.x + Math.cos(a) * 430, by = tt.y - 190 + Math.sin(a) * 120;
      const bg = ctx.createLinearGradient(tt.x, tt.y, bx, by);
      bg.addColorStop(0, 'rgba(255,240,200,.42)'); bg.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.beginPath(); ctx.moveTo(tt.x, tt.y - 6);
      ctx.lineTo(bx - 34, by); ctx.lineTo(bx + 34, by); ctx.closePath();
      ctx.fillStyle = bg; ctx.fill();
    }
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
  const dark = darkLevel(), storm = G.weather.rain;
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
      ctx.strokeStyle = darkLevel() > 0.4 ? '#0f172a' : '#334155';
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
  // other mail planes working the isles, with callsign tags
  const planes = G.traffic.map((tp) => ({ tp, pos: trafficPos(tp, G.time) }))
    .map((o) => ({ ...o, p: project(o.pos.x, o.pos.y, o.pos.alt) }))
    .filter((o) => o.p && o.p.x > -220 && o.p.x < W + 220 && o.p.y > -120 && o.p.y < H)
    .sort((a, b) => b.p.fwd - a.p.fwd);
  for (const { tp, pos, p } of planes) {
    const wdt = clamp(p.scale * 105, 16, 190);
    const rel = angDiff(Math.atan2(CAM.fx, CAM.fy) / DEG, pos.hdg);
    const bank = clamp(Math.sin(G.time * 0.5 + tp.phase * 9) * 0.22, -0.3, 0.3);
    ctx.save();
    ctx.globalAlpha = clamp(1.15 - p.fwd / 5200, 0.35, 1);
    // simple readable silhouette scaled by distance, tinted per aircraft
    ctx.translate(p.x, p.y); ctx.rotate(bank);
    const u = wdt / 100;
    ctx.fillStyle = fogMix(tp.hue, p.fwd);
    ctx.beginPath(); // wings
    ctx.moveTo(-50 * u, 2 * u); ctx.quadraticCurveTo(-52 * u, -6 * u, -40 * u, -7 * u);
    ctx.lineTo(40 * u, -7 * u); ctx.quadraticCurveTo(52 * u, -6 * u, 50 * u, 2 * u);
    ctx.quadraticCurveTo(24 * u, 8 * u, 0, 8 * u); ctx.quadraticCurveTo(-24 * u, 8 * u, -50 * u, 2 * u);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(15,23,42,.55)'; ctx.lineWidth = Math.max(1, u * 1.6); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -2 * u, 7.5 * u, 17 * u, 0, 0, Math.PI * 2);
    ctx.fillStyle = fogMix(shade(tp.hue.startsWith('#') ? tp.hue : '#888888', 0.8), p.fwd); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-20 * u, 14 * u); ctx.lineTo(20 * u, 14 * u); ctx.lineTo(14 * u, 19 * u); ctx.lineTo(-14 * u, 19 * u);
    ctx.closePath(); ctx.fillStyle = fogMix('#fbf6e9', p.fwd); ctx.fill();
    // prop disc + strobes
    ctx.beginPath(); ctx.ellipse(0, -19 * u, 19 * u, 6.5 * u, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(226,232,240,.28)'; ctx.fill();
    if (Math.sin(G.time * 6 + tp.phase * 20) > 0.6) {
      ctx.beginPath(); ctx.arc(-50 * u, 0, Math.max(1.6, 2.6 * u), 0, Math.PI * 2); ctx.fillStyle = '#ef4444'; ctx.fill();
      ctx.beginPath(); ctx.arc(50 * u, 0, Math.max(1.6, 2.6 * u), 0, Math.PI * 2); ctx.fillStyle = '#22c55e'; ctx.fill();
    }
    ctx.restore();
    if (p.fwd < 3400) {
      const label = `${tp.callsign} · ${Math.round(pos.alt)} m`;
      ctx.font = '800 11.5px Verdana, Geneva, sans-serif';
      const lw = ctx.measureText(label).width + 18;
      panel(ctx, p.x - lw / 2, p.y - wdt * 0.34 - 26, lw, 21, 10, 'rgba(8,20,38,.78)', tp.hue, 1.4);
      text(ctx, label, p.x, p.y - wdt * 0.34 - 15, 11.5, '#ffffff');
    }
    void rel;
  }
  // time-trial par ghost
  const f = G.flight;
  if (f && f.trial && !f.landed) {
    const gp = ghostPos(f);
    const p = project(gp.x, gp.y, gp.alt);
    if (p && p.x > -200 && p.x < W + 200) {
      const wdt = clamp(p.scale * 120, 20, 210), u = wdt / 100;
      ctx.save(); ctx.globalAlpha = 0.55; ctx.translate(p.x, p.y);
      ctx.fillStyle = '#a5f3fc';
      ctx.beginPath();
      ctx.moveTo(-50 * u, 2 * u); ctx.quadraticCurveTo(0, -12 * u, 50 * u, 2 * u);
      ctx.quadraticCurveTo(0, 10 * u, -50 * u, 2 * u); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.ellipse(0, -2 * u, 7.5 * u, 17 * u, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      panel(ctx, p.x - 52, p.y - wdt * 0.36 - 28, 104, 22, 11, 'rgba(8,47,73,.85)', '#a5f3fc', 1.5);
      text(ctx, '👻 PAR GHOST', p.x, p.y - wdt * 0.36 - 17, 11.5, '#cffafe');
    }
  }
}
// distressed boat + flare + winch cable for the rescue mode
function drawRescue() {
  const f = G.flight;
  if (!f || !f.rescue || f.rescue.aboard) return;
  const r = f.rescue;
  const p = project(r.x, r.y, 0);
  if (!p || p.x < -360 || p.x > W + 360 || p.y > H + 160) return;
  const s = clamp(p.scale * 118, 14, 300); // boat length on screen
  // pulsing winch-zone ring on the water
  const zr = clamp(p.scale * 340, 24, 520) * (1 + Math.sin(G.time * 3.2) * 0.045);
  ctx.beginPath(); ctx.ellipse(p.x, p.y, zr, zr * 0.30, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(253,164,175,.9)'; ctx.lineWidth = 3.4; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(p.x, p.y, zr * 0.72, zr * 0.215, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.stroke();
  // flare smoke column + glow
  const flareY = p.y - s * 0.95 - Math.sin(G.time * 2.6) * 5;
  const gl = ctx.createRadialGradient(p.x, flareY, 0, p.x, flareY, s * 0.85);
  gl.addColorStop(0, 'rgba(255,110,80,.85)'); gl.addColorStop(1, 'rgba(255,110,80,0)');
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p.x, flareY, s * 0.85, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 7; i++) {
    const u = (G.time * 0.16 + i / 7) % 1;
    ctx.globalAlpha = (1 - u) * 0.5;
    ctx.beginPath();
    ctx.arc(p.x + Math.sin(u * 9 + i) * s * 0.10 + u * s * 0.35, flareY - u * s * 1.5,
      s * (0.07 + u * 0.16), 0, Math.PI * 2);
    ctx.fillStyle = '#fda4af'; ctx.fill();
  }
  ctx.globalAlpha = 1;
  // the boat herself, listing, wake spreading
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(G.time * 0.9) * 0.045);
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  ctx.beginPath(); ctx.ellipse(0, s * 0.10, s * 0.72, s * 0.10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fogMix('#c63b2e', p.fwd);
  ctx.beginPath();
  ctx.moveTo(-s * 0.5, -s * 0.05); ctx.lineTo(s * 0.38, -s * 0.05);
  ctx.lineTo(s * 0.52, -s * 0.20); ctx.lineTo(s * 0.30, s * 0.10); ctx.lineTo(-s * 0.36, s * 0.10);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,.6)'; ctx.lineWidth = Math.max(1.2, s * 0.016); ctx.stroke();
  ctx.fillStyle = fogMix('#fbf6e9', p.fwd);
  ctx.fillRect(-s * 0.22, -s * 0.30, s * 0.34, s * 0.25);
  ctx.fillStyle = darkLevel() > 0.1 ? '#ffe9a3' : '#334155';
  ctx.fillRect(-s * 0.17, -s * 0.25, s * 0.10, s * 0.10);
  ctx.fillRect(s * 0.00, -s * 0.25, s * 0.10, s * 0.10);
  ctx.strokeStyle = '#5b4632'; ctx.lineWidth = Math.max(1.4, s * 0.02);
  ctx.beginPath(); ctx.moveTo(s * 0.18, -s * 0.05); ctx.lineTo(s * 0.18, -s * 0.72); ctx.stroke();
  ctx.fillStyle = '#facc15'; // distress flag
  ctx.beginPath(); ctx.moveTo(s * 0.18, -s * 0.72); ctx.lineTo(s * 0.42, -s * 0.64);
  ctx.lineTo(s * 0.18, -s * 0.55); ctx.closePath(); ctx.fill();
  ctx.restore();
  // winch cable from the Kestrel down to the survivor once the winch is turning
  if (r.progress > 0.01) {
    const topX = W / 2, topY = H * 0.635 + 66;
    const survY = lerp(p.y - s * 0.28, topY + 26, r.progress);
    const survX = lerp(p.x, topX, r.progress * 0.85);
    ctx.strokeStyle = 'rgba(248,250,252,.95)'; ctx.lineWidth = 3.4;
    ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(topX, topY); ctx.lineTo(survX, survY); ctx.stroke();
    ctx.setLineDash([]);
    // survivor in the strop, waving
    ctx.beginPath(); ctx.arc(survX, survY, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#f97316'; ctx.fill();
    ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(survX, survY - 19, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#e8b48c'; ctx.fill();
    ctx.strokeStyle = '#f97316'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    const wave = Math.sin(G.time * 7) * 6;
    ctx.beginPath();
    ctx.moveTo(survX, survY - 4); ctx.lineTo(survX + 15, survY - 18 + wave);
    ctx.moveTo(survX, survY - 4); ctx.lineTo(survX - 13, survY + 6);
    ctx.stroke(); ctx.lineCap = 'butt';
  }
  if (p.fwd < 5200) {
    const label = `🛟 SOS · ${r.boat}`;
    ctx.font = '800 14px Verdana, Geneva, sans-serif';
    const lw = ctx.measureText(label).width + 26;
    panel(ctx, p.x - lw / 2, flareY - s * 0.55 - 34, lw, 27, 13, 'rgba(80,12,24,.9)', '#fda4af', 1.8);
    text(ctx, label, p.x, flareY - s * 0.55 - 20, 14, '#ffffff');
  }
}

// ---------- v4 rendering: gate pylons, drop field, barge deck ----------
function line3(a, b, color, width) {
  const pa = project(a[0], a[1], a[2]), pb = project(b[0], b[1], b[2]);
  if (!pa || !pb) return;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
  ctx.lineCap = 'butt';
}
function drawGates() {
  const f = G.flight;
  if (!f) return;
  const order = f.rings.map((r, i) => ({ r, i, dd: Math.hypot(r.x - f.x, r.y - f.y) }))
    .sort((a, b) => b.dd - a.dd);
  for (const { r, i } of order) {
    if (i > f.ringIdx + 3 || r.done || r.missed) continue;
    const fx = Math.sin(r.hdg * DEG), fy = Math.cos(r.hdg * DEG);
    const rx = fy, ry = -fx;
    const isNext = i === f.ringIdx;
    const half = 95, top = r.alt + 58;
    const centre = project(r.x, r.y, r.alt);
    if (!centre) continue;
    // beacon over the next gate
    if (isNext) {
      const groundP = project(r.x, r.y, Math.max(terrainHeight(r.x, r.y), 0));
      if (groundP) {
        const bg = ctx.createLinearGradient(0, centre.y, 0, groundP.y);
        bg.addColorStop(0, 'rgba(250,204,21,.30)'); bg.addColorStop(1, 'rgba(250,204,21,0)');
        ctx.fillStyle = bg;
        const bw = clamp(centre.scale * 30, 3, 34);
        ctx.fillRect(centre.x - bw / 2, centre.y, bw, groundP.y - centre.y);
      }
    }
    // striped pylons, ground to banner height
    for (const side of [-1, 1]) {
      const px = r.x + rx * half * side, py = r.y + ry * half * side;
      const gnd = Math.max(terrainHeight(px, py), 0);
      const segs = 7;
      for (let sIdx = 0; sIdx < segs; sIdx++) {
        const a0 = gnd + (top - gnd) * sIdx / segs;
        const a1 = gnd + (top - gnd) * (sIdx + 1) / segs;
        const col = r.done ? '#4ade80' : r.missed ? '#64748b'
          : (sIdx % 2 ? '#f8fafc' : (isNext ? '#dc2626' : '#0e7490'));
        line3([px, py, a0], [px, py, a1], fogMix(col, centre.fwd),
          clamp(centre.scale * 13, 2, 15));
      }
      // pylon cap ball + pennant
      const cap = project(px, py, top + 6);
      if (cap) {
        ctx.beginPath(); ctx.arc(cap.x, cap.y, clamp(centre.scale * 11, 2.5, 11), 0, Math.PI * 2);
        ctx.fillStyle = isNext ? '#facc15' : '#e2e8f0'; ctx.fill();
        ctx.strokeStyle = 'rgba(15,23,42,.6)'; ctx.lineWidth = 1.6; ctx.stroke();
        const fl = Math.sin(G.time * 6 + i + side) * clamp(centre.scale * 8, 2, 9);
        ctx.beginPath(); ctx.moveTo(cap.x, cap.y);
        ctx.lineTo(cap.x + side * clamp(centre.scale * 34, 6, 36), cap.y + 5 + fl);
        ctx.lineTo(cap.x, cap.y + clamp(centre.scale * 15, 4, 15));
        ctx.closePath(); ctx.fillStyle = isNext ? '#dc2626' : '#0891b2'; ctx.fill();
      }
    }
    // top banner between the pylons with the gate number
    const bl = project(r.x - rx * half, r.y - ry * half, top);
    const br = project(r.x + rx * half, r.y + ry * half, top);
    if (bl && br) {
      ctx.strokeStyle = r.done ? 'rgba(74,222,128,.9)' : isNext ? '#facc15' : 'rgba(45,212,191,.85)';
      ctx.lineWidth = clamp(centre.scale * 7, 1.6, 8);
      ctx.beginPath(); ctx.moveTo(bl.x, bl.y); ctx.lineTo(br.x, br.y); ctx.stroke();
      // bunting triangles along the banner
      const n = 9;
      for (let bIdx = 0; bIdx < n; bIdx++) {
        const u = (bIdx + 0.5) / n;
        const bx = lerp(bl.x, br.x, u), by = lerp(bl.y, br.y, u);
        const s = clamp(centre.scale * 16, 2, 15);
        ctx.beginPath(); ctx.moveTo(bx - s * 0.5, by); ctx.lineTo(bx + s * 0.5, by);
        ctx.lineTo(bx, by + s); ctx.closePath();
        ctx.fillStyle = ['#dc2626', '#facc15', '#0891b2', '#f8fafc'][bIdx % 4]; ctx.fill();
      }
    }
    if (centre.scale > 0.045 && i === f.ringIdx) {
      const label = `GATE ${i + 1}`;
      panel(ctx, centre.x - 37, centre.y - clamp(centre.scale * 130, 16, 190) - 16, 74, 25, 12,
        isNext ? 'rgba(120,53,4,.92)' : 'rgba(8,47,73,.85)', isNext ? '#facc15' : '#2dd4bf', 1.7);
      text(ctx, label, centre.x, centre.y - clamp(centre.scale * 130, 16, 190) - 3.5, 13.5, '#ffffff');
    }
  }
}
function drawDrop() {
  const f = G.flight;
  if (!f || !f.drop) return;
  const d = f.drop;
  const centre = project(d.x, d.y, d.ground + 2);
  if (centre && centre.x > -700 && centre.x < W + 700) {
    // bullseye rings painted on the field (projected circles)
    const rings = [[550, 'rgba(248,250,252,.75)'], [300, 'rgba(220,38,38,.85)'],
      [150, 'rgba(248,250,252,.9)'], [60, 'rgba(250,204,21,.95)']];
    for (const [rad, col] of rings) {
      ctx.beginPath();
      let started = false;
      for (let sIdx = 0; sIdx <= 44; sIdx++) {
        const a = sIdx / 44 * Math.PI * 2;
        const wx = d.x + Math.cos(a) * rad, wy = d.y + Math.sin(a) * rad;
        const p = project(wx, wy, Math.max(terrainHeight(wx, wy), 0) + 2);
        if (!p) { started = false; continue; }
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = col; ctx.lineWidth = clamp(centre.scale * 10, 2, 11); ctx.stroke();
    }
    // centre star + label
    const s = clamp(centre.scale * 46, 5, 42);
    ctx.save(); ctx.translate(centre.x, centre.y); ctx.rotate(G.time * 0.4);
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = k * Math.PI / 5, rr2 = k % 2 ? s * 0.45 : s;
      const px = Math.cos(a) * rr2, py = Math.sin(a) * rr2 * 0.42;
      if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fillStyle = '#facc15'; ctx.fill();
    ctx.strokeStyle = '#92400e'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
    if (centre.fwd < 6000) {
      panel(ctx, centre.x - 104, centre.y - clamp(centre.scale * 190, 22, 170) - 34, 208, 28, 14,
        'rgba(20,60,30,.92)', '#4ade80', 1.9);
      text(ctx, '📦 DROP ZONE · bullseye 60 m', centre.x,
        centre.y - clamp(centre.scale * 190, 22, 170) - 20, 13.5, '#ffffff');
    }
    // orange smoke flares marking the field edge
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + 0.6;
      const fx2 = d.x + Math.cos(a) * 430, fy2 = d.y + Math.sin(a) * 430;
      const fp = project(fx2, fy2, Math.max(terrainHeight(fx2, fy2), 0));
      if (!fp) continue;
      for (let j = 0; j < 5; j++) {
        const u = (G.time * 0.22 + j / 5 + k * 0.17) % 1;
        ctx.globalAlpha = (1 - u) * 0.55;
        ctx.beginPath();
        ctx.arc(fp.x + u * clamp(fp.scale * 60, 4, 46), fp.y - u * clamp(fp.scale * 150, 8, 110),
          clamp(fp.scale * (10 + u * 26), 2.5, 30), 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c'; ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
  // predicted impact sight
  if (f.objective === 'drop' && d.cratesLeft > 0 && f.airborne) {
    const pred = predictDrop(f);
    if (pred) {
      const p = project(pred.x, pred.y, Math.max(terrainHeight(pred.x, pred.y), 0) + 3);
      if (p && p.x > -80 && p.x < W + 80 && p.y > 0 && p.y < H) {
        const good = pred.dist < 150;
        const col = good ? '#4ade80' : pred.dist < 300 ? '#facc15' : '#f87171';
        const s = clamp(p.scale * 55, 9, 40) * (1 + Math.sin(G.time * 5) * 0.08);
        ctx.strokeStyle = col; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x - s, p.y - s * 0.5); ctx.lineTo(p.x + s, p.y + s * 0.5);
        ctx.moveTo(p.x + s, p.y - s * 0.5); ctx.lineTo(p.x - s, p.y + s * 0.5);
        ctx.stroke(); ctx.lineCap = 'butt';
        ctx.beginPath(); ctx.ellipse(p.x, p.y, s * 1.25, s * 0.62, 0, 0, Math.PI * 2);
        ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.stroke();
        panel(ctx, p.x - 62, p.y - s - 36, 124, 24, 12, 'rgba(8,20,38,.88)', col, 1.7);
        text(ctx, `sight ${Math.round(pred.dist)} m`, p.x, p.y - s - 24, 13, '#ffffff');
      }
    }
  }
  // crates under parachute (and landed crates on the field)
  for (const c of f.crates) {
    const p = project(c.x, c.y, c.alt);
    if (!p || p.x < -160 || p.x > W + 160) continue;
    const s = clamp(p.scale * 52, 5, 54);
    if (!c.landed && c.t > 0.7) {
      // canopy
      const sway = Math.sin(G.time * 2.2 + c.x * 0.01) * s * 0.14;
      ctx.beginPath();
      ctx.ellipse(p.x + sway, p.y - s * 1.55, s * 1.15, s * 0.52, 0, Math.PI, Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = '#dc2626'; ctx.fill();
      ctx.beginPath();
      ctx.ellipse(p.x + sway, p.y - s * 1.55, s * 0.55, s * 0.52, 0, Math.PI, Math.PI * 2);
      ctx.closePath(); ctx.fillStyle = '#f8fafc'; ctx.fill();
      ctx.strokeStyle = 'rgba(15,23,42,.75)'; ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath();
      ctx.moveTo(p.x + sway - s * 1.05, p.y - s * 1.55); ctx.lineTo(p.x - s * 0.3, p.y - s * 0.3);
      ctx.moveTo(p.x + sway + s * 1.05, p.y - s * 1.55); ctx.lineTo(p.x + s * 0.3, p.y - s * 0.3);
      ctx.moveTo(p.x + sway, p.y - s * 2.0); ctx.lineTo(p.x, p.y - s * 0.3);
      ctx.stroke();
    }
    // the crate itself, stencilled
    ctx.fillStyle = '#b45309';
    ctx.fillRect(p.x - s * 0.42, p.y - s * 0.42, s * 0.84, s * 0.84);
    ctx.strokeStyle = '#451a03'; ctx.lineWidth = Math.max(1.2, s * 0.07);
    ctx.strokeRect(p.x - s * 0.42, p.y - s * 0.42, s * 0.84, s * 0.84);
    ctx.beginPath();
    ctx.moveTo(p.x - s * 0.42, p.y - s * 0.42); ctx.lineTo(p.x + s * 0.42, p.y + s * 0.42);
    ctx.moveTo(p.x + s * 0.42, p.y - s * 0.42); ctx.lineTo(p.x - s * 0.42, p.y + s * 0.42);
    ctx.stroke();
    if (s > 15) text(ctx, '✉', p.x, p.y, s * 0.62, '#fff7cc');
    if (c.landed && c.dist !== null && p.fwd < 4200) {
      panel(ctx, p.x - 48, p.y - s - 30, 96, 23, 11, 'rgba(20,60,30,.9)', '#4ade80', 1.6);
      text(ctx, `${Math.round(c.dist)} m · +${fmt(c.pts)}`, p.x, p.y - s - 18.5, 12, '#ffffff');
    }
  }
}
function drawBarge() {
  const f = G.flight;
  if (!f || !f.barge) return;
  const deck = deckPos(f);
  const fx = Math.sin(deck.hdg * DEG), fy = Math.cos(deck.hdg * DEG);
  const rx = fy, ry = -fx;
  const pt = (along, across, alt) => [deck.x + fx * along + rx * across,
    deck.y + fy * along + ry * across, alt];
  const centre = project(deck.x, deck.y, deck.alt);
  if (!centre || centre.x < -900 || centre.x > W + 900) return;
  const L = deck.len / 2, Wd = deck.wid / 2;
  // wake + bow foam
  const wake = project(deck.x - fx * (L + 260), deck.y - fy * (L + 260), 1);
  if (wake) {
    ctx.beginPath();
    ctx.ellipse(wake.x, wake.y, clamp(wake.scale * 520, 20, 520), clamp(wake.scale * 90, 4, 80), 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,.34)'; ctx.fill();
  }
  // hull sides + deck
  quad3([pt(-L, -Wd, 4), pt(L, -Wd, 4), pt(L, -Wd, deck.alt), pt(-L, -Wd, deck.alt)], fogMix('#4a241c', centre.fwd));
  quad3([pt(L, Wd, 4), pt(-L, Wd, 4), pt(-L, Wd, deck.alt), pt(L, Wd, deck.alt)], fogMix('#54281e', centre.fwd));
  quad3([pt(-L - 60, 0, 2), pt(-L, -Wd, 0), pt(-L, Wd, 0)], fogMix('#7a2e22', centre.fwd)); // stern taper
  quad3([pt(L, -Wd, 0), pt(L + 90, 0, 4), pt(L, Wd, 0)], fogMix('#8e3b2a', centre.fwd)); // bow taper
  quad3([pt(-L, -Wd, deck.alt), pt(L, -Wd, deck.alt), pt(L, Wd, deck.alt), pt(-L, Wd, deck.alt)],
    fogMix('#334155', centre.fwd));
  // deck edge stripes + threshold bars at the stern (approach end)
  line3(pt(-L, -Wd + 4, deck.alt + 0.4), pt(L, -Wd + 4, deck.alt + 0.4), '#f8fafc', clamp(centre.scale * 5, 1.4, 6));
  line3(pt(-L, Wd - 4, deck.alt + 0.4), pt(L, Wd - 4, deck.alt + 0.4), '#f8fafc', clamp(centre.scale * 5, 1.4, 6));
  for (let i = 0; i < 6; i++) {
    const across = -Wd + 12 + i * (deck.wid - 24) / 5;
    quad3([pt(-L + 14, across - 5, deck.alt + 0.4), pt(-L + 64, across - 5, deck.alt + 0.4),
      pt(-L + 64, across + 5, deck.alt + 0.4), pt(-L + 14, across + 5, deck.alt + 0.4)], '#f8fafc');
  }
  // centreline dashes + touchdown box + arrestor wires
  for (let i = 0; i < 9; i++) {
    const a0 = -L + 90 + i * 52;
    quad3([pt(a0, -3, deck.alt + 0.4), pt(a0 + 26, -3, deck.alt + 0.4),
      pt(a0 + 26, 3, deck.alt + 0.4), pt(a0, 3, deck.alt + 0.4)], '#fde68a');
  }
  for (const wire of [-70, -25, 20]) {
    line3(pt(wire, -Wd + 6, deck.alt + 1.2), pt(wire, Wd - 6, deck.alt + 1.2),
      '#facc15', clamp(centre.scale * 6, 1.6, 7));
  }
  // big deck number
  const numP = project(...pt(120, 0, deck.alt + 1));
  if (numP && centre.scale > 0.05) text(ctx, '07', numP.x, numP.y, clamp(centre.scale * 90, 10, 54), 'rgba(248,250,252,.9)');
  // island tower, mast, blinking beacon (starboard side)
  const isl = (along, across, alt) => pt(along, across, alt);
  quad3([isl(150, Wd - 4, deck.alt), isl(230, Wd - 4, deck.alt), isl(230, Wd - 4, deck.alt + 52), isl(150, Wd - 4, deck.alt + 52)], fogMix('#e8dcc0', centre.fwd));
  quad3([isl(150, Wd - 34, deck.alt + 52), isl(230, Wd - 34, deck.alt + 52), isl(230, Wd - 4, deck.alt + 52), isl(150, Wd - 4, deck.alt + 52)], fogMix('#1e3a5f', centre.fwd));
  quad3([isl(158, Wd - 5, deck.alt + 34), isl(222, Wd - 5, deck.alt + 34), isl(222, Wd - 5, deck.alt + 48), isl(158, Wd - 5, deck.alt + 48)],
    darkLevel() > 0.1 ? '#ffe9a3' : '#93c5fd');
  line3(pt(190, Wd - 18, deck.alt + 52), pt(190, Wd - 18, deck.alt + 104), '#e2e8f0', clamp(centre.scale * 4, 1.2, 4));
  const beacon = project(...pt(190, Wd - 18, deck.alt + 108));
  if (beacon && Math.sin(G.time * 3.4) > 0) {
    ctx.beginPath(); ctx.arc(beacon.x, beacon.y, clamp(centre.scale * 9, 2, 8), 0, Math.PI * 2);
    ctx.fillStyle = '#4ade80'; ctx.fill();
  }
  // deck crew dots + parked crates
  for (let i = 0; i < 6; i++) {
    const cp = project(...pt(-40 + i * 38, (i % 2 ? 1 : -1) * (Wd - 16), deck.alt + 5));
    if (!cp) continue;
    ctx.beginPath(); ctx.arc(cp.x, cp.y, clamp(centre.scale * 8, 1.6, 7), 0, Math.PI * 2);
    ctx.fillStyle = i % 2 ? '#fb923c' : '#facc15'; ctx.fill();
  }
  // floating approach-light buoys astern
  for (let i = 1; i <= 6; i++) {
    const bp = project(...pt(-L - i * 105, 0, 3));
    if (!bp) continue;
    const rad = clamp(bp.scale * 7, 1.4, 8);
    const gl = ctx.createRadialGradient(bp.x, bp.y, 0, bp.x, bp.y, rad * 3.6);
    gl.addColorStop(0, 'rgba(255,214,120,.95)'); gl.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.arc(bp.x, bp.y, rad * 3.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(bp.x, bp.y, rad * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = '#fffbe8'; ctx.fill();
  }
  if (centre.fwd < 6500) {
    const spd = Math.hypot(deck.vx, deck.vy) * 1.944;
    panel(ctx, centre.x - 128, centre.y - clamp(centre.scale * 210, 30, 190) - 36, 256, 29, 14,
      'rgba(8,47,73,.92)', '#38bdf8', 1.9);
    text(ctx, `⚓ MV POSTBARGE · deck ${spd.toFixed(0)} kt east`, centre.x,
      centre.y - clamp(centre.scale * 210, 30, 190) - 21.5, 13.5, '#ffffff');
  }
}

function drawStormCells() {
  const cells = [...G.stormCells]
    .map((cell) => ({ cell, p: project(cell.x, cell.y, 950) }))
    .filter((o) => o.p && o.p.x > -620 && o.p.x < W + 620)
    .sort((a, b) => b.p.fwd - a.p.fwd);
  for (const { cell, p } of cells) {
    const wdt = clamp(p.scale * cell.r * 2.1, 90, 980);
    const groundP = project(cell.x, cell.y, Math.max(terrainHeight(cell.x, cell.y), 0));
    // rain shaft
    if (groundP) {
      const rg = ctx.createLinearGradient(0, p.y, 0, groundP.y);
      rg.addColorStop(0, 'rgba(100,116,139,.42)'); rg.addColorStop(1, 'rgba(100,116,139,.10)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(p.x - wdt * 0.34, p.y + wdt * 0.05);
      ctx.lineTo(p.x + wdt * 0.34, p.y + wdt * 0.05);
      ctx.lineTo(groundP.x + wdt * 0.44, groundP.y);
      ctx.lineTo(groundP.x - wdt * 0.44, groundP.y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(191,219,254,.35)'; ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let i = 0; i < 26; i++) {
        const rx = p.x - wdt * 0.32 + hash2(i, Math.floor(G.time * 3) + Math.floor(cell.x)) * wdt * 0.64;
        const ry = p.y + ((hash2(i + 9, Math.floor(cell.y)) + G.time * 0.9) % 1) * Math.max(30, groundP.y - p.y);
        ctx.moveTo(rx, ry); ctx.lineTo(rx - 5, ry + 20);
      }
      ctx.stroke();
    }
    // towering anvil cloud
    for (let i = 0; i < 11; i++) {
      const ox = (hash2(i * 3, Math.floor(cell.x)) - 0.5) * wdt * 0.78;
      const oy = (hash2(Math.floor(cell.y), i * 5) - 0.5) * wdt * 0.20 - Math.abs(ox) * 0.10;
      const r = wdt * (0.15 + hash2(i, 77) * 0.13);
      ctx.beginPath(); ctx.ellipse(p.x + ox, p.y + oy, r, r * 0.58, 0, 0, Math.PI * 2);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(51,65,85,.96)' : i % 3 === 1 ? 'rgba(71,85,105,.96)' : 'rgba(100,116,139,.94)';
      ctx.fill();
    }
    ctx.beginPath(); ctx.ellipse(p.x, p.y - wdt * 0.15, wdt * 0.46, wdt * 0.10, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(148,163,184,.9)'; ctx.fill();
    // lightning bolt on a flicker cycle
    const cyc = (G.time * 0.45 + cell.flash) % 3.4;
    if (cyc < 0.16 && groundP) {
      const bx = p.x + (hash2(Math.floor(G.time * 2), Math.floor(cell.x)) - 0.5) * wdt * 0.4;
      ctx.strokeStyle = 'rgba(254,249,195,.95)'; ctx.lineWidth = clamp(p.scale * 6, 1.8, 5);
      ctx.beginPath(); ctx.moveTo(bx, p.y + wdt * 0.06);
      let lx = bx, ly = p.y + wdt * 0.06;
      for (let seg = 0; seg < 5; seg++) {
        lx += (hash2(seg, Math.floor(G.time * 7)) - 0.5) * wdt * 0.13;
        ly += (groundP.y - p.y) / 5;
        ctx.lineTo(lx, ly);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(230,238,255,.16)'; ctx.fillRect(0, 0, W, H);
    }
    if (p.fwd < 4600) {
      panel(ctx, p.x - 74, p.y - wdt * 0.30 - 30, 148, 24, 12, 'rgba(30,16,60,.85)', '#a78bfa', 1.6);
      text(ctx, '⚡ STORM CELL', p.x, p.y - wdt * 0.30 - 18, 12.5, '#ddd6fe');
    }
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
  const liv = opts.liv || livery();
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
  // paint-shop decal across the wing
  const decal = DECALS[liv.decal || 0]?.id;
  if (decal === 'stars' || decal === 'hearts') {
    ctx.fillStyle = liv.trim;
    for (let i = 0; i < 9; i++) {
      const dx = -196 + i * 49;
      if (Math.abs(dx) < 44) continue;
      text(ctx, decal === 'stars' ? '★' : '♥', dx, 3 + (i % 2) * 7, 21, liv.trim);
    }
  } else if (decal === 'stripes') {
    ctx.fillStyle = liv.body;
    for (let i = 0; i < 7; i++) ctx.fillRect(-224 + i * 68, -20, 24, 52);
  } else if (decal === 'checker') {
    for (let cx2 = 0; cx2 < 16; cx2++) for (let cy2 = 0; cy2 < 3; cy2++) {
      if ((cx2 + cy2) % 2) continue;
      ctx.fillStyle = 'rgba(15,23,42,.85)';
      ctx.fillRect(-232 + cx2 * 29, -16 + cy2 * 15, 29, 15);
    }
  } else if (decal === 'bolt') {
    ctx.fillStyle = '#facc15';
    for (const sx of [-150, 150]) {
      ctx.beginPath();
      ctx.moveTo(sx + 14, -18); ctx.lineTo(sx - 16, 8); ctx.lineTo(sx - 1, 8);
      ctx.lineTo(sx - 14, 26); ctx.lineTo(sx + 18, -2); ctx.lineTo(sx + 2, -2);
      ctx.closePath(); ctx.fill();
    }
  }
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
// two synoptic fronts drifting across the isles (date-seeded, slow-moving)
function weatherFronts() {
  const today = new Date().toISOString().slice(0, 10);
  const seed = hashStr('vesper-fronts-' + today);
  const mk = (cold, phase, slope) => {
    const drift = ((G.time * 14 + phase) % 5200) - 2600;
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const wx = WORLD.minX + (i / 10) * (WORLD.maxX - WORLD.minX);
      const wy = drift + slope * (wx / 1000) + Math.sin(i * 1.15 + phase * 0.01) * 620;
      pts.push([wx, clamp(wy, WORLD.minY + 200, WORLD.maxY - 200)]);
    }
    return { cold, pts };
  };
  return [mk(true, seed % 3000, 260), mk(false, (seed >> 4) % 3000 + 1800, -190)];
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
  // storm cells + live traffic on the chart
  for (const cell of G.stormCells) {
    const cxp = mx(cell.x), cyp = my(cell.y);
    const rr2 = cell.r / (WORLD.maxX - WORLD.minX) * (w - 20);
    ctx.beginPath(); ctx.arc(cxp, cyp, Math.max(7, rr2), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(139,92,246,.30)'; ctx.fill();
    ctx.strokeStyle = 'rgba(167,139,250,.9)'; ctx.lineWidth = 1.6; ctx.stroke();
    text(ctx, '⚡', cxp, cyp, 11, '#ddd6fe');
  }
  // weather fronts sweeping the chart (cold = blue triangles, warm = red bumps)
  for (const front of weatherFronts()) {
    ctx.strokeStyle = front.cold ? 'rgba(56,189,248,.95)' : 'rgba(248,113,113,.95)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    front.pts.forEach(([wx, wy], i) => (i ? ctx.lineTo(mx(wx), my(wy)) : ctx.moveTo(mx(wx), my(wy))));
    ctx.stroke();
    front.pts.forEach(([wx, wy], i) => {
      if (i % 2 || i === front.pts.length - 1) return;
      const x = mx(wx), y = my(wy);
      ctx.fillStyle = front.cold ? '#38bdf8' : '#f87171';
      ctx.beginPath();
      if (front.cold) { ctx.moveTo(x, y - 6); ctx.lineTo(x - 5, y + 4); ctx.lineTo(x + 5, y + 4); }
      else ctx.arc(x, y, 5, Math.PI, 0);
      ctx.closePath(); ctx.fill();
    });
  }
  // contract + rescue pins
  if (f?.contract) {
    const s = STRIPS[f.to];
    text(ctx, '¤', mx(s.x) + 13, my(s.y) - 12, 14, '#fde68a');
  }
  if (f?.rescue && !f.rescue.aboard) {
    const x = mx(f.rescue.x), y = my(f.rescue.y);
    ctx.beginPath(); ctx.arc(x, y, 8 + Math.sin(G.time * 4.4) * 2.2, 0, Math.PI * 2);
    ctx.strokeStyle = '#fda4af'; ctx.lineWidth = 2.4; ctx.stroke();
    text(ctx, '🛟', x, y, 13, '#ffffff');
  }
  if (f?.drop && f.objective === 'drop') {
    const x = mx(f.drop.x), y = my(f.drop.y);
    ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fillStyle = '#dc2626'; ctx.fill();
    text(ctx, '📦', x + 13, y - 9, 11, '#ffffff');
  }
  if (f?.barge) {
    const deck = deckPos(f);
    const x = mx(deck.x), y = my(deck.y);
    ctx.save(); ctx.translate(x, y); ctx.rotate(deck.hdg * DEG);
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(-3.4, -11, 6.8, 22);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3; ctx.strokeRect(-3.4, -11, 6.8, 22);
    ctx.restore();
    text(ctx, '⚓', x + 14, y - 9, 11, '#ffffff');
  }
  for (const tp of G.traffic) {
    const pos = trafficPos(tp, G.time);
    ctx.beginPath(); ctx.arc(mx(pos.x), my(pos.y), 3.4, 0, Math.PI * 2);
    ctx.fillStyle = tp.hue; ctx.fill();
    ctx.strokeStyle = '#0b1526'; ctx.lineWidth = 1.1; ctx.stroke();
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
  panel(ctx, W / 2 - 52, 72, 104, 30, 8, 'rgba(10,26,48,.92)', f.compassT > 0 ? '#f87171' : '#facc15', 1.8);
  const shownHdg = f.compassT > 0 ? (f.hdg + Math.sin(G.time * 9) * 55 + 360) % 360 : f.hdg;
  text(ctx, f.compassT > 0 ? `${hdgText(shownHdg)}° ???` : `${hdgText(f.hdg)}° ${compassName(f.hdg)}`, W / 2, 87, 16,
    f.compassT > 0 ? '#fca5a5' : '#ffffff');
  // objective panel (top left)
  panel(ctx, 16, 12, 318, 104, 14, 'rgba(8,20,38,.82)', 'rgba(250,204,21,.65)', 1.8);
  const legName = f.mode === 'campaign' ? LEGS[f.legIndex].name
    : f.mode === 'daily' ? 'The Daily Run' : f.mode === 'contract' ? 'Cargo Contract'
    : f.mode === 'rescue' ? '🛟 Winch Rescue'
    : f.mode === 'gates' ? '🏁 Gate Run' : f.mode === 'drop' ? '📦 Cargo Drop'
    : f.mode === 'barge' ? '⚓ Barge Deck'
    : f.mode === 'airshow' ? 'Airshow Formation' : f.mode === 'trial' ? 'Time Trial' : 'Free Flight';
  text(ctx, `✉ ${legName}`, 32, 32, 16, '#fde68a', 'left');
  const clockMin = (f.clock0 + f.elapsed / 6) % (24 * 60);
  const clock = `${String(Math.floor(clockMin / 60)).padStart(2, '0')}:${String(Math.floor(clockMin % 60)).padStart(2, '0')}`;
  text(ctx, f.mode === 'rescue'
    ? `${f.rescue.boat} → ${dest.name} · ${G.weather.name} · ${clock} · ¤${fmt(save.coins)}`
    : f.mode === 'barge' ? `South lane → MV Postbarge deck · ${G.weather.name} · ${clock} · ¤${fmt(save.coins)}`
    : f.mode === 'drop' ? `${f.drop.name} → ${dest.name} · ${G.weather.name} · ${clock} · ¤${fmt(save.coins)}`
    : `${STRIPS[f.from].name} → ${dest.name} · ${G.weather.name} · ${clock} · ¤${fmt(save.coins)}`,
    32, 54, 11.5, '#bfdbfe', 'left', 700);
  let obj = '';
  if (f.objective === 'rescue') obj = 'Winch her aboard — slow & low over the boat';
  else if (f.objective === 'drop') obj = `Drop ${f.drop.cratesLeft} crate${f.drop.cratesLeft === 1 ? '' : 's'} on the bullseye — X to release`;
  else if (f.objective === 'takeoff') obj = 'Take off: Shift = throttle, Up = rotate';
  else if (f.objective === 'ring' && f.gates) obj = `Gate ${Math.min(f.ringIdx + 1, f.rings.length)} of ${f.rings.length} — between the pylons, low & fast`;
  else if (f.objective === 'ring') obj = `Ring ${Math.min(f.ringIdx + 1, f.rings.length)} of ${f.rings.length} — thread the gold ring`;
  else if (f.mode === 'barge') obj = 'Trap on the moving deck — aim for the gold wires';
  else obj = `Land at ${dest.name} — approach lights + PAPI`;
  text(ctx, obj, 32, 76, 12.5, '#ffffff', 'left', 700);
  // ring pips
  f.rings.forEach((r, i) => {
    ctx.beginPath(); ctx.arc(40 + i * 24, 98, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = r.done ? '#4ade80' : r.missed ? '#475569' : i === f.ringIdx ? '#facc15' : 'rgba(45,212,191,.55)';
    ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    if (r.done) text(ctx, '✓', 40 + i * 24, 98, 10, '#052e16');
  });
  // rescue winch card / cargo contract card (or ghost delta / formation note)
  if (f.rescue) {
    const r = f.rescue;
    const dist = Math.hypot(f.x - r.x, f.y - r.y);
    panel(ctx, 16, 124, 318, 78, 14, 'rgba(60,10,26,.9)', 'rgba(253,164,175,.9)', 1.9);
    text(ctx, r.aboard ? `🛟 Survivor aboard — land at ${dest.name}`
      : `🛟 ${r.boat} · ${dist > 1000 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist) + ' m'}`, 32, 142, 14.5, '#fda4af', 'left');
    // winch meter
    panel(ctx, 32, 154, 286, 15, 7, 'rgba(255,255,255,.18)', null);
    panel(ctx, 32, 154, Math.max(12, 286 * r.progress), 15, 7,
      r.aboard ? '#4ade80' : '#f472b6', null);
    text(ctx, r.aboard ? 'WINCH ✓' : `WINCH ${Math.round(r.progress * 100)}%`, 175, 161.5, 10.5, '#ffffff');
    // condition chips
    const chips = [['LOW 42–215 m', r.lowOk], ['SLOW <101 kt', r.slowOk], ['OVER BOAT', r.overOk]];
    chips.forEach(([label, ok], i) => {
      const cxp = 32 + i * 98;
      panel(ctx, cxp, 176, 92, 20, 10, r.aboard || ok ? 'rgba(20,83,45,.92)' : 'rgba(80,20,20,.9)', null);
      text(ctx, `${r.aboard || ok ? '✓' : '✗'} ${label}`, cxp + 46, 186, 9.5, '#ffffff');
    });
  } else if (f.contract) {
    const c = f.contract;
    const left = f.par - f.elapsed;
    panel(ctx, 16, 124, 318, 62, 14, 'rgba(46,26,4,.88)', 'rgba(251,191,36,.85)', 1.8);
    text(ctx, `${c.icon} ${c.cargo} · ${c.kindName}`, 32, 144, 14.5, '#fde68a', 'left');
    text(ctx, `Pays ¤${c.pay} on delivery${c.kind === 'fragile' ? ' · +¤45 if <5% damage' : c.kind === 'urgent' ? ' · +¤40 on time' : ''}`,
      32, 165, 12, '#fef3c7', 'left', 700);
    const dl = left >= 0 ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} to deadline`
      : `${Math.floor(-left / 60)}:${String(Math.floor(-left % 60)).padStart(2, '0')} LATE`;
    panel(ctx, 238, 132, 84, 24, 12, left >= 0 ? 'rgba(20,83,45,.9)' : 'rgba(127,29,29,.95)', null);
    text(ctx, dl, 280, 144, 11, '#ffffff');
  } else if (f.trial) {
    const gp = ghostPos(f);
    const gd = Math.hypot(gp.x - f.x, gp.y - f.y);
    const ahead = f.elapsed <= f.par && gd > 0;
    panel(ctx, 16, 124, 318, 62, 14, 'rgba(8,47,73,.88)', 'rgba(165,243,252,.8)', 1.8);
    text(ctx, `👻 Par ghost · ${(gp.progress * 100).toFixed(0)}% of route`, 32, 144, 14.5, '#cffafe', 'left');
    text(ctx, `Ghost ${gd > 1000 ? (gd / 1000).toFixed(1) + ' km' : Math.round(gd) + ' m'} away · par ${Math.floor(f.par / 60)}:${String(f.par % 60).padStart(2, '0')}${save.bestTrial ? ` · best ${Math.floor(save.bestTrial / 60)}:${String(save.bestTrial % 60).padStart(2, '0')}` : ''}`,
      32, 165, 12, '#e0f2fe', 'left', 700);
    void ahead;
  } else if (f.gates) {
    const split = f.gateSplit;
    panel(ctx, 16, 124, 318, 62, 14, 'rgba(60,32,4,.9)', 'rgba(250,204,21,.9)', 1.9);
    text(ctx, `🏁 Gate ${Math.min(f.ringIdx + 1, f.rings.length)}/${f.rings.length} · ${f.ringsHit} clean`, 32, 144, 14.5, '#fde68a', 'left');
    text(ctx, split === null ? 'Split timer armed — beat par pace at every pylon'
      : `Last split ${split <= 0 ? '−' : '+'}${Math.abs(split).toFixed(1)}s vs par${split <= 0 ? ' · ahead!' : ' · chase it!'}`,
      32, 165, 12, split !== null && split <= 0 ? '#4ade80' : '#fef3c7', 'left', 700);
    const pace = clamp(f.elapsed / Math.max(1, f.par), 0, 1);
    panel(ctx, 238, 132, 84, 24, 12, split !== null && split <= 0 ? 'rgba(20,83,45,.92)' : 'rgba(127,29,29,.9)', null);
    text(ctx, `${Math.round(pace * 100)}% of par`, 280, 144, 11, '#ffffff');
  } else if (f.drop) {
    const d = f.drop;
    const pred = f.objective === 'drop' && d.cratesLeft > 0 ? predictDrop(f) : null;
    panel(ctx, 16, 124, 318, 66, 14, 'rgba(16,52,28,.92)', 'rgba(74,222,128,.9)', 1.9);
    text(ctx, `📦 Crates ${'▣'.repeat(d.cratesLeft)}${'▢'.repeat(3 - d.cratesLeft)} · landed ${d.landed}/3`, 32, 143, 14.5, '#bbf7d0', 'left');
    text(ctx, d.best !== null ? `Best crate ${Math.round(d.best)} m · drop score ${fmt(d.score)}`
      : 'Line the sight ✕ onto the bullseye, then X', 32, 163, 12, '#dcfce7', 'left', 700);
    if (pred) {
      const good = pred.dist < 150;
      panel(ctx, 226, 132, 96, 26, 13, good ? 'rgba(20,83,45,.95)' : 'rgba(80,40,8,.92)', null);
      text(ctx, good ? `DROP! ${Math.round(pred.dist)} m` : `sight ${Math.round(pred.dist)} m`, 274, 145, 11.5, '#ffffff');
    }
  } else if (f.barge) {
    const deck = deckPos(f);
    const dist = Math.hypot(f.x - deck.x, f.y - deck.y);
    const spd = Math.hypot(deck.vx, deck.vy) * 1.944;
    const align = Math.round(Math.min(Math.abs(angDiff(f.hdg, deck.hdg)), Math.abs(angDiff(f.hdg, deck.hdg + 180))));
    panel(ctx, 16, 124, 318, 66, 14, 'rgba(8,47,73,.92)', 'rgba(56,189,248,.9)', 1.9);
    text(ctx, `⚓ MV Postbarge · ${dist > 1000 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist) + ' m'}`, 32, 143, 14.5, '#bae6fd', 'left');
    text(ctx, f.objective === 'land'
      ? `Deck ${spd.toFixed(0)} kt east · alignment ${align}° · wires at −70/−25/+20 m`
      : `Deck steaming ${spd.toFixed(0)} kt east · finish the rings, then trap`, 32, 163, 11.5, '#e0f2fe', 'left', 700);
    panel(ctx, 244, 132, 78, 26, 13, f.objective === 'land' ? 'rgba(20,83,45,.92)' : 'rgba(30,50,90,.9)', null);
    text(ctx, f.objective === 'land' ? 'DECK OPEN' : 'RINGS FIRST', 283, 145, 10.5, '#ffffff');
  } else if (f.airshow) {
    panel(ctx, 16, 124, 318, 62, 14, 'rgba(60,16,36,.88)', 'rgba(253,164,175,.85)', 1.8);
    text(ctx, '✈ Formation: Kestrel-5 + Brine-4', 32, 144, 14.5, '#fda4af', 'left');
    text(ctx, 'Smoke on — thread the rings as one', 32, 165, 12, '#ffe4e6', 'left', 700);
  }
  // emergency checklist card
  if (f.event && f.event.phase === 'warn') {
    const ev = f.event;
    const pulse = Math.sin(G.time * 8) > -0.2;
    panel(ctx, W / 2 - 250, 152, 500, 64, 16, pulse ? 'rgba(80,12,12,.94)' : 'rgba(50,8,8,.94)', '#f87171', 2.6);
    text(ctx, ev.title, W / 2, 174, 21, '#fecaca');
    text(ctx, ev.hint, W / 2, 198, 14.5, '#ffffff', 'center', 700);
    panel(ctx, W / 2 - 220, 208, 440, 6, 3, 'rgba(255,255,255,.25)', null);
    panel(ctx, W / 2 - 220, 208, Math.max(8, 440 * clamp(ev.t / 5, 0, 1)), 6, 3, '#facc15', null);
  }
  // co-pilot choice card (keys 1 / 2)
  if (f.choice && !(f.event && f.event.phase === 'warn')) {
    panel(ctx, W / 2 - 270, 152, 540, 78, 16, 'rgba(10,32,54,.95)', '#38bdf8', 2.4);
    text(ctx, f.choice.title, W / 2, 172, 16.5, '#bae6fd');
    text(ctx, f.choice.a, W / 2, 195, 13.5, '#fde68a', 'center', 700);
    text(ctx, f.choice.b, W / 2, 215, 13.5, '#bbf7d0', 'center', 700);
    panel(ctx, W / 2 - 240, 224, Math.max(10, 480 * clamp(f.choice.t / 14, 0, 1)), 4, 2, '#38bdf8', null);
  }
  // best-landing ghost delta on final approach
  if (f.objective === 'land' && f.mode !== 'barge' && save.bestLanding?.trace?.length > 3) {
    const ends = runwayEnds(dest);
    const distThr = Math.hypot(f.x - ends.a.x, f.y - ends.a.y);
    let ghostAlt = null, bestD = 1e9;
    for (const [d, a] of save.bestLanding.trace) {
      if (Math.abs(d - distThr) < bestD) { bestD = Math.abs(d - distThr); ghostAlt = a; }
    }
    const dAlt = Math.round((f.alt - dest.elev) - (ghostAlt ?? 0));
    panel(ctx, 104, 212, 252, 58, 13, 'rgba(8,47,73,.88)', 'rgba(165,243,252,.8)', 1.7);
    text(ctx, `👻 BEST LANDING ${fmt(save.bestLanding.score)}`, 118, 230, 12.5, '#cffafe', 'left');
    text(ctx, `ghost Δalt ${dAlt >= 0 ? '+' : ''}${dAlt} m · beat sink ${save.bestLanding.sink.toFixed(1)} m/s`,
      118, 252, 11.5, Math.abs(dAlt) < 25 ? '#4ade80' : '#fde68a', 'left', 700);
  }
  // radio ticker (bottom-left, above the instrument panel)
  const radioLive = G.radio.filter((r) => r.t < 9);
  if (radioLive.length) {
    const ry = H - 118 - 34 - radioLive.length * 26;
    panel(ctx, 16, ry, 470, 26 + radioLive.length * 26, 12, 'rgba(8,20,38,.82)', 'rgba(74,222,128,.55)', 1.5);
    text(ctx, '📻 RADIO', 32, ry + 16, 11, '#4ade80', 'left');
    radioLive.forEach((r, i) => {
      ctx.globalAlpha = clamp(1.4 - r.t / 9, 0.35, 1);
      text(ctx, r.msg, 32, ry + 40 + i * 26, 12.5, '#d1fae5', 'left', 700);
      ctx.globalAlpha = 1;
    });
  }
  // score / time / wind (under minimap handled right side)
  drawMinimap(W - 268, 12, 252, 186);
  panel(ctx, W - 268, 206, 252, 76, 12, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.6)', 1.6);
  const mm = Math.floor(f.elapsed / 60), ss = Math.floor(f.elapsed % 60);
  text(ctx, `SCORE ${fmt(f.score)}`, W - 252, 226, 17, '#fde68a', 'left');
  text(ctx, `${mm}:${String(ss).padStart(2, '0')}${f.mode !== 'free' ? ` / par ${Math.floor(f.par / 60)}:${String(f.par % 60).padStart(2, '0')}` : ''}`, W - 252, 248, 12.5, '#bfdbfe', 'left', 700);
  const wind = f.windNow || { dir: f.windDir, speed: f.windBase };
  text(ctx, `Wind ${hdgText(wind.dir)}° at ${wind.speed.toFixed(0)} m/s${f.combo > 1 ? ` · chain ×${f.combo}` : ''}`, W - 252, 268, 12.5, '#bfdbfe', 'left', 700);
  // tapes
  tape(18, 230, 76, 218, Math.max(0, f.alt), 50, 'ALTITUDE m', 'metres', '#38bdf8');
  tape(W - 94, 308, 76, 234, f.speed * 1.944, 10, 'SPEED kt', 'knots', '#4ade80');
  // target arrow + distance
  let tx, ty, talt, tlabel;
  if (f.objective === 'rescue' && f.rescue) {
    tx = f.rescue.x; ty = f.rescue.y; talt = 120; tlabel = `🛟 ${f.rescue.boat}`;
  } else if (f.objective === 'drop' && f.drop) {
    tx = f.drop.x; ty = f.drop.y; talt = f.drop.ground + 200; tlabel = '📦 Drop zone';
  } else if (f.objective === 'ring' && f.ringIdx < f.rings.length) {
    const r = f.rings[f.ringIdx]; tx = r.x; ty = r.y; talt = r.alt;
    tlabel = f.gates ? `Gate ${f.ringIdx + 1}` : `Ring ${f.ringIdx + 1}`;
  } else if (f.mode === 'barge' && f.barge) {
    const deck = deckPos(f);
    tx = deck.x; ty = deck.y; talt = deck.alt; tlabel = '⚓ Postbarge';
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
  if (f.objective === 'land' && f.mode !== 'barge' && tDist < 4200) {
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
  text(ctx, 'F flaps · C camera · E checklist', 1186, py + 82, 11, '#94a3b8');
  text(ctx, save.mouseSteer ? 'mouse steers too' : 'mouse steer off', 1186, py + 100, 10.5, '#64748b');
}

// ---------- scene ----------
function renderWorld(px, py, alt, hdg, pitch, roll, propAngle, planeScale = 1, damage = 0) {
  makeCam(px, py, alt, hdg, pitch);
  drawSky(hdg);
  drawTerrain(px, py);
  drawTownGlow();
  drawObjects(px, py);
  drawRescue();
  drawBarge();
  drawDrop();
  if (G.flight?.gates) drawGates(); else drawRings();
  drawTraffic(px, py);
  drawStormCells();
  drawClouds(px, py);
  if (G.sunDrop > 0.03 && G.weatherKey !== 'aurora') { // light slides on as the leg wears on
    ctx.fillStyle = `rgba(38,24,84,${G.sunDrop * 0.16})`;
    ctx.fillRect(0, 0, W, H);
  }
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
    if (G.flight?.airshow) { // wingmen tucked on both shoulders, bobbing in formation
      const bob = Math.sin(G.time * 1.7) * 7;
      drawAircraft(W / 2 - 308, H * 0.635 + 30 + bob, planeScale * 0.70, roll * 0.96, pitch, propAngle * 1.03,
        { liv: { body: '#c63b2e', wing: '#fbf6e9', trim: '#7a1f18', decal: 2 } });
      drawAircraft(W / 2 + 308, H * 0.635 + 30 - bob, planeScale * 0.70, roll * 0.96, pitch, propAngle * 0.97,
        { liv: { body: '#14707e', wing: '#fbf6e9', trim: '#0a3d47', decal: 1 } });
      panel(ctx, W / 2 - 308 - 62, H * 0.635 - 118, 124, 22, 11, 'rgba(8,20,38,.78)', '#f87171', 1.4);
      text(ctx, 'Kestrel-5 · smoke on', W / 2 - 308, H * 0.635 - 107, 11, '#ffffff');
      panel(ctx, W / 2 + 308 - 62, H * 0.635 - 118, 124, 22, 11, 'rgba(8,20,38,.78)', '#2dd4bf', 1.4);
      text(ctx, 'Brine-4 · smoke on', W / 2 + 308, H * 0.635 - 107, 11, '#ffffff');
    }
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
  const pills = [`★ ${totalStars()} / 18 stars`, `✉ ${save.deliveries} delivered`, `¤ ${fmt(save.coins)} postmarks`,
    `🏆 ${save.achievements.length} / ${ACHIEVEMENTS.length}`];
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
  // modes row: office (contracts/hangar/paint/logbook), airshow, trial, rescue
  button(52, 646, 140, 50, '📋 OFFICE', () => { G.screen = 'office'; },
    { bg: 'rgba(120,72,8,.95)', bgHover: '#b45309', stroke: '#fde68a', size: 15 });
  button(200, 646, 128, 50, '✈ AIRSHOW', () => startAirshow(),
    { bg: 'rgba(140,30,70,.92)', bgHover: '#be185d', stroke: '#fda4af', size: 15 });
  button(336, 646, 128, 50, '⏱ TRIAL', () => startTrial(),
    { bg: 'rgba(8,90,110,.92)', bgHover: '#0e7490', stroke: '#a5f3fc', size: 15 });
  button(472, 646, 132, 50, '🛟 RESCUE', () => startRescue(),
    { bg: 'rgba(140,20,50,.95)', bgHover: '#be123c', stroke: '#fda4af', size: 15 });
  // v4 modes row
  button(700, 584, 172, 50, '🏁 GATE RUN', () => startGates(),
    { bg: 'rgba(146,64,14,.95)', bgHover: '#b45309', stroke: '#fde68a', size: 15 });
  button(882, 584, 172, 50, '📦 CARGO DROP', () => startDrop(),
    { bg: 'rgba(20,90,50,.95)', bgHover: '#15803d', stroke: '#4ade80', size: 15 });
  button(1064, 584, 172, 50, '⚓ BARGE DECK', () => startBarge(),
    { bg: 'rgba(8,80,110,.95)', bgHover: '#0369a1', stroke: '#38bdf8', size: 15 });
  // controls strip
  panel(ctx, 700, 646, 536, 52, 14, 'rgba(8,20,38,.82)', 'rgba(147,197,253,.55)', 1.6);
  text(ctx, 'A/D or arrow keys roll · W/S pitch · Shift/Ctrl throttle · F flaps · C camera', 968, 664, 13, '#e2e8f0');
  text(ctx, save.mouseSteer ? 'Mouse steers too · wheel = throttle · M mute · P pause' : 'Mouse steer OFF (T toggles) · M mute · P pause',
    968, 686, 12, '#94a3b8', 'center', 700);
}
function drawMap(dt) {
  titleBackdrop(dt);
  panel(ctx, 36, 30, 720, 660, 22, 'rgba(8,20,38,.9)', 'rgba(250,204,21,.7)', 2.4);
  text(ctx, '🗺 SEASON CHART — THE STORMPOST ROUTE', 396, 62, 25, '#fde68a');
  text(ctx, `Six airstrips · ★ ${totalStars()} / 18 · ${save.deliveries} delivered · 🛟 ${save.rescues} rescues`, 396, 90, 13.5, '#bfdbfe', 'center', 700);
  // season progress bar
  panel(ctx, 176, 104, 440, 13, 6, 'rgba(255,255,255,.16)', null);
  panel(ctx, 176, 104, Math.max(14, 440 * totalStars() / 18), 13, 6, '#facc15', null);
  text(ctx, 'SEASON', 120, 110.5, 11, '#fde68a');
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
  // synoptic fronts drifting over the chart
  for (const front of weatherFronts()) {
    ctx.strokeStyle = front.cold ? 'rgba(56,189,248,.95)' : 'rgba(248,113,113,.95)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    front.pts.forEach(([wx, wy], i) => (i ? ctx.lineTo(mx(wx), my(wy)) : ctx.moveTo(mx(wx), my(wy))));
    ctx.stroke();
    front.pts.forEach(([wx, wy], i) => {
      if (i % 2 || i === front.pts.length - 1) return;
      const x = mx(wx), y = my(wy);
      ctx.fillStyle = front.cold ? '#38bdf8' : '#f87171';
      ctx.beginPath();
      if (front.cold) { ctx.moveTo(x, y - 9); ctx.lineTo(x - 8, y + 6); ctx.lineTo(x + 8, y + 6); }
      else ctx.arc(x, y, 8, Math.PI, 0);
      ctx.closePath(); ctx.fill();
    });
  }
  text(ctx, 'COLD FRONT', mx(-5200), my(weatherFronts()[0].pts[0][1]) - 16, 11, '#7dd3fc');
  // today's contract pins + distress pin + live traffic
  contractBoard.forEach((c) => {
    const s2 = STRIPS[c.to];
    ctx.beginPath(); ctx.arc(mx(s2.x) + 24, my(s2.y) - 24, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#b45309'; ctx.fill();
    ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 1.8; ctx.stroke();
    text(ctx, '¤', mx(s2.x) + 24, my(s2.y) - 23, 13, '#ffffff');
  });
  const site = rescueSite();
  ctx.beginPath(); ctx.arc(mx(site.x), my(site.y), 13 + Math.sin(G.time * 4) * 2.4, 0, Math.PI * 2);
  ctx.strokeStyle = '#fda4af'; ctx.lineWidth = 2.6; ctx.stroke();
  text(ctx, '🛟', mx(site.x), my(site.y), 16, '#ffffff');
  panel(ctx, mx(site.x) - 74, my(site.y) - 44, 148, 22, 11, 'rgba(80,12,24,.9)', '#fda4af', 1.4);
  text(ctx, `SOS ${site.boat}`, mx(site.x), my(site.y) - 33, 11.5, '#ffffff');
  for (const tp of G.traffic) {
    const pos = trafficPos(tp, G.time);
    ctx.beginPath(); ctx.arc(mx(pos.x), my(pos.y), 4.6, 0, Math.PI * 2);
    ctx.fillStyle = tp.hue; ctx.fill();
    ctx.strokeStyle = '#0b1526'; ctx.lineWidth = 1.3; ctx.stroke();
  }
  HARBORS.forEach((hb) => text(ctx, '⚓', mx(hb.x), my(hb.y), 14, '#bae6fd'));
  // legend
  panel(ctx, x0 + 12, y0 + h - 40, 470, 30, 10, 'rgba(8,20,38,.88)', 'rgba(147,197,253,.5)', 1.2);
  text(ctx, '— route   ¤ contract   🛟 distress   ⚓ harbour   ● traffic   ▲ cold front   ● warm front',
    x0 + 24, y0 + h - 25, 11, '#dbeafe', 'left', 700);
  // little plane on the route
  const t = (G.time * 0.014) % 1;
  const legF = t * LEGS.length, li = Math.floor(legF) % LEGS.length, lt = legF - Math.floor(legF);
  const la = STRIPS[LEGS[li].from], lb = STRIPS[LEGS[li].to];
  const pxx = mx(lerp(la.x, lb.x, lt)), pyy = my(lerp(la.y, lb.y, lt));
  ctx.save(); ctx.translate(pxx, pyy); ctx.rotate(Math.atan2(lb.x - la.x, -(lb.y - la.y)));
  text(ctx, '✈', 0, 0, 26, '#fde68a'); ctx.restore();
  text(ctx, 'N ↑', x0 + w - 34, y0 + 26, 15, '#fde68a');
  button(76, 618, 150, 50, 'Title', () => { G.screen = 'title'; },
    { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 16 });
  button(234, 618, 150, 50, 'Daily Run', () => startDaily(),
    { bg: 'rgba(8,90,110,.92)', bgHover: '#0e7490', stroke: '#a5f3fc', size: 16 });
  button(392, 618, 150, 50, 'Free Flight', () => startFree(),
    { bg: 'rgba(20,90,50,.92)', bgHover: '#15803d', stroke: '#bbf7d0', size: 16 });
  button(550, 618, 158, 50, '🛟 Rescue', () => startRescue(),
    { bg: 'rgba(140,20,50,.95)', bgHover: '#be123c', stroke: '#fda4af', size: 16 });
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
    const fcWind = WEATHERS[leg.weather].wind;
    panel(ctx, 1096, y + 52, 112, 22, 11, 'rgba(8,20,38,.85)', 'rgba(125,211,252,.6)', 1.2);
    text(ctx, `🌬 ${hdgText((hashStr(leg.weather + leg.from) % 360))}° ${fcWind} m/s`, 1152, y + 63, 11, '#bae6fd');
    if (!locked) G.buttons.push({ x: 800, y, w: 424, h: 86, label: leg.name, action: () => startLeg(i) });
  });
}
function drawOffice(dt) {
  titleBackdrop(dt);
  ctx.fillStyle = 'rgba(4,10,24,.38)'; ctx.fillRect(0, 0, W, H);
  // ---- contracts board (left) ----
  panel(ctx, 28, 24, 646, 672, 22, 'rgba(8,20,38,.94)', 'rgba(251,191,36,.8)', 2.4);
  text(ctx, '📋  CARGO CONTRACTS', 52, 56, 25, '#fde68a', 'left');
  text(ctx, `Balance ¤${fmt(save.coins)} postmarks · ${save.contractsDone} contracts flown · board refreshes daily`,
    52, 84, 13, '#bfdbfe', 'left', 700);
  contractBoard.forEach((c, i) => {
    const y = 102 + i * 104;
    const kindCol = c.kind === 'fragile' ? '#fda4af' : c.kind === 'urgent' ? '#fca5a5'
      : c.kind === 'heavy' ? '#fbbf24' : '#93c5fd';
    panel(ctx, 48, y, 606, 92, 16, 'rgba(16,42,72,.94)', kindCol, 2);
    text(ctx, c.icon, 84, y + 38, 34, '#ffffff');
    text(ctx, `${c.cargo}`, 118, y + 24, 17.5, '#ffffff', 'left');
    panel(ctx, 118, y + 40, 92, 22, 11, 'rgba(8,20,38,.9)', kindCol, 1.4);
    text(ctx, c.kindName, 164, y + 51, 11.5, kindCol);
    text(ctx, `${STRIPS[c.from].name} → ${STRIPS[c.to].name} · ${WEATHERS[c.weather].name} · ${c.rings} rings`,
      222, y + 51, 11.5, '#bfdbfe', 'left', 700);
    text(ctx, c.note, 118, y + 76, 12, '#94a3b8', 'left', 700);
    text(ctx, `¤${c.pay}`, 520, y + 28, 24, '#fde68a', 'right');
    text(ctx, `⏱ ${Math.floor(c.par / 60)}:${String(c.par % 60).padStart(2, '0')}`, 520, y + 76, 13, '#bfdbfe', 'right', 700);
    button(534, y + 20, 104, 52, 'FLY IT ▶', () => startContract(c), { size: 15 });
  });
  button(48, 630, 200, 50, '← Title', () => { G.screen = 'title'; },
    { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 16 });
  button(262, 630, 200, 50, 'Route map', () => { G.screen = 'map'; },
    { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 16 });
  text(ctx, 'Deliver to earn postmarks → spend them in the hangar →', 476, 655, 12.5, '#fde68a', 'left', 700);
  // ---- hangar (right top, compact) ----
  panel(ctx, 694, 24, 558, 252, 22, 'rgba(8,20,38,.94)', 'rgba(74,222,128,.75)', 2.4);
  text(ctx, '🔧  HANGAR UPGRADES', 718, 50, 22, '#bbf7d0', 'left');
  text(ctx, `¤${fmt(save.coins)} to spend`, 1228, 50, 13, '#fde68a', 'right', 700);
  UPGRADES.forEach((u, i) => {
    const y = 66 + i * 52;
    const lvl = upg(u.id);
    panel(ctx, 714, y, 518, 45, 12, 'rgba(14,36,28,.92)', lvl >= 3 ? '#facc15' : 'rgba(74,222,128,.5)', 1.6);
    text(ctx, u.icon, 740, y + 22, 22, '#ffffff');
    text(ctx, u.name, 768, y + 14, 14.5, '#ffffff', 'left');
    text(ctx, u.desc, 768, y + 33, 11, '#a7f3d0', 'left', 700);
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      panel(ctx, 1006 + sIdx * 28, y + 8, 22, 12, 4, sIdx < lvl ? '#4ade80' : 'rgba(100,116,139,.5)', null);
    }
    if (lvl >= 3) text(ctx, 'MAX ★', 1216, y + 30, 13, '#facc15', 'right');
    else {
      const cost = u.costs[lvl];
      button(1062, y + 24, 154, 20, `BUY ¤${cost}`, () => buyUpgrade(u.id),
        { size: 12, disabled: save.coins < cost, bg: 'rgba(20,90,50,.95)', bgHover: '#15803d', stroke: '#bbf7d0' });
    }
  });
  // ---- paint shop (right middle): live preview, colours, decals ----
  panel(ctx, 694, 288, 558, 216, 22, 'rgba(8,20,38,.94)', 'rgba(244,114,182,.8)', 2.4);
  text(ctx, '🎨  PAINT SHOP', 718, 314, 22, '#fbcfe8', 'left');
  text(ctx, `${livery().name} · ${DECALS[save.paint.decal].name}`, 1228, 314, 12.5, '#fde68a', 'right', 700);
  panel(ctx, 714, 330, 252, 124, 14, 'rgba(16,42,72,.9)', 'rgba(147,197,253,.5)', 1.4);
  drawAircraft(840, 388, 0.42, Math.sin(G.time * 0.8) * 0.10, 0, G.time * 30, {});
  text(ctx, 'VK-7 · live preview', 840, 444, 11, '#bfdbfe', 'center', 700);
  text(ctx, 'BODY', 986, 340, 11, '#94a3b8', 'left');
  PAINT_COLORS.forEach((c, i) => {
    const bx = 986 + (i % 4) * 62, by = 350 + Math.floor(i / 4) * 37;
    ctx.beginPath(); ctx.arc(bx + 16, by + 16, 15, 0, Math.PI * 2);
    ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = save.paint.body === c ? '#fde68a' : 'rgba(255,255,255,.55)';
    ctx.lineWidth = save.paint.body === c ? 3.6 : 1.6; ctx.stroke();
    G.buttons.push({ x: bx, y: by, w: 34, h: 34, label: 'paint body ' + c,
      action: () => setPaint('body', c) });
  });
  text(ctx, 'TRIM', 986, 432, 11, '#94a3b8', 'left');
  PAINT_COLORS.forEach((c, i) => {
    const bx = 986 + i * 31, by = 442;
    ctx.beginPath(); ctx.arc(bx + 11, by + 11, 10.5, 0, Math.PI * 2);
    ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = save.paint.trim === c ? '#fde68a' : 'rgba(255,255,255,.55)';
    ctx.lineWidth = save.paint.trim === c ? 3.2 : 1.4; ctx.stroke();
    G.buttons.push({ x: bx, y: by, w: 24, h: 24, label: 'paint trim ' + c,
      action: () => setPaint('trim', c) });
  });
  DECALS.forEach((d, i) => {
    const bx = 714 + i * 87;
    const owned = save.decalsOwned.includes(i);
    const sel = save.paint.decal === i;
    const short = ['Plain', 'Stars', 'Stripes', 'Checker', 'Bolt', 'Hearts'][i];
    button(bx, 468, 82, 32, owned ? `${d.icon} ${short}` : `${d.icon} ${short} ¤${d.cost}`,
      () => buyDecal(i),
      { size: 10.5, bg: sel ? '#9d174d' : 'rgba(60,20,50,.92)', bgHover: '#be185d',
        stroke: sel ? '#fbcfe8' : 'rgba(244,114,182,.6)' });
  });
  // ---- pilot logbook (right bottom) ----
  panel(ctx, 694, 516, 558, 180, 22, 'rgba(8,20,38,.94)', 'rgba(196,181,253,.75)', 2.4);
  text(ctx, '📖  PILOT LOGBOOK', 718, 540, 20, '#ddd6fe', 'left');
  const stats = [
    [`✉ ${save.deliveries} delivered`, `◎ ${save.ringsTotal} rings`, `★ ${totalStars()}/18 stars`],
    [`📋 ${save.contractsDone} contracts`, `🛟 ${save.rescues} rescues`, `🏆 ${save.achievements.length}/${ACHIEVEMENTS.length} trophies`],
  ];
  stats.forEach((row, ri) => row.forEach((s2, ci) => {
    text(ctx, s2, 718 + ci * 184, 566 + ri * 22, 12, '#e2e8f0', 'left', 700);
  }));
  ctx.fillStyle = 'rgba(196,181,253,.4)'; ctx.fillRect(718, 600, 510, 2);
  if (!save.log.length) {
    text(ctx, 'No flights logged yet — deliver a satchel and she writes herself in.', 973, 640, 13, '#94a3b8', 'center', 700);
  } else {
    save.log.slice(0, 3).forEach((e, i) => {
      const y = 620 + i * 24;
      text(ctx, `${e.date}  ${e.route}`, 718, y, 12, '#dbeafe', 'left', 700);
      text(ctx, `${e.what}`, 992, y, 11.5, '#94a3b8', 'left', 700);
      text(ctx, `${e.grade} · ${fmt(e.score)} · +¤${e.pay}`, 1228, y, 12, '#fde68a', 'right');
    });
  }
}
function drawHelp() {
  titleBackdrop(0);
  panel(ctx, 190, 44, 900, 632, 24, 'rgba(8,20,38,.94)', 'rgba(250,204,21,.75)', 2.4);
  text(ctx, '✈  HOW TO FLY THE STORMPOST', 640, 86, 30, '#fde68a');
  const lines = [
    ['The job', 'Take off, thread every gold ring in order (the arrow + minimap point the way), then land at the destination strip. Score comes from ring accuracy and chains, a gentle touchdown, time under par and fuel to spare.'],
    ['Controls', 'Arrow keys or A / D — roll (bank to turn)      W / S or Up / Down — pitch (Up climbs)\nShift / Ctrl (or R / V, mouse wheel, 0–9) — throttle      F — flaps (slow, floaty landings)\nB or Space — brakes on the ground      C — chase / cockpit camera      X / click — drop crate (Cargo Drop)\nP / Esc — pause      H — this help      M — mute'],
    ['Takeoff', 'Full throttle (Shift), let her roll past ~85 kt, then ease Up to rotate. Climb away and chase ring 1.'],
    ['Landing', 'Slow to ~95 kt, flaps down (F), line up with the approach lights. Keep the GLIDE diamond centred and the PAPI lights two-white-two-red. Flare just above the runway: a sink under 1.2 m/s is a "butter" landing. Too fast, too steep or sideways bends the airframe — or worse.'],
    ['Weather & wind', 'Dusk and aurora legs light the towns and runways; storms bring rain, gusts and turbulence. The wind readout and windsock tell you the crosswind — crab into it on final.'],
    ['Stall & fuel', 'Too slow with the nose high and she stalls: nose down, power on. Fuel burns with throttle; run dry and you glide — pick a field and pray.'],
    ['Progression', 'Deliver legs to unlock the next, earn up to 3 stars each (deliver · most rings · smooth landing) and unlock liveries at 3 / 7 / 12 / 16 stars. The Daily Run is seeded by date; Free Flight is an air-start sandbox with a graded landing.'],
    ['Contracts & hangar', 'The Contracts & Hangar office lists five cargo jobs a day (fragile / urgent / heavy pay more) paid in postmarks ¤. Spend them on engine, wing, tank and airframe upgrades; your pilot logbook lives there too.'],
    ['Traffic, storms & emergencies', 'Other mail planes work the isles — pass close for a near-miss bonus, and listen to the radio ticker. Purple storm cells on the minimap mean downdrafts and lightning: ride through for +300. When an emergency card flashes (sputter, birds, gust front, compass), press E within 5 seconds to run the checklist.'],
    ['Modes beyond the post', 'Airshow: two smoke-trailing wingmen. Time Trial: race the par ghost. 🏁 Gate Run: 10 low pylons at noon with a split timer vs par. 📦 Cargo Drop: 3 parachute crates onto a bullseye field — the ✕ sight predicts impact, X releases. ⚓ Barge Deck: trap on the moving MV Postbarge, wires and all.'],
    ['Winch rescue, paint & Mara', '🛟 RESCUE: fly slow (under 101 kt) and low (42–215 m) over the distressed boat until the winch meter fills, then ring-run home and land the survivor. The office paint shop repaints body/trim and sells wing decals. Co-pilot Mara may offer a shortcut-or-safe choice mid-flight — answer with keys 1 / 2. The season chart plots fronts, contracts, traffic and today\'s SOS.'],
  ];
  G.banners = [];
  // two columns so every system fits on one screen
  const cols = [lines.slice(0, 6), lines.slice(6)];
  cols.forEach((col, ci) => {
    let y = 118;
    const x = ci === 0 ? 232 : 656;
    for (const [head, body] of col) {
      text(ctx, head, x, y, 14, '#fbbf24', 'left');
      const n = wrap(ctx, body, x, y + 18, 392, 11.5, '#dbeafe', 15, 700, 'left');
      y += 22 + n * 15 + 10;
    }
  });
  button(490, 612, 300, 50, G.prevScreen === 'flight' ? '▶ Back to the flight' : '← Back',
    () => { G.screen = G.prevScreen === 'flight' ? 'flight' : G.prevScreen; }, { size: 17 });
}
function drawAchievements() {
  G.banners = [];
  titleBackdrop(0);
  panel(ctx, 140, 40, 1000, 640, 24, 'rgba(8,20,38,.94)', 'rgba(221,214,254,.7)', 2.4);
  text(ctx, `🏆  STORMPOST TROPHIES  ·  ${save.achievements.length} / ${ACHIEVEMENTS.length}`, 640, 82, 28, '#ddd6fe');
  ACHIEVEMENTS.forEach(([id, name, desc], i) => {
    const col = i % 4, row = Math.floor(i / 4);
    const x = 168 + col * 240, y = 104 + row * 55;
    const got = save.achievements.includes(id);
    panel(ctx, x, y, 228, 49, 13, got ? 'rgba(80,60,10,.9)' : 'rgba(30,41,59,.85)',
      got ? '#facc15' : 'rgba(100,116,139,.55)', 1.8);
    text(ctx, got ? '★' : '☆', x + 24, y + 24, 23, got ? '#facc15' : '#64748b');
    text(ctx, name, x + 48, y + 17, 13.5, got ? '#ffffff' : '#94a3b8', 'left');
    wrap(ctx, desc, x + 48, y + 34, 170, 10, got ? '#fde68a' : '#64748b', 12, 700, 'left');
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
  else if (f.mode === 'contract' && f.contract) startContract(f.contract);
  else if (f.mode === 'airshow') startAirshow(G.weatherKey === 'aurora' ? 'aurora' : 'dusk');
  else if (f.mode === 'trial') startTrial();
  else if (f.mode === 'rescue') startRescue();
  else if (f.mode === 'gates') startGates();
  else if (f.mode === 'drop') startDrop();
  else if (f.mode === 'barge') startBarge();
  else startFree();
}
function drawResults(dt) {
  const r = G.result, f = G.flight;
  if (f) renderWorld(f.x, f.y, Math.max(f.alt, STRIPS[f.to].elev + 160), f.hdg, 0, 0, G.time * 20, 1.02, f.damage);
  else titleBackdrop(dt);
  ctx.fillStyle = 'rgba(4,10,24,.45)'; ctx.fillRect(0, 0, W, H);
  panel(ctx, 300, 36, 680, 648, 26, 'rgba(8,20,38,.94)', r.delivered ? 'rgba(74,222,128,.85)' : 'rgba(248,113,113,.8)', 2.8);
  text(ctx, r.delivered && r.mode === 'rescue' ? '🛟  SURVIVOR DELIVERED!'
    : r.delivered && r.mode === 'barge' ? '⚓  DECK LANDING!'
    : r.delivered && r.mode === 'drop' ? '📦  CARGO DELIVERED!'
    : r.delivered && r.mode === 'gates' ? '🏁  GATE RUN COMPLETE!'
    : r.delivered ? '✉  SATCHEL DELIVERED!' : r.reason === 'Hard impact' || r.reason === 'Ditched in the sea' || r.reason === 'Airframe written off' ? 'CRASHED' : '✉  POST NOT DELIVERED',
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
    text(ctx, r.mode === 'daily' ? 'Daily Run' : r.mode === 'rescue' ? '🛟 Winch Rescue'
      : r.mode === 'gates' ? '🏁 Gate Run' : r.mode === 'drop' ? '📦 Cargo Drop'
      : r.mode === 'barge' ? '⚓ Barge Deck'
      : r.mode === 'contract' ? 'Cargo Contract' : r.mode === 'airshow' ? 'Airshow Formation'
      : r.mode === 'trial' ? 'Time Trial' : 'Free Flight', 640, 190, 24, '#a5f3fc');
  }
  text(ctx, fmt(r.total), 828, 190, 46, '#ffffff');
  text(ctx, 'TOTAL SCORE', 828, 228, 12, '#94a3b8');
  const mm = Math.floor(r.elapsed / 60), ss = Math.floor(r.elapsed % 60);
  const rows = [
    [r.mode === 'drop' ? `📦 Crates landed  ${r.drop?.landed ?? 0}/3 · best ${r.drop?.best != null ? Math.round(r.drop.best) + ' m' : '—'}`
      : r.mode === 'gates' ? `🏁 Gates threaded  ${r.ringsHit}/${r.ringsTotal}  (best chain ×${r.bestCombo})`
      : `◎ Rings threaded  ${r.ringsHit}/${r.ringsTotal}  (best chain ×${r.bestCombo})`,
      fmt(r.mode === 'drop' ? (r.drop?.score || 0) : r.ringScore)],
    [`Landing ${r.touchdown ? `· sink ${r.touchdown.sink.toFixed(1)} m/s · ${Math.round(r.touchdown.speed * 1.944)} kt${r.touchdown.onRunway ? '' : ' · off-runway'}` : ''}`, fmt(r.landingScore)],
    ['Time bonus', `+${fmt(r.timeBonus)}`],
    ['Fuel to spare', `+${fmt(r.fuelBonus)}`],
    [`Airframe damage ${Math.round(r.damage)}%`, `−${fmt(r.dmgPenalty)}`],
    [`Flight time ${mm}:${String(ss).padStart(2, '0')}`, ''],
    [r.contract ? `${r.contract.icon} ${r.contract.cargo} — ${r.earnNote || 'contract pay'}` : `¤ Earnings — ${r.earnNote || 'none'}`,
      r.earnings ? `+¤${fmt(r.earnings)}  (¤${fmt(save.coins)})` : '¤0'],
  ];
  rows.forEach(([label, val], i) => {
    const y = 282 + i * 27;
    if (i % 2 === 0) panel(ctx, 356, y - 14, 568, 29, 9, 'rgba(30,50,90,.55)', null);
    text(ctx, label, 376, y, 14, '#dbeafe', 'left', 700);
    if (val) text(ctx, val, 904, y, 15, '#fde68a', 'right');
  });
  // landing-grade breakdown bars + approach-profile replay vs best ghost
  const by0 = 282 + rows.length * 27 + 6;
  text(ctx, `LANDING BREAKDOWN${r.newBestLanding ? ' · ★ NEW BEST LANDING!' : ''}`, 376, by0, 12.5, '#fde68a', 'left');
  (r.landingParts || []).forEach(([label, val, frac], i) => {
    const y = by0 + 20 + i * 21;
    text(ctx, label, 376, y, 11.5, '#bfdbfe', 'left', 700);
    panel(ctx, 492, y - 6, 150, 12, 6, 'rgba(255,255,255,.16)', null);
    panel(ctx, 492, y - 6, Math.max(10, 150 * frac), 12, 6,
      frac > 0.75 ? '#4ade80' : frac > 0.45 ? '#facc15' : '#f87171', null);
    text(ctx, val, 652, y, 11.5, '#ffffff', 'left', 700);
  });
  // profile chart: altitude vs distance-to-threshold, you vs best ghost
  const cx0 = 716, cy0 = by0 + 6, cw2 = 208, ch2 = 82;
  panel(ctx, cx0, cy0, cw2, ch2, 10, 'rgba(8,20,38,.85)', 'rgba(147,197,253,.5)', 1.3);
  text(ctx, 'APPROACH PROFILE', cx0 + cw2 / 2, cy0 + 11, 10, '#bfdbfe');
  const plotTrace = (trace, color, width) => {
    if (!trace || trace.length < 2) return;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    trace.forEach(([d, a], i) => {
      const x = cx0 + 8 + (1 - clamp(d / 3400, 0, 1)) * (cw2 - 16);
      const y = cy0 + ch2 - 8 - clamp(a / 320, 0, 1) * (ch2 - 30);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
  };
  plotTrace(r.bestLanding?.trace, 'rgba(165,243,252,.75)', 2);
  plotTrace(r.trace, '#facc15', 2.6);
  if (r.trace?.length > 2) { // replay dot sweeping the profile
    const idx = Math.floor((G.time * 0.35 % 1) * (r.trace.length - 1));
    const [d, a] = r.trace[idx];
    ctx.beginPath();
    ctx.arc(cx0 + 8 + (1 - clamp(d / 3400, 0, 1)) * (cw2 - 16),
      cy0 + ch2 - 8 - clamp(a / 320, 0, 1) * (ch2 - 30), 4.4, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; ctx.fill();
  }
  text(ctx, '— you   — best ghost', cx0 + cw2 / 2, cy0 + ch2 - 9, 9.5, '#94a3b8', 'center', 700);
  const tip = r.delivered
    ? (r.landingScore < 900 ? 'Tip: flaps (F) and a slower final make for a softer, richer touchdown.'
      : r.ringsHit < r.ringsTotal ? 'Tip: the gold ring pulses — line up early and fly the arrow.'
      : 'A proper stormpost run. The isles thank you.')
    : 'Tip: slow down early, flaps down, keep the GLIDE diamond centred and flare at the threshold.';
  wrap(ctx, tip, 640, 578, 580, 12.5, '#94a3b8', 16, 700);
  const hasNext = r.mode === 'campaign' && r.delivered && r.legIndex + 1 < LEGS.length;
  if (hasNext) {
    button(356, 596, 272, 56, `▶ Next: ${LEGS[r.legIndex + 1].name.split(' ').slice(0, 2).join(' ')}…`,
      () => startLeg(r.legIndex + 1), { size: 17 });
    button(644, 596, 130, 56, '↻ Retry', () => restartFlight(),
      { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 17 });
    button(790, 596, 134, 56, 'Map', () => { G.screen = 'map'; },
      { bg: 'rgba(51,65,85,.92)', bgHover: '#475569', stroke: '#cbd5e1', size: 17 });
  } else {
    button(356, 596, 200, 56, '↻  Fly again', () => restartFlight(), { size: 17 });
    button(568, 596, 172, 56, '📋 Office', () => { G.screen = 'office'; },
      { bg: 'rgba(120,72,8,.95)', bgHover: '#b45309', stroke: '#fde68a', size: 17 });
    button(752, 596, 172, 56, 'Route map', () => { G.screen = 'map'; },
      { bg: 'rgba(30,50,90,.92)', bgHover: '#2563eb', stroke: '#bfdbfe', size: 17 });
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
  else if (G.screen === 'flight' && G.flight?.mode === 'drop') dropCrate();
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
    else if (G.screen === 'map' || G.screen === 'office') G.screen = 'title';
  }
  if (e.code === 'KeyH') {
    if (G.screen === 'flight' || G.screen === 'title') { G.prevScreen = G.screen; G.screen = 'help'; }
    else if (G.screen === 'help') G.screen = G.prevScreen;
  }
  if (G.screen === 'flight' && f) {
    if (e.code === 'KeyC') { f.camera = f.camera === 'chase' ? 'cockpit' : 'chase'; toast(f.camera === 'cockpit' ? 'Cockpit view' : 'Chase view', '#bfdbfe'); }
    if (e.code === 'KeyF') { f.flaps = !f.flaps; toast(f.flaps ? 'Flaps down' : 'Flaps up', '#bfdbfe'); audio.click(); }
    if (e.code === 'KeyE') handleEvent();
    if (e.code === 'KeyX') dropCrate();
    if (f.choice && (e.code === 'Digit1' || e.code === 'Digit2')) answerChoice(Number(e.code.slice(5)));
    else if (/^Digit[0-9]$/.test(e.code)) f.throttle = Number(e.code.slice(5)) / 9;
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
  const pinTraffic = (idx, f, ahead, side, altOff) => {
    const fx = Math.sin(f.hdg * DEG), fy = Math.cos(f.hdg * DEG);
    G.traffic[idx].fixed = { x: f.x + fx * ahead + fy * side, y: f.y + fy * ahead - fx * side,
      alt: f.alt + altOff, hdg: f.hdg };
  };
  if (name === 'cover') {
    // bright noon cover: banked into Gate 4 of the pylon slalom — striped
    // gates ahead and behind, coast + Brinewick beyond, split timer on HUD
    save.coins = 612; save.upgrades = { engine: 2, wing: 1, tank: 1, armor: 1 };
    save.paint = { body: '#c63b2e', trim: '#facc15', decal: 2 };
    save.decalsOwned = [0, 2]; save.gateBest = 9;
    startGates();
    const f = G.flight;
    for (let i = 0; i < 3; i++) f.rings[i].done = true;
    f.ringIdx = 3; f.ringsHit = 3; f.combo = 3; f.bestCombo = 3;
    const r = f.rings[3];
    f.x = r.x - Math.sin(r.hdg * DEG) * 640;
    f.y = r.y - Math.cos(r.hdg * DEG) * 640;
    f.alt = r.alt + 8; f.hdg = r.hdg; f.roll = 0.34; f.pitch = 0.02;
    f.speed = 79; f.throttle = 0.88; f.flaps = false;
    f.score = 3260; f.elapsed = 44; f.gateSplit = -2.4; f.gateLastAt = 41;
    f.windNow = { dir: 235, speed: 4 };
    G.sunDrop = 0; G.stormCells = [];
    pinTraffic(0, f, 1700, 600, 130);
    pinTraffic(1, f, 2800, -1150, 240);
    G.radio = [
      { msg: 'Race control: split is green, VK-7 — two seconds up!', t: 0.7 },
      { msg: 'Mara: gate 4, keep her low through the pylons.', t: 0.2 },
    ];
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
    f.contract = { id: 1, from: 0, to: 1, kind: 'urgent', kindName: 'URGENT', cargo: 'Vaccine crates',
      icon: '🧪', rings: 6, weather: 'dusk', pay: 210, par: 240, dist: 2900 };
    f.mode = 'contract'; f.par = 252;
    pinTraffic(2, f, 1500, 640, 90);
    G.sunDrop = 0.85; // dusk has deepened: lamps, town glow, searchlights
    save.paint = { body: '#5b3a9e', trim: '#facc15', decal: 1 };
    save.bestLanding = { score: 1740, sink: 0.9,
      trace: [[3200, 300, 120], [2600, 238, 112], [2000, 182, 104], [1500, 138, 98],
        [1000, 92, 92], [600, 56, 88], [300, 28, 85], [80, 8, 82]] };
    G.radio = [{ msg: 'Tower: VK-7, cleared to land Brinewick, PAPI two-and-two.', t: 0.6 }];
  } else if (name === 'aurora') {
    startAirshow('aurora');
    const f = G.flight;
    f.rings[0].done = true; f.rings[1].done = true;
    f.ringIdx = 2; f.ringsHit = 2; f.combo = 2; f.bestCombo = 2;
    const r = f.rings[2];
    f.x = r.x - Math.sin(r.hdg * DEG) * 760;
    f.y = r.y - Math.cos(r.hdg * DEG) * 760;
    f.alt = r.alt + 18; f.hdg = r.hdg; f.roll = 0.26; f.pitch = 0.03;
    f.speed = 74; f.throttle = 0.82; f.score = 3410; f.elapsed = 118;
    f.windNow = { dir: 310, speed: 4 };
    save.paint = { body: '#5b3a9e', trim: '#facc15', decal: 1 };
    pinTraffic(4, f, 1450, -620, 85);
    G.stormCells = [{ x: f.x + Math.sin(f.hdg * DEG) * 5600 + Math.cos(f.hdg * DEG) * 3400,
      y: f.y + Math.cos(f.hdg * DEG) * 5600 - Math.sin(f.hdg * DEG) * 3400, r: 900, drift: 2, flash: 1, inside: 0, announced: true }];
    G.radio = [{ msg: 'Aurora-7: formation looks grand from up here, VK-7.', t: 0.5 }];
    // pre-seed wingman smoke so trails read in a still frame
    for (let i = 0; i < 30; i++) {
      const cols = ['rgba(248,113,113,', 'rgba(45,212,191,'];
      [-308, 308].forEach((ox, ci) => {
        G.particles.push({ x: W / 2 + ox + (hash2(i, ci) - 0.5) * 30, y: H * 0.70 + i * 2.2,
          vx: 0, vy: 34, t: 0.25 + i * 0.022, life: 1.3, r: 4 + i * 0.22, color: cols[ci], kind: 'puff' });
      });
    }
  } else if (name === 'drop') {
    save.coins = 612; save.paint = { body: '#c63b2e', trim: '#facc15', decal: 2 };
    save.decalsOwned = [0, 2]; save.bestDrop = 84;
    startDrop('dawn');
    const f = G.flight, d = f.drop;
    // on the run-in, one crate already under canopy, sight near the bullseye
    const brg = 100 * DEG;
    f.x = d.x - Math.sin(brg) * 660 + Math.cos(brg) * 150;
    f.y = d.y - Math.cos(brg) * 660 - Math.sin(brg) * 150;
    f.hdg = 100; f.alt = d.ground + 252; f.roll = -0.14; f.pitch = 0.0;
    f.speed = 52; f.throttle = 0.58; f.flaps = true;
    f.score = 1840; f.elapsed = 72; f.windNow = { dir: 250, speed: 5 };
    d.cratesLeft = 1; d.landed = 1; d.best = 84; d.score = 1000;
    f.crates = [
      { x: d.x - Math.sin(brg) * 380 - Math.cos(brg) * 130,
        y: d.y - Math.cos(brg) * 380 + Math.sin(brg) * 130,
        alt: d.ground + 150, vx: 18, vy: 3, vs: -18, t: 4.2, landed: false, dist: null, pts: 0 },
      { x: d.x + 58, y: d.y - 61, alt: d.ground + 2, vx: 0, vy: 0, vs: 0, t: 19,
        landed: true, dist: 84, pts: 1000 },
    ];
    G.sunDrop = 0; G.stormCells = [];
    pinTraffic(2, f, 2100, 950, 180);
    G.radio = [
      { msg: 'Ground crew: first crate 84 metres out — grand!', t: 0.8 },
      { msg: 'Mara: sight ✕ is walking in — hold her steady…', t: 0.2 },
    ];
  } else if (name === 'barge') {
    save.coins = 612; save.paint = { body: '#c63b2e', trim: '#facc15', decal: 2 };
    save.decalsOwned = [0, 2]; save.deckLandings = 2;
    startBarge('dusk');
    const f = G.flight;
    f.rings.forEach((r) => { r.done = true; });
    f.ringIdx = f.rings.length; f.ringsHit = f.rings.length; f.bestCombo = 4;
    f.objective = 'land'; f.elapsed = 168; f.score = 3980;
    const deck = deckPos(f);
    const fx = Math.sin(deck.hdg * DEG), fy = Math.cos(deck.hdg * DEG);
    f.x = deck.x - fx * 640 + fy * 24;
    f.y = deck.y - fy * 640 - fx * 24;
    f.alt = deck.alt + 54; f.hdg = deck.hdg + 2; f.roll = 0.07; f.pitch = -0.04;
    f.speed = 46; f.throttle = 0.38; f.flaps = true; f.vspeed = -2.4;
    f.windNow = { dir: 270, speed: 6 };
    G.sunDrop = 0.3; G.stormCells = [];
    pinTraffic(4, f, 2400, -1050, 210);
    G.radio = [
      { msg: 'Deck officer: Postbarge deck is open, wind over deck steady.', t: 0.7 },
      { msg: 'Mara: wires, wires — aim for the gold wires.', t: 0.2 },
    ];
  } else if (name === 'office') {
    save.coins = 486; save.deliveries = 14; save.ringsTotal = 87; save.contractsDone = 6;
    save.earnedTotal = 1240; save.nearMisses = 3; save.eventsHandled = 4; save.bestTrial = 228;
    save.upgrades = { engine: 2, wing: 2, tank: 1, armor: 1 };
    save.stars = { 0: 3, 1: 3, 2: 2, 3: 2 }; save.unlocked = 5;
    save.achievements = ACHIEVEMENTS.slice(0, 20).map((a) => a[0]);
    save.deckLandings = 2; save.bestDrop = 84; save.gateBest = 9;
    save.paint = { body: '#c63b2e', trim: '#facc15', decal: 2 };
    save.decalsOwned = [0, 2, 4]; save.rescues = 3;
    save.log = [
      { date: '2026-12-20', route: 'Brinewick → Brinewick', what: '⚓ Barge deck trap', grade: 'S', score: 8340, pay: 365 },
      { date: '2026-12-20', route: 'Gullhaven → Brinewick', what: '🏁 Gate Run 9/10', grade: 'A', score: 7210, pay: 212 },
      { date: '2026-12-19', route: 'Tallowmere → Tallowmere', what: '📦 Cargo Drop · 84 m', grade: 'S', score: 6980, pay: 235 },
      { date: '2026-12-19', route: 'Tallowmere → Cinderford', what: '🧪 Vaccine crates', grade: 'S', score: 8610, pay: 265 },
      { date: '2026-12-18', route: 'Cinderford → Aurorafell', what: '✉ Aurora Mail', grade: 'A', score: 6980, pay: 92 },
      { date: '2026-12-18', route: 'Brinewick → Tallowmere', what: '🍯 Honey jars', grade: 'B', score: 5410, pay: 140 },
    ];
    contractBoard = makeContracts();
    G.screen = 'office';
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
    save.coins = 716;
    G.result = { delivered: true, reason: 'Delivered', total: 7412, grade: 'A', stars: 3,
      timeBonus: 132, fuelBonus: 96, dmgPenalty: 36, ringScore: 5120, landingScore: 1760,
      ringsHit: 6, ringsTotal: 6, bestCombo: 6, elapsed: 188, damage: 4,
      touchdown: f.touchdown, mode: 'campaign', legIndex: 0, from: f.from, to: f.to, newUnlock: true,
      earnings: 230, earnNote: 'fragile bonus',
      contract: { icon: '🎂', cargo: 'Wedding cake', kind: 'fragile' },
      landingParts: landingParts(f.touchdown), newBestLanding: true,
      trace: [[3200, 310, 122], [2600, 245, 114], [2000, 188, 106], [1500, 140, 99],
        [1000, 94, 93], [600, 54, 88], [300, 26, 84], [60, 6, 82]],
      bestLanding: { score: 1620, sink: 1.1,
        trace: [[3200, 285, 118], [2600, 228, 110], [2000, 175, 102], [1500, 132, 97],
          [1000, 90, 91], [600, 58, 87], [300, 30, 84], [60, 9, 82]] } };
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
  G.radio.forEach((r) => { if (!G.shotFreeze) r.t += dt; });
  G.radio = G.radio.filter((r) => r.t < 10);
  if (!G.shotFreeze) for (const cell of G.stormCells) { // cells drift slowly across the isles
    cell.x += Math.sin(cell.drift) * dt * 7;
    cell.y += Math.cos(cell.drift) * dt * 7;
  }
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
  else if (G.screen === 'office') drawOffice(dt);
  else if (G.screen === 'map') drawMap(dt);
  else if (G.screen === 'help') drawHelp();
  else if (G.screen === 'achievements') drawAchievements();
  else if (G.screen === 'pause') drawPause();
  else if (G.screen === 'results') drawResults(dt);
  drawToastsBanners(G.shotFreeze ? 0 : dt);
  requestAnimationFrame(frame);
}

initTraffic(4242);
G.stormCells = []; // title backdrop stays clear; flights seed their own cells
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
  startLeg, startDaily, startFree, startContract, startAirshow, startTrial, startRescue,
  startGates, startDrop, startBarge, dropCrate, predictDrop, deckPos, stageShot,
  buyUpgrade, buyDecal, setPaint, triggerEvent, handleEvent, triggerChoice, answerChoice, rescueSite,
  get contracts() { return contractBoard; },
  get traffic() { return G.traffic; },
  get stormCells() { return G.stormCells; },
  goto(s) { G.screen = s; },
  state() {
    const f = G.flight;
    return { screen: G.screen, mode: f?.mode, objective: f?.objective,
      x: f?.x, y: f?.y, alt: f?.alt, hdg: f?.hdg, speed: f?.speed, throttle: f?.throttle,
      airborne: f?.airborne, ringIdx: f?.ringIdx, ringsHit: f?.ringsHit, score: f?.score,
      fuel: f?.fuel, damage: f?.damage, landed: f?.landed, crashed: f?.crashed,
      coins: save.coins, event: f?.event?.kind || null, contract: f?.contract?.cargo || null,
      airshow: !!f?.airshow, trial: !!f?.trial, upgrades: { ...save.upgrades },
      rescue: f?.rescue ? { boat: f.rescue.boat, progress: f.rescue.progress, aboard: f.rescue.aboard } : null,
      choice: !!f?.choice, rescues: save.rescues, paint: { ...save.paint },
      gates: !!f?.gates, gateSplit: f?.gateSplit ?? null,
      drop: f?.drop ? { cratesLeft: f.drop.cratesLeft, landed: f.drop.landed, best: f.drop.best, score: f.drop.score } : null,
      crates: f?.crates?.length ?? 0,
      barge: f?.barge ? deckPos(f) : null, deckLandings: save.deckLandings,
      result: G.result ? { delivered: G.result.delivered, total: G.result.total, grade: G.result.grade } : null };
  },
};
