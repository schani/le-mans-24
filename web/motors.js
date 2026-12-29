// The simulated motors, the game's side: reads from the game's memory which motors can be heard, how fast they turn, what their drivers do and where they are, with every vertical blank, and leaves it in shared memory for the workers that make the sound (motor.js).
// Nothing is written into the game's memory. While they are on, the sound chip leaves out the samples of the motors (soundQuiet in engine/sound.cpp); everything else goes on as ever.
import { HEAP } from './engine.js';
export const SLOTS = 10, FRAMES = 64, HEAD = 32, WORDS = 16, RECORD = 4 + SLOTS * WORDS, SIZE = (HEAD + FRAMES * RECORD) * 4, WORKERS = 3; // the game itself never plays more than 9 motors at once
export const M = { ON: 0, FRAME: 1, WORKERS: 2, READY: 3, DONE: 8, LOAD: 12, LEFT: 16, LATE: 20 }; // words of the head: switched on, frames written; workers there are and that are ready; from each worker: position in the sound up to which it is done, share of its time that it needs (1000 = all), motors left out for lack of time; how often a ring was not ready in time (sound-output.js)
// a frame: position in the sound, number of samples, then for each slot: which car (0: none), flags, rpm as part of the highest, throttle, loudness, direction (-1 to 1), Doppler factor, metres away; from word 12 on the name of its folder on the disc
export const F = { OWN: 1, CUT: 2, CLUNK: 4 };
const KINDS = [0x8c1e8e68, 0x8c1e8c04], IMPL = 0x8c1ed2f0, BLOCKS = 0x8c2d1ac8; // lmPlayerCar, lmAiCar; lmEngineSoundImpl
const LAYERS = [0x4c, 0xc0, 0x134, 0x21c]; // its sounds: idling, pulling, coasting, turbocharger (gears at 0x1a8 and wind at 0x290 stay the original's)
export class Motors {
  constructor(e, shared) { this.e = e; this.I = new Int32Array(shared); this.G = new Float32Array(shared); this.cars = []; this.slots = Array(SLOTS).fill(null); this.starts = new Set(); this.age = this.still = 0; this.on = false; }
  // all cars with a motor, and where in sound memory their samples lie
  survey() { const { u32 } = this.e, w = a => u32[HEAP + (a & 0xffffff) >> 2], ptr = p => p >>> 24 === 0x8c, old = new Map(this.cars.map(c => [c.a, c])); this.cars = []; const count = this.starts.size;
    for (let a = BLOCKS, n = 0; n < 4e5; n++) { const z = w(a + 4) | 0; if (z === 0x7fffffff || !z) break; const c = a + 8; if (z < 0 && KINDS.includes(w(c))) { const s = w(c + 0x1e4), i = ptr(s) ? w(s + 4) : 0; if (ptr(i) && w(i) === IMPL) { for (const o of LAYERS) if (w(i + o + 0x50)) this.starts.add(w(i + o + 0x50) & 0x1fffff); this.cars.push(old.get(c)?.i === i ? old.get(c) : { a: c, i, own: this.e.r8(i + 4), name: this.name(c) }); } } a += 8 + Math.abs(z); }
    if (this.on && this.starts.size !== count) this.hush(); }
  name(c) { const e = this.e; try { return e.str(e.r32(e.r32(e.r32(e.r32(e.r32(c + 0xa4) + 4)) + 20) + 12)).toLowerCase().slice(0, 15); } catch { return ''; } }
  hush() { const { x, u32 } = this.e, l = this.on ? [...this.starts].slice(0, 128) : [], p = x.soundQuiet() >> 2; u32[p] = l.length; l.forEach((a, k) => { u32[p + 1 + k] = a; }); x.soundQuiet(); }
  // one vertical blank with n samples of sound from position `at` on
  frame(at, n) { const { I, G } = this, on = I[M.ON] && I[M.WORKERS] && Atomics.load(I, M.READY) >= I[M.WORKERS]; if (!!on !== this.on) { this.on = !!on; if (on) this.age = 0; this.hush(); if (!on) this.slots.fill(null); } if (!on) return;
    if (this.age-- <= 0) { this.age = 120; this.survey(); } if (this.stepped || ++this.still > 4) { this.stepped = false; this.still = 0; this.look(); } if (n < 1) return; // (stepped: set by worker.js. No steps: the game's own pause menu, which turns all sounds down)
    const f = I[M.FRAME], r = HEAD + f % FRAMES * RECORD; I[r] = at; I[r + 1] = n;
    this.slots.forEach((s, k) => { const p = r + 4 + k * WORDS; if (!s) { I[p] = 0; return; } const t = Math.min(1, ++s.since / 2), mix = (a, b) => a + (b - a) * t, v = s.now = s.to.map((b, i) => mix(s.from[i], b)); // the game goes 30 steps a second: the way from one to the next is spread over both vertical blanks
      let gas = v[1], cut = s.cut > 0; if (s.cut > 0) s.cut--; if (s.blip > 0) { s.blip--; gas = Math.max(gas, 0.5); } if (v[0] > 0.993 && gas > 0.3) cut ||= (f >> 1) & 1; // gears going up: a moment without spark; down: a little gas in between; at the highest rpm: the limiter
      I[p] = s.id; I[p + 1] = (s.car.own ? F.OWN : 0) | (cut ? F.CUT : 0) | (s.clunk ? F.CLUNK : 0); s.clunk = false; G[p + 2] = v[0]; G[p + 3] = gas; for (let i = 2; i < 6; i++) G[p + 2 + i] = v[i]; for (let i = 0; i < 4; i++) I[p + 12 + i] = s.name[i]; if (s.gone) this.slots[k] = null; });
    Atomics.store(I, M.FRAME, f + 1); Atomics.notify(I, M.FRAME); }
  // after a step of the game: the state of every motor that the game would play now
  look() { const { u32, f32 } = this.e, w = a => u32[HEAP + (a & 0xffffff) >> 2], f = a => f32[HEAP + (a & 0xffffff) >> 2], ptr = p => p >>> 24 === 0x8c, seen = new Set(), master = f(w(0x8c23dbf8) + 0x16c) * f(w(0x8c2ab460) + 0x1c) / 0.6;
    for (const car of this.cars) { const { a, i, own } = car; if (!KINDS.includes(w(a)) || w(i) !== IMPL) { this.age = 0; continue; } let d = 0, loud = 0; for (const o of LAYERS) { const n = i + o, q = w(n + 0x5c); if (!(w(n + 8) & 0x1000) || !ptr(q)) continue; d ||= q; loud = Math.max(loud, f(q + 0x60)); if (!this.starts.has(w(n + 0x50) & 0x1fffff)) { this.starts.add(w(n + 0x50) & 0x1fffff); this.hush(); } } if (!d) continue;
      seen.add(a); const drive = w(a + 0x190), gear = w(i + 0x30) | 0, raw = ptr(drive) ? Math.max(0, Math.min(1, f(drive + 0xc))) : 0, metres = f(d + 0x54), to = [Math.max(0, Math.min(1, f(i + 0x10) / (f(i + 8) + f(i + 0xc)) || 0)), raw, loud > 0 ? f(d + 0x34) * master * (own ? 1.25 : 0.7 * Math.min(1, Math.sqrt(10 / metres))) : 0, (w(d + 0x14) - 63.5) / 63.5, f(d + 0x5c) || 1, metres];
      let s = this.slots.find(s => s?.car.a === a); if (!s) { let k = own ? 0 : 1; while (k < SLOTS && this.slots[k]) k++; if (k === SLOTS) continue; const b = new Uint8Array(16); new TextEncoder().encodeInto(car.name, b); s = this.slots[k] = { car, id: this.next = (this.next ?? 0) + 1, name: new Int32Array(b.buffer), from: to, now: to, gear, cut: 0, blip: 0 }; }
      const gas = s.now[1] + (raw - s.now[1]) * (own ? 0.7 : 0.4); if (gear !== s.gear) { if (gear > s.gear && s.gear > 0) { s.cut = 4; s.clunk = true; } else if (gear < s.gear && gear > 0) { s.blip = 5; s.clunk = true; } s.gear = gear; } // (the computer drivers press and release from step to step)
      // loudness: the game's own numbers, but for the original every car nearer than 35 m is equally loud, and the own one would be lost among so many whole motors
      s.gone = false; s.from = s.now; s.to = to; s.to[1] = gas; s.since = 0; }
    for (const s of this.slots) if (s && !seen.has(s.car.a)) { s.from = s.now; s.to = [...s.now]; s.to[2] = 0; s.since = 1; s.gone = true; } } // no longer heard: silent within one vertical blank
}
