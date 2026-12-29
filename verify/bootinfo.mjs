// compare RAM at program entry with the executable image
import fs from 'node:fs'; const im = fs.readFileSync('build/disc/LEMANS24.BIN');
for (const f of process.argv.slice(2)) { const b = fs.readFileSync('build/snap/' + f); const r = b.subarray(240); const h = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 240)); let d = 0; const dl = []; for (let i = 0; i < im.length; i += 4) if (im.readUInt32LE(i) !== r.readUInt32LE(0x10000 + i)) { d++; dl.push((0x8c010000 + i).toString(16)); }
  let nz = 0; const rg = []; for (let a = 0; a < 0x1000000; a += 4) { if (a >= 0x10000 && a < 0x10000 + im.length) continue; if (r.readUInt32LE(a)) { nz++; if (!rg.length || a - rg[rg.length - 1][1] > 256) rg.push([a, a]); else rg[rg.length - 1][1] = a; } }
  console.log(f, 'imgdiff', d, dl.slice(0, 40).join(' '), 'nonzero outside', nz, 'sp', h[15].toString(16), 'ranges', rg.length, rg.slice(0, 12).map(x => x.map(y => y.toString(16)).join('-')).join(' ')); }
