// Host side of the engine: memory image, disc file system, device registers. Runs in the browser and in Node (tests).
import { Device } from './device.js'; import { Lists } from './ta.js';
const SECTOR_MS = +(globalThis.process?.env.SECTOR ?? 3); // loading: average time for reading and unpacking 2048 bytes, measured
export const HEAP = 0x1000000, VRAM = HEAP + 0x3000000, SRAM = HEAP + 0x1100000;
export const hex = a => (a >>> 0).toString(16).padStart(8, '0');
export class Engine {
  // opts: { wasm, disc, sinTable, overrides: {path: Uint8Array}, log, frame(engine) -> promise|void, suspending: bool, pvr, audio, pad() }
  constructor(opts) { Object.assign(this, { log: console.log, overrides: {}, pages: 2048 }, opts); this.memory = new WebAssembly.Memory({ initial: this.pages, maximum: this.pages }); this.u8 = new Uint8Array(this.memory.buffer); this.u16 = new Uint16Array(this.memory.buffer); this.u32 = new Uint32Array(this.memory.buffer); this.f32 = new Float32Array(this.memory.buffer);
    this.handles = new Map(); this.nextHandle = 0x1000; this.cwd = '/'; this.chains = new Map(); this.skipChains = new Set([0x8c21db30, 0x8c218148, 0x8c219188, 0x8c21812e]); // clock, disc and controller servers: done by the host
    this.regs = new Map(); this.frames = 0; this.device = new Device(this); const ini = this.overrides['/LEMANS.INI']; this.manual = !!ini && /^# gears manual$/m.test(new TextDecoder().decode(ini)); }
  // Manual gears: the original can do them, but only its own menu can switch them on ("Transmission": the word 0xc in the set-up of the player's car, 1 automatic, 0 manual). A line "# gears manual" in LEMANS.INI, a comment for the game, does the same here. Called with every vertical blank, until the set-up is there, long before the car is made.
  gears() { const w = a => a >>> 24 === 0x8c ? this.r32(a) >>> 0 : 0, game = w(0x8c2ab468), setup = game && w(w(w(game + 0x48)) + 8); if (setup >>> 24 !== 0x8c) return; this.x.touch?.(this.ptr(setup + 0xc), 4); this.w32(setup + 0xc, 0); this.manual = false; }
  phys(a) { const t = a >>> 24 & 0x1f; return t >= 0x0c && t <= 0x0f ? HEAP + (a & 0xffffff) : t === 4 || t === 5 ? VRAM + (a & 0x17fffff) : (() => { throw new Error('phys ' + hex(a)); })(); }
  srm(a) { return SRAM + (a & 0x1fffff); }
  win32(a) { return this.u32[this.win(a) >> 2]; }
  ptr(a) { return HEAP + (a & 0xffffff); } r32(a) { return this.u32[this.ptr(a) >> 2]; } w32(a, v) { this.u32[this.ptr(a) >> 2] = v; } rf(a) { return this.f32[this.ptr(a) >> 2]; } r8(a) { return this.u8[this.ptr(a)]; }
  str(a) { let p = this.ptr(a), s = ''; while (this.u8[p]) s += String.fromCharCode(this.u8[p++]); return s; } cstr(p) { let s = ''; while (this.u8[p]) s += String.fromCharCode(this.u8[p++]); return s; }
  path(p, dir = this.cwd) { p = p.replace(/\\/g, '/').toUpperCase(); let parts = p.startsWith('/') ? [] : dir.split('/').filter(Boolean); for (const x of p.split('/')) if (x === '..') parts.pop(); else if (x && x !== '.') parts.push(x); return '/' + parts.join('/'); }
  file(p) { const o = this.overrides[p]; if (o) return { data: o, size: o.length }; return this.disc.files.get(p); }
  gd(op, a, b, c) { const dirPath = p => p === '/' ? '/' : p + '/';
    switch (op) {
      case 0: this.handles.set(a, { dir: '/', max: b }); return a; // create directory handle
      case 1: { const p = dirPath(this.path(this.str(a))); if (!this.disc.dirs.has(p)) return -3; this.cwd = p; return 0; }
      case 2: this.handles.delete(a); return 0;
      case 3: return this.handles.get(a).f.size;
      case 4: { const h = this.handles.get(a); h.pos = c === 0 ? b : c === 1 ? h.pos + b : Math.ceil(h.f.size / 2048) + b; return 0; }
      case 5: { const h = this.handles.get(a), f = h.f, pos = h.pos, dst = this.ptr(c); h.pos += b; const n = Math.min(b, Math.ceil(f.size / 2048) - pos); if (n <= 0) return b; if (this.r32(0x8c26d010)) { this.loaded = (this.loaded ?? 0) + n; this.device.spend(n * SECTOR_MS); }
        const put = d => { this.x.touch?.(dst, d.length); this.u8.set(d, dst); return b; }; if (f.data) return put(f.data.subarray(pos * 2048, (pos + n) * 2048)); const r = this.suspending ? this.disc.read(f.lba + pos, n) : this.disc.readSync(f.lba + pos, n); return r instanceof Promise ? r.then(put) : put(r); }
      case 6: { const p = dirPath(this.path(this.str(a))); if (!this.disc.dirs.has(p)) return -3; const max = this.handles.get(b)?.max ?? 32; if (this.disc.entries(p) + 2 > max) return -12; this.handles.set(b, { dir: p, max }); return 0; } // -12 = table too small (the entries . and .. count too)
      case 7: this.cwd = this.handles.get(a).dir; return 0;
      case 8: { const p = this.path(this.str(a), b ? this.handles.get(b).dir : this.cwd); const f = this.file(p); if (this.trace) this.log('open', p, f ? f.size : 'missing'); if (!f) return 0; const h = this.nextHandle++; this.handles.set(h, { f, pos: 0, p }); return h; }
    } }
  // device registers: windows of plain memory at a05f0000 (system, graphics) and a0700000 (sound); `device` hooks give some of them behaviour
  win(a) { return a - 0xa05f0000 < 0x10000 && a >= 0xa05f0000 ? HEAP + 0x1400000 + (a & 0xffff) : a - 0xa0700000 < 0x20000 && a >= 0xa0700000 ? HEAP + 0x1410000 + (a & 0x1ffff) : 0; }
  hwRead(a, n) { a >>>= 0; const v = this.device?.read(a, n); if (v !== undefined) return v; const w = this.win(a); if (w) return n === 4 ? this.u32[w >> 2] : n === 2 ? this.u16[w >> 1] : this.u8[w]; if (!this.regs.has(a)) { this.regs.set(a, 0); if (this.trace) this.log('hw read', hex(a), n); } return this.regs.get(a); }
  hwWrite(a, v, n) { a >>>= 0; if (this.device?.write(a, v >>> 0, n)) return; const w = this.win(a); if (w) { if (n === 4) this.u32[w >> 2] = v; else if (n === 2) this.u16[w >> 1] = v; else this.u8[w] = v; return; } if (!this.regs.has(a) && this.trace) this.log('hw write', hex(a), hex(v), n); this.regs.set(a, v >>> 0); }
  async init() {
    const env = { memory: this.memory, js_log: (s, a, b, c) => this.log(this.cstr(s), hex(a), hex(b), hex(c)), js_fatal: (s, a, b) => { throw new Error(`${this.cstr(s)} ${hex(a)} ${hex(b)}`); },
      hwRead: (a, n) => this.hwRead(a, n), hwWrite: (a, v, n) => this.hwWrite(a, v, n), js_ta: p => this.device.direct?.(p), js_lists: b => this.device.lists(b), js_step: g => this.step?.(g), js_draw: g => this.draw?.(g), js_gd: (op, a, b, c) => this.gd(op, a, b, c), js_pad: () => this.writePad(), js_rumble: (unit, op, w) => { this.packReply = 0x00020007; this.rumble?.(op, w >>> 0); }, js_exit: code => { throw new Error('exit ' + code); },
      js_timer: () => this.device.timer(), js_irq: h => { this.device.handler = h; }, js_wait: () => this.device.wait(), js_pump: () => { this.device.pump(); }, js_chain: (op, ev, fn, arg) => { if (op === 1) this.chains.set(fn ^ ev << 4, { ev, fn, arg }); else if (op === 0) this.chains.delete(ev); else this.chain(ev); }, ...this.imports };
    const S = this.suspending && WebAssembly.Suspending; if (S) for (const k of ['js_gd', 'js_wait']) if (env[k]) env[k] = new S(env[k]);
    const mod = this.wasm instanceof WebAssembly.Module ? this.wasm : new WebAssembly.Module(this.wasm); for (const i of WebAssembly.Module.imports(mod)) if (!(i.name in env)) throw new Error('missing import ' + i.name);
    this.x = new WebAssembly.Instance(mod, { env }).exports; this.x.initNatives(); this.x.soundReset(); if (this.x.taHead) this.device.ta = new Lists(this); this.u32.set(this.sinTable, this.x.sinTable.value >> 2);
    // memory as the loader leaves it: program image, a marked stack, everything else clear
    this.u8.set(await this.disc.load('/LEMANS24.BIN'), this.ptr(0x8c010000)); for (let a = 0x8c00c000; a < 0x8c00f400; a += 4) this.w32(a, 0x41474553); this.poke(0x8c212c90, '\\LEMANS24.BIN\0\0'); { const t = this.device.rtc; this.u32[this.win(0xa0710000) >> 2] = t >>> 16; this.u32[this.win(0xa0710004) >> 2] = t & 0xffff; } this.w32(0x8c00f808, this.language ?? 1); this.setup?.(this); return this; }
  // The controller in port A, as its peripheral-bus replies would appear in memory: device information, status, and the button/trigger/stick frame.
  // `pad` = { buttons (bit set = pressed: 1 B, 2 A, 3 Start, 4 Up, 5 Down, 6 Left, 7 Right, 9 Y, 10 X), rt, lt, x, y (0..255) }
  // With `pack`, a vibration pack in its second slot; its last reply is its description, and after the first command an acknowledgement.
  writePad() { const p = this.pad?.() ?? {}, put = (a, w) => { this.x.touch?.(this.ptr(a), w.length * 4); w.forEach((v, i) => this.w32(a + i * 4, v)); }, FRAME = 0x8c00f900;
    put(0x8c2b9984, INFO); put(0x8c2b88f8, [0x101, this.pack ? 0x03220008 : 0x03200008, FRAME]); if (this.pack) { put(0x8c2b9a74, PACK); put(0x8c2b8928, [0x101, this.packReply ?? 0x1c020005, FRAME + 0x40]); } put(FRAME, [0x03200008, 0x01000000, ~(p.buttons ?? 0) & 0xffff | (p.rt ?? 0) << 16 | (p.lt ?? 0) << 24, (p.x ?? 128) | (p.y ?? 128) << 8 | 0x80800000]); }
  chain(ev) { for (const c of [...this.chains.values()]) if (c.ev === ev && !this.skipChains.has(c.fn >>> 0)) this.x.callIrq(c.fn, c.arg); } // run the handlers registered for an event
  poke(a, s) { for (let i = 0; i < s.length; i++) this.u8[this.ptr(a + i)] = s.charCodeAt(i); }
  run() { const sp = 0x8c00f3fc; return this.suspending ? WebAssembly.promising(this.x.runMain)(sp) : this.x.runMain(sp); }
}
const INFO = [1, 0xfe060f00, 0, 0, 0xff01, ...new Uint32Array(new TextEncoder().encode('Dreamcast Controller'.padEnd(30) + '\0\0' + 'Produced By or Under License From SEGA ENTERPRISES,LTD.'.padEnd(60) + '\xff\0\0\0').slice(0, 92).buffer), 0, 0x01f401ae];
const PACK = [0x100, 0x101, 0, 0, 0xff00, ...new Uint32Array(new TextEncoder().encode('Puru Puru Pack'.padEnd(30) + '\0\0' + 'Produced By or Under License From SEGA ENTERPRISES,LTD.'.padEnd(60)).buffer), 0, 0x064000c8]; // the vibration pack
