// The SH-4 FSCA lookup table as float bits (65536 entries). Stored as a delta-coded file against correctly rounded sin().
import fs from 'node:fs'; import path from 'node:path'; const root = path.resolve(import.meta.dirname, '..');
export function sinTable() { const t = fs.readFileSync(root + '/build/ext/flycast/core/hw/sh4/fsca-table.h', 'utf8'); const v = [...t.matchAll(/0x[0-9A-Fa-f]{8}/g)].map(x => Number(x[0])); const o = new Uint32Array(65536); for (let i = 0; i < 32768; i++) { o[i] = v[i]; o[i + 32768] = (v[i] ^ 0x80000000) >>> 0; } return o; }
