// crossdiff.mjs <dir> <step> [gap] : ranges of memory that differ between the recorded original (<step>.ram) and the engine (<step>.nat)
import fs from 'node:fs'; const [d, s, gap = 64] = process.argv.slice(2); const rd = f => { const b = fs.readFileSync(f); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const O = rd(`${d}/${s}.ram`), N = rd(`${d}/${s}.nat`), h = x => (x >>> 0).toString(16).padStart(8, '0'), out = []; let c = null;
for (let i = 0x4000; i < O.length; i++) if (O[i] !== N[i]) { if (c && i - c.e <= +gap) { c.e = i; c.n++; } else out.push(c = { b: i, e: i, n: 1 }); }
for (const r of out) console.log(h(0x8c000000 + r.b * 4), h(0x8c000000 + r.e * 4), r.n, 'orig', [...O.subarray(r.b, r.b + 4)].map(h).join(' '), 'nat', [...N.subarray(r.b, r.b + 4)].map(h).join(' '));
