// calls from game code into the platform libraries (second code section), with race / total counts
import { db } from './ir.mjs'; import * as I from './image.mjs'; import fs from 'node:fs'; import { fnDesc } from './types.mjs';
const rd = p => { const b = fs.readFileSync(p); return new Uint32Array(b.buffer, b.byteOffset, b.length >> 2); }; const race = rd(process.argv[2] ?? 'build/cov_race.bin'), all = rd('build/cov_all.bin'); const cut = 0x8c200000; const m = new Map();
const cx = (c, a) => c[(a & 0xffffff) >> 1];
for (const a of Object.keys(db.funcs).map(Number)) { if (a >= cut) continue; for (const [pc, t] of [...db.funcs[a].calls, ...db.funcs[a].tails]) if (t >= cut && cx(all, pc)) { if (!m.has(t)) m.set(t, { r: 0, l: 0, by: new Map() }); const x = m.get(t); x.r += cx(race, pc); x.l += cx(all, pc); x.by.set(I.hex(a), cx(all, pc)); } }
for (const [t, x] of [...m].sort((a, b) => a[0] - b[0])) console.log(I.hex(t), 'race', x.r, 'all', x.l, 'n', db.funcs[t].n, 'by', [...x.by].slice(0, 6).map(([f, c]) => f + ':' + c).join(' '));
