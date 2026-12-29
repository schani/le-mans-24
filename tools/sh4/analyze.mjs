// Function discovery, CFG recovery, RTTI/vtable recovery -> build/db.json
import fs from 'node:fs'; import { decode, target } from './decode.mjs'; import * as I from './image.mjs';
const { u32, u16, s16, inImg, hex, cstr, BASE, END } = I;
const CODE_END = 0x8c1cc000; // everything above is data
const isCode = a => I.isCodeA(a) && !(a & 1), isCode1 = a => a >= BASE && a < CODE_END && !(a & 1);
const cov = ['build/cov_race.bin', 'build/cov_all.bin'].filter(f => fs.existsSync(I.root + '/' + f)).map(f => { const b = fs.readFileSync(I.root + '/' + f); return new Uint32Array(b.buffer, b.byteOffset, b.length >> 2); });
const covered = a => cov.some(c => c[(a & 0xffffff) >> 1] > 0);
// ---- RTTI / vtables: [typeinfo*, thisOffset, fn...] ; typeinfo = { name*, bases* } ; bases = list of {baseTypeinfo*, off, ...}
const printable = s => s.length > 1 && s.length < 200 && /^[A-Za-z_][\w<>:, *&()\-]*$/.test(s);
const tiName = a => { if (!inImg(a) || a & 3 || a < CODE_END) return null; const n = u32(a); if (!inImg(n) || n < CODE_END) return null; const s = cstr(n); return printable(s) ? s : null; };
const classes = {}; const vtables = {}; const seeds = new Set();
for (let a = CODE_END; a + 12 <= END; a += 4) {
  const ti = u32(a), off = u32(a + 4), f0 = u32(a + 8);
  if (!(off === 0 || (off >= 0xffff0000) || off < 0x10000)) continue;
  if (!isCode1(f0) && f0 !== 0) continue;
  const nm = tiName(ti); if (!nm) continue;
  const fns = []; let p = a + 8; while (p + 4 <= END && (isCode1(u32(p)))) { fns.push(u32(p)); p += 4; }
  if (!fns.length) continue;
  vtables[a + 8] = { name: nm, ti, off: off | 0, fns }; fns.forEach(f => seeds.add(f));
}
for (const k in vtables) { const v = vtables[k]; const c = (classes[v.name] ??= { ti: v.ti, bases: [], vt: [] }); c.vt.push(+k);
  if (!c.done) { c.done = 1; let b = u32(v.ti + 4); if (inImg(b)) for (let q = b, n = 0; n < 8; n++, q += 4) { const e = u32(q); if (!e || !inImg(e)) break; const s = tiName(e) ?? (inImg(e) && inImg(u32(e)) ? tiName(u32(e)) : null); if (!s) break; if (s !== v.name && !c.bases.includes(s)) c.bases.push(s); } } }
for (let a = CODE_END; a + 4 <= END; a += 4) { const v = u32(a); if (isCode(v) && v !== 0x8c010000 && (isCode1(v) || covered(v))) { const w = u16(v); // plausible function pointer in data
  seeds.add(v); } }
// ---- CFG
const funcs = new Map(); const queue = []; const unresolved = [];
const addFn = (a, why) => { if (isCode(a) && !funcs.has(a)) { funcs.set(a, { start: a, why }); queue.push(a); } };
const entry = 0x8c010000 + 0x800; // startup
function litReg(blockIns, reg, idx = blockIns.length) { // find constant loaded in reg by scanning backwards in straight-line code
  for (let k = idx - 1; k >= 0; k--) { const { ins, pc } = blockIns[k]; if (!ins) return null;
    if (ins.n === reg && ins.o === 'mov.l@pc,rn') return u32(target(ins, pc));
    if (ins.n === reg && ins.o === 'mov.w@pc,rn') return s16(target(ins, pc));
    if (writes(ins, reg)) return ins.o === 'mov' ? litReg(blockIns, ins.m, k) : null; }
  return null;
}
export function writes(ins, r) { const o = ins.o;
  if (/^mov\.[bwl]@rm\+,rn$/.test(o) || o === 'fmov@rm+,fn') { if (ins.m === r) return true; }
  if (/^(cmp|tst|fmov@|f(add|sub|mul|div|cmp|mac|sts|lds|loat|trc|neg|abs|sqrt|srra|ldi|cnv|ipr|tr|sch|rch|sca)|div0|b[tf]|pref|ocb|lds\.(?!l)|ldc\.(?!l)|jsr|jmp|bra|bsr|mul|dmul|clr|set|nop|rt)/.test(o) && !/^(tst\.b#)/.test(o)) return false;
  if (/,@r0?n$|,@dn$/.test(o) || o === 'fmovfm,@rn' || o === 'fmovfm,@r0n') return false;
  if (/,@-rn$/.test(o) || /^st[sc]\.l/.test(o) || /^ld[sc]\.l/.test(o)) return (ins.n ?? 0) === r;
  if (/,r0$/.test(o) || o === 'mova' || /^(and|or|xor)#$/.test(o)) return r === 0;
  if (/@gbr$/.test(o) || /\.b#$/.test(o)) return false;
  return ins.n === r;
}
function analyzeFn(fn) {
  const leaders = new Set([fn.start]), work = [fn.start], seen = new Map(); // pc -> ins
  const calls = [], tails = [], switches = {}, lits = new Set(); const edges = new Map(); let bad = null;
  while (work.length) {
    let pc = work.pop(); const line = [];
    // rebuild preceding straight-line context for constant lookup
    while (true) {
      if (seen.has(pc)) { break; }
      if (!isCode(pc)) { bad = 'ran out ' + hex(pc); break; }
      const ins = decode(u16(pc)); if (!ins || ins.o === 'nop0') { if (line.slice(-5).some(x => x.ins.o === 'jsr')) edges.set(pc, []); /* after a call that never returns */ else bad = 'illegal at ' + hex(pc); break; }
      seen.set(pc, ins); line.push({ pc, ins });
      if (ins.o === 'mov.l@pc,rn' || ins.o === 'mov.w@pc,rn' || ins.o === 'mova') lits.add(target(ins, pc));
      const o = ins.o;
      if (ins.delay) {
        const di = decode(u16(pc + 2)); seen.set(pc + 2, di); if (!di) { bad = 'illegal delay ' + hex(pc); break; }
        if (di.o === 'mov.l@pc,rn' || di.o === 'mov.w@pc,rn' || di.o === 'mova') lits.add(target(di, pc + 2));
        if (o === 'bt/s' || o === 'bf/s') { const t = target(ins, pc); leaders.add(t); leaders.add(pc + 4); work.push(t); edges.set(pc, [t, pc + 4]); line.push({ pc: pc + 2, ins: di }); pc += 4; continue; }
        if (o === 'bra') { const t = target(ins, pc); if (funcs.has(t) && t !== fn.start && !fn.own?.has(t)) { tails.push([pc, t]); break; } leaders.add(t); work.push(t); edges.set(pc, [t]); break; }
        if (o === 'bsr') { const t = target(ins, pc); calls.push([pc, t]); addFn(t, 'bsr'); line.push({ pc: pc + 2, ins: di }); pc += 4; continue; }
        if (o === 'jsr') { const t = litReg(fullLine(seen, line, pc), ins.n); calls.push([pc, t]); if (t) addFn(t, 'jsr'); line.push({ pc: pc + 2, ins: di }); pc += 4; continue; }
        if (o === 'jmp') { const t = litReg(fullLine(seen, line, pc), ins.n); const sw = !t && findJumpTable(seen, pc, ins.n); if (sw) { switches[pc] = sw; for (const x of sw.targets) { leaders.add(x); work.push(x); } edges.set(pc, sw.targets); break; } if (t > fn.start && t - fn.start < 0x4000) { const L = fullLine(seen, line, pc); let pushes = false, pops = false; for (let p = fn.start, n = 0; n < 24 && seen.has(p); n++, p += 2) if (seen.get(p).o === 'sts.l.pr') pushes = true; for (const { ins: i } of L.slice(-16)) if (i.o === 'lds.l.pr') pops = true; if (pushes && !pops && !funcs.has(t)) { leaders.add(t); work.push(t); edges.set(pc, [t]); farJumps.push([pc, t]); (fn.far ??= {})[pc] = t; break; } }
          tails.push([pc, t]); if (t) addFn(t, 'jmp'); break; }
        if (o === 'braf' || o === 'bsrf') { const sw = findSwitch(seen, pc, ins.n, di); if (sw) { switches[pc] = sw; for (const t of sw.targets) { leaders.add(t); work.push(t); } edges.set(pc, sw.targets); } else unresolved.push([hex(fn.start), hex(pc), o]); break; }
        if (o === 'rts' || o === 'rte') { edges.set(pc, []); break; }
      }
      if (o === 'bt' || o === 'bf') { const t = target(ins, pc); leaders.add(t); leaders.add(pc + 2); work.push(t); edges.set(pc, [t, pc + 2]); pc += 2; continue; }
      pc += 2;
    }
  }
  fn.ins = seen; fn.leaders = leaders; fn.calls = calls; fn.tails = tails; fn.switches = switches; fn.bad = bad; fn.lits = lits; fn.edges = edges;
  let end = fn.start; for (const p of seen.keys()) end = Math.max(end, p + 2); fn.end = end;
}
const farJumps = [];
function fullLine(seen, line, pc) { const r = []; for (let p = pc - 2, n = 0; n < 60 && seen.has(p); p -= 2, n++) { r.unshift({ pc: p, ins: seen.get(p) }); } // delay slot may set too, ignored
  return r; }
function findJumpTable(seen, pc, reg) { // mova tbl,r0 ; mov.l @(r0,rX),rY ; jmp @rY  with absolute addresses; the table ends where the first case begins
  let tbl = null, w = false; for (let n = 0, p = pc - 2; n < 12 && seen.has(p); n++, p -= 2) { const i = seen.get(p); if (!w && i.o === 'mov.l@r0m,rn' && i.n === reg) w = true; else if (w && i.o === 'mova') { tbl = target(i, p); break; } else if (!w && writes(i, reg)) return null; }
  if (!tbl) return null; const targets = []; let lim = Infinity; for (let a = tbl; a < lim && targets.length < 256; a += 4) { const t = u32(a); if (!isCode(t) || Math.abs(t - pc) > 0x4000) break; targets.push(t); if (t > tbl) lim = Math.min(lim, t); }
  return targets.length ? { tbl, cnt: targets.length, size: 4, targets } : null; }
function findSwitch(seen, pc, reg, delayIns) {
  // SHC pattern: mova tbl,r0 ; mov.w/mov.b @(r0,rX),rY ; (extu/ add..) ; braf rY ; nop   -- table entries relative to braf+4 or to table
  let tbl = null, w = null, p = pc - 2, cmp = null, shifts = 0, extu = false; const back = [];
  for (let n = 0; n < 16 && seen.has(p); n++, p -= 2) back.push([p, seen.get(p)]);
  for (const [q, i] of back) {
    if (!w && /^mov\.[bwl]@r0m,rn$/.test(i.o)) w = { size: i.o[4], q };
    if (i.o === 'extu.b' || i.o === 'extu.w') extu = true;
    if (!tbl && i.o === 'mova') { tbl = target(i, q); }
    if (tbl && w) break;
  }
  if (!tbl || !w) return null;
  // bound: find cmp/hi or cmp/hs with literal before
  let bound = null; let q = Math.min(...back.map(b => b[0])); const cand = [];
  for (let p2 = pc - 2, n = 0; n < 24; n++, p2 -= 2) { const i = decode(u16(p2)); if (!i) break; if (/^cmp\/(hi|hs|gt|ge)$/.test(i.o)) { const m = i.m, nn = i.n; for (let p3 = p2 - 2, k = 0; k < 24; k++, p3 -= 2) { const j = decode(u16(p3)); if (!j) break; if (j.o === 'mov#' && (j.n === m || j.n === nn)) { bound = { v: j.i, op: i.o }; break; } if (j.o === 'mov.w@pc,rn' && (j.n === m || j.n === nn)) { bound = { v: s16(target(j, p3)), op: i.o }; break; } } break; } }
  if (!bound) return null;
  const cnt = bound.v + (/hi|gt/.test(bound.op) ? 1 : 0); const targets = []; const sz = { b: 1, w: 2, l: 4 }[w.size];
  const shl = back.some(([q2, i]) => q2 > w.q && (i.o === 'shll' || i.o === 'shal'));
  for (let k = 0; k < cnt; k++) { let e = sz === 2 ? (s16(tbl + k * 2)) : sz === 4 ? (u32(tbl + k * 4) | 0) : (extu ? I.u8(tbl + k) : (I.u8(tbl + k) << 24 >> 24)); if (extu && sz === 2) e &= 0xffff; if (shl) e *= 2; targets.push(pc + 4 + e); }
  if (targets.some(t => !isCode(t) || Math.abs(t - pc) > 0x4000)) return null;
  return { tbl, cnt, size: sz, targets };
}
addFn(0x8c010810 & ~1, 'startup');
const startLit = u32(0x8c010020); // jump target at image head
for (const s of seeds) addFn(s, 'data');
const drain = () => { while (queue.length) { const a = queue.shift(); analyzeFn(funcs.get(a)); } };
drain();
// covered code outside any known function -> new seeds
{ const owned = new Uint8Array(0x800000), done = new Set(); const own = () => { for (const f of funcs.values()) if (!done.has(f)) { done.add(f); for (const p of f.ins.keys()) owned[(p & 0xffffff) >> 1] = 1; } }; own();
  // lowest address first, so that a function's entry is found before its interior blocks
  for (let a = BASE; a < I.CODE2[1]; a += 2) if (isCode(a) && !owned[(a & 0xffffff) >> 1] && covered(a) && !covered(a - 2)) { addFn(a, 'cov'); drain(); own(); } }
// code addresses found in literal pools (callbacks, element constructors passed to runtime helpers)
{ const owned = new Uint8Array(0x800000), done = new Set(); let n = 0; for (const f of funcs.values()) for (const l of f.lits) owned[(l & 0xffffff) >> 1] = 1; for (let ch = true; ch;) { ch = false; for (const f of [...funcs.values()]) if (!done.has(f)) { done.add(f); ch = true; for (const p of f.ins.keys()) owned[(p & 0xffffff) >> 1] = 1; }
    for (const f of [...funcs.values()]) for (const t0 of f.lits) if (!(t0 & 3) && I.inImg(t0)) { const c = u32(t0); if (isCode(c) && !(c & 1) && !owned[(c & 0xffffff) >> 1] && !funcs.has(c)) { addFn(c, 'lit'); drain(); n++; ch = true; } } }
  console.log('functions from literals', n); }
// data seeds that are bogus: those with illegal instructions and never covered
for (const [a, f] of funcs) if (f.bad && (f.why === 'data' || f.why === 'lit') || (a >= CODE_END && f.bad)) funcs.delete(a);
const out = { classes, vtables, funcs: {} };
for (const [a, f] of [...funcs].sort((x, y) => x[0] - y[0])) out.funcs[a] = { why: f.why, end: f.end, n: f.ins.size, bad: f.bad, calls: f.calls, tails: f.tails, far: f.far, switches: f.switches, leaders: [...f.leaders].sort((x, y) => x - y), pcs: undefined, cov: cov.map(c => c[(a & 0xffffff) >> 1]) };
fs.writeFileSync(I.root + '/build/db.json', JSON.stringify(out));
console.log('functions', funcs.size, 'vtables', Object.keys(vtables).length, 'classes', Object.keys(classes).length, 'unresolved braf', unresolved.length, 'bad', [...funcs.values()].filter(f => f.bad).length);
const cv = [...funcs.values()].filter(f => cov[0]?.[(f.start & 0xffffff) >> 1]); console.log('race functions', cv.length, 'insns', cv.reduce((s, f) => s + f.ins.size, 0));
console.log(unresolved.slice(0, 12)); console.log([...funcs.values()].filter(f => f.bad).slice(0, 12).map(f => hex(f.start) + ' ' + f.why + ' ' + f.bad));
console.log('far jumps inside functions', farJumps.length, farJumps.map(x => x.map(hex).join('>')).join(' '));
// list of indirect call sites for the oracle's `icalls` tracer
const ic = []; for (const f of funcs.values()) { for (const [pc, t] of f.calls) if (!t) ic.push(hex(pc)); for (const [pc, t] of f.tails) if (!t) ic.push(hex(pc)); }
fs.writeFileSync(I.root + '/build/icalls.txt', ic.join('\n') + '\n'); console.log('indirect call sites', ic.length);
