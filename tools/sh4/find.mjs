// find.mjs <opcode name regex>: functions containing matching instructions
import { db, cfg } from './ir.mjs'; import * as I from './image.mjs'; import fs from 'node:fs'; import { fnDesc } from './types.mjs'; 
const re = new RegExp(process.argv[2]); const rd = p => { const b = fs.readFileSync(p); return new Uint32Array(b.buffer, b.byteOffset, b.length >> 2); }; const all = rd('build/cov_all.bin');
for (const a of Object.keys(db.funcs).map(Number)) { const h = []; for (const b of cfg(a).blocks.values()) for (const { pc, ins } of b.ins) if (ins && re.test(ins.o)) h.push(I.hex(pc) + ':' + all[(pc & 0xffffff) >> 1]); if (h.length) console.log(I.hex(a), 'n', db.funcs[a].n, 'calls', all[(a & 0xffffff) >> 1], h.slice(0, 8).join(' '), fnDesc(a)); }
