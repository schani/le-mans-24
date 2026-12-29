// Read the GD-ROM image (redump .cue/.bin, MODE1/2352) and list / extract the ISO9660 filesystem.
import fs from 'node:fs'; import path from 'node:path';
const dir = path.resolve(import.meta.dirname, '..');
const cue = fs.readdirSync(dir).find(f => f.endsWith('.cue'));
export function openDisc() {
  const tracks = []; let cur = null, hd = false;
  for (const l of fs.readFileSync(path.join(dir, cue), 'utf8').split(/\r?\n/)) {
    let m;
    if (/HIGH-DENSITY/.test(l)) hd = true;
    if ((m = l.match(/FILE "(.*)"/))) { cur = { file: path.join(dir, m[1]), hd }; tracks.push(cur); }
    else if ((m = l.match(/TRACK (\d+) (\S+)/))) { cur.n = +m[1]; cur.type = m[2]; }
    else if ((m = l.match(/INDEX 01 (\d+):(\d+):(\d+)/))) cur.pregap = (+m[1] * 60 + +m[2]) * 75 + +m[3];
  }
  let lba = 0, inHd = false;
  for (const t of tracks) {
    if (t.hd && !inHd) { lba = 45000; inHd = true; }
    t.size = fs.statSync(t.file).size; t.sectors = t.size / 2352;
    t.fileLba = lba; t.lba = lba + t.pregap; lba += t.sectors; t.fd = fs.openSync(t.file, 'r');
  }
  return {
    tracks,
    raw(lba) { const t = tracks.find(t => lba >= t.fileLba && lba < t.fileLba + t.sectors); if (!t) throw new Error('lba ' + lba);
      const b = Buffer.alloc(2352); fs.readSync(t.fd, b, 0, 2352, (lba - t.fileLba) * 2352); return b; },
    read(lba, bytes) { const n = Math.ceil(bytes / 2048), out = Buffer.alloc(n * 2048); for (let i = 0; i < n; i++) this.raw(lba + i).copy(out, i * 2048, 16, 2064); return out.subarray(0, bytes); },
    files() { const pvd = this.read(45016, 2048), out = [];
      const walk = (lba, len, p) => { const d = this.read(lba, len); let o = 0;
        while (o < len) { const n = d[o]; if (!n) { o = (o & ~2047) + 2048; continue; }
          const nl = d[o + 32]; let name = d.toString('latin1', o + 33, o + 33 + nl).replace(/;1$/, '');
          const e = { lba: d.readUInt32LE(o + 2), size: d.readUInt32LE(o + 10), dir: !!(d[o + 25] & 2) };
          if (nl > 1 || d[o + 33] > 1) { e.path = p + name; out.push(e); if (e.dir) walk(e.lba, e.size, e.path + '/'); }
          o += n; } };
      walk(pvd.readUInt32LE(156 + 2), pvd.readUInt32LE(156 + 10), ''); return out; },
  };
}
if (process.argv[1] === import.meta.filename) {
  const d = openDisc(), cmd = process.argv[2] ?? 'ls';
  if (cmd === 'tracks') console.table(d.tracks.map(({ n, type, fileLba, lba, sectors }) => ({ n, type, fileLba, lba, sectors })));
  if (cmd === 'ls') for (const f of d.files()) console.log(String(f.lba).padStart(7), String(f.size).padStart(10), f.path + (f.dir ? '/' : ''));
  if (cmd === 'x') { const out = process.argv[3]; for (const f of d.files()) { const p = path.join(out, f.path); if (f.dir) fs.mkdirSync(p, { recursive: true }); else fs.writeFileSync(p, d.read(f.lba, f.size)); }
    fs.writeFileSync(path.join(out, 'IP.BIN'), d.read(45000, 32768)); }
}
