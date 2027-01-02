// Access to the picture the engine has read from the game's polygon stream (engine/ta.cpp), and the hand-over of pictures to the painter.
// A picture is a block of shared memory: HEAD (32-bit words, see H), graphics registers, notes about the scene (world.js), background plane, writes to the graphics memory since the last picture, draw records list by list, corners, triangles, shadow volumes, the wheels of the cars.
import { VRAM, HEAP } from './engine.js'; import { notes, wheels } from './world.js';
export const CORNERS = 1 << 16, RECORDS = 6144, VOLUME = 1 << 13, LOG = 8192, REC = 12, CARS = 40, SIM_WHEEL_WORDS = 28, SIM_FUN_WORDS = 20, SIM_FUN_AT = 4 + 24 * 88 + 128 * 8, /* (as in bridge.js, tested by verify/simfun.mjs) */ WHEELS = 4 + CARS * 24 + 24 * SIM_WHEEL_WORDS + 1 + 24 * SIM_FUN_WORDS; // capacities as in ta.cpp; REC: words per record: 0 control word, 1-3 states and texture, 4 first index, 5 number of indices, 6 first and 7 number of volume triangles, 8 mean depth, 9 colour offset of sprites, 10 kind and 11 address of the object that drew it (engine/scene.cpp); CARS, WHEELS: most cars with wheels, words for them (world.js)
export const H = { CORNERS: 0, INDICES: 1, VOLUME: 2, OVER: 3, N: 4, PARAM: 9, WRITES: 10, FULL: 11, BETWEEN: 12, RENDERS: 13, VBLANKS: 14, HIDDEN: 15, DUE: 16 };
export const AT = { REGS: 0x100, PARAM: 0x2100, SCENE: 0x4100, LOG: 0x5100 }; AT.RECS = AT.LOG + LOG * 36; AT.CORNERS = AT.RECS + 5 * RECORDS * 48; AT.IDX = AT.CORNERS + CORNERS * 32; AT.VOLUME = AT.IDX + CORNERS * 12; AT.WHEELS = AT.VOLUME + VOLUME * 36; export const SIZE = AT.WHEELS + WHEELS * 4;
// the parts of a block of memory that holds a picture, for the renderer
export function view(b) { const head = new Uint32Array(b, 0, 64); return { head, due: new Float64Array(b, H.DUE * 4, 1), regs: new Uint32Array(b, AT.REGS, 0x800), param: new Uint32Array(b, AT.PARAM, 0x800), scene: new Float32Array(b, AT.SCENE, 0x400), sceneU: new Uint32Array(b, AT.SCENE, 0x400), writes: new Uint32Array(b, AT.LOG, LOG * 9), recs: new Uint32Array(b, AT.RECS, AT.CORNERS - AT.RECS >> 2), zs: new Float32Array(b, AT.RECS, AT.CORNERS - AT.RECS >> 2), corners: new Uint32Array(b, AT.CORNERS, AT.IDX - AT.CORNERS >> 2), cornersF: new Float32Array(b, AT.CORNERS, AT.IDX - AT.CORNERS >> 2), idx: new Uint32Array(b, AT.IDX, AT.VOLUME - AT.IDX >> 2), volume: new Float32Array(b, AT.VOLUME, VOLUME * 9), wheels: b.byteLength < SIZE ? null : new Float32Array(b, AT.WHEELS, WHEELS), _pic: null, _nv: -1, _vol: -1 }; }
export function picture(s) {
  const h = s.head, nv = h[H.CORNERS], vol = h[H.VOLUME];
  let p = s._pic;
  if (!p) {
    p = s._pic = { regs: s.regs, param: s.param, scene: s.scene, sceneU: s.sceneU, paramAt: 0, nv: 0, ni: 0, n: [0, 0, 0, 0, 0], recs: s.recs, zs: s.zs, corners: s.corners.subarray(0, nv * 8), cornersF: s.cornersF, idx: s.idx, volume: s.volume.subarray(0, vol * 9), wheels: s.wheels, spread: false, says: undefined, time: undefined };
    s._nv = nv; s._vol = vol;
  } else {
    if (nv !== s._nv) { p.corners = s.corners.subarray(0, nv * 8); s._nv = nv; }
    if (vol !== s._vol) { p.volume = s.volume.subarray(0, vol * 9); s._vol = vol; }
    p.spread = false; p.says = undefined; p.time = undefined;
  }
  p.paramAt = h[H.PARAM]; p.nv = nv; p.ni = h[H.INDICES];
  const n = p.n; n[0] = h[4]; n[1] = h[5]; n[2] = h[6]; n[3] = h[7]; n[4] = h[8];
  return p;
}
export class Lists {
  constructor(e) { this.e = e; const x = e.x; this.h = x.taHead() >> 2; this.l = x.vramLog() >> 2; [this.corner, this.idx, this.rec, this.volume, this.writes] = [0, 1, 2, 3, 4].map(k => x.taLayout(k)); if (x.taLayout(5) !== CORNERS || x.taLayout(6) !== RECORDS || x.taLayout(7) !== VOLUME || x.taLayout(8) !== LOG) throw new Error('ta.js does not fit the engine');
    this.out = e.f32.subarray(this.corner >> 2, (this.corner >> 2) + CORNERS * 8); this.outU = e.u32.subarray(this.corner >> 2, (this.corner >> 2) + CORNERS * 8); }
  get nv() { return this.e.u32[this.h]; } reset() { this.e.x.taReset(); }
  // for tests: the records as objects
  get lists() { this.e.x.taDone(); const { u32, f32 } = this.e, I = this.idx >> 2; return [0, 1, 2, 3, 4].map(t => Array.from({ length: u32[this.h + 4 + t] }, (_, k) => { const r = (this.rec >> 2) + (t * RECORDS + k) * REC, P = { pcw: u32[r], isp: u32[r + 1], tsp: u32[r + 2], tcw: u32[r + 3], z: f32[r + 8], tex: u32[r] >>> 3 & 1, off: u32[r] >>> 2 & 1, mod: t === 1 || t === 3 }; if (P.mod) P.tri = [...f32.subarray((this.volume >> 2) + u32[r + 6] * 9, (this.volume >> 2) + (u32[r + 6] + u32[r + 7]) * 9)]; else P.idx = [...u32.subarray(I + u32[r + 4], I + u32[r + 4] + u32[r + 5])]; return P; })); }
  // the whole picture into the block of memory `b` (Uint8Array)
  write(b, { due = 0, between = 0, full = 0, hidden = 0 } = {}) { const e = this.e, { u8, u32 } = e; e.x.taDone(); const w = b._w ?? (b._w = new Uint32Array(b.buffer, b.byteOffset, 32)), dueA = b._due ?? (b._due = new Float64Array(b.buffer, b.byteOffset + H.DUE * 4, 1)), regs = e.win(0xa05f8000); for (let k = 0; k < 9; k++) w[k] = u32[this.h + k];
    const at = (u32[regs + 0x20 >> 2] & 0xf00000) + ((u32[regs + 0x8c >> 2] >>> 3 & 0x1fffff) << 2) & 0x7ff000; w[H.PARAM] = at; w[H.WRITES] = full ? 0 : u32[this.l]; w[H.FULL] = full; w[H.BETWEEN] = between; w[H.HIDDEN] = hidden; w[H.RENDERS] = e.device.renders; w[H.VBLANKS] = e.device.vblanks; dueA[0] = due;
    b.set(u8.subarray(regs, regs + 0x2000), AT.REGS); b.set(u8.subarray(VRAM + 0x1000000 + at, VRAM + 0x1000000 + at + 0x2000), AT.PARAM); if (!this.scene) { this.scene = new Float32Array(0x400); this.sceneU8 = new Uint8Array(this.scene.buffer); } notes(e, this.scene); b.set(this.sceneU8, AT.SCENE); if (w[H.WRITES]) b.set(u8.subarray(this.writes, this.writes + w[H.WRITES] * 36), AT.LOG); u32[this.l] = u32[this.l + 1] = 0;
    let r = AT.RECS; for (let t = 0; t < 5; t++) { const nb = w[H.N + t] * 48; if (nb) { const from = this.rec + t * RECORDS * 48; b.set(u8.subarray(from, from + nb), r); r += nb; } } if (w[0]) b.set(u8.subarray(this.corner, this.corner + w[0] * 32), AT.CORNERS); if (w[1]) b.set(u8.subarray(this.idx, this.idx + w[1] * 4), AT.IDX); if (w[2]) b.set(u8.subarray(this.volume, this.volume + w[2] * 36), AT.VOLUME); if (!this.wheels) { this.wheels = new Float32Array(WHEELS); this.wheelsU32 = new Uint32Array(this.wheels.buffer, 0, 4); this.wheelsU8 = new Uint8Array(this.wheels.buffer); } wheels(e, this.wheels); const wu = this.wheelsU32, wn = 4 + wu[0] * 24 + wu[2] * SIM_WHEEL_WORDS; b.set(this.wheelsU8.subarray(0, (wn + (wu[2] ? 1 + (this.wheels._u32[wn] ? wu[2] * SIM_FUN_WORDS : 0) : 0)) * 4), AT.WHEELS); }
}
// The game's side: puts pictures into free blocks and tells the painter. The graphics memory as a whole travels only while a track is being loaded.
export class Hand {
  constructor(port, slots, full = true) { this.port = port; this.slots = Array.from({ length: slots }, () => new Uint8Array(new SharedArrayBuffer(SIZE))); this.state = new Int32Array(new SharedArrayBuffer(4 * (slots + 2))); // in use or not; the graphics memory; how early the pictures arrive (painter.js)
    this.vram = full ? new Uint8Array(new SharedArrayBuffer(0x800000)) : null; port.postMessage({ slots: this.slots.map(s => s.buffer), state: this.state.buffer, vram: this.vram?.buffer }); }
  send(ta, info, wait) { const S = this.state, F = this.slots.length, l = ta.e.u32, lim = wait === true ? 3000 : wait || 0; const free = () => { for (let k = 0; k < F; k++) if (!Atomics.load(S, k)) return k; return -1; };
    let k = free(); for (let i = 0; k < 0 && i < lim; i++) { Atomics.wait(S, 0, 1, 20); k = free(); } if (k < 0) return false; // all in use: leave this picture out
    const full = this.vram && l[ta.l + 1] ? 1 : 0; if (full) { for (let i = 0; Atomics.load(S, F) && i < lim; i++) Atomics.wait(S, F, 1, 20); if (Atomics.load(S, F)) return false; this.vram.set(ta.e.u8.subarray(VRAM, VRAM + 0x800000)); Atomics.store(S, F, 1); }
    ta.write(this.slots[k], { ...info, full }); Atomics.store(S, k, 1); this.port.postMessage(k); return true; } }
