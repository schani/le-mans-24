// translate.mjs <AUDIO64.DRV> <out.cpp>: translates the sound driver (a program for the sound chip's own ARM processor) into native code.
// Every word of the image becomes a numbered step; constants among them are simply never reached. Each step costs the number of clock cycles the reference interpreter charges.
import fs from 'node:fs'; import crypto from 'node:crypto';
const [src, out] = process.argv.slice(2), img = fs.readFileSync(src), N = img.length >> 2; const hex = (v, n = 8) => (v >>> 0).toString(16).padStart(n, '0'); const h = v => '0x' + (v >>> 0).toString(16) + 'u';
const COND = ['Z', '!Z', 'C', '!C', 'N', '!N', 'V', '!V', 'C && !Z', '!C || Z', 'N == V', 'N != V', '!Z && N == V', 'Z || N != V', '', '0'];
let calls = 0; const branchTargets = new Set();
function step(a, op) {
  const c = op >>> 28, R = n => n === 15 ? h(a + 8) : `r[${n}]`, f = (hi, lo) => op >>> lo & (1 << hi - lo + 1) - 1; const wrap = (body, cyc) => (c === 14 ? `T(${6 + cyc}); ${body}` : c === 15 ? 'T(6);' : `T(6); if (${COND[c]}) { ${cyc ? `T(${cyc}); ` : ''}${body} }`);
  const go = t => { branchTargets.add(t); return t >= 0 && t < N * 4 && !(t & 3) ? `goto L_${hex(t, 4)};` : `{ pc = ${h(t)}; goto dispatch; }`; }, jump = e => `pc = (${e}) & ~3u; goto dispatch;`;
  const top = f(27, 25);
  if (top === 5) { const t = a + 8 + ((op << 8) >> 6); if (op >>> 24 & 1) { calls++; return wrap(`r[14] = ${h(a + 4)}; ${go(t)}`, 3); } return wrap(go(t), 3); }
  if (top === 0 && (op & 0x90) === 0x90) { if ((op & 0x0fc000f0) === 0x90) { const d = f(19, 16), n = f(15, 12), s = f(11, 8), m = f(3, 0); return wrap(`{ u32 m = ${R(s)}; ${op >>> 21 & 1 ? `r[${d}] = ${R(m)} * m + ${R(n)};` : `r[${d}] = ${R(m)} * m;`} ${op >>> 20 & 1 ? `N = r[${d}] >> 31; Z = !r[${d}];` : ''} mulTime(m); }`, op >>> 21 & 1 ? 1 : 0); } return null; }
  if (top <= 1) { const o = f(24, 21), S = op >>> 20 & 1, rn = f(19, 16), rd = f(15, 12);
    if (!S && o >= 8 && o <= 11) { if ((op & 0x0fbf0fff) === 0x010f0000) return wrap(`r[${rd}] = ${op >>> 22 & 1 ? 'spsr' : 'getCpsr()'};`, 0); if ((op & 0x0fb0fff0) === 0x0120f000) return wrap(op >>> 22 & 1 ? `setSpsr(${R(f(3, 0))}, ${f(19, 16)});` : `setCpsr(${R(f(3, 0))}, ${f(19, 16)});`, 0); return null; }
    const logical = [0, 1, 8, 9, 12, 13, 14, 15].includes(o), byReg = top === 0 && op >>> 4 & 1; let pre = '', v, cy = 'C';
    if (top === 1) { const rot = f(11, 8) * 2, i = f(7, 0), x = rot ? (i >>> rot | i << 32 - rot) >>> 0 : i; v = h(x); if (rot) cy = String(x >>> 31); }
    else { const m = R(f(3, 0)), ty = f(6, 5); if (!(op >>> 4 & 1)) { const n = f(11, 7); if (ty === 0) { v = n ? `${m} << ${n}` : m; if (n) cy = `${m} >> ${32 - n} & 1`; } else if (ty === 1) { v = n ? `${m} >> ${n}` : '0u'; cy = n ? `${m} >> ${n - 1} & 1` : `${m} >> 31`; } else if (ty === 2) { v = `(u32)((i32)${m} >> ${n || 31})`; cy = n ? `(i32)${m} >> ${n - 1} & 1` : `${m} >> 31`; } else if (n) { v = `(${m} >> ${n} | ${m} << ${32 - n})`; cy = `${m} >> ${n - 1} & 1`; } else { v = `(${m} >> 1 | (u32)C << 31)`; cy = `${m} & 1`; } }
      else { pre = `u32 co = C, sv = shiftBy(${ty}, ${m}, ${R(f(11, 8))} & 255, co); `; v = 'sv'; cy = 'co'; } }
    const n = R(rn), test = o >= 8 && o <= 11; const E = { 0: `${n} & v`, 1: `${n} ^ v`, 2: `${n} - v`, 3: `v - ${n}`, 4: `${n} + v`, 5: `${n} + v + C`, 6: `${n} - v - !C`, 7: `v - ${n} - !C`, 8: `${n} & v`, 9: `${n} ^ v`, 10: `${n} - v`, 11: `${n} + v`, 12: `${n} | v`, 13: 'v', 14: `${n} & ~v`, 15: '~v' }[o];
    let s = `{ ${pre}u32 v = ${v}; `; if (!S || rd === 15) { if (rd === 15) { if (S) return null; return wrap(s + `${jump(E)} }`, byReg); } return wrap(s + `r[${rd}] = ${E}; }`, byReg); }
    if (logical) s += `u32 c1 = ${cy}, x = ${E}; ${test ? '' : `r[${rd}] = x; `}N = x >> 31; Z = !x; C = c1; }`; else { const sub = { 2: [n, 'v'], 3: ['v', n], 6: [n, 'v'], 7: ['v', n], 10: [n, 'v'] }[o]; const [p, q] = sub ?? [n, 'v']; s += `u32 p = ${p}, q = ${q}, x = ${E}; ${test ? '' : `r[${rd}] = x; `}N = x >> 31; Z = !x; ${sub ? 'C = (p & ~q | p & ~x | ~q & ~x) >> 31; V = (p & ~q & ~x | ~p & q & x) >> 31;' : 'C = (p & q | p & ~x | q & ~x) >> 31; V = (p & q & ~x | ~p & ~q & x) >> 31;'} }`; }
    return wrap(s, 0); }
  if (top === 2 || top === 3 && !(op >>> 4 & 1)) { const P = op >>> 24 & 1, U = op >>> 23 & 1, B = op >>> 22 & 1, W = op >>> 21 & 1, L = op >>> 20 & 1, rn = f(19, 16), rd = f(15, 12); if (!P && W) return null; let off; if (top === 2) off = h(f(11, 0)); else { const m = R(f(3, 0)), n = f(11, 7), ty = f(6, 5); off = ty === 0 ? (n ? `(${m} << ${n})` : m) : ty === 1 ? (n ? `(${m} >> ${n})` : '0u') : ty === 2 ? `(u32)((i32)${m} >> ${n || 31})` : n ? `(${m} >> ${n} | ${m} << ${32 - n})` : `(${m} >> 1 | (u32)C << 31)`; }
    const base = R(rn), sum = `${base} ${U ? '+' : '-'} ${off}`; const ad = P ? sum : base; const zero = off === '0x0u'; const wb = P ? (W ? `r[${rn}] = ad;` : '') : zero ? '' : `r[${rn}] = ${sum};`;
    if (L) { if (B && rd === 15) return null; const ld = B ? 'rd8(ad)' : 'rd32(ad)'; if (rd === 15) return wrap(`{ u32 ad = ${ad}, x = ${ld}; ${wb} ${jump('x')} }`, 6); return wrap(`{ u32 ad = ${ad}, x = ${ld}; ${wb} r[${rd}] = x; }`, 4); }
    return wrap(`{ u32 ad = ${ad}; ${B ? 'wr8' : 'wr32'}(ad, ${rd === 15 ? h(a + 12) : `r[${rd}]`}); T(3); ${wb} }`, 0); } // (the time of the store counts after it: a write that interrupts the host changes the clock)
  if (top === 4) { const P = op >>> 24 & 1, U = op >>> 23 & 1, S = op >>> 22 & 1, W = op >>> 21 & 1, L = op >>> 20 & 1, rn = f(19, 16), list = []; for (let i = 0; i < 16; i++) if (op >>> i & 1) list.push(i); if (!list.length || rn === 15) return null; const pcIn = list.includes(15); if (S && !(L && pcIn)) return null; const n = list.length;
    const start = U ? (P ? `${R(rn)} + 4` : R(rn)) : P ? `${R(rn)} - ${n * 4}` : `${R(rn)} - ${n * 4 - 4}`; const nb = `${R(rn)} ${U ? '+' : '-'} ${n * 4}`; let s = `{ u32 ad = ${start} & ~3u, nb = ${nb}; `;
    if (L) { list.forEach((r, i) => { s += r === 15 ? `u32 t = rd32(ad + ${i * 4}); ` : `r[${r}] = rd32(ad + ${i * 4}); `; }); if (W && !list.includes(rn)) s += `r[${rn}] = nb; `; if (pcIn) s += `${S ? 'returnFromException(); ' : ''}${jump('t')} `; return wrap(s + '}', 2 + n * 2 + (pcIn ? 1 : 0)); }
    list.forEach((r, i) => { s += `wr32(ad + ${i * 4}, ${r === 15 ? h(a + 12) : `r[${r}]`}); `; if (i === 0 && W) s += `r[${rn}] = nb; `; }); return wrap(s + '}', 2 + n * 2); }
  return null; }
const body = []; for (let i = 0; i < N; i++) { const a = i * 4, s = step(a, img.readUInt32LE(a)); body.push(`  case ${i}: L_${hex(a, 4)}: S(${h(a)}) ${s ?? `unknown(${h(a)}); return;`}`); }
fs.writeFileSync(out, `// Generated by tools/arm/translate.mjs from AUDIO64.DRV: the sound driver as native code. Do not edit.
#include "../../engine/driver.h"
extern const u32 driverSize = ${img.length}, driverCheck = 0x${crypto.createHash('sha1').update(img).digest('hex').slice(0, 8)}u;
#define T(n) clocks += (n)
#define S(a) if (clocks >= 0) { pc = a; return; } if (irqPending) { pc = a; enterInterrupt(); goto dispatch; }
void driverRun() {
  dispatch: switch (pc >> 2) {
${body.join('\n')}
  default: unknown(pc); } }
`);
console.log(`${N} words, ${calls} calls, ${body.filter(b => /unknown/.test(b)).length} not instructions`);
