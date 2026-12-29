import fs from 'node:fs'; import { db } from './ir.mjs'; import { fnName, fnDesc } from './types.mjs'; import { hex, root } from './image.mjs';
const b = fs.readFileSync(root + '/build/cov_race.bin'); const c = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2);
const h = new Map(); for (const a of Object.keys(db.funcs).map(Number)) { const n = c[(a & 0xffffff) >> 1]; if (n) { if (!h.has(n)) h.set(n, []); h.get(n).push(a); } }
for (const [n, l] of [...h].sort((x, y) => y[1].length - x[1].length).slice(0, 14)) console.log(n, l.length, l.slice(0, 10).map(a => fnName(a) + '[' + fnDesc(a) + ']').join(' '));
