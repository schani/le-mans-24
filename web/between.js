// Pictures between two simulation steps. The original calculates 30 steps per second and draws one picture for each. For screens that can show more, further engines draw pictures in between:
// each gets a copy of the console's memory from the moment after a step, runs the next step with a quarter, half or three quarters of its length, draws the result, and forgets it. The engine that plays the game is only read.
// The copy is taken before the game draws its own picture, so that both can go on at once. Drawing changes little that matters: a whole step in the copy gives the game's next picture but for the place of the reflections on the cars and
// a controller that moves meanwhile. (A copy from the moment just before the step, early = 0, gives it exactly: verify/between.mjs.)
import { Engine, HEAP, SRAM } from './engine.js'; import { Hand } from './ta.js';
const STEP = 1001 / 30; // ms
// What a copy consists of: the engine's own variables, main memory, sound memory, device registers. (The graphics memory is only written, never read.)
export const regions = e => e.copied ??= (() => { const x = e.x, first = x.xfPtr(), end = x.__data_end.value, skip = first + 0x50 + 0x240000, s = x.soundSamples.value; // runtime.cpp's variables, then its large constant table, then sound.cpp's variables
  return [...(skip < s && s - skip < 0x10000 ? [[first, 0x50], [skip, end - skip]] : [[first, end - first]]), [HEAP, 0x10000], [HEAP + 0x1c0000, 0x1000040 - 0x1c0000], [SRAM, 0x200000], [HEAP + 0x1400000, 0x30000]]; })(); // (main memory without the original's program code)
const place = (p, a) => (p + 63 & ~63) + (a & 63); // where the part from address `a` goes: aligned like its source, otherwise browsers copy to and from shared memory byte by byte, ten times as slowly
export const baseSize = e => regions(e).reduce((p, [a, n]) => place(p, a) + n, 0);
// Tiny inline WebAssembly multi-memory SIMD (i32x4) dirty-page sync: hashes each 4 KB page of engine memory in one 128 B/iter pass and copies only changed pages (~10% of the 16.6 MB).
const syncMod = (() => {
  try {
    const uleb = n => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
    const sleb = n => { const o = []; for (;;) { let b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && (b & 64))) { o.push(b); break; } o.push(b | 128); } return o; };
    const sec = (id, b) => [id, ...uleb(b.length), ...b], str = s => [s.length, ...[...s].map(c => c.charCodeAt(0))];
    const loadV = (m, o) => m ? [0xfd, 0x00, 0x44, m, ...uleb(o)] : [0xfd, 0x00, 0x04, ...uleb(o)];
    const storeV = (m, o) => m ? [0xfd, 0x0b, 0x44, m, ...uleb(o)] : [0xfd, 0x0b, 0x04, ...uleb(o)];
    const k1 = [0x9f,0x37,0x79,0xb9, 0x7f,0x4a,0x7c,0x15, 0xbf,0x58,0x47,0x6d, 0x1d,0xe4,0xe5,0xb9];
    const k2 = [0x95,0xd0,0x49,0xbb, 0x13,0x31,0x11,0xeb, 0x25,0x45,0xf4,0x91, 0x4f,0x6c,0xdd,0x1d];
    const rot1 = [4,5,6,7, 8,9,10,11, 12,13,14,15, 0,1,2,3], rot2 = [8,9,10,11, 12,13,14,15, 0,1,2,3, 4,5,6,7];
    const fnBody = isLoad => {
      const dst = isLoad ? 0 : 1, src = isLoad ? 1 : 0;
      const acc = (l, c, o1, o2) => [0x20, l, 0x20, 6, ...loadV(0, o1), 0xfd, 0x51, 0x20, c, 0xfd, 0xb5, 0x01, 0x20, 6, ...loadV(0, o2), 0xfd, 0xae, 0x01, 0x22, l, 0x20, l, 0x41, 13, 0xfd, 0xad, 0x01, 0xfd, 0x51, 0x21, l];
      const c = [2, 4, 0x7f, 6, 0x7b, 0x20, 0, 0x20, 2, 0x6a, 0x21, 4, 0xfd, 0x0c, ...k1, 0x21, 12, 0xfd, 0x0c, ...k2, 0x21, 13,
        0x02, 0x40, 0x03, 0x40,
          0x20, 0, 0x20, 4, 0x4f, 0x0d, 1,
          0x20, 0, 0x41, ...sleb(4096), 0x6a, 0x22, 5, 0x20, 4, 0x4b, 0x04, 0x40, 0x20, 4, 0x21, 5, 0x0b,
          0x20, 0, 0x21, 6, 0x20, 12, 0x21, 8, 0x20, 13, 0x21, 9, 0x20, 12, 0x21, 10, 0x20, 13, 0x21, 11,
          0x02, 0x40, 0x03, 0x40,
            0x20, 6, 0x20, 5, 0x4f, 0x0d, 1,
            ...acc(8, 12, 0, 16), ...acc(9, 13, 32, 48), ...acc(10, 12, 64, 80), ...acc(11, 13, 96, 112),
            0x20, 6, 0x41, ...sleb(128), 0x6a, 0x21, 6, 0x0c, 0,
          0x0b, 0x0b,
          0x20, 8, 0x20, 13, 0xfd, 0xb5, 0x01, 0x20, 9, 0x20, 9, 0xfd, 0x0d, ...rot1, 0xfd, 0x51,
          0x20, 10, 0x20, 12, 0xfd, 0xb5, 0x01, 0x20, 11, 0x20, 11, 0xfd, 0x0d, ...rot1, 0xfd, 0x51,
          0x21, 10, 0x20, 13, 0xfd, 0xb5, 0x01, 0x20, 10, 0x20, 10, 0xfd, 0x0d, ...rot2, 0xfd, 0xae, 0x01, 0x22, 8,
          0x20, 3, ...loadV(1, 0), 0xfd, 0x51, 0xfd, 0x53,
          0x04, 0x40,
            ...(isLoad ? [] : [0x20, 3, 0x20, 8, ...storeV(1, 0)]),
            0x20, isLoad ? 0 : 1, 0x20, isLoad ? 1 : 0, 0x20, 5, 0x20, 0, 0x6b, 0xfc, 0x0a, dst, src,
            0x20, 7, 0x41, 1, 0x6a, 0x21, 7,
          0x0b,
          0x20, 1, 0x20, 5, 0x20, 0, 0x6b, 0x6a, 0x21, 1, 0x20, 5, 0x21, 0,
          0x20, 3, 0x41, ...sleb(16), 0x6a, 0x21, 3, 0x0c, 0,
        0x0b, 0x0b, 0x20, 7, 0x0b];
      return [...uleb(c.length), ...c];
    };
    return new WebAssembly.Module(new Uint8Array([0,97,115,109, 1,0,0,0,
      ...sec(1, [1, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f]),
      ...sec(2, [2, ...str('m'), ...str('a'), 0x02, 0x00, 0x01, ...str('m'), ...str('b'), 0x02, 0x03, 0x01, ...uleb(512)]),
      ...sec(3, [2, 0, 0]),
      ...sec(7, [2, ...str('save'), 0x00, 0, ...str('load'), 0x00, 1]),
      ...sec(10, [2, ...fnBody(false), ...fnBody(true)])]));
  } catch { return null; }
})();
function getSync(e, base) {
  if (!syncMod || !base?.mem || !e.memory) return null;
  let m = e._sync; if (!m) e._sync = m = new WeakMap();
  let s = m.get(base.mem);
  if (!s) { try { s = new WebAssembly.Instance(syncMod, { m: { a: e.memory, b: base.mem } }).exports; } catch { s = false; } m.set(base.mem, s); }
  return s || null;
}
export function makeBase(e) {
  const sz = baseSize(e), hashAt = (sz + 63) & ~63, nPages = (sz >> 12) + 16;
  if (syncMod) {
    const wPages = Math.ceil((hashAt + nPages * 16) / 65536);
    if (wPages <= 512) {
      try {
        const mem = new WebAssembly.Memory({ initial: wPages, maximum: wPages, shared: true });
        const u = new Uint8Array(mem.buffer, 0, sz); u.mem = mem; u.hashAt = hashAt; return u;
      } catch {}
    }
  }
  return new Uint8Array(new SharedArrayBuffer(sz));
}
function syncRegions(e, buf, isLoad) {
  const sync = getSync(e, buf);
  if (sync) {
    const fn = isLoad ? sync.load : sync.save;
    let p = 0, h = buf.hashAt;
    for (const [a, n] of regions(e)) {
      p = place(p, a);
      const bulk = !(a & 15) && !(p & 15) ? (n & ~4095) : 0;
      if (bulk) { fn(a, p, bulk, h); h += (bulk >> 12) * 16; }
      if (n > bulk) {
        if (isLoad) e.u8.set(buf.subarray(p + bulk, p + n), a + bulk);
        else buf.set(e.u8.subarray(a + bulk, a + n), p + bulk);
      }
      p += n;
    }
    return;
  }
  let p = 0;
  for (const [a, n] of regions(e)) { p = place(p, a); if (isLoad) e.u8.set(buf.subarray(p, p + n), a); else buf.set(e.u8.subarray(a, a + n), p); p += n; }
}
export function save(e, to) { syncRegions(e, to, false); const d = e.device; return { regs: [...e.regs], chains: [...e.chains], handles: [...e.handles].map(([k, h]) => [k, { ...h, f: h.f && { lba: h.f.lba, size: h.f.size } }]), cwd: e.cwd, packReply: e.packReply, handler: d.handler, pending: d.pending, ticks: d.ticks, base: d.base, vblanks: d.vblanks, renders: d.renders, soundAt: d.soundAt, soundDone: d.soundDone }; }
export class Between {
  constructor(o) { const e = this.e = new Engine({ log: () => {}, disc: { files: new Map(), dirs: new Set(), load: async () => new Uint8Array(0) }, ...o, rumble: () => {}, frame: () => {}, render: () => { this.drawn = true; } }), d = e.device; // nothing it does is heard, felt or read from the disc
    d.sound = () => {}; d.vblank = () => { d.vblanks++; d.raise(3); }; const w = d.write.bind(d); d.write = (a, v, n) => a - 0xa0700000 < 0x8000 && a >= 0xa0700000 ? true : w(a, v, n); const gd = e.gd.bind(e); e.gd = (op, a, b, c) => op === 5 ? b : gd(op, a, b, c); }
  async init() { await this.e.init(); return this; }
  load(from, s) { const e = this.e; syncRegions(e, from, true); const { regs, chains, handles, cwd, packReply, ...d } = s; e.regs = new Map(regs); e.chains = new Map(chains); e.handles = new Map(handles.map(([k, h]) => [k, { ...h }])); e.cwd = cwd; e.packReply = packReply; Object.assign(e.device, d); e.u32[e.device.ta.l] = e.u32[e.device.ta.l + 1] = 0; }
  // `wide`: how much wider than 4:3. `part` of a step (0 to 1) and the picture after it, in e.device.ta
  draw(from, state, game, part, gone, early = 1, wide = 1, noStep = false) { const e = this.e, sp = e.x.__stack_pointer, keep = sp.value; this.load(from, state); if (gone?.()) return false; this.drawn = false; e.part = part; e.x.setWide(wide); try { if (!noStep) e.x.stepPart(game, part, early); e.x.callIrq(0x8c01b834, game); for (let n = 0; !this.drawn && n < 6; n++) e.device.wait(); return this.drawn; } finally { sp.value = keep; } }
}
// ---- worker. The page hands it two ports: `jobs` from the game, `pictures` to the painter. A job: seq, which = the buffer that holds the copy, state, game, due = time of the picture before the step (0: no matter), parts of the step to draw
if (globalThis.WorkerGlobalScope && self.name === 'between') { let b, hand, bases, seqs, simF, simU, inject, slotWords = 0, bad = 0; const clock = () => performance.timeOrigin + performance.now(), stat = { made: 0, late: 0, stale: 0, ms: 0 }; onmessage = ({ data: { jobs, pictures } }) => { setInterval(() => { postMessage({ cmd: 'helped', ...stat }); stat.made = stat.late = stat.stale = stat.ms = 0; }, 1000);
  jobs.onmessage = async ({ data: { init, job } }) => { try {
    if (init) { bases = init.buffers.map(x => { if (x instanceof WebAssembly.Memory) { const u = new Uint8Array(x.buffer); u.mem = x; u.hashAt = init.hashAt; return u; } return new Uint8Array(x); }); seqs = new Int32Array(init.seq); hand = new Hand(pictures, 3, false); b = await new Between({ wasm: init.wasm, sinTable: new Uint32Array(init.sin) }).init(); b.e.midnight = !!init.midnight; if (init.simRing) { const br = await import('./bridge.js'); inject = br.injectSim; slotWords = br.SIM_SLOT_WORDS; simF = new Float32Array(init.simRing); simU = new Uint32Array(init.simRing); } jobs.postMessage('ready'); return; }
    const { seq, which, state, game, due, of, parts, pack, wide, simSlot, noStep } = job, gone = () => Atomics.load(seqs, which) !== seq; b.e.pack = pack; // `gone`: the game has moved on and uses the buffer again
    if (simSlot != null && simF) { const off = simSlot * slotWords; if (noStep) { b.e.step = null; b.e.simView = { f32: simF, u32: simU, off, nCars: simU[off + 2] }; } else { b.e.simView = null; b.e.step = () => { inject(b.e, simF, simU, off); }; } } else { b.e.step = null; b.e.simView = null; }
    for (const k of parts) { const at = due && due + k / of * STEP, t = clock(); if (gone()) { stat.stale++; return; } if (at && t > at + 4) { stat.late++; continue; } const ok = b.draw(bases[which], state, game, k / of, gone, 1, wide, !!noStep); if (ok && hand.send(b.e.device.ta, { due: at, between: 1 })) { stat.made++; stat.ms += clock() - t; } } bad = 0;
  } catch (e) { if (++bad > 20) { postMessage({ cmd: 'error', message: e.message, stack: e.stack }); close(); } } }; }; }
