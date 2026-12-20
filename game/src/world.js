// Vesper Kestrel — the Vesper Isles: terrain, airstrips, towns, routes, liveries.
import { clamp, lerp, smoothNoise, mulberry32, hash2, DEG } from './util.js';

export const WORLD = { minX: -6500, maxX: 6500, minY: -4800, maxY: 4800 };

// Six airstrips. heading = runway direction (deg, 0=N). elev is filled by terrain.
export const STRIPS = [
  { id: 'gullhaven', name: 'Gullhaven', x: -4300, y: -2900, hdg: 85, len: 980, town: 'Gullhaven Harbour', hue: '#f59e0b' },
  { id: 'brinewick', name: 'Brinewick', x: -1900, y: -1250, hdg: 45, len: 900, town: 'Brinewick', hue: '#38bdf8' },
  { id: 'tallowmere', name: 'Tallowmere', x: 500, y: -2300, hdg: 100, len: 920, town: 'Tallowmere', hue: '#a3e635' },
  { id: 'cinderford', name: 'Cinderford', x: 2900, y: -500, hdg: 20, len: 900, town: 'Cinderford', hue: '#fb7185' },
  { id: 'aurorafell', name: 'Aurorafell', x: 1500, y: 2100, hdg: 130, len: 860, town: 'Aurorafell', hue: '#c084fc' },
  { id: 'stormwatch', name: 'Stormwatch', x: -2600, y: 2400, hdg: 65, len: 880, town: 'Stormwatch', hue: '#facc15' },
];
export const TOWNS = STRIPS.map((s, i) => ({
  name: s.town, x: s.x + [420, -380, 460, -420, 400, -450][i], y: s.y + [300, 420, -260, 380, -340, -300][i],
  r: 620 - i * 25,
}));
export const LIGHTHOUSE = { x: -5400, y: -1900 };
export const WINDMILLS = [
  { x: -3100, y: -700 }, { x: 1200, y: -900 }, { x: 3400, y: 1300 }, { x: -900, y: 1500 },
];

// Island blobs (cx, cy, radius, height) + a north-east mountain massif.
const BLOBS = [
  [-4300, -2600, 2100, 95], [-1900, -1000, 1900, 80], [600, -2100, 2000, 85],
  [3000, -300, 1850, 95], [1600, 2200, 1900, 120], [-2700, 2500, 1950, 110],
  [-800, 300, 1500, 55], [4200, 2400, 1700, 300], [3600, 3300, 1500, 420],
  [5000, 1200, 1300, 240], [-5200, 600, 1100, 70], [200, 3600, 1400, 150],
  [-1200, -3600, 1300, 60], [2600, -3000, 1200, 55],
];
// River polyline (the Silverthread) carved through the middle islands.
const RIVER = [[-3600, 3400], [-2400, 2200], [-1500, 900], [-700, -200], [100, -1200], [700, -2600], [500, -3900], [900, -4800]];

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  const ex = ax + dx * t - px, ey = ay + dy * t - py;
  return Math.hypot(ex, ey);
}
export function riverDist(x, y) {
  let d = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++)
    d = Math.min(d, distToSeg(x, y, RIVER[i][0], RIVER[i][1], RIVER[i + 1][0], RIVER[i + 1][1]));
  return d;
}

const heightCache = new Map();
export function terrainHeight(x, y) {
  const key = `${Math.round(x / 25)},${Math.round(y / 25)}`;
  const hit = heightCache.get(key);
  if (hit !== undefined) return hit;
  let h = -26;
  for (const [cx, cy, r, amp] of BLOBS) {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d < 1.6) h += amp * Math.exp(-d * d * 2.1);
  }
  for (const [cx, cy, r, amp] of [[-3100,-1900,850,70],[-600,-1700,800,65],[1900,-1400,820,70],
      [2400,900,850,80],[-600,1700,900,75],[-3800,300,800,60],[900,300,700,45]]) {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d < 1.5) h -= amp * Math.exp(-d * d * 2.4);
  }
  const n = smoothNoise(x / 900 + 7, y / 900 + 3) * 0.65 + smoothNoise(x / 260 + 21, y / 260 + 9) * 0.35;
  if (h > -10) h += (n - 0.5) * Math.min(90, Math.max(6, h * 0.55));
  // carve the river
  const rd = riverDist(x, y);
  if (rd < 320 && h > -4) h = lerp(-3, h, clamp((rd - 70) / 250, 0, 1));
  // flatten airstrip plateaus and town pads
  for (const s of STRIPS) {
    const d = Math.hypot(x - s.x, y - s.y);
    if (d < 950) {
      const target = s.plateau ?? 26;
      const t = clamp((d - 520) / 430, 0, 1);
      h = lerp(target, h, t * t * (3 - 2 * t));
    }
  }
  if (heightCache.size > 60000) heightCache.clear();
  heightCache.set(key, h);
  return h;
}
// plateau heights chosen so strips sit on gentle land
STRIPS.forEach((s, i) => { s.plateau = [24, 30, 22, 34, 48, 42][i]; s.elev = s.plateau; });

const FIELD_COLORS = ['#5da244', '#7cb342', '#93c24e', '#c9b458', '#6d9c3f', '#4e9440', '#a8b84b', '#5e8f46'];
export function terrainColor(x, y, h) {
  if (h > 0 && h < 60 && riverDist(x, y) < 85) return '#2b9fd8'; // the Silverthread
  if (h < -14) return '#1668a8';
  if (h < -4) return '#1d84c4';
  if (h < 1.5) return '#2fa8d8';
  if (h < 5) return '#ecd9a0'; // beach
  if (h > 330) return '#f4f7fb'; // snow
  if (h > 250) return '#cfd8e3';
  if (h > 175) return '#8d8fa3'; // rock
  if (h > 120) return '#6f7f6a';
  // fields near towns / low flat land: patchwork by cell
  const cell = 255;
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
  const nearTown = TOWNS.some((t) => Math.hypot(x - t.x, y - t.y) < 1500);
  const forest = smoothNoise(x / 620 + 40, y / 620 + 17);
  if (h < 70 && forest > 0.62 && !nearTown) return '#2e6b34';
  if (h < 62 && (nearTown || hash2(cx, cy) > 0.42)) {
    return FIELD_COLORS[Math.floor(hash2(cx * 3 + 1, cy * 5 + 2) * FIELD_COLORS.length) % FIELD_COLORS.length];
  }
  if (forest > 0.55) return '#3c7a3a';
  return h < 45 ? '#57a047' : '#4c8a4d';
}

export function runwayEnds(s) {
  const f = { x: Math.sin(s.hdg * DEG), y: Math.cos(s.hdg * DEG) };
  return {
    f, r: { x: f.y, y: -f.x },
    a: { x: s.x - f.x * s.len / 2, y: s.y - f.y * s.len / 2 },
    b: { x: s.x + f.x * s.len / 2, y: s.y + f.y * s.len / 2 },
  };
}

// Campaign legs: from -> to, weather, rings, par time (s), blurb.
export const WEATHERS = {
  noon: { name: 'Clear Noon', skyTop: '#2f7fd6', skyMid: '#7ec8f2', horizon: '#dff3fb', fog: '#cfeaf7', sun: '#fff7d6', wind: 3, gust: 2, rain: 0, dark: 0 },
  dusk: { name: 'Golden Dusk', skyTop: '#3b3f7d', skyMid: '#c65d8f', horizon: '#ffb36b', fog: '#c08b7a', sun: '#ffd28a', wind: 5, gust: 3.5, rain: 0, dark: 0.25 },
  storm: { name: 'Rain Storm', skyTop: '#2c3547', skyMid: '#4a5a70', horizon: '#8fa3b5', fog: '#7d93a8', sun: '#cfd8e3', wind: 11, gust: 9, rain: 1, dark: 0.45 },
  aurora: { name: 'Aurora Night', skyTop: '#060b2e', skyMid: '#12275e', horizon: '#2a5d7d', fog: '#1d3d5c', sun: '#f4f7ff', wind: 4, gust: 3, rain: 0, dark: 0.72 },
  dawn: { name: 'Pale Dawn', skyTop: '#5d7fc4', skyMid: '#a8c6e8', horizon: '#ffd9b0', fog: '#d8e4ee', sun: '#ffe9c4', wind: 4, gust: 2.5, rain: 0, dark: 0.08 },
};
export const LEGS = [
  { from: 0, to: 1, weather: 'dusk', rings: 6, par: 210, name: 'First Post at Dusk', blurb: 'Gullhaven harbour lights behind you, Brinewick ahead. Thread the gold rings, then land into the evening.' },
  { from: 1, to: 2, weather: 'noon', rings: 7, par: 240, name: 'The Silverthread Run', blurb: 'Follow the river over patchwork fields to Tallowmere. Watch the crosswind off the water.' },
  { from: 2, to: 3, weather: 'storm', rings: 7, par: 260, name: 'Cinderford in the Rain', blurb: 'A squall line sits over Cinderford. Gusts, rain and a wet runway — earn your stormpost wings.' },
  { from: 3, to: 4, weather: 'aurora', rings: 8, par: 280, name: 'Aurora Mail', blurb: 'Night post under the aurora to Aurorafell. Town windows and runway lights are your friends.' },
  { from: 4, to: 5, weather: 'dawn', rings: 8, par: 300, name: 'Dawn over the Fell', blurb: 'Climb out of Aurorafell at first light and run west to Stormwatch before the fog burns off.' },
  { from: 5, to: 0, weather: 'storm', rings: 9, par: 330, name: 'The Stormpost Circuit', blurb: 'The full circuit home to Gullhaven in a proper gale. The last satchel of the season.' },
];
export const DIFFICULTIES = [
  { id: 'cadet', name: 'Cadet', ringR: 95, windMul: 0.55, fuelMul: 1.35, scoreMul: 0.8, dmgMul: 0.5, desc: 'Wide rings, gentle wind, extra fuel' },
  { id: 'pilot', name: 'Pilot', ringR: 75, windMul: 1, fuelMul: 1, scoreMul: 1, dmgMul: 1, desc: 'The honest stormpost run' },
  { id: 'ace', name: 'Storm Ace', ringR: 58, windMul: 1.55, fuelMul: 0.8, scoreMul: 1.5, dmgMul: 1.6, desc: 'Tight rings, real gusts, ×1.5 score' },
];
export const LIVERIES = [
  { name: 'Kestrel Red', body: '#c63b2e', wing: '#e8dcc0', trim: '#7a1f18', stars: 0 },
  { name: 'Harbour Teal', body: '#14707e', wing: '#f2e8cf', trim: '#0a3d47', stars: 3 },
  { name: 'Aurora Violet', body: '#5b3a9e', wing: '#d9ccf5', trim: '#2e1a5e', stars: 7 },
  { name: 'Storm Gold', body: '#d9930d', wing: '#2e3440', trim: '#7a5205', stars: 12 },
  { name: 'Midnight Post', body: '#232c4a', wing: '#c8d4f0', trim: '#facc15', stars: 16 },
];
export const ACHIEVEMENTS = [
  ['first-post', 'First Post', 'Deliver your first satchel'],
  ['ring-runner', 'Ring Runner', 'Thread 10 rings in total'],
  ['ring-ace', 'Ring Ace', 'Thread 50 rings in total'],
  ['bullseye', 'Bullseye', 'Pass within 12 m of a ring centre'],
  ['combo-5', 'Chain of Five', 'Thread 5 rings without a miss'],
  ['butter', 'Butter Landing', 'Land with a sink rate under 1.2 m/s'],
  ['greased', 'Greased It', 'Score 1,800+ on one landing'],
  ['night-owl', 'Night Owl', 'Deliver the Aurora Mail'],
  ['storm-rider', 'Storm Rider', 'Deliver a leg in a rain storm'],
  ['circuit', 'Full Circuit', 'Finish all six campaign legs'],
  ['three-stars', 'Three-Star Post', 'Earn 3 stars on any leg'],
  ['star-collector', 'Star Collector', 'Collect 12 campaign stars'],
  ['daily', 'Daily Post', 'Deliver the Daily Run'],
  ['freebird', 'Freebird', 'Land safely in Free Flight'],
  ['high-flyer', 'High Flyer', 'Climb above 1,200 m'],
  ['speedster', 'Speedster', 'Exceed 95 m/s airspeed'],
  ['glider', 'Dead-Stick', 'Land with the engine starved of fuel'],
  ['ace-pilot', 'Storm Ace', 'Deliver a leg on Storm Ace difficulty'],
  ['storm-surfer', 'Storm Surfer', 'Ride through a storm cell and come out the other side'],
  ['near-miss', 'Close Company', 'Pass within 170 m of another aircraft'],
  ['contractor', 'Contract Pilot', 'Complete 5 cargo contracts'],
  ['tycoon', 'Postmark Tycoon', 'Earn 1,000 postmarks in total'],
  ['upgraded', 'Hangar Rat', 'Buy your first aircraft upgrade'],
  ['full-hangar', 'Full Hangar', 'Max out every upgrade track'],
  ['troubleshooter', 'Troubleshooter', 'Handle 3 in-flight emergencies with the checklist (E)'],
  ['formation', 'Formation Leader', 'Deliver an Airshow flight with your wingmen'],
  ['ghost-beater', 'Ghost Beater', 'Beat the par ghost in a Time Trial'],
  ['fragile', 'Handle With Care', 'Deliver fragile cargo with under 5% airframe damage'],
  ['rescue', 'Winch Rescue', 'Winch a survivor off a distressed boat and land them safely'],
  ['rescue-ace', 'Harbour Guardian', 'Complete 3 winch rescues'],
  ['paint-shop', 'Fresh Paint', 'Repaint the Kestrel in the paint shop'],
  ['best-landing', 'Ghost of Landings Past', 'Beat your own best-landing ghost score'],
  ['gate-ace', 'Gate Ace', 'Thread 8 or more pylons in one Gate Run'],
  ['bullseye-drop', 'Bullseye Drop', 'Land a supply crate within 60 m of the drop target'],
  ['deck-landing', 'Deck Landing', 'Put her down on the moving post-barge deck'],
];

// Cargo contracts: generated on the office board, paid in postmarks (¤).
export const CARGO = [
  ['Vaccine crates', '🧪'], ['Brass instruments', '🎺'], ['Storm lanterns', '🏮'],
  ['Wedding cake', '🎂'], ['Radio valves', '📻'], ['Fresh oysters', '🦪'],
  ['Clockwork parts', '⚙️'], ['Aurora film reels', '🎞️'], ['Honey jars', '🍯'],
  ['Chart folios', '🗺️'], ['Violin strings', '🎻'], ['Lighthouse oil', '🛢️'],
];
export const CONTRACT_KINDS = [
  { id: 'standard', name: 'Standard', payMul: 1, note: 'No fuss, just fly it there' },
  { id: 'fragile', name: 'FRAGILE', payMul: 1.55, note: 'Bonus if you land with <5% damage' },
  { id: 'urgent', name: 'URGENT', payMul: 1.45, note: 'Beat the deadline for a time bonus' },
  { id: 'heavy', name: 'HEAVY', payMul: 1.35, note: 'Sluggish climb, thirstier engine' },
];
// Hangar upgrades: 3 levels each, bought with postmarks, applied to the flight model.
export const UPGRADES = [
  { id: 'engine', name: 'Supercharged Engine', icon: '🔥', costs: [90, 180, 320],
    desc: '+12% thrust & top speed per level' },
  { id: 'wing', name: 'Long-Span Wing', icon: '🪽', costs: [80, 160, 300],
    desc: 'Stall 3 m/s slower, floatier lift per level' },
  { id: 'tank', name: 'Auxiliary Tank', icon: '⛽', costs: [70, 150, 280],
    desc: '+18% fuel capacity per level' },
  { id: 'armor', name: 'Reinforced Airframe', icon: '🛡️', costs: [80, 170, 310],
    desc: '−20% touchdown & strike damage per level' },
];
// Living-world furniture: harbours with cranes, bridges, a rail loop, a ship lane.
export const HARBORS = [
  { x: -4780, y: -3350, rot: 0.7, name: 'Gullhaven Docks' },
  { x: -2380, y: -1750, rot: -0.5, name: 'Brinewick Quay' },
  { x: 3420, y: -1150, rot: 1.9, name: 'Cinderford Port' },
  { x: -3150, y: 1850, rot: 2.6, name: 'Stormwatch Pier' },
];
export const BRIDGES = [
  { ax: -3450, ay: -2180, bx: -2520, by: -1620, deck: 52, name: 'Gullhaven Causeway' },
  { ax: -1180, ay: 320, bx: -260, by: 320, deck: 48, name: 'Silverthread Bridge' },
];
export const RAIL_LOOP = [
  [-3900, -2450], [-2900, -1650], [-2100, -800], [-900, -1500], [250, -1950],
  [1500, -1400], [2550, -850], [2350, 250], [1500, 1650], [100, 1500],
  [-1300, 1950], [-2350, 2050], [-3200, 900], [-3950, -600],
];
export const SHIP_LANE = { ax: -5600, ay: -4300, bx: 4600, by: -3900 };
export const TRAFFIC_CALLSIGNS = ['VK-3 “Gull”', 'Post-9', 'Harbour Air 2', 'Kestrel-5', 'Aurora-7', 'Brine-4'];

// Paint shop: free body/trim colours, decals bought once with postmarks.
export const PAINT_COLORS = ['#c63b2e', '#14707e', '#5b3a9e', '#d9930d', '#232c4a', '#1d7a3a', '#c2185b', '#e8dcc0'];
export const DECALS = [
  { id: 'none', name: 'Plain', icon: '—', cost: 0 },
  { id: 'stars', name: 'Starfield', icon: '★', cost: 60 },
  { id: 'stripes', name: 'Racing stripes', icon: '≡', cost: 60 },
  { id: 'checker', name: 'Checkerboard', icon: '▦', cost: 90 },
  { id: 'bolt', name: 'Lightning', icon: '⚡', cost: 90 },
  { id: 'hearts', name: 'Post hearts', icon: '♥', cost: 120 },
];
// Distress calls for the winch-rescue mode: a boat in trouble off a harbour,
// survivor to be landed at that harbour's strip.
export const RESCUE_CALLS = [
  { boat: 'FV Petrel', harbor: 0, strip: 0, who: 'skipper Mara Venn' },
  { boat: 'SY Gullwing', harbor: 1, strip: 1, who: 'a honeymoon couple' },
  { boat: 'MV Cinder', harbor: 2, strip: 3, who: 'engineer Tom Ash' },
  { boat: 'FV Storm Lass', harbor: 3, strip: 5, who: 'lighthouse keeper Ivo' },
];

// Deterministic scatter: houses per town, trees on forested land, boats, balloons.
export function buildScatter() {
  const houses = [], trees = [], boats = [], towers = [];
  TOWNS.forEach((t, ti) => {
    const rng = mulberry32(1000 + ti * 77);
    for (let i = 0; i < 64; i++) {
      const a = rng() * Math.PI * 2, d = Math.pow(rng(), 0.6) * t.r;
      const x = t.x + Math.cos(a) * d, y = t.y + Math.sin(a) * d * 0.8;
      const h = terrainHeight(x, y);
      if (h < 4 || h > 110) continue;
      houses.push({ x, y, h, w: 26 + rng() * 30, ht: 16 + rng() * 30, rot: rng() * Math.PI,
        wall: ['#f2e3c6', '#e8cfa8', '#d9e2ec', '#f5d7c4', '#e6d3b3'][Math.floor(rng() * 5)],
        roof: ['#a63d2e', '#7a4a2b', '#546e7a', '#8e3b46', '#5d6d3a'][Math.floor(rng() * 5)],
        lit: rng() });
    }
  });
  const rng = mulberry32(4242);
  for (let i = 0; i < 2600 && trees.length < 900; i++) {
    const x = WORLD.minX + rng() * (WORLD.maxX - WORLD.minX);
    const y = WORLD.minY + rng() * (WORLD.maxY - WORLD.minY);
    const h = terrainHeight(x, y);
    if (h < 6 || h > 150) continue;
    if (smoothNoise(x / 620 + 40, y / 620 + 17) < 0.52) continue;
    if (STRIPS.some((s) => Math.hypot(x - s.x, y - s.y) < 700)) continue;
    trees.push({ x, y, h, s: 0.8 + rng() * 0.9, pine: rng() > 0.35 });
  }
  for (let i = 0; i < 26; i++) {
    const x = -5800 + rng() * 11600, y = -4400 + rng() * 8800;
    if (terrainHeight(x, y) > -6) continue;
    boats.push({ x, y, rot: rng() * Math.PI * 2, hue: ['#c63b2e', '#14707e', '#e8dcc0', '#d9930d'][i % 4] });
  }
  // downtown towers with lit-window grids (city lights after dark)
  TOWNS.forEach((t, ti) => {
    const trng = mulberry32(7000 + ti * 131);
    for (let i = 0; i < 11; i++) {
      const a = trng() * Math.PI * 2, d = Math.pow(trng(), 0.7) * t.r * 0.45;
      const x = t.x + Math.cos(a) * d, y = t.y + Math.sin(a) * d * 0.8;
      const h = terrainHeight(x, y);
      if (h < 4 || h > 110) continue;
      towers.push({ x, y, h, w: 34 + trng() * 26, ht: 62 + trng() * 95, rot: trng() * Math.PI,
        wall: ['#cbd5e1', '#e8dcc0', '#b8c4d4', '#d9c7a7'][Math.floor(trng() * 4)], seed: trng() * 100 });
    }
  });
  return { houses, trees, boats, towers };
}

// Ring route between two strips: a gentle S-curve with altitude steps.
export function makeRings(from, to, count, seed) {
  const rng = mulberry32(seed);
  const rings = [];
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const px = -dy / len, py = dx / len;
  for (let i = 0; i < count; i++) {
    const t = (i + 1) / (count + 1);
    const sway = Math.sin(t * Math.PI * (1.6 + rng() * 0.8) + rng()) * len * 0.10 * (i % 2 ? 1 : -1) * 0.6
      + (rng() - 0.5) * 500;
    const x = from.x + dx * t + px * sway;
    const y = from.y + dy * t + py * sway;
    const ground = Math.max(0, terrainHeight(x, y));
    const alt = ground + 230 + Math.sin(t * Math.PI) * 260 + (rng() - 0.5) * 140;
    rings.push({ x, y, alt: Math.max(190, alt), done: false, missed: false });
  }
  // orient each ring along the route direction through it
  const pts = [{ x: from.x, y: from.y }, ...rings, { x: to.x, y: to.y }];
  rings.forEach((r, i) => {
    const a = pts[i], b = pts[i + 2];
    r.hdg = Math.atan2(b.x - a.x, b.y - a.y) / DEG;
  });
  return rings;
}
