// The GD-ROM image: redump-style .cue + .bin tracks (or a .gdi), ISO 9660 file system in the high-density area.
// `source` objects provide { name, size, read(offset, length) -> Uint8Array | Promise<Uint8Array> }.
const td = new TextDecoder('latin1');
const strip = (raw, n) => { const o = new Uint8Array(n * 2048); for (let i = 0; i < n; i++) o.set(raw.subarray(i * 2352 + 16, i * 2352 + 2064), i * 2048); return o; };
export async function openDisc(sources) {
  const byName = n => sources.find(s => s.name.toLowerCase() === n.toLowerCase()); const sheet = sources.find(s => /\.cue$/i.test(s.name)) ?? sources.find(s => /\.gdi$/i.test(s.name));
  let tracks = [];
  if (sheet && /\.cue$/i.test(sheet.name)) {
    const text = td.decode(await sheet.read(0, sheet.size)); let hd = false, cur = null;
    for (const l of text.split(/\r?\n/)) { let m; if (/HIGH-DENSITY/.test(l)) hd = true; if ((m = l.match(/FILE "(.*)"/))) tracks.push(cur = { src: byName(m[1]), name: m[1], hd }); }
    let lba = 0, inHd = false; for (const t of tracks) { if (t.hd && !inHd) { lba = 45000; inHd = true; } if (!t.src) throw new Error(`Missing track file: ${t.name}`); t.lba = lba; t.sectors = Math.floor(t.src.size / 2352); lba += t.sectors; }
  } else if (sheet) {
    for (const l of td.decode(await sheet.read(0, sheet.size)).split(/\r?\n/).slice(1)) { const m = l.match(/^\s*\d+\s+(\d+)\s+(\d+)\s+(\d+)\s+(?:"([^"]+)"|(\S+))/); if (!m) continue; const src = byName(m[4] ?? m[5]); if (!src) throw new Error(`Missing track file: ${m[4] ?? m[5]}`); if (+m[3] !== 2352) throw new Error('Only 2352-byte sectors are supported'); tracks.push({ src, lba: +m[1], sectors: Math.floor(src.size / 2352) }); }
  } else throw new Error('No .cue or .gdi file among the selected files');
  const disc = { tracks,
    // user data of `n` consecutive sectors
    async read(lba, n) { const t = tracks.find(t => lba >= t.lba && lba < t.lba + t.sectors); if (!t) throw new Error('bad sector ' + lba); n = Math.min(n, t.lba + t.sectors - lba); const raw = await t.src.read((lba - t.lba) * 2352, n * 2352); return strip(raw, n); },
    readSync(lba, n) { const t = tracks.find(t => lba >= t.lba && lba < t.lba + t.sectors); n = Math.min(n, t.lba + t.sectors - lba); return strip(t.src.read((lba - t.lba) * 2352, n * 2352), n); } };
  return mount(disc);
}
// The sectors that keep.js took out of an archive: `source` holds the user data of all `extents` [first sector, number, where in the source (in sectors)] one after the other.
// Every other sector of the disc reads as zeros: films and music that the race never asks for.
export function openKept(source, extents) {
  const take = (lba, n, read) => { const l = []; for (const [a, k, at] of extents) { const from = Math.max(lba, a), to = Math.min(lba + n, a + k); if (from < to) l.push([(from - lba) * 2048, read((at + from - a) * 2048, (to - from) * 2048)]); } return l; };
  const join = (l, lba, n) => { if (l.length === 1 && l[0][0] === 0 && l[0][1].length === n * 2048) return l[0][1]; const o = new Uint8Array(n * 2048); let k = 0; for (const [at, d] of l) { o.set(d, at); k += d.length; } if (k < o.length) console.warn(`Not kept from the disc: ${n - k / 2048} of ${n} sectors from ${lba}`); return o; };
  return mount({ tracks: [], async read(lba, n) { const l = take(lba, n, (o, k) => source.read(o, k)); for (const e of l) e[1] = await e[1]; return join(l, lba, n); }, readSync(lba, n) { return join(take(lba, n, (o, k) => source.read(o, k)), lba, n); } }); }
// ---- file system
export const PVD = 45016; const u32 = (d, o) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0;
// the root folder's { lba, size }, from sector PVD
export function root(pvd) { if (td.decode(pvd.subarray(1, 6)) !== 'CD001') throw new Error('No GD-ROM file system found'); return { lba: u32(pvd, 158), size: u32(pvd, 166) }; }
// what a folder of `len` bytes contains: { name, lba, size, dir }
export function* folder(d, len) { let o = 0; while (o < len) { const n = d[o]; if (!n) { o = (o & ~2047) + 2048; continue; } const nl = d[o + 32]; if (nl > 1 || d[o + 33] > 1) yield { name: td.decode(d.subarray(o + 33, o + 33 + nl)).replace(/;1$/, '').toUpperCase(), lba: u32(d, o + 2), size: u32(d, o + 10), dir: !!(d[o + 25] & 2) }; o += n; } }
const attach = (disc, files, dirs) => { disc.files = files; disc.dirs = dirs; disc.entries = p => new Set([...files.keys(), ...dirs.keys()].filter(k => k !== p && k.startsWith(p)).map(k => k.slice(p.length).split('/')[0])).size; disc.load = async name => { const f = files.get(name.toUpperCase()); return (await disc.read(f.lba, Math.ceil(f.size / 2048))).subarray(0, f.size); }; return disc; };
export function reopenDisc(sources, { kept, tracks: raw, fs, dirs }) {
  if (kept) {
    const source = sources[0];
    const take = (lba, n, read) => { const l = []; for (const [a, k, at] of kept) { const from = Math.max(lba, a), to = Math.min(lba + n, a + k); if (from < to) l.push([(from - lba) * 2048, read((at + from - a) * 2048, (to - from) * 2048)]); } return l; };
    const join = (l, lba, n) => { if (l.length === 1 && l[0][0] === 0 && l[0][1].length === n * 2048) return l[0][1]; const o = new Uint8Array(n * 2048); let k = 0; for (const [at, d] of l) { o.set(d, at); k += d.length; } if (k < o.length) console.warn(`Not kept from the disc: ${n - k / 2048} of ${n} sectors from ${lba}`); return o; };
    return attach({ tracks: [], async read(lba, n) { const l = take(lba, n, (o, k) => source.read(o, k)); for (const e of l) e[1] = await e[1]; return join(l, lba, n); }, readSync(lba, n) { return join(take(lba, n, (o, k) => source.read(o, k)), lba, n); } }, fs, dirs);
  }
  const tracks = raw.map(t => ({ ...t, src: sources[t.idx] }));
  return attach({ tracks,
    async read(lba, n) { const t = tracks.find(t => lba >= t.lba && lba < t.lba + t.sectors); if (!t) throw new Error('bad sector ' + lba); n = Math.min(n, t.lba + t.sectors - lba); const r = await t.src.read((lba - t.lba) * 2352, n * 2352); return strip(r, n); },
    readSync(lba, n) { const t = tracks.find(t => lba >= t.lba && lba < t.lba + t.sectors); n = Math.min(n, t.lba + t.sectors - lba); return strip(t.src.read((lba - t.lba) * 2352, n * 2352), n); } }, fs, dirs);
}
async function mount(disc) { const files = new Map(), dirs = new Map();
  const walk = async (lba, len, p) => { dirs.set(p, true); const sub = []; for (const { name, ...e } of folder(await disc.read(lba, Math.ceil(len / 2048)), len)) if (e.dir) sub.push(walk(e.lba, e.size, p + name + '/')); else files.set(p + name, e); if (sub.length) await Promise.all(sub); };
  const r = root(await disc.read(PVD, 1)); await walk(r.lba, r.size, '/'); return attach(disc, files, dirs);
}
