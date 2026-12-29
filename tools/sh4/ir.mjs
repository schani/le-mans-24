// CFG construction + lifting of SH-4 instructions to an expression IR.
import fs from 'node:fs'; import { decode, target } from './decode.mjs'; import * as I from './image.mjs';
export const db = JSON.parse(fs.readFileSync(I.root + '/build/db.json'));
export const CODE_END = 0x8c1cc000;
const { u16, u32, s16, hex } = I;
// ---- expression constructors with light folding
export const C = v => ({ k: 'c', v: v | 0 });
export const CF = v => ({ k: 'cf', v });
export const R = r => ({ k: 'v', v: r });
export const isC = e => e.k === 'c';
export const op = (o, ...a) => fold({ k: 'op', o, a });
const VAR = [[0x8c0b01e0, 0x8c0b0240], [0x8c0b0b60, 0x8c0b0bc0], [0x8c15a2a0, 0x8c15a300], [0x8c15a360, 0x8c15a364]], isVar = v => VAR.some(([a, b]) => v >= a && v < b); // variables inside the code (hand-written assembly)
export const ld = (t, a) => { if (a.k === 'c') { const v = a.v >>> 0; if (v >= I.BASE && v < 0x8c1cc000 && !isVar(v)) { if (t === 'f32') return CF(I.f32(v)); if (t === 'i32') return C(I.u32(v)); if (t === 's16') return C(I.s16(v)); if (t === 'u16') return C(I.u16(v)); } } return { k: 'ld', t, a }; };
const cmpNeg = { '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>', '<u': '>=u', '>=u': '<u', '>u': '<=u', '<=u': '>u' };
export function not(e) {
  if (e.k === 'op') { if (e.o === '!') return e.a[0]; if (cmpNeg[e.o]) return op(cmpNeg[e.o], ...e.a); if (e.o === 'f==') return op('f!=', ...e.a); if (e.o === 'f!=') return op('f==', ...e.a); if (e.o === '&&') return op('||', not(e.a[0]), not(e.a[1])); if (e.o === '||') return op('&&', not(e.a[0]), not(e.a[1])); }
  if (e.k === 'c') return C(e.v ? 0 : 1);
  return { k: 'op', o: '!', a: [e] };
}
const isBool = e => e.k === 'op' && (cmpNeg[e.o] || /^(f[<>=!]=?|!|&&|\|\|)$/.test(e.o));
export function fold(e) {
  const { o, a } = e, [x, y] = a;
  if (a.length === 2 && isC(x) && isC(y)) { const p = x.v, q = y.v, pu = p >>> 0, qu = q >>> 0;
    switch (o) { case '+': return C(p + q); case '-': return C(p - q); case '*': return C(Math.imul(p, q)); case '&': return C(p & q); case '|': return C(p | q); case '^': return C(p ^ q); case '<<': return C(p << q); case '>>': return C(p >> q); case '>>>': return C(p >>> q);
      case '==': return C(p === q); case '!=': return C(p !== q); case '<': return C(p < q); case '>=': return C(p >= q); case '>': return C(p > q); case '<=': return C(p <= q); case '<u': return C(pu < qu); case '>=u': return C(pu >= qu); case '>u': return C(pu > qu); case '<=u': return C(pu <= qu); } }
  if (a.length === 1 && isC(x)) { if (o === 'neg') return C(-x.v); if (o === '~') return C(~x.v); if (o === 'zx8') return C(x.v & 255); if (o === 'zx16') return C(x.v & 65535); if (o === 'sx8') return C(x.v << 24 >> 24); if (o === 'sx16') return C(x.v << 16 >> 16); if (o === 'itof') return CF(x.v); if (o === 'i2f') { const b = Buffer.alloc(4); b.writeInt32LE(x.v); return CF(b.readFloatLE()); } }
  if (o === '+' || o === '-') {
    if (o === '-' && isC(y)) return op('+', x, C(-y.v));
    if (o === '+' && isC(x) && !isC(y)) return op('+', y, x);
    if (o === '+' && isC(y)) { if (y.v === 0) return x; if (x.k === 'op' && x.o === '+' && isC(x.a[1])) return op('+', x.a[0], C(x.a[1].v + y.v)); if (x.k === 'sp') return { k: 'sp', off: x.off + y.v }; }
    if (o === '+' && x.k === 'op' && x.o === '+' && isC(x.a[1])) return op('+', op('+', x.a[0], y), x.a[1]);
    if (o === '+' && y.k === 'op' && y.o === '+' && isC(y.a[1])) return op('+', op('+', x, y.a[0]), y.a[1]);
    if (o === '-' && isC(x) && x.v === 0) return op('neg', y);
  }
  if (o === '<<' && isC(y) && x.k === 'op' && x.o === '<<' && isC(x.a[1]) && x.a[1].v + y.v < 32) return op('<<', x.a[0], C(x.a[1].v + y.v));
  if (o === '>>>' && isC(y) && x.k === 'op' && x.o === '>>>' && isC(x.a[1]) && x.a[1].v + y.v < 32) return op('>>>', x.a[0], C(x.a[1].v + y.v));
  if (o === 'zx8' && x.k === 'ld' && x.t === 's8') return ld('u8', x.a);
  if (o === 'zx16' && x.k === 'ld' && x.t === 's16') return ld('u16', x.a);
  if ((o === 'zx8' || o === 'zx16') && isBool(x)) return x;
  if (o === 'zx8' && x.k === 'op' && (x.o === 'sx8' || x.o === 'zx8')) return op('zx8', x.a[0]);
  if (o === 'zx16' && x.k === 'op' && (x.o === 'sx16' || x.o === 'zx16')) return op('zx16', x.a[0]);
  if (o === 'i2f' && x.k === 'op' && x.o === 'f2i') return x.a[0];
  if (o === 'f2i' && x.k === 'op' && x.o === 'i2f') return x.a[0];
  if (o === 'i2f' && x.k === 'ld' && x.t === 'i32') return ld('f32', x.a);
  if (o === 'f2i' && x.k === 'ld' && x.t === 'f32') return ld('i32', x.a);
  if ((o === '==' || o === '!=') && isC(y) && isBool(x)) { if (y.v === 0) return o === '==' ? not(x) : x; if (y.v === 1) return o === '==' ? x : not(x); }
  if ((o === '==' || o === '!=') && isC(y) && y.v === 0 && x.k === 'op' && x.o === '-' ) return op(o, x.a[0], x.a[1]);
  if (o === '^' && isC(y) && y.v === 1 && isBool(x)) return not(x);
  if (o === '&' && isC(y) && y.v === 255 && x.k === 'ld' && x.t === 's8') return ld('u8', x.a);
  if (o === '&' && isC(y) && y.v === 65535 && x.k === 'ld' && x.t === 's16') return ld('u16', x.a);
  return e;
}
export const children = e => e.k === 'op' ? e.a : e.k === 'ld' ? [e.a] : e.k === 'call' ? [...(e.target ? [e.target] : []), ...e.args] : [];
export const mapE = (e, f) => { // bottom-up rewrite
  let r = e;
  if (e.k === 'op') { const a = e.a.map(x => mapE(x, f)); r = a.some((x, i) => x !== e.a[i]) ? fold({ ...e, a }) : e; }
  else if (e.k === 'ld') { const a = mapE(e.a, f); r = a !== e.a ? ld(e.t, a) : e; }
  else if (e.k === 'call') { const args = e.args.map(x => mapE(x, f)), target = e.target ? mapE(e.target, f) : e.target; r = { ...e, args, target }; }
  return f(r) ?? r;
};
export const walk = (e, f) => { f(e); for (const c of children(e)) walk(c, f); };
export const size = e => { let n = 0; walk(e, () => n++); return n; };
// ---- CFG
const fnStarts = new Set(Object.keys(db.funcs).map(Number));
export function cfg(addr) {
  const F = db.funcs[addr]; if (!F) throw new Error('no function ' + hex(addr));
  const leaders = new Set(F.leaders); const tails = new Map(F.tails); const blocks = new Map(); const work = [addr];
  while (work.length) {
    const s = work.pop(); if (blocks.has(s)) continue; const b = { start: s, ins: [], succ: [], term: null }; blocks.set(s, b);
    let pc = s;
    while (true) {
      const ins = decode(u16(pc)); if (!ins || ins.o === 'nop0') { b.term = { k: b.ins.slice(-5).some(x => x.ins.o === 'call') ? 'ret' : 'bad', pc }; break; }
      const o = ins.o;
      if (o === 'bt' || o === 'bf') { b.term = { k: 'if', neg: o === 'bf', pc, t: target(ins, pc), f: pc + 2 }; break; }
      if (o === 'bt/s' || o === 'bf/s') { b.ins.push({ pc, ins: { o: 'cond' } }, { pc: pc + 2, ins: decode(u16(pc + 2)) }); b.term = { k: 'if', neg: o === 'bf/s', pc, t: target(ins, pc), f: pc + 4, saved: true }; break; }
      if (o === 'bra') { const t = target(ins, pc); b.ins.push({ pc: pc + 2, ins: decode(u16(pc + 2)) }); if (tails.has(pc)) b.term = { k: 'tail', pc, target: t }; else b.term = { k: 'goto', pc, t }; break; }
      if (o === 'braf') { const sw = F.switches[pc]; b.ins.push({ pc, ins: { o: 'tgt', n: ins.n } }, { pc: pc + 2, ins: decode(u16(pc + 2)) }); b.term = sw ? { k: 'switch', pc, sw } : { k: 'bad', pc }; break; }
      if (o === 'rts') { b.ins.push({ pc: pc + 2, ins: decode(u16(pc + 2)) }); b.term = { k: 'ret', pc }; break; }
      if (o === 'rte') { b.term = { k: 'bad', pc }; break; }
      if (o === 'jmp') { b.ins.push({ pc, ins: { o: 'tgt', n: ins.n } }, { pc: pc + 2, ins: decode(u16(pc + 2)) }); b.term = F.far?.[pc] ? { k: 'goto', pc, t: F.far[pc] } : F.switches[pc] ? { k: 'switch', pc, sw: F.switches[pc] } : { k: 'tail', pc, target: tails.get(pc) ?? null }; break; }
      if (o === 'jsr' || o === 'bsr' || o === 'bsrf') { const tgt = o === 'bsr' ? target(ins, pc) : (F.calls.find(c => c[0] === pc)?.[1] ?? null);
        if (!tgt) b.ins.push({ pc, ins: { o: 'tgt', n: ins.n } }); b.ins.push({ pc: pc + 2, ins: decode(u16(pc + 2)) }, { pc, ins: { o: 'call', target: tgt } }); pc += 4; if (leaders.has(pc)) { b.term = { k: 'goto', t: pc }; break; } continue; }
      b.ins.push({ pc, ins }); pc += 2; if (leaders.has(pc)) { b.term = { k: 'goto', t: pc }; break; }
    }
    const t = b.term; b.succ = t.k === 'if' ? (t.t === t.f ? [t.t] : [t.t, t.f]) : t.k === 'goto' ? [t.t] : t.k === 'switch' ? [...new Set(t.sw.targets)] : [];
    for (const x of b.succ) work.push(x);
  }
  // switches: the block before guards the range, so there is no default target needed
  return { addr, F, blocks };
}
// ---- lifting. Each instruction -> list of {k:'def',v,e} | {k:'store',t,a,e} | {k:'call',...} using register names as variables.
const CLOB = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'T', 'macl', 'mach', 'fpul', ...Array.from({ length: 12 }, (_, i) => 'fr' + i)];
export { CLOB };
export function lift(ins, pc, st) { // st: { sz, fr } mode flags
  const { o, n, m, d, i } = ins, out = []; const r = x => R('r' + x), def = (v, e) => out.push({ k: 'def', v, e, pc }), store = (t, a, e) => out.push({ k: 'store', t, a, e, pc });
  const T = e => def('T', e), rn = r(n), rm = r(m);
  const fv = x => st.fr ? { k: 'ld', t: 'f32', a: { k: 'xf', i: x } } : R('fr' + x); const setf = (x, e) => st.fr ? out.push({ k: 'store', t: 'f32', a: { k: 'xf', i: x }, e, pc }) : def('fr' + x, e);
  const xv = x => st.fr ? R('fr' + x) : { k: 'ld', t: 'f32', a: { k: 'xf', i: x } }; const setx = (x, e) => st.fr ? def('fr' + x, e) : out.push({ k: 'store', t: 'f32', a: { k: 'xf', i: x }, e, pc });
  const unsup = () => out.push({ k: 'asm', o, n, m, pc });
  const loadT = { b: 's8', w: 's16', l: 'i32' }, storeT = { b: 'u8', w: 'u16', l: 'i32' }, SZ = { b: 1, w: 2, l: 4 };
  let mm;
  if ((mm = o.match(/^mov\.([bwl])@(.+),r[n0]$/)) || (mm = o.match(/^mov\.([bwl])@(.+),rn$/))) {
    const t = loadT[mm[1]], dst = /,r0$/.test(o) ? 0 : n;
    switch (mm[2]) { case 'rm': def('r' + dst, ld(t, rm)); break; case 'r0m': def('r' + dst, ld(t, op('+', rm, r(0)))); break; case 'dm': def('r' + dst, ld(t, op('+', rm, C(d)))); break;
      case 'rm+': { if (n === m) { def('r' + n, ld(t, rm)); } else { def('r' + n, ld(t, rm)); def('r' + m, op('+', rm, C(SZ[mm[1]]))); } break; }
      case 'pc': { const a = target(ins, pc); def('r' + n, isVar(a) ? { k: 'ld', t: 'i32', a: C(a) } : C(mm[1] === 'l' ? u32(a) : s16(a))); break; }
      case 'gbr': def('r0', ld(t, op('+', R('gbr'), C(d)))); break; default: unsup(); }
    return out;
  }
  if ((mm = o.match(/^mov\.([bwl])r([m0]),@(.+)$/))) {
    const t = storeT[mm[1]], src = mm[2] === '0' ? r(0) : rm;
    switch (mm[3]) { case 'rn': store(t, rn, src); break; case 'r0n': store(t, op('+', rn, r(0)), src); break; case 'dn': store(t, op('+', rn, C(d)), src); break;
      case '-rn': store(t, op('+', rn, C(-SZ[mm[1]])), src); def('r' + n, op('+', rn, C(-SZ[mm[1]]))); break; case 'gbr': store(t, op('+', R('gbr'), C(d)), r(0)); break; default: unsup(); }
    return out;
  }
  if (o.startsWith('fmov')) {
    if (o === 'fmov') { if (!st.sz) setf(n, fv(m)); else { const s = m & 1 ? xv : fv, t = n & 1 ? setx : setf; const e0 = s(m & 14), e1 = s((m & 14) + 1); t(n & 14, e0); t((n & 14) + 1, e1); } return out; }
    const isLoad = /,fn$/.test(o), reg = isLoad ? n : m; const sz = st.sz ? 8 : 4; let a;
    const get = x => st.sz ? (reg & 1 ? xv : fv)((reg & 14) + x) : fv(reg), set = (x, e) => st.sz ? (reg & 1 ? setx : setf)((reg & 14) + x, e) : setf(reg, e);
    if (isLoad) { a = o.includes('@r0m') ? op('+', rm, r(0)) : rm; for (let x = 0; x < sz / 4; x++) set(x, ld('f32', op('+', a, C(x * 4)))); if (o.includes('+')) def('r' + m, op('+', rm, C(sz))); }
    else { a = o.includes('@r0n') ? op('+', rn, r(0)) : o.includes('@-') ? op('+', rn, C(-sz)) : rn; for (let x = 0; x < sz / 4; x++) store('f32', op('+', a, C(x * 4)), get(x)); if (o.includes('@-')) def('r' + n, op('+', rn, C(-sz))); }
    return out;
  }
  switch (o) {
    case 'pref': out.push({ k: 'pref', a: rn, pc }); break;
    case 'nop': case 'nop0': case 'ocbi': case 'ocbp': case 'ocbwb': break;
    case 'mov': def('r' + n, rm); break; case 'mov#': def('r' + n, C(i)); break; case 'mova': def('r0', C(target(ins, pc))); break;
    case 'add': def('r' + n, op('+', rn, rm)); break; case 'add#': def('r' + n, op('+', rn, C(i))); break; case 'sub': def('r' + n, n === m ? C(0) : op('-', rn, rm)); break;
    case 'neg': def('r' + n, op('neg', rm)); break; case 'not': def('r' + n, op('~', rm)); break;
    case 'and': def('r' + n, op('&', rn, rm)); break; case 'or': def('r' + n, op('|', rn, rm)); break; case 'xor': def('r' + n, n === m ? C(0) : op('^', rn, rm)); break;
    case 'and#': def('r0', op('&', r(0), C(i))); break; case 'or#': def('r0', op('|', r(0), C(i))); break; case 'xor#': def('r0', op('^', r(0), C(i))); break;
    case 'tst': T(n === m ? op('==', rn, C(0)) : op('==', op('&', rn, rm), C(0))); break; case 'tst#': T(op('==', op('&', r(0), C(i)), C(0))); break;
    case 'cmp/eq': T(op('==', rn, rm)); break; case 'cmp/eq#': T(op('==', r(0), C(i))); break; case 'cmp/ge': T(op('>=', rn, rm)); break; case 'cmp/gt': T(op('>', rn, rm)); break; case 'cmp/hs': T(op('>=u', rn, rm)); break; case 'cmp/hi': T(op('>u', rn, rm)); break; case 'cmp/pz': T(op('>=', rn, C(0))); break; case 'cmp/pl': T(op('>', rn, C(0))); break;
    case 'cmp/str': T(op('cmpstr', rn, rm)); break;
    case 'dt': def('r' + n, op('+', rn, C(-1))); T(op('==', rn, C(0))); break;
    case 'movt': def('r' + n, R('T')); break; case 'clrt': T(C(0)); break; case 'sett': T(C(1)); break;
    case 'shll': case 'shal': T(op('>>>', rn, C(31))); def('r' + n, op('<<', rn, C(1))); break; case 'shll2': def('r' + n, op('<<', rn, C(2))); break; case 'shll8': def('r' + n, op('<<', rn, C(8))); break; case 'shll16': def('r' + n, op('<<', rn, C(16))); break;
    case 'shlr': T(op('&', rn, C(1))); def('r' + n, op('>>>', rn, C(1))); break; case 'shar': T(op('&', rn, C(1))); def('r' + n, op('>>', rn, C(1))); break; case 'shlr2': def('r' + n, op('>>>', rn, C(2))); break; case 'shlr8': def('r' + n, op('>>>', rn, C(8))); break; case 'shlr16': def('r' + n, op('>>>', rn, C(16))); break;
    case 'shad': def('r' + n, op('shad', rn, rm)); break; case 'shld': def('r' + n, op('shld', rn, rm)); break;
    case 'rotl': T(op('>>>', rn, C(31))); def('r' + n, op('rotl', rn, C(1))); break; case 'rotr': T(op('&', rn, C(1))); def('r' + n, op('rotl', rn, C(31))); break;
    case 'rotcl': out.push({ k: 'def', v: 'tmp', e: op('|', op('<<', rn, C(1)), R('T')), pc }); T(op('>>>', rn, C(31))); def('r' + n, R('tmp')); break;
    case 'rotcr': out.push({ k: 'def', v: 'tmp', e: op('|', op('>>>', rn, C(1)), op('<<', R('T'), C(31))), pc }); T(op('&', rn, C(1))); def('r' + n, R('tmp')); break;
    case 'extu.b': def('r' + n, op('zx8', rm)); break; case 'extu.w': def('r' + n, op('zx16', rm)); break; case 'exts.b': def('r' + n, op('sx8', rm)); break; case 'exts.w': def('r' + n, op('sx16', rm)); break;
    case 'swap.b': def('r' + n, op('swapb', rm)); break; case 'swap.w': def('r' + n, op('rotl', rm, C(16))); break; case 'xtrct': def('r' + n, op('|', op('<<', rm, C(16)), op('>>>', rn, C(16)))); break;
    case 'mul.l': def('macl', op('*', rn, rm)); break; case 'muls.w': def('macl', op('*', op('sx16', rn), op('sx16', rm))); break; case 'mulu.w': def('macl', op('*', op('zx16', rn), op('zx16', rm))); break;
    case 'dmuls.l': def('mach', op('mulhs', rn, rm)); def('macl', op('*', rn, rm)); break; case 'dmulu.l': def('mach', op('mulhu', rn, rm)); def('macl', op('*', rn, rm)); break;
    case 'sts.macl': def('r' + n, R('macl')); break; case 'sts.mach': def('r' + n, R('mach')); break; case 'lds.macl': def('macl', rn); break; case 'lds.mach': def('mach', rn); break;
    case 'sts.fpul': def('r' + n, R('fpul')); break; case 'lds.fpul': def('fpul', rn); break; case 'sts.pr': def('r' + n, R('pr')); break; case 'lds.pr': def('pr', rn); break;
    case 'sts.l.pr': store('i32', op('+', rn, C(-4)), R('pr')); def('r' + n, op('+', rn, C(-4))); break; case 'lds.l.pr': def('pr', ld('i32', rn)); def('r' + n, op('+', rn, C(4))); break;
    case 'sts.l.macl': case 'sts.l.mach': case 'sts.l.fpul': store('i32', op('+', rn, C(-4)), R(o.slice(6))); def('r' + n, op('+', rn, C(-4))); break; case 'lds.l.macl': case 'lds.l.mach': case 'lds.l.fpul': def(o.slice(6), ld('i32', rn)); def('r' + n, op('+', rn, C(4))); break;
    case 'addc': out.push({ k: 'def', v: 'tmp', e: op('+', op('+', rn, rm), R('T')), pc }); T(op('carry', rn, rm, R('T'))); def('r' + n, R('tmp')); break;
    case 'subc': if (n === m) { def('r' + n, op('neg', R('T'))); break; } out.push({ k: 'def', v: 'tmp', e: op('-', op('-', rn, rm), R('T')), pc }); T(op('borrow', rn, rm, R('T'))); def('r' + n, R('tmp')); break;
    case 'negc': out.push({ k: 'def', v: 'tmp', e: op('-', op('neg', rm), R('T')), pc }); T(op('borrow', C(0), rm, R('T'))); def('r' + n, R('tmp')); break;
    case 'stc.sr': def('r' + n, C(0x40000000)); break; case 'ldc.sr': break; case 'sts.fpscr': def('r' + n, C(0x40000)); break; case 'lds.fpscr': break; // no interrupts, fixed FPU mode
    case 'stc.gbr': def('r' + n, R('gbr')); break; case 'ldc.gbr': def('gbr', rn); break;
    case 'fadd': setf(n, op('f+', fv(n), fv(m))); break; case 'fsub': setf(n, op('f-', fv(n), fv(m))); break; case 'fmul': setf(n, op('f*', fv(n), fv(m))); break; case 'fdiv': setf(n, op('f/', fv(n), fv(m))); break;
    case 'fmac': setf(n, op('fma', fv(0), fv(m), fv(n))); break; case 'fneg': setf(n, op('fneg', fv(n))); break; case 'fabs': setf(n, op('fabs', fv(n))); break; case 'fsqrt': setf(n, op('fsqrt', fv(n))); break; case 'fsrra': setf(n, op('fsrra', fv(n))); break;
    case 'fldi0': setf(n, CF(0)); break; case 'fldi1': setf(n, CF(1)); break;
    case 'fcmp/eq': T(op('f==', fv(n), fv(m))); break; case 'fcmp/gt': T(op('f>', fv(n), fv(m))); break;
    case 'flds': def('fpul', op('f2i', fv(n))); break; case 'fsts': setf(n, op('i2f', R('fpul'))); break; case 'float': setf(n, op('itof', R('fpul'))); break; case 'ftrc': def('fpul', op('ftoi', fv(n))); break;
    case 'fipr': { const a = n & 12, b = (n & 3) << 2; setf(a + 3, op('fipr', ...[0, 1, 2, 3].map(x => fv(a + x)), ...[0, 1, 2, 3].map(x => fv(b + x)))); break; }
    case 'fsca': { const e = R('fpul'); setf(n * 2, op('fsin', e)); setf(n * 2 + 1, op('fcos', e)); break; }
    case 'ftrv': { const a = n << 2, v = [0, 1, 2, 3].map(x => fv(a + x)); for (let x = 0; x < 4; x++) out.push({ k: 'def', v: 'ft' + x, e: { k: 'op', o: 'ftrv' + x, a: v, xf: true }, pc }); for (let x = 0; x < 4; x++) setf(a + x, R('ft' + x)); break; }
    case 'frchg': st.fr = !st.fr; break; case 'fschg': st.sz = !st.sz; break;
    case 'cond': def('cond', R('T')); break; case 'tgt': def('tgt', rn); break;
    default: unsup();
  }
  return out;
}
