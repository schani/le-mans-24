// Reads what the new graphics (scene.js) need from the game's memory: with every picture the cameras, the sun and the time of day; once per race the whole track, with everything that is out of sight.
// Nothing is ever written there. Addresses and structures are the original's; classes are known by their method tables.
import { HEAP } from './engine.js'; import { CARS, SIM_FUN_AT, SIM_FUN_WORDS } from './ta.js';
const ENVIRONMENT = 0x8c27a898, SWITCH = [0x8c1f03a4, 0x8c1f03bc]; // lmWorldEnvironment; lmTrackLightTextureSwitcher, lmLightTextureSwitcherUnnoticable: other textures at night
const TIMED = [0x8c1ea508, 0x8c1edc3c]; // lmTrackMeshSurfaceDayTransitionTimer, lmMultipleMaterialsMeshSurface: their colours depend on the time of day
const GREY = 0x8c1ec7bc, COLOURED = 0x8c1ec5d4; // vlKamuiGeometrySet_PIT: corners with a brightness; vlKamuiGeometrySet_PCT: with a colour
// Notes of one picture: N: word positions. SCENES: up to 6 cameras of 32 floats: view and projection (for row vectors); CARS: up to 32 of 16 words: address, scene, method table, free, 4 x 3 matrix model to view
export const N = { SCENES: 0, GROUPS: 1, CARS: 2, LAMPS: 3, SUN: 4, MOON: 7, SECONDS: 10, DAY: 11, LIGHTS: 12, FOG: 13, CLOCK: 14, GROUP: 16, SCENE: 32, PLAYER: 224, REVS: 228, CAR: 256 };
// CLOCK: seconds since the race began, with the new simulation; with the original one minus the seconds since the console was switched on
// REVS: how fast the player's motor turns, from 0 to 1, the top of its rev counter
// where the player's car is, also when no camera sees it: the lmPlayerCar among the blocks of the game's heap, and from there its plPhysics, as in verify/drive.mjs. x, y, height, 1.
// On the same walk: the lmSkidder of every car, which knows the car's wheels.
const PLAYER = 0x8c1e8e68, PHYSICS = 0x8c1e9538, SKIDDER = 0x8c1e9720, BLOCKS = 0x8c2d1ac8;
function survey(e) { const { u32 } = e, w = a => u32[HEAP + (a & 0xffffff) >> 2]; e.player = 0; e.skidders = []; for (let a = BLOCKS, n = 0; a >= BLOCKS && a < 0x8d000000 && n < 400000; n++) { const z = w(a + 4) | 0; if (z === 0x7fffffff) break; if (z < 0) { const v = w(a + 8); if (v === PLAYER) e.player ||= a + 8; else if (v === SKIDDER && e.skidders.length < CARS) e.skidders.push(a + 8); } a += 8 + Math.abs(z); } }
function player(e, out, U) { const { u32 } = e, w = a => u32[HEAP + (a & 0xffffff) >> 2], known = () => { const p = e.player && w(e.player) === PLAYER ? w(e.player + 0x190) : 0, c = p >>> 24 === 0x8c ? w(p + 0x24) : 0; return c >>> 24 === 0x8c && w(c) === PHYSICS ? c : 0; }; let c = known();
  if (!(e.looked > 0) || c && !e.cars) { e.looked = 200; survey(e); c = known(); e.cars = !!c; } e.looked--;
  if (c) { for (let k = 0; k < 3; k++) out[N.PLAYER + k] = e.rf(c + 4 + k * 4); U[N.PLAYER + 3] = 1; out[N.REVS] = e.rf(w(e.player + 0x190) + 0x3a4); } }
// The wheels of all cars, for the marks they leave (marks.js). Word 0: number of cars; from word 4 on 24 words for each: for each wheel (front left, front right, rear left, rear right) x, y, height of the point where it touches the ground, and how much it slides there with
// what it stands on; width of the front and of the rear tyres; direction ahead and direction up of the car. As the game's own lmSkidder::v1 (0x8c0774b0) has it: the car at +0x48, its measures at +4, plPhysics at +0x24 with the 3 x 4 matrix at +0x80, wheels at +0x58, 172 bytes each
export const GROUND = { AIR: 0, ROAD: 1, KERB: 2, GRASS: 3, SAND: 4 };
export function wheels(e, out) { const { u32, f32 } = e, U = out._u32 ??= new Uint32Array(out.buffer, out.byteOffset, out.length); let n = 0; U[0] = U[2] = U[3] = 0; out[1] = e.simView ? 1 : (e.part ?? 1); if (!e.cars) return; // (word 1: how much of a step this is; between.js. With the new simulation every 120 Hz step has true slip)
  const sk = e.skidders;
  for (let si = 0; si < sk.length; si++) { const s = sk[si]; if (u32[HEAP + (s & 0xffffff) >> 2] !== SKIDDER) { e.looked = 0; continue; } const c = u32[HEAP + (s + 0x48 & 0xffffff) >> 2], g = c >>> 24 === 0x8c ? u32[HEAP + (c + 4 & 0xffffff) >> 2] : 0, h = c >>> 24 === 0x8c ? u32[HEAP + (c + 0x24 & 0xffffff) >> 2] : 0; if (g >>> 24 !== 0x8c || h >>> 24 !== 0x8c || u32[HEAP + (h & 0xffffff) >> 2] !== PHYSICS) continue; const m = HEAP + (h + 0x80 & 0xffffff) >> 2, q = 4 + n * 24;
    const m0 = f32[m], m1 = f32[m + 1], m2 = f32[m + 2], m3 = f32[m + 3], m4 = f32[m + 4], m5 = f32[m + 5], m6 = f32[m + 6], m7 = f32[m + 7], m8 = f32[m + 8], m9 = f32[m + 9], m10 = f32[m + 10], m11 = f32[m + 11];
    for (let k = 0; k < 4; k++) { const v = HEAP + (c + 0x58 + k * 172 & 0xffffff) >> 2, a = HEAP + (g + k * 52 + 0x1ac & 0xffffff) >> 2, x = f32[a], y = f32[a + 1], z = f32[a + 2] + f32[v], fl = u32[v + 5], on = u32[v + 3] >>> 8 & 255, o = q + k * 4;
      out[o] = m0 * x + m3 * y + m6 * z + m9; out[o + 1] = m1 * x + m4 * y + m7 * z + m10; out[o + 2] = m2 * x + m5 * y + m8 * z + m11;
      U[o + 3] = (on ? fl & 8 ? GROUND.ROAD : fl & 4 ? GROUND.KERB : fl & 0x140 ? GROUND.GRASS : fl & 0x230 ? GROUND.SAND : 0 : 0) << 28 | Math.max(0, Math.min(1e5, f32[v + 22])) * 1024; }
    out[q + 16] = f32[HEAP + (g + 0x94 & 0xffffff) >> 2]; out[q + 17] = f32[HEAP + (g + 0x124 & 0xffffff) >> 2]; out[q + 18] = m0; out[q + 19] = m1; out[q + 20] = m2; out[q + 21] = m6; out[q + 22] = m7; out[q + 23] = m8; n++; }
  U[0] = n;
  // When the new simulation runs, append each wheel's own steer, camber, spin, travel and brake heat for wheels.js (28 floats/car)
  const sv = e.simView; if (sv && sv.nCars > 0) { const base = 4 + n * 24, sf = sv.f32, off = sv.off, m = Math.min(24, sv.nCars); U[2] = m; U[3] = base;
    for (let i = 0; i < m; i++) { const sb = off + 4 + i * 88, o = base + i * 28; out[o] = sf[sb]; out[o + 1] = sf[sb + 2]; out[o + 2] = -sf[sb + 1]; out[o + 3] = 0;
      for (let k = 0; k < 4; k++) { const sw = sb + 26 + k * 15, q = o + 4 + k * 6; out[q] = sf[sw + 7]; out[q + 1] = sf[sw + 8]; out[q + 2] = sf[sw + 9]; out[q + 3] = sf[sw + 10]; out[q + 4] = sf[sw + 6]; out[q + 5] = sf[sw + 12]; } }
    // bananas: behind them the number of words per car (0: another way of driving), then for every car what engine/sim/sim.h calls SimFun
    const at = base + m * 28, from = off + SIM_FUN_AT; if (U[at] = sv.u32[from]) for (let k = 1; k <= m * SIM_FUN_WORDS; k++) out[at + k] = sf[from + k]; } }
export function notes(e, out) {
  const { u32, f32, simView: sv } = e, U = out._u32 ??= new Uint32Array(out.buffer, out.byteOffset, out.length), x = e.x.sceneExtra() >> 2, E = e.r32(ENVIRONMENT) >>> 0; out.fill(0);
  for (let k = 0; k < 4; k++) U[k] = u32[x + k]; const n = U[0], g = U[1], c = U[2];
  for (let k = 0; k < n * 32; k++) out[N.SCENE + k] = f32[x + 4 + k];
  for (let k = 0; k < g; k++) U[N.GROUP + k] = u32[x + 196 + k];
  for (let k = 0; k < c * 16; k++) U[N.CAR + k] = u32[x + 204 + k];
  out[N.CLOCK] = sv ? sv.u32[sv.off + 1] / 120 : -e.device.vblanks * 1001 / 60000; player(e, out, U); if (E >>> 24 !== 0x8c) return;
  let p = e.r32(E + 0x56c); if (p >>> 24 === 0x8c) { out[N.SUN] = e.rf(p + 0x38); out[N.SUN + 1] = e.rf(p + 0x3c); out[N.SUN + 2] = e.rf(p + 0x40); }
  p = e.r32(E + 0x570); if (p >>> 24 === 0x8c) { out[N.MOON] = e.rf(p + 0x38); out[N.MOON + 1] = e.rf(p + 0x3c); out[N.MOON + 2] = e.rf(p + 0x40); }
  // Zero in the ini means "use the default" to the console. For the new
  // pictures it is midnight. Leave the game's clock and memory alone.
  e.midnight ??= /^\s*m_secondsIntoDay\s+0+\s*$/m.test(new TextDecoder().decode(e.overrides?.['/LEMANS.INI']));
  out[N.SECONDS] = e.midnight ? 0 : e.rf(E + 0x38); out[N.DAY] = e.rf(E + 0xb4); const l = e.r32(E + 0x5d8); U[N.LIGHTS] = l >>> 24 === 0x8c ? e.r8(l) : 0;
}
// The lines that the game's own drivers follow around the circuit (its class Raceline). It has room for four and uses numbers 0 and 2; a line is a list of points, 80 bytes each, of which the first ones go all the way round and the others through the pits: +4 x, y, height, +0x10 the speed to have there (metres per second, 100: any).
// Result: for each line x, height, z, speed of the points of the round, turned as the track is
const LINES = 0x8c1f6bb8; // for each of the four: number of parts (8 bytes apart), at +0x10 number of points, +0x20 the points, +0x30 the parts, each beginning with its number of points
export function lines(e) { const out = [], ptr = p => p >>> 24 === 0x8c; for (let k = 0; k < 2; k++) { const a = LINES + k * 8, n = e.r32(a + 0x10), p = e.r32(a + 0x20) >>> 0, q = e.r32(a + 0x30) >>> 0; if (!(n > 7 && n < 4096) || !ptr(p) || !ptr(q)) continue; const m = e.r32(q); if (!(m > 7 && m <= n)) continue; const L = []; for (let i = 0; i < m; i++) { const o = p + i * 80; L.push(e.rf(o + 4), e.rf(o + 12), -e.rf(o + 8), e.rf(o + 16)); } if (L.every(x => Math.abs(x) < 1e5)) out.push(L); } return out; }
// The track: { corners (as floats and words: x, y, z, colour RGBA8, u, v, element, 0), triangles, elements }. An element is a group of triangles with one state of the graphics chip and one texture (by day, by night);
// its colour depends on the time of day (`colours`: from midday on?). Coordinates are the world's, with y up: the game's (x, y, z) is (x, z, -y) here, see `turn` in scene.js.
export function track(e, groups, set = 0) {
  let vCap = 1 << 18, vLen = 0, V = new Uint32Array(vCap), iCap = 1 << 17, iLen = 0, I = new Uint32Array(iCap);
  const growV = need => { while (vCap < need) vCap <<= 1; const b = new Uint32Array(vCap); b.set(V.subarray(0, vLen)); V = b; };
  const growI = need => { while (iCap < need) iCap <<= 1; const b = new Uint32Array(iCap); b.set(I.subarray(0, iLen)); I = b; };
  const elements = [], colours = [], ptr = p => p >>> 24 === 0x8c, { u32, f32, u16 } = e;
  // state words of a texture object: texture control word, size
  const texture = (t, old) => { if (!ptr(t)) return old; const d = t + 0x1c; return [((e.r32(d + 0x18) | e.r32(d + 8)) & 0xffe00000 | e.r32(d + 0x1c) >>> 3 & 0x1fffff) >>> 0, e.r32(d + 0x18) & 63]; };
  const mesh = (p, group) => {
    const n = e.r32(p + 0x40), a = e.r32(p + 0x44), timed = TIMED.includes(e.r32(p) >>> 0), slices = timed ? e.r32(p + 0x50) : 0, table = e.r32(p + 0x58), b = e.r32(p + 0x20), sw = ptr(b) && SWITCH.includes(e.r32(b) >>> 0) ? b : 0;
    if (n > 4096 || !ptr(a)) return;
    for (let i = 0; i < n; i++) {
      const el = e.r32(a + i * 4), geo = e.r32(el + 8), st = e.r32(el + 12); if (!ptr(geo) || !ptr(st)) continue;
      const type = e.r32(geo) >>> 0; if (type !== GREY && type !== COLOURED) continue;
      const w0 = e.r32(st) >>> 0, w1 = e.r32(st + 4) >>> 0, w2 = e.r32(st + 8) >>> 0, w3 = e.r32(st + 12) >>> 0, first = iLen, c = [], own = [w3, w2 & 63];
      if (type === COLOURED) c.push([1, 1, 1]);
      else if (slices > 0 && slices < 65 && ptr(table)) for (let k = 0; k < slices; k++) { const q = table + (i * slices + k) * 2, v = u16[HEAP + (q & 0xffffff) >> 1]; c.push([(v >> 11) / 31, (v >> 5 & 63) / 63, (v & 31) / 31]); }
      else c.push([e.rf(st + 0x24), e.rf(st + 0x28), e.rf(st + 0x2c)]);
      const day = sw ? texture(e.r32(e.r32(sw + 0xc) + i * 4), own) : own, night = sw ? texture(e.r32(e.r32(sw + 0x10) + i * 4), own) : own;
      const elIdx = elements.length;
      let s = e.r32(geo + 0x24), q = e.r32(geo + 0x2c) >>> 0;
      for (let L; (L = e.r8(s)); s++) {
        const base = vLen >> 3, nv = L + 2;
        if (vLen + nv * 8 > vCap) growV(vLen + nv * 8);
        if (iLen + L * 3 > iCap) growI(iLen + L * 3);
        for (let k = 0; k < nv; k++, q += 24) {
          const wq = HEAP + (q & 0xffffff) >> 2;
          let col; if (type === GREY) { const g = Math.max(0, Math.min(255, Math.round(f32[wq + 3] * 255))); col = 0xff000000 | g * 0x10101; } else { const v = u32[wq + 3]; col = v & 0xff00ff00 | v >>> 16 & 255 | (v & 255) << 16; }
          V[vLen] = u32[wq]; V[vLen + 1] = u32[wq + 1]; V[vLen + 2] = u32[wq + 2]; V[vLen + 3] = col; V[vLen + 4] = u32[wq + 4]; V[vLen + 5] = u32[wq + 5]; V[vLen + 6] = elIdx; V[vLen + 7] = 0; vLen += 8;
          if (k > 1) { if (k & 1) { I[iLen++] = base + k - 1; I[iLen++] = base + k - 2; I[iLen++] = base + k; } else { I[iLen++] = base + k - 2; I[iLen++] = base + k - 1; I[iLen++] = base + k; } }
        }
      }
      elements.push({ pcw: w0, isp: w1, tsp: (w2 & ~63 | day[1]) >>> 0, tcw: day[0], tspNight: (w2 & ~63 | night[1]) >>> 0, tcwNight: night[0], first, count: iLen - first, group, node: p >>> 0 }); colours.push(c);
    }
  };
  const walk = (p, g, depth = 0) => { if (depth > 64) return; mesh(p, g); for (let q = e.r32(p + 0xc) >>> 0; ptr(q); q = e.r32(q + 8) >>> 0) walk(q, g, depth + 1); };
  groups.forEach((g, k) => { for (let q = e.r32(g + 0xc) >>> 0; ptr(q); q = e.r32(q + 8) >>> 0) walk(q, k); });
  // lights beside the track (lmTrackCaronaSet): place, size, 16 more words of each
  const lamps = []; if (ptr(set)) { const n = e.r32(set + 0x3c), p = e.r32(set + 0x5c) >>> 0, o = e.r32(set + 0x40) >>> 0; for (let k = 0; k < n && k < 512; k++) { const a = e.r32(o + k * 4) >>> 0; lamps.push({ at: [0, 4, 8].map(d => e.rf(p + k * 16 + d)), raw: Array.from({ length: 36 }, (_, j) => +e.rf(a + j * 4).toPrecision(4)) }); } }
  // the groups' own place in the world: as they stand in the picture, without the camera
  return { vertices: V.slice(0, vLen), indices: I.slice(0, iLen), elements, colours, lamps, lines: lines(e), place: groups.map(g => Array.from({ length: 12 }, (_, k) => e.rf(g + 0x48 + k * 4))) };
}
