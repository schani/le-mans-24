// The weather of a race: one function of time that the simulation (bridge.js) and the picture (scene.js) both ask, so that the road is wet where and when it looks wet. The same kind, seed and time always give the same weather: a replay sees it again, and nothing has to be sent.
// t: seconds since the race began, from the game's own clock.
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const dice = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// rain: how much falls (1: a downpour); film, pools, line: how wet it is at the start; cloud: how much of the sky is covered
export const KINDS = { dry: { text: 'Dry', rain: 0, film: 0, pools: 0, line: 0, cloud: 0 }, damp: { text: 'After the rain', rain: 0, film: 0.7, pools: 0.85, line: 0.15, cloud: 0.45 }, showers: { text: 'Showers', rain: 0, film: 0, pools: 0, line: 0, cloud: 0.5 }, rain: { text: 'Rain', rain: 0.5, film: 0.62, pools: 0.6, line: 0.2, cloud: 0.92 }, storm: { text: 'Thunderstorm', rain: 0.92, film: 0.92, pools: 1, line: 0, cloud: 1 } };
export class Weather {
  constructor(kind = 'dry', seed = 1) { const k = this.k = KINDS[kind] ?? KINDS.dry, r = dice(seed * 7919 + 13); this.kind = KINDS[kind] ? kind : 'dry'; this.dry = this.kind === 'dry'; this.seed = seed; this.turn = r() * 6.283; this.sway = [r() * 100, r() * 100, r() * 100]; this.steps = [[k.film, k.pools, k.line]]; // one entry per second
    this.showers = []; if (kind === 'showers') for (let t = 30 + r() * 50; t < 86400;) { const long = 90 + r() * 120; this.showers.push([t, t + long, 0.45 + r() * 0.5]); t += long + 110 + r() * 130; }
    this.strikes = []; if (kind === 'storm') for (let t = 4 + r() * 8; t < 86400; t += 5 + r() * r() * 32) this.strikes.push({ t, far: 400 + r() * r() * 5600, turn: r() * 6.283, seed: r(), strokes: Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => [i * (0.05 + r() * 0.09), 0.5 + r() * 0.5]) }); } // far: metres; its thunder comes far / 340 seconds later
  // how much rain falls
  falling(t) { const { k, sway: [a, b] } = this; if (this.showers.length) { let lo = 0, hi = this.showers.length; while (lo < hi) { const m = lo + hi >> 1; if (this.showers[m][1] + 25 < t) lo = m + 1; else hi = m; } const s = this.showers[lo]; return s ? s[2] * smooth(s[0], s[0] + 22, t) * (1 - smooth(s[1] - 5, s[1] + 25, t)) * (0.9 + 0.1 * Math.sin(t * 0.13 + a)) : 0; } return k.rain && clamp(k.rain * (1 + 0.14 * Math.sin(t * 0.021 + a) + 0.08 * Math.sin(t * 0.083 + b))); }
  // water on the road second by second, from the rain: fills quickly, runs off and dries slowly, first where the cars drive
  water(t) { const S = this.steps, i = Math.max(0, Math.min(86400, Math.floor(t))); while (S.length < i + 2) { const [f, p, l] = S.at(-1), r = this.falling(S.length), to = r ? 0.25 + 0.75 * r ** 0.7 : 0, pool = r ? Math.min(1, 0.3 + r) : 0, dries = r < 0.05 ? 1 : 0.25 * (1 - r); S.push([f + (to - f) / (to > f ? 45 : 260), p + (pool - p) / (pool > p ? 90 : 520), l + (dries - l) / (dries > l ? 110 : 20)]); } const a = S[i], b = S[i + 1], x = clamp(t - i); return [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * x, a[2] + (b[2] - a[2]) * x]; }
  // rain: falling now; film: water on the road beside the driven line, 0 dry to 1 flooded; pools: how far hollows are filled; line: how much drier the driven line is than the rest (1: dry); wet: what the tyres find on the driven line;
  // cloud: share of the sky that is covered; dark: how much light the clouds take; mist; wind: metres per second, world x and z of the picture; flash: light of a lightning, 0 to 1 and above; strike: the last one
  at(t, o = {}) { t = Math.max(0, t || 0); const { k, sway: [a, b, c] } = this, rain = this.falling(t), soon = this.showers.length ? Math.max(rain, this.falling(t + 20)) : rain;
    const S = this.steps, si = Math.max(0, Math.min(86400, Math.floor(t))); while (S.length < si + 2) { const [f, p, l] = S.at(-1), r = this.falling(S.length), to = r ? 0.25 + 0.75 * r ** 0.7 : 0, pool = r ? Math.min(1, 0.3 + r) : 0, dries = r < 0.05 ? 1 : 0.25 * (1 - r); S.push([f + (to - f) / (to > f ? 45 : 260), p + (pool - p) / (pool > p ? 90 : 520), l + (dries - l) / (dries > l ? 110 : 20)]); }
    const sa = S[si], sb = S[si + 1], sx = clamp(t - si), film = sa[0] + (sb[0] - sa[0]) * sx, pools = sa[1] + (sb[1] - sa[1]) * sx, line = sa[2] + (sb[2] - sa[2]) * sx;
    o.rain = rain; o.film = film; o.pools = pools; o.line = line; o.wet = film * (1 - 0.85 * line); o.cloud = clamp(Math.max(k.cloud + 0.06 * Math.sin(t * 0.011 + c), 0.5 * (k.cloud > 0) * smooth(0, 0.05, film), smooth(0, 0.4, soon))) * (this.dry ? 0 : 1); o.dark = 0.75 * smooth(0.05, 1, soon); o.mist = clamp(0.6 * rain + 0.35 * film * (1 - rain)); const gust = 0.5 + 0.5 * Math.sin(t * 0.37 + a) * Math.sin(t * 0.13 + b), v = this.dry ? 0 : 1.5 + 9 * soon * (0.6 + 0.4 * gust), d = this.turn + 0.25 * Math.sin(t * 0.017 + c); const w = o.wind ?? (o.wind = [0, 0]); w[0] = Math.cos(d) * v; w[1] = Math.sin(d) * v;
    o.flash = 0; o.strike = null; const K = this.strikes; if (K.length) { let lo = 0, hi = K.length; while (lo < hi) { const m = lo + hi >> 1; if (K[m].t <= t) lo = m + 1; else hi = m; } const s = o.strike = K[lo - 1] ?? null; if (s && t - s.t < 1.2) for (const [d, p] of s.strokes) if (t >= s.t + d) o.flash += p * Math.exp(-(t - s.t - d) / 0.09) * Math.min(1.6, 1500 / (s.far + 300)); } return o; }
}
// Where water stands on the road: the same hollows for the tyres and for the eye. One tile of smooth noise, SIDE x SIDE bytes, repeated over the world in two sizes, the smaller turned (in a shader: an R8 texture, linear, repeated; in the simulation: the same bytes).
export const SIDE = 256; let tile;
export function hollows() { if (tile) return tile; const r = dice(1999), F = new Float32Array(SIDE * SIDE); for (const [n, k] of [[4, 0.55], [8, 0.3], [16, 0.15]]) { const g = Float32Array.from({ length: n * n }, r); for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const u = x * n / SIDE, v = y * n / SIDE, i = Math.floor(u), j = Math.floor(v), s = smooth(0, 1, u - i), t = smooth(0, 1, v - j), at = (a, b) => g[(b % n) * n + a % n]; F[y * SIDE + x] += k * ((at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t); } }
  const order = Uint32Array.from(F.keys()).sort((a, b) => F[a] - F[b]); tile = new Uint8Array(SIDE * SIDE); order.forEach((k, i) => { tile[k] = Math.floor(i * 256 / order.length); }); return tile; } // (spread evenly over 0 to 255, so that a share of the area can be asked for)
const taken = (u, v) => { const T = tile ?? hollows(), x = (u - Math.floor(u)) * 256 - 0.5, y = (v - Math.floor(v)) * 256 - 0.5, i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, i0 = i & 255, i1 = (i + 1) & 255, j0 = (j & 255) << 8, j1 = ((j + 1) & 255) << 8; return ((T[j0 + i0] * (1 - s) + T[j0 + i1] * s) * (1 - t) + (T[j1 + i0] * (1 - s) + T[j1 + i1] * s) * t) / 255; };
// how low the road lies at a place, 0 to 1 (x, z: the picture's world; the game's own x and -y)
export const hollow = (x, z) => 0.62 * taken(x / 64, z / 64) + 0.38 * taken((0.8 * x + 0.6 * z) / 23, (0.8 * z - 0.6 * x) / 23);
// water at a place on the road, in millimetres. w: at(t); off: metres beside the driven line (the cars press the water away in a strip about 3.5 m wide, and it dries first)
export const depth = (w, x, z, off) => { const lane = 1 - smooth(1.2, 3.2, Math.abs(off)), film = w.film * (1 - w.line * (0.35 + 0.65 * lane)), edge = 1 - 0.36 * w.pools; return 0.9 * film + 9 * Math.max(0, hollow(x, z) - edge) / 0.36 * (1 - 0.5 * lane * w.line); };

// Set up once per race, then sample on the same 120 Hz clock as the picture.
// Keep the fixed temperatures of the dry simulation for old replays.
export function roadWeather(sim, { kind, seed }, seconds = 43200) {
  const sky = new Weather(kind, seed), w = sim.weather, now = {};
  if (sky.dry) return null;
  new Uint8Array(sim.e.memory.buffer, sim.e.sim_hollows(), SIDE * SIDE).set(hollows());
  const sun = Math.max(0, Math.cos((seconds - 50400) * Math.PI / 50400));
  const update = t => {
    sky.at(t, now);
    w.film = now.film; w.line = now.line; w.pools = now.pools; w.wet = now.wet;
    w.air = 16 + 7 * sun - 3 * now.rain;
    w.road = w.air + 1 + 10 * sun * (1 - now.cloud) - 2 * now.film;
  };
  update(0);
  return { sky, now, update };
}
