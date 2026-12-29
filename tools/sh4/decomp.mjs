// SH-4 -> C++ decompiler. usage: decomp.mjs <addr>... [--raw]
import fs from 'node:fs'; import { db, C, CF, R, op, not, ld, fold, mapE, walk, size, isC, children, CODE_END, CLOB } from './ir.mjs';
import { build, sigs, loadSigs, liveness, rpo, dyn, callArgs, clobbers } from './flow.mjs'; import * as I from './image.mjs';
import { types, fnInfo, fieldAt, globals, tyOf } from './types.mjs';
const { hex, u32, f32, inImg, cstr } = I;
loadSigs();
export const isF = r => /^(fr|ft|sf)/.test(r);
const ARGS = ['r4', 'r5', 'r6', 'r7', ...Array.from({ length: 8 }, (_, i) => 'fr' + (i + 4))];
export const argOrder = s => [...['r0', 'r1', 'r2', 'r3', 'fr0', 'fr1', 'fr2', 'fr3'].filter(r => s.has(r)), ...ARGS.filter(r => s.has(r))];
export function sigOf(addr) { const s = sigs.get(addr) ?? { args: new Set(['r4']), stack: 0, ret: new Set() }; const fi = fnInfo(addr); const args = new Set(s.args); if (fi?.args) { } return { args: argOrder(args), stack: s.stack, ret: [...s.ret], sk: s.sk ?? [], va: s.va }; }
const fresh = (() => { let n = 0; return () => ++n; })();
// ---------- SSA
function toSSA(F, liveOut) {
  const { blocks, order } = F; const idx = new Map(order.map((b, i) => [b, i]));
  // dominators
  const idom = new Map([[order[0], order[0]]]); let ch = true; const inter = (a, b) => { while (a !== b) { while (idx.get(a) > idx.get(b)) a = idom.get(a); while (idx.get(b) > idx.get(a)) b = idom.get(b); } return a; };
  while (ch) { ch = false; for (const b of order.slice(1)) { let n = null; for (const p of blocks.get(b).pred) if (idom.has(p)) n = n === null ? p : inter(p, n); if (n !== null && idom.get(b) !== n) { idom.set(b, n); ch = true; } } }
  const df = new Map(order.map(b => [b, new Set()])); for (const b of order) { const ps = blocks.get(b).pred; if (ps.length > 1 || b === order[0]) for (const p of ps) { let r = p; while (r !== idom.get(b) || (b === order[0] && r !== b)) { df.get(r).add(b); if (r === idom.get(r)) break; r = idom.get(r); } } }
  const inf = liveness(F, liveOut);
  const defs = new Map(); for (const b of order) for (const s of blocks.get(b).stmts) for (const v of s.k === 'def' ? [s.v] : s.k === 'call' ? clobbers(s.target) : []) { if (!defs.has(v)) defs.set(v, new Set()); defs.get(v).add(b); }
  for (const b of order) blocks.get(b).phi = new Map();
  for (const [v, bs] of defs) { const w = [...bs]; while (w.length) { const b = w.pop(); for (const d of df.get(b)) { const B = blocks.get(d); if (!B.phi.has(v) && inf.get(d).in.has(v)) { B.phi.set(v, null); if (!bs.has(d)) { bs.add(d); w.push(d); } } } } }
  const kids = new Map(order.map(b => [b, []])); for (const b of order.slice(1)) kids.get(idom.get(b)).push(b);
  const vars = new Map(); // id -> {reg, def, ty}
  const mk = (reg, def) => { const id = fresh(); vars.set(id, { id, reg, def }); return id; };
  const top = new Map(); const entry = new Map(); const get = v => { if (top.has(v)) return top.get(v); if (!entry.has(v)) entry.set(v, mk(v, { k: 'entry' })); return entry.get(v); };
  const ren = e => mapE(e, x => x.k === 'v' && typeof x.v === 'string' ? { k: 'v', v: get(x.v) } : x);
  for (const b of order) for (const v of blocks.get(b).phi.keys()) blocks.get(b).phi.set(v, mk(v, { k: 'phi', b, args: new Map() }));
  const go = b => { const B = blocks.get(b); const saved = []; const set = (v, id) => { saved.push([v, top.get(v)]); top.set(v, id); };
    for (const [v, id] of B.phi) set(v, id);
    const out = [];
    for (const s of B.stmts) {
      if (s.k === 'def') { const e = ren(s.e); const id = mk(s.v, null); const n = { k: 'def', id, e, pc: s.pc }; vars.get(id).def = n; out.push(n); set(s.v, id); }
      else if (s.k === 'store') out.push({ ...s, a: ren(s.a), e: ren(s.e) });
      else if (s.k === 'pref') out.push({ ...s, a: ren(s.a) });
      else if (s.k === 'call') { const ca = callArgs(s); let regs = argOrder(ca.regs);
        const args = regs.map(r => ren(R(r))); const stk = []; for (let i = 0; i < ca.stack; i++) { const x = ld(ca.sk[i] ?? 'i32', { k: 'sp', off: (s.sp ?? 0) + i * 4 }); stk.push(F.conv ? ren(F.conv(x)) : x); }
        const c = { k: 'call', fn: s.target, target: s.target ? null : ren(R('tgt')), args: [...args, ...stk], regs, nstk: stk.length, va: ca.va, pc: s.pc, defs: {}, consts: s.consts }; out.push(c);
        for (const r of clobbers(s.target)) { const id = mk(r, { k: 'callret', call: c, reg: r }); c.defs[r] = id; set(r, id); } }
      else out.push(s); }
    B.stmts = out; const t = B.term; if (t.k === 'if') { t.cond = ren(R(t.saved ? 'cond' : 'T')); if (t.neg) t.cond = not(t.cond); }
    if (t.k === 'switch') t.idx = ren(R('tgt'));
    if (t.k === 'ret') t.vals = liveOut.map(r => [r, ren(R(r))]);
    if (t.k === 'tail') { const ca = callArgs(t); const regs = argOrder(ca.regs); t.call = { k: 'call', fn: t.target, target: t.target ? null : ren(R('tgt')), args: [...regs.map(r => ren(R(r))), ...Array.from({ length: ca.stack }, (_, i) => { const x = ld(ca.sk[i] ?? 'i32', { k: 'sp', off: i * 4 }); return F.conv ? ren(F.conv(x)) : x; })], regs, nstk: ca.stack, va: ca.va, pc: t.pc, defs: {} }; for (const r of liveOut) t.call.defs[r] = mk(r, { k: 'callret', call: t.call, reg: r }); }
    for (const x of B.succ) for (const [v, id] of blocks.get(x).phi) vars.get(id).def.args.set(b, { k: 'v', v: get(v) });
    for (const k of kids.get(b)) go(k);
    for (const [v, o] of saved.reverse()) if (o === undefined) top.delete(v); else top.set(v, o); };
  go(order[0]); return { ...F, vars, idom, kids, idx, entry };
}
// ---------- helpers over statements
const stmtE = (s, f) => { if (s.k === 'def') s.e = f(s.e); else if (s.k === 'store') { s.a = f(s.a); s.e = f(s.e); } else if (s.k === 'pref') s.a = f(s.a); else if (s.k === 'call') { if (s.target) s.target = f(s.target); s.args = s.args.map(f); } };
const termE = (t, f) => { if (t.k === 'if') t.cond = f(t.cond); else if (t.k === 'ret') t.vals = t.vals.map(([r, e]) => [r, f(e)]); else if (t.k === 'tail') stmtE(t.call, f); else if (t.k === 'switch' && t.idx) t.idx = f(t.idx); };
const forAllE = (S, f) => { for (const b of S.order) { const B = S.blocks.get(b); for (const s of B.stmts) stmtE(s, f); termE(B.term, f); for (const id of B.phi.values()) { const d = S.vars.get(id).def; for (const [p, e] of d.args) d.args.set(p, f(e)); } } };
const hasLoad = e => { let r = false; walk(e, x => { if (x.k === 'ld' || x.xf) r = true; }); return r; };
function useCounts(S) { const n = new Map(); forAllE(S, e => { walk(e, x => { if (x.k === 'v') n.set(x.v, (n.get(x.v) ?? 0) + 1); }); return e; }); return n; }
const cheap = e => e.k === 'c' || e.k === 'cf' || e.k === 'v' || e.k === 'sp' || (e.k === 'op' && e.o === '+' && e.a[0].k === 'v' && isC(e.a[1]));
function simplify(S) {
  for (let iter = 0; iter < 30; iter++) {
    let ch = false; const rep = new Map();
    for (const [id, v] of S.vars) { const d = v.def; if (!d) continue; if (d.k === 'def' && cheap(d.e)) rep.set(id, d.e); else if (d.k === 'phi') { let u = null, ok = true; for (const a of d.args.values()) { if (a.k === 'v' && a.v === id) continue; if (u === null) u = a; else if (JSON.stringify(u) !== JSON.stringify(a)) ok = false; } if (ok && u && cheap(u)) rep.set(id, u); } }
    const res = (e, dep = 0) => mapE(e, x => { if (x.k === 'v' && rep.has(x.v) && dep < 40) { ch = true; return res(rep.get(x.v), dep + 1); } return x.k === 'op' ? fold(x) : x; });
    if (rep.size) forAllE(S, e => res(e));
    // DCE
    const n = useCounts(S); let dead = 0; for (const b of S.order) { const B = S.blocks.get(b); B.stmts = B.stmts.filter(s => { if (s.k === 'def' && !n.get(s.id)) { dead++; S.vars.get(s.id).def = null; return false; } return true; }); for (const [v, id] of [...B.phi]) { let live = false; const c = n.get(id) ?? 0; let self = 0; for (const a of S.vars.get(id).def.args.values()) walk(a, x => { if (x.k === 'v' && x.v === id) self++; }); if (c - self <= 0) { B.phi.delete(v); S.vars.get(id).def = null; dead++; } } }
    // dead phi cycles
    if (!dead) { const live = new Set(); const mark = e => walk(e, x => { if (x.k === 'v' && !live.has(x.v)) { live.add(x.v); const d = S.vars.get(x.v)?.def; if (d?.k === 'phi') for (const a of d.args.values()) mark(a); else if (d?.k === 'def') mark(d.e); } }); for (const b of S.order) { const B = S.blocks.get(b); for (const s of B.stmts) if (s.k !== 'def') stmtE(s, e => (mark(e), e)); termE(B.term, e => (mark(e), e)); } for (const b of S.order) { const B = S.blocks.get(b); B.stmts = B.stmts.filter(s => { if (s.k === 'def' && !live.has(s.id)) { dead++; S.vars.get(s.id).def = null; return false; } return true; }); for (const [v, id] of [...B.phi]) if (!live.has(id)) { B.phi.delete(v); S.vars.get(id).def = null; dead++; } } }
    if (!rep.size && !dead) break; if (!ch && !dead) break;
  }
}
// ---------- stack slot promotion decision
function slotInfo(S) {
  const direct = new Set(), esc = new Set(); const scan = e => { if (e.k === 'sp') { esc.add(e.off); return; } if (e.k === 'ld' && e.a.k === 'sp') { direct.add(e.a.off); return; } for (const c of children(e)) scan(c); };
  for (const b of S.order) { const B = S.blocks.get(b); for (const s of B.stmts) { if (s.k === 'def') scan(s.e); else if (s.k === 'store') { if (s.a.k === 'sp') direct.add(s.a.off); else scan(s.a); scan(s.e); } else if (s.k === 'pref') scan(s.a); else if (s.k === 'call') { if (s.target) scan(s.target); s.args.forEach(scan); } } const t = B.term; if (t.k === 'if') scan(t.cond); if (t.k === 'ret') t.vals.forEach(x => scan(x[1])); if (t.k === 'tail') t.call.args.forEach(scan); for (const id of B.phi.values()) for (const a of S.vars.get(id).def.args.values()) scan(a); }
  return { direct, esc };
}
// ---------- main pipeline
export function analyze(addr) {
  const fi = fnInfo(addr); const sg = sigOf(addr); const liveOut = sg.ret;
  let S = toSSA(build(addr), liveOut); simplify(S); const { direct, esc } = slotInfo(S);
  // frame objects: address-taken offsets split the frame; saved registers live in the pushes at entry
  const E = [...esc].sort((a, b) => a - b); const F2 = build(addr); if (F2.blocks.get(addr).pred.length) throw new Error('entry block is a loop'); let frame = 0, pushEnd = 0; { const first = F2.blocks.get(addr); for (const s of first.stmts) { if (s.k === 'store' && s.a.k === 'sp' && s.a.off === pushEnd - 4 && s.e.k === 'v' && /^(r(8|9|1[0-4])|fr1[2-5]|pr)$/.test(s.e.v)) pushEnd -= 4; else if (s.k === 'def' && s.v === 'r15') continue; else if (s.k === 'store' && s.a.k !== 'sp') continue; else if (s.k !== 'def') break; } }
  const objs = fi?.frame; const inMem = off => { if (off >= 0) return !!sg.va; if (off >= pushEnd) return false; if (objs) return objs.some(([o, sz]) => off >= o && off < o + sz); return E.some(e => e < 0 && e <= off); };
  for (const o of [...direct, ...esc]) frame = Math.min(frame, o);
  // promote
  const slot = off => (off >= 0 ? 'arg' : 's') + Math.abs(off); const slotTy = new Map(); const small = t => t !== 'i32' && t !== 'f32'; const note = (off, t) => { if (off >= 0 && !sg.va && small(t)) { off &= ~3; t = 'i32'; } const s = slotTy.get(off) ?? new Set(); s.add(t); slotTy.set(off, s); };
  for (const B of F2.blocks.values()) for (const s of B.stmts) { const w = e => walk(e, x => { if (x.k === 'ld' && x.a.k === 'sp') note(x.a.off, x.t); }); if (s.k === 'def') w(s.e); if (s.k === 'store') { if (s.a.k === 'sp') note(s.a.off, s.t); w(s.e); w(s.a); } }
  const okTy = off => { const t = [...(slotTy.get(off) ?? [])]; return t.every(x => x === 'i32' || x === 'f32'); };
  const parts = new Set(); for (const [o, t] of slotTy) if (o < 0 && (o % 4 || [...t].some(small))) parts.add(o & ~3); // words also accessed in halves or bytes stay in memory
  const prom = off => !inMem(off) && okTy(off) && !(off % 4) && !parts.has(off); const base = new Map();
  const nm = (off, t) => 's' + (t === 'f32' ? 'f' : 'i') + '_' + (off >= 0 ? 'a' + off : -off);
  const slotKind = off => [...(slotTy.get(off) ?? ['i32'])].includes('f32') && ![...(slotTy.get(off))].includes('i32') ? 'f32' : 'i32';
  const conv = e => mapE(e, x => { if (x.k === 'ld' && x.a.k === 'sp' && x.a.off >= 0 && !sg.va && small(x.t)) { const b = x.a.off & ~3, sh = (x.a.off & 3) * 8; let v = R(nm(b, 'i32')); if (sh) v = op('>>>', v, C(sh)); return op({ s8: 'sx8', u8: 'zx8', s16: 'sx16', u16: 'zx16' }[x.t], v); } if (x.k === 'ld' && x.a.k === 'sp' && prom(x.a.off)) { const k = slotKind(x.a.off), v = R(nm(x.a.off, k)); return k === x.t ? v : k === 'i32' ? op('i2f', v) : op('f2i', v); } return x; });
  for (const B of F2.blocks.values()) { B.stmts = B.stmts.map(s => { if (s.k === 'store' && s.a.k === 'sp' && prom(s.a.off)) { const k = slotKind(s.a.off), e = conv(s.e); return { k: 'def', v: nm(s.a.off, k), e: k === s.t ? e : k === 'i32' ? op('f2i', e) : op('i2f', e), pc: s.pc }; } if (s.k === 'def') return { ...s, e: conv(s.e) }; if (s.k === 'store') return { ...s, a: conv(s.a), e: conv(s.e) }; if (s.k === 'pref') return { ...s, a: conv(s.a) }; return s; }); }
  // outgoing stack args become uses of slot vars: handled by toSSA via conv hook
  F2.conv = conv; S = toSSA(F2, liveOut);
  simplify(S); S.addr = addr; S.sig = sg; S.frame = frame; S.esc = E; S.prom = prom; S.nm = nm; S.slotKind = slotKind; return S;
}
// ---------- inline single-use expressions
const baseOf = a => { if (a.k === 'sp') return ['sp', a.off]; if (a.k === 'c') return ['c', a.v]; if (a.k === 'op' && a.o === '+' && isC(a.a[1])) return [JSON.stringify(a.a[0]), a.a[1].v]; return [JSON.stringify(a), 0]; };
const tsz = { f32: 4, i32: 4, u16: 2, s16: 2, u8: 1, s8: 1 };
function mayAlias(la, lt, sa, st, S) { if (la.k === 'xf' || sa.k === 'xf') return la.k === 'xf' && sa.k === 'xf' && la.i === sa.i; const [b1, o1] = baseOf(la), [b2, o2] = baseOf(sa); if (b1 === b2) return o1 < o2 + tsz[st] && o2 < o1 + tsz[lt]; if ((b1 === 'sp') !== (b2 === 'sp')) { const o = b1 === 'sp' ? o1 : o2; return !S.prom || S.esc.length > 0 && !S.prom(o); } return true; }
const loadsOf = e => { const r = []; walk(e, x => { if (x.k === 'ld') r.push(x); if (x.xf) r.push({ k: 'ld', t: 'f32', a: { k: 'xfall' } }); }); return r; };
const blocksMove = (e, s, S) => { // can statement s change the value of e?
  const L = loadsOf(e); if (!L.length) return false; if (s.k === 'call' || s.k === 'pref' || s.k === 'asm') return true; if (s.k !== 'store') return false; return L.some(l => l.a.k === 'xfall' ? s.a.k === 'xf' : mayAlias(l.a, l.t, s.a, s.t, S)); };
const MAXSZ = 26;
function inline(S) {
  for (let round = 0; round < 12; round++) { let done = 0; const n = useCounts(S);
    for (const b of S.order) { const B = S.blocks.get(b);
      for (let i = B.stmts.length - 1; i >= 0; i--) { const s = B.stmts[i]; if (s.k !== 'def' || n.get(s.id) !== 1) continue; const id = s.id; const has = e => { let r = false; walk(e, x => { if (x.k === 'v' && x.v === id) r = true; }); return r; };
        const sz = size(s.e); let ok = false; const subst = e => mapE(e, x => x.k === 'v' && x.v === id ? s.e : x.k === 'op' ? fold(x) : x);
        let j = i + 1; for (; j < B.stmts.length; j++) { const t = B.stmts[j]; let u = false, us = 0; stmtE(t, e => { if (has(e)) { u = true; us = Math.max(us, size(e)); } return e; }); if (u) { if (us + sz <= MAXSZ) { stmtE(t, subst); ok = true; } break; } if (blocksMove(s.e, t, S)) break; }
        if (j === B.stmts.length) { // terminator / phi / successor
          let u = false; termE(B.term, e => { if (has(e)) u = true; return e; }); if (u) { termE(B.term, subst); ok = true; }
          else { let used = false; for (const x of B.succ) for (const pid of S.blocks.get(x).phi.values()) { const d = S.vars.get(pid).def; const a = d.args.get(b); if (a && has(a)) { if (a.k === 'v') { d.args.set(b, s.e); ok = true; } used = true; } }
            if (!used && B.succ.length === 1 && !loadsOf(s.e).length) { /* pure expression used in a later block: sink into it if that block has a single pred chain */ let c = B.succ[0], g = 0; while (g++ < 6) { const D = S.blocks.get(c); if (D.pred.length !== 1) break; let hit = false; for (const t of D.stmts) { stmtE(t, e => { if (has(e)) hit = true; return e; }); if (hit) { stmtE(t, subst); ok = true; break; } } if (hit) break; termE(D.term, e => { if (has(e)) hit = true; return e; }); if (hit) { termE(D.term, subst); ok = true; break; } if (D.succ.length !== 1) break; c = D.succ[0]; } } } }
        if (ok) { B.stmts.splice(i, 1); S.vars.get(id).def = null; done++; } } }
    if (!done) break; simplify(S); }
}
// ---------- out of SSA: copies on edges, coalescing
function outOfSSA(S) {
  // split critical edges
  let sid = -1; for (const b of [...S.order]) { const B = S.blocks.get(b); if (B.succ.length < 2) continue; for (const x of [...B.succ]) { const X = S.blocks.get(x); if (X.pred.length < 2 || !X.phi.size) continue; const nb = sid--; S.blocks.set(nb, { start: nb, stmts: [], term: { k: 'goto', t: x }, succ: [x], pred: [b], phi: new Map() }); B.succ = B.succ.map(y => y === x ? nb : y); const t = B.term; if (t.k === 'if') { if (t.t === x) t.t = nb; if (t.f === x) t.f = nb; } else if (t.k === 'switch') t.sw = { ...t.sw, targets: t.sw.targets.map(y => y === x ? nb : y) }; X.pred = X.pred.map(p => p === b ? nb : p); for (const id of X.phi.values()) { const a = S.vars.get(id).def.args; if (a.has(b)) { a.set(nb, a.get(b)); a.delete(b); } } } }
  S.order = rpo(S.order[0], b => S.blocks.get(b).succ);
  for (const b of S.order) { const B = S.blocks.get(b); if (!B.phi.size) continue; for (const p of B.pred) { const P = S.blocks.get(p); const cps = []; for (const id of B.phi.values()) { const a = S.vars.get(id).def.args.get(p); if (a && !(a.k === 'v' && a.v === id)) cps.push({ id, e: a }); }
      // parallel copy -> sequential using temps when needed
      const pend = [...cps]; const seq = []; while (pend.length) { const i = pend.findIndex(c => !pend.some(o => { if (o === c) return false; let u = false; walk(o.e, x => { if (x.k === 'v' && x.v === c.id) u = true; }); return u; })); if (i >= 0) { const c = pend.splice(i, 1)[0]; seq.push({ k: 'def', id: c.id, e: c.e, copy: true }); } else { const c = pend[0]; const t = fresh(); S.vars.set(t, { id: t, reg: S.vars.get(c.id).reg, def: null }); seq.push({ k: 'def', id: t, e: { k: 'v', v: c.id }, copy: true }); for (const o of pend) if (o !== c) o.e = mapE(o.e, x => x.k === 'v' && x.v === c.id ? { k: 'v', v: t } : x); } }
      P.stmts.push(...seq); } }
  // liveness on ids
  const uses = (s, f) => { const w = e => walk(e, x => { if (x.k === 'v') f(x.v); }); if (s.k === 'def') w(s.e); else if (s.k === 'store') { w(s.a); w(s.e); } else if (s.k === 'pref') w(s.a); else if (s.k === 'call') { if (s.target) w(s.target); s.args.forEach(w); } };
  const tuses = (t, f) => termE(t, e => { walk(e, x => { if (x.k === 'v') f(x.v); }); return e; });
  const dfs = s => s.k === 'def' ? [s.id] : s.k === 'call' ? Object.values(s.defs) : [];
  const li = new Map(S.order.map(b => [b, new Set()])); let ch = true; const outOf = b => { const o = new Set(); for (const x of S.blocks.get(b).succ) for (const v of li.get(x)) o.add(v); return o; };
  while (ch) { ch = false; for (const b of [...S.order].reverse()) { const B = S.blocks.get(b); const l = outOf(b); tuses(B.term, v => l.add(v)); for (let i = B.stmts.length - 1; i >= 0; i--) { for (const d of dfs(B.stmts[i])) l.delete(d); uses(B.stmts[i], v => l.add(v)); } const c = li.get(b); if (l.size !== c.size) { ch = true; li.set(b, l); } } }
  const conf = new Map(); const add = (a, b) => { if (a === b) return; if (!conf.has(a)) conf.set(a, new Set()); if (!conf.has(b)) conf.set(b, new Set()); conf.get(a).add(b); conf.get(b).add(a); };
  for (const b of S.order) { const B = S.blocks.get(b); const l = outOf(b); tuses(B.term, v => l.add(v)); for (let i = B.stmts.length - 1; i >= 0; i--) { const s = B.stmts[i]; const ds = dfs(s); for (const d of ds) for (const v of l) if (v !== d && !(s.k === 'def' && s.e.k === 'v' && s.e.v === v)) add(d, v); for (const d of ds) for (const e of ds) add(d, e); for (const d of ds) l.delete(d); uses(s, v => l.add(v)); } }
  { const en = [...S.entry.values()]; for (const v of en) for (const w of li.get(S.order[0])) add(v, w); }
  // union-find with class conflicts
  const par = new Map(); const find = x => { while (par.has(x)) x = par.get(x); return x; }; const mem = new Map(); const members = r => mem.get(r) ?? [r];
  for (const b of S.order) for (const s of S.blocks.get(b).stmts) if (s.k === 'def' && s.e.k === 'v') { const a = find(s.id), c = find(s.e.v); if (a === c) continue; if (isF(S.vars.get(a).reg) !== isF(S.vars.get(c).reg)) continue; const A = members(a), D = members(c); if (A.some(x => D.some(y => conf.get(x)?.has(y)))) continue; par.set(a, c); mem.set(c, [...A, ...D]); }
  S.find = find; for (const b of S.order) { const B = S.blocks.get(b); const rn = e => mapE(e, x => x.k === 'v' ? { k: 'v', v: find(x.v) } : x); for (const s of B.stmts) { stmtE(s, rn); if (s.k === 'def') s.id = find(s.id); else if (s.k === 'call') for (const r in s.defs) s.defs[r] = find(s.defs[r]); } termE(B.term, rn); if (B.term.k === 'tail') for (const r in B.term.call.defs) B.term.call.defs[r] = find(B.term.call.defs[r]); B.stmts = B.stmts.filter(s => !(s.k === 'def' && s.e.k === 'v' && s.e.v === s.id)); }
}
// ---------- structuring
function structure(S) {
  const B = b => S.blocks.get(b); const entry = S.order[0];
  // return blocks with no statements are duplicated instead of merged
  const small = b => { const x = B(b); return x.term.k === 'ret' && x.stmts.length <= 1 && !x.pred.includes(b); };
  // remove empty goto blocks
  for (let ch = true; ch;) { ch = false; for (const b of S.order) { const x = B(b); if (b !== entry && x.stmts.length === 0 && x.term.k === 'goto' && x.term.t !== b) { const t = x.term.t; const T = B(t); for (const p of x.pred) { const P = B(p); const tt = P.term; if (tt.k === 'if') { if (tt.t === b) tt.t = t; if (tt.f === b) tt.f = t; if (tt.t === tt.f) { P.term = { k: 'goto', t }; } } else if (tt.k === 'goto') tt.t = t; else if (tt.k === 'switch') tt.sw = { ...tt.sw, targets: tt.sw.targets.map(y => y === b ? t : y) }; P.succ = P.term.k === 'if' ? [P.term.t, P.term.f] : P.term.k === 'goto' ? [P.term.t] : [...new Set(P.term.sw.targets)]; } S.blocks.delete(b); S.order = rpo(entry, y => B(y).succ); for (const y of S.order) B(y).pred = []; for (const y of S.order) for (const z of new Set(B(y).succ)) B(z).pred.push(y); ch = true; break; } } }
  // short-circuit merge
  for (let ch = true; ch;) { ch = false; for (const p of S.order) { const P = B(p); if (P.term.k !== 'if') continue; for (const side of ['f', 't']) { const q = P.term[side], o = P.term[side === 'f' ? 't' : 'f']; const Q = B(q); if (!Q || q === p || Q.pred.length !== 1 || Q.stmts.length || Q.term.k !== 'if' || q === entry) continue; let c;
        const qc = Q.term.cond, pc = side === 'f' ? P.term.cond : not(P.term.cond); // pc true -> o
        if (Q.term.t === o) c = { cond: op('||', pc, qc), t: o, f: Q.term.f }; else if (Q.term.f === o) c = { cond: op('||', pc, not(qc)), t: o, f: Q.term.t }; else continue;
        if (size(c.cond) > 60) continue; P.term = { ...P.term, ...c }; P.succ = [c.t, c.f]; S.blocks.delete(q); S.order = S.order.filter(x => x !== q); for (const y of S.order) B(y).pred = []; for (const y of S.order) for (const z of new Set(B(y).succ)) B(z).pred.push(y); ch = true; break; } if (ch) break; } }
  // dominators again
  S.order = rpo(entry, y => B(y).succ); const idx = new Map(S.order.map((b, i) => [b, i])); for (const y of S.order) B(y).pred = []; for (const y of S.order) for (const z of B(y).succ) B(z).pred.push(y);
  const idom = new Map([[entry, entry]]); const inter = (a, b) => { while (a !== b) { while (idx.get(a) > idx.get(b)) a = idom.get(a); while (idx.get(b) > idx.get(a)) b = idom.get(b); } return a; };
  for (let ch = true; ch;) { ch = false; for (const b of S.order.slice(1)) { let n = null; for (const p of B(b).pred) if (idom.has(p)) n = n === null ? p : inter(p, n); if (idom.get(b) !== n) { idom.set(b, n); ch = true; } } }
  const dom = (a, b) => { while (true) { if (a === b) return true; if (b === entry) return false; b = idom.get(b); } };
  const kids = new Map(S.order.map(b => [b, []])); for (const b of S.order.slice(1)) kids.get(idom.get(b)).push(b);
  const isLoop = b => B(b).pred.some(p => dom(b, p)); const fwd = b => B(b).pred.filter(p => !dom(b, p)).length; const isMerge = b => fwd(b) >= 2 && !small(b);
  const loopBody = h => { const s = new Set([h]); const w = B(h).pred.filter(p => dom(h, p)); while (w.length) { const x = w.pop(); if (s.has(x)) continue; s.add(x); w.push(...B(x).pred); } return s; };
  let budget = 20000;
  const doTree = X => { if (--budget < 0) throw new Error('structuring blowup'); const ms = kids.get(X).filter(isMerge).sort((a, b) => idx.get(b) - idx.get(a)); // outermost = last in rpo
    if (isLoop(X)) { const body = loopBody(X); const inside = ms.filter(m => body.has(m)), outside = ms.filter(m => !body.has(m)); let r = [{ k: 'loop', l: X, body: within(X, inside) }]; for (const m of outside.reverse()) r = [{ k: 'block', l: m, body: r }, ...doTree(m)]; return r; }
    return within(X, ms); };
  const within = (X, ms) => { if (ms.length) { const [y, ...rest] = ms; return [{ k: 'block', l: y, body: within(X, rest) }, ...doTree(y)]; }
    const x = B(X); const out = x.stmts.map(s => ({ k: 's', s })); const t = x.term;
    if (t.k === 'if') out.push({ k: 'if', c: t.cond, a: branch(X, t.t), b: branch(X, t.f) }); else if (t.k === 'goto') out.push(...branch(X, t.t)); else if (t.k === 'ret') out.push({ k: 'ret', vals: t.vals }); else if (t.k === 'tail') out.push({ k: 'tail', call: t.call });
    else if (t.k === 'switch') { const m = new Map(); t.sw.targets.forEach((g, i) => { if (!m.has(g)) m.set(g, []); m.get(g).push(i); }); out.push({ k: 'switch', pc: t.pc, idx: t.idx, tbl: t.sw.tbl, cases: [...m].map(([g, is]) => ({ is, body: branch(X, g) })) }); } else out.push({ k: 'bad', t }); return out; };
  const branch = (X, Y) => { if (dom(Y, X) && isLoop(Y)) return [{ k: 'cont', l: Y }]; if (isMerge(Y)) return [{ k: 'brk', l: Y }]; return doTree(Y); };
  let ast = doTree(entry); return simplifyAst(ast);
}
const ends = l => { const x = l[l.length - 1]; return x && (['brk', 'cont', 'ret', 'tail'].includes(x.k) || (x.k === 'if' && ends(x.a) && ends(x.b)) || (x.k === 'switch' && x.exh && x.cases.every(c => ends(c.body)))); };
function simplifyAst(ast) {
  const usesL = (l, L, k = 'brk') => l.some(x => (x.k === k && x.l === L) || (x.body && usesL(x.body, L, k)) || (x.k === 'if' && (usesL(x.a, L, k) || usesL(x.b, L, k))) || (x.k === 'switch' && x.cases.some(c => usesL(c.body, L, k))));
  // labels reached from outside their block (irreducible flow) must survive flattening
  const irr = new Set(); const scan = (l, enc) => l.forEach(x => { if (x.k === 'brk' && !enc.includes(x.l)) irr.add(x.l); if (x.k === 'block') scan(x.body, [...enc, x.l]); else if (x.body) scan(x.body, enc); if (x.k === 'if') { scan(x.a, enc); scan(x.b, enc); } if (x.k === 'switch') x.cases.forEach(c => scan(c.body, enc)); }); scan(ast, []);
  const strip = (l, k, L) => { // remove trailing jumps to L when falling through reaches it anyway
    if (!l.length) return l; const x = l[l.length - 1]; if (x.k === k && x.l === L) return strip(l.slice(0, -1), k, L); if (x.k === 'if') return [...l.slice(0, -1), { ...x, a: strip(x.a, k, L), b: strip(x.b, k, L) }]; if (x.k === 'block') return [...l.slice(0, -1), { ...x, body: strip(x.body, k, L) }]; return l; };
  const norm = (l, fall) => { let out = []; for (let i = 0; i < l.length; i++) { let x = l[i];
      if (x.k === 'if') { let a = norm(x.a), b = norm(x.b); let rest = l.slice(i + 1);
        if (rest.length && ends(a) && !ends(b)) { b = norm([...b, ...rest]); rest = []; i = l.length; } else if (rest.length && ends(b) && !ends(a)) { a = norm([...a, ...rest]); rest = []; i = l.length; }
        out.push({ k: 'if', c: x.c, a, b }); if (ends([out[out.length - 1]])) break; continue; }
      if (x.k === 'block') { let body = strip(norm(x.body), 'brk', x.l); if (!irr.has(x.l) && !usesL(body, x.l)) { const r = norm([...body, ...l.slice(i + 1)]); out.push(...r); return out; } out.push({ ...x, body }); continue; }
      if (x.k === 'loop') { out.push({ ...x, body: strip(norm(x.body), 'cont', x.l) }); continue; }
      if (x.k === 'switch') { out.push({ ...x, cases: x.cases.map(c => ({ ...c, body: norm(c.body) })) }); continue; }
      out.push(x); if (['brk', 'cont', 'ret', 'tail'].includes(x.k)) break; } return out; };
  let r = norm(ast); r = norm(r);
  const pretty = l => l.flatMap(x => { if (x.k === 'if') { let a = pretty(x.a), b = pretty(x.b), c = x.c; if (!a.length && !b.length) return hasLoad(c) ? [] : []; if (!a.length) { a = b; b = []; c = not(c); } // early exits: put the jump first, flatten the rest
        if (b.length && ends(b) && !ends(a)) { [a, b] = [b, a]; c = not(c); } if (b.length && ends(a)) { if (ends(b) && cnt(b) < cnt(a)) { [a, b] = [b, a]; c = not(c); } return [{ k: 'if', c, a, b: [] }, ...b]; } return [{ k: 'if', c, a, b }]; }
    if (x.k === 'loop' || x.k === 'block') return [{ ...x, body: pretty(x.body) }]; if (x.k === 'switch') return [{ ...x, cases: x.cases.map(c => ({ ...c, body: pretty(c.body) })) }]; return [x]; });
  const cnt = l => l.reduce((s, x) => s + 1 + (x.body ? cnt(x.body) : 0) + (x.k === 'if' ? cnt(x.a) + cnt(x.b) : 0) + (x.k === 'switch' ? x.cases.reduce((q, c) => q + cnt(c.body), 0) : 0), 0);
  return pretty(r);
}
export function decompile(addr) { const S = analyze(addr); inline(S); simplify(S); S.preTypes = S; outOfSSA(S); S.ast = structure(S); return S; }
