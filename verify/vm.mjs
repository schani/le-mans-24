// Loads build/verify.wasm (generated engine code + SH-4 interpreter of the original) and machine snapshots.
import fs from 'node:fs'; import path from 'node:path'; import { sinTable } from './fsca.mjs';
export const root = path.resolve(import.meta.dirname, '..'); export const HEAP = 0x1000000, SHADOW = 0x3000000;
export const hex = a => (a >>> 0).toString(16).padStart(8, '0');
export async function makeVM(opt = {}) {
  const memory = new WebAssembly.Memory({ initial: 4096, maximum: 4096 }); const u8 = new Uint8Array(memory.buffer), u32 = new Uint32Array(memory.buffer), f32 = new Float32Array(memory.buffer);
  const cstr = p => { let s = ''; while (u8[p]) s += String.fromCharCode(u8[p++]); return s; }; const log = [];
  const hw = opt.hw ?? { read: () => 0, write: () => {} };
  const env = { memory, js_log: (s, a, b, c) => { const l = cstr(s) + ' ' + [a, b, c].map(hex).join(' '); if (log.length < 20000) log.push(l); if (!opt.quiet) console.log(l); }, hwRead: (a, n) => hw.read(a >>> 0, n), hwWrite: (a, v, n) => hw.write(a >>> 0, v >>> 0, n) };
  const mod = new WebAssembly.Module(fs.readFileSync(opt.wasm ?? root + '/build/verify.wasm')); for (const i of WebAssembly.Module.imports(mod)) if (!(i.name in env)) env[i.name] = i.name === 'js_fatal' ? (m, a, b, c) => { throw new Error(cstr(m) + ' ' + [a, b, c].map(hex).join(' ')); } : i.name.startsWith('host_hw') ? (i.name === 'host_hwRead' ? (a, n) => hw.read(a >>> 0, n) : (a, v, n) => hw.write(a >>> 0, v >>> 0, n)) : () => 0;
  const x = new WebAssembly.Instance(mod, { env }).exports; const g = n => x[n].value >>> 2;
  u32.set(sinTable(), g('sinTable')); u32[g('shadowPtr')] = SHADOW; x.initNatives();
  const vm = { x, u8, u32, f32, log, cstr, g, names: [], addr: new Map(),
    load(file) { const b = fs.readFileSync(file); const h = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 240)); u8.set(b.subarray(240), HEAP); return h; },
    enter(h) { const e = g('entry'); for (let i = 0; i < 16; i++) { u32[e + i] = h[i]; u32[e + 16 + i] = h[16 + i]; } u32.set(h.subarray(32, 48), x.xfPtr() >>> 2); },
    heap: u32.subarray(HEAP >> 2, (HEAP >> 2) + (4 << 20)) };
  const n = x.nNatives(); for (let i = 0; i < n; i++) { vm.names.push(cstr(x.nameOf(i))); vm.addr.set(x.addrOf(i) >>> 0, i); } return vm; }
export const readRam = f => { const b = fs.readFileSync(f); return new Uint32Array(b.buffer.slice(b.byteOffset + 240, b.byteOffset + b.length)); };
