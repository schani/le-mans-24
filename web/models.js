// The models and textures on the disc, read directly, without the game: for the choice of track and car (stage.js). Everything lies in DATA.ZIP: .VBIN files hold a tree of named blocks (nodes with a place, meshes, elements with one texture and one material), .PVR files a texture,
// .CLONE files say "this model, with those textures and colours in place of these". The formats were worked out from the one model that lies on the disc in words, too (CARS/PORSCHE70/PORSCHE70.VTXT).
const td = new TextDecoder('latin1'), LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const u32 = (d, o) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0, u16 = (d, o) => d[o] | d[o + 1] << 8;
const inflateStream = async d => new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());

// Fast synchronous RFC 1951 raw-deflate for DATA.ZIP entries (avoids per-file Blob/ReadableStream/DecompressionStream overhead)
const LBASE = new Uint16Array([3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]);
const LEXT = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]);
const DBASE = new Uint16Array([1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]);
const DEXT = new Uint8Array([0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]);
const CLORD = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
const hCnt = new Int32Array(16), hOff = new Int32Array(16), clLens = new Uint8Array(19), dynLens = new Uint8Array(320), CL_T = new Int32Array(128), LL_T = new Int32Array(512), DD_T = new Int32Array(256);
const rev = (c, l) => { let v = 0; for (let i = 0; i < l; i++) v = (v << 1) | ((c >> i) & 1); return v; };
function huff(lens, off, n, bits, scratch) {
  hCnt.fill(0); let maxL = 0;
  for (let i = 0; i < n; i++) { const l = lens[off + i]; if (l) { hCnt[l]++; if (l > maxL) maxL = l; } }
  if (!maxL) return { t: scratch ? (scratch[0] = 0, scratch) : new Int32Array(1), m: 0, s: null };
  let code = 0; for (let l = 1; l <= maxL; l++) { code = (code + hCnt[l - 1]) << 1; hOff[l] = code; }
  const b = Math.min(bits, maxL), sz = 1 << b, m = sz - 1, t = scratch ?? new Int32Array(sz); let s = null;
  if (maxL > b) {
    t.fill(0, 0, sz);
    const sb = maxL - b, ss = 1 << sb, sub = [];
    for (let i = 0; i < n; i++) { const l = lens[off + i]; if (!l) continue; const c = rev(hOff[l]++, l);
      if (l <= b) { const val = (i << 4) | l, step = 1 << l; for (let k = c; k <= m; k += step) t[k] = val; }
      else { const lo = c & m; let idx = t[lo]; if (!idx) { idx = sub.length; sub.push(new Int32Array(ss)); t[lo] = -(idx + 1); } else idx = -idx - 1;
        const st = sub[idx], val = (i << 4) | (l - b), step = 1 << (l - b); for (let k = c >> b; k < ss; k += step) st[k] = val; } }
    s = { sub, b, m: ss - 1 };
  } else { for (let i = 0; i < n; i++) { const l = lens[off + i]; if (!l) continue; const c = rev(hOff[l]++, l), val = (i << 4) | l, step = 1 << l; for (let k = c; k <= m; k += step) t[k] = val; } }
  return { t, m, s };
}
const FIX_LL = (() => { const a = new Uint8Array(288); a.fill(8, 0, 144); a.fill(9, 144, 256); a.fill(7, 256, 280); a.fill(8, 280, 288); return huff(a, 0, 288, 9); })();
const FIX_DD = (() => { const a = new Uint8Array(32).fill(5); return huff(a, 0, 32, 5); })();
function inflateRaw(src, outSize) {
  const out = new Uint8Array(outSize), slen = src.length; let pos = 0, op = 0, bb = 0, bn = 0;
  const need = k => { while (bn < k) { bb |= (pos < slen ? src[pos++] : 0) << bn; bn += 8; } };
  const read = k => { need(k); const v = bb & ((1 << k) - 1); bb >>>= k; bn -= k; return v; };
  const dec = h => { need(15); let e = h.t[bb & h.m]; if (e < 0) { const s = h.s; bb >>>= s.b; bn -= s.b; e = s.sub[-e - 1][bb & s.m]; } const l = e & 15; bb >>>= l; bn -= l; return e >>> 4; };
  for (;;) {
    const fin = read(1), typ = read(2);
    if (typ === 0) { bb = 0; bn = 0; const len = src[pos] | (src[pos + 1] << 8); pos += 4; out.set(src.subarray(pos, pos + len), op); pos += len; op += len; }
    else if (typ === 1 || typ === 2) {
      let ll, dd;
      if (typ === 1) { ll = FIX_LL; dd = FIX_DD; }
      else {
        const hlit = read(5) + 257, hdist = read(5) + 1, hclen = read(4) + 4; clLens.fill(0);
        for (let i = 0; i < hclen; i++) clLens[CLORD[i]] = read(3);
        const cl = huff(clLens, 0, 19, 7, CL_T), tot = hlit + hdist;
        for (let i = 0; i < tot;) { const s = dec(cl); if (s < 16) dynLens[i++] = s; else if (s === 16) { const r = read(2) + 3, v = dynLens[i - 1]; for (let k = 0; k < r; k++) dynLens[i++] = v; } else if (s === 17) { const r = read(3) + 3; for (let k = 0; k < r; k++) dynLens[i++] = 0; } else { const r = read(7) + 11; for (let k = 0; k < r; k++) dynLens[i++] = 0; } }
        ll = huff(dynLens, 0, hlit, 9, LL_T); dd = huff(dynLens, hlit, hdist, 8, DD_T);
      }
      const lt = ll.t, lm = ll.m, ls = ll.s, dt = dd.t, dm = dd.m, ds = dd.s;
      for (;;) {
        while (bn < 15 && pos < slen) { bb |= src[pos++] << bn; bn += 8; }
        let e = lt[bb & lm]; if (e < 0) { bb >>>= ls.b; bn -= ls.b; e = ls.sub[-e - 1][bb & ls.m]; }
        const l = e & 15; bb >>>= l; bn -= l; const sym = e >>> 4;
        if (sym < 256) { out[op++] = sym; continue; }
        if (sym === 256) break;
        const li = sym - 257, le = LEXT[li]; let mlen = LBASE[li];
        if (le) { while (bn < le && pos < slen) { bb |= src[pos++] << bn; bn += 8; } mlen += bb & ((1 << le) - 1); bb >>>= le; bn -= le; }
        while (bn < 15 && pos < slen) { bb |= src[pos++] << bn; bn += 8; }
        let de = dt[bb & dm]; if (de < 0) { bb >>>= ds.b; bn -= ds.b; de = ds.sub[-de - 1][bb & ds.m]; }
        const dl = de & 15; bb >>>= dl; bn -= dl; const di = de >>> 4, dex = DEXT[di]; let dist = DBASE[di];
        if (dex) { while (bn < dex && pos < slen) { bb |= src[pos++] << bn; bn += 8; } dist += bb & ((1 << dex) - 1); bb >>>= dex; bn -= dex; }
        let sp = op - dist;
        if (dist >= mlen) { out.copyWithin(op, sp, sp + mlen); op += mlen; }
        else if (dist === 1) { out.fill(out[sp], op, op + mlen); op += mlen; }
        else { while (mlen--) out[op++] = out[sp++]; }
      }
    } else return null;
    if (fin) break;
  }
  return op === outSize ? out : null;
}

// The archive: its list of files comes first, not last as usual; places count from the end of that list. read(offset, length) -> bytes
export async function openData(disc) {
  const f = disc.files.get('/DATA.ZIP'), read = async (o, n) => { const a = Math.floor(o / 2048), b = Math.ceil((o + n) / 2048); return (await disc.read(f.lba + a, b - a)).subarray(o - a * 2048, o - a * 2048 + n); };
  let d = await read(0, 307200), o = 0; const files = new Map();
  for (;;) { if (o + 600 > d.length) d = await read(0, d.length * 2); if (u32(d, o) !== 0x02014b50) break; const n = u16(d, o + 28), name = td.decode(d.subarray(o + 46, o + 46 + n)).replaceAll('\\', '/').toUpperCase(); files.set(name, { how: u16(d, o + 10), packed: u32(d, o + 20), size: u32(d, o + 24), at: u32(d, o + 42) }); o += 46 + n + u16(d, o + 30) + u16(d, o + 32); }
  const start = o, first = files.values().next().value;
  let base = first && first.at + 4 <= d.length ? Promise.resolve(u32(d, first.at) === 0x04034b50 ? 0 : start) : null;
  // Small byte-budgeted LRU cache (<= 2 MB) for repeated small entries (wheels, driver, .CLONE, _PGD.VBIN, shared PVRs)
  const cache = new Map(); let cachedBytes = 0;
  return { files, has: n => files.has(n.toUpperCase()), async load(name) {
    const key = name.toUpperCase(), e = files.get(key); if (!e) return null; if (!e.size) return new Uint8Array(0);
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v.p; }
    const p = (async () => {
      const off = await (base ??= read(e.at, 4).then(h => u32(h, 0) === 0x04034b50 ? 0 : start));
      const h = await read(off + e.at, 30 + key.length + 64 + e.packed), q = 30 + u16(h, 26) + u16(h, 28), body = h.length >= q + e.packed ? h.subarray(q, q + e.packed) : await read(off + e.at + q, e.packed);
      if (!e.how) return body.slice();
      return inflateRaw(body, e.size) ?? inflateStream(body);
    })();
    if (e.size <= 262144) { cache.set(key, { p, n: e.size }); cachedBytes += e.size; while (cachedBytes > 2 << 20 && cache.size > 1) { const k0 = cache.keys().next().value; cachedBytes -= cache.get(k0).n; cache.delete(k0); } }
    return p;
  } };
}
// ---- models
// A block: ~Name, 0, whether it has a name of its own and that name, the length of the rest (these four bytes included)
function block(d, o, end) { if (o + 6 > end || d[o] !== 126) return null; let e = o; while (d[e]) e++; const kind = td.decode(d.subarray(o + 1, e)); let name = '', p = e + 1; if (d[p++]) { const n = u32(d, p); name = td.decode(d.subarray(p + 4, p + 4 + n)); p += 4 + n; } const size = u32(d, p); return { kind, name, at: p + 4, end: p + size }; }
const SAME = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
// a place inside another one: 3 x 3 matrix (by columns) and position
const inside = (A, B) => { const o = new Array(12); for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) o[c * 3 + r] = A[r] * B[c * 3] + A[3 + r] * B[c * 3 + 1] + A[6 + r] * B[c * 3 + 2] + (c === 3 ? A[9 + r] : 0); return o; };
// { nodes: [{ name, place }], parts: [{ node, mesh, place, position, normal, uv, colour, elements: [{ index (triangles), texture, diffuse, blend, clamp, cull }] }] }
export function model(d) { const f = new DataView(d.buffer, d.byteOffset, d.byteLength), F = o => f.getFloat32(o, true), nodes = [], parts = [], odd = {}; if (td.decode(d.subarray(0, 4)) !== 'FISH') throw new Error('not a model');
  const children = (o, end, each) => { for (let b; (b = block(d, o, end)); o = b.end) each(b); return o; };
  // the part that all nodes have: version, which of position, turn and size are the usual ones and therefore missing, those that are not, what stands in it
  const node = (o, end, name, up, outer) => { o += 4; const same = d[o++]; let px = 0, py = 0, pz = 0, x = 0, y = 0, z = 0, w = 1, s = 1; if (!(same & 1)) { px = F(o); py = F(o + 4); pz = F(o + 8); o += 12; } if (!(same & 2)) { x = F(o); y = F(o + 4); z = F(o + 8); w = F(o + 12); o += 16; } if (!(same & 4)) { s = F(o); o += 4; }
    const own = [(1 - 2 * (y * y + z * z)) * s, 2 * (x * y + z * w) * s, 2 * (x * z - y * w) * s, 2 * (x * y - z * w) * s, (1 - 2 * (x * x + z * z)) * s, 2 * (y * z + x * w) * s, 2 * (x * z + y * w) * s, 2 * (y * z - x * w) * s, (1 - 2 * (x * x + y * y)) * s, px, py, pz];
    const n = { name, outer, place: inside(up, own) }; nodes.push(n);
    children(o, end, c => { if (c.kind === 'SceneNode') node(c.at, c.end, c.name, n.place, n); else if (c.kind === 'Instance') { const k = u32(d, c.at + 4), i = node(c.at + 8 + k, c.end, c.name, n.place, n); i.of = td.decode(d.subarray(c.at + 8, c.at + 8 + k)); } else if (/Mesh$|^CarSurf/.test(c.kind)) mesh(c, n); else if (c.kind !== 'BoundingVolume') odd[c.kind] = (odd[c.kind] ?? 0) + 1; }); return n; };
  const mesh = (b, up) => { const m = { name: b.name, kind: b.kind, elements: [] }; let o = b.at + 4; if (b.kind === 'MultipleMaterialsMesh') { o += 4; for (let c; (c = block(d, o, b.end)); o = c.end); o += 4; } /* (the ground at Le Mans has other colours for every time of day; those of the elements are used here) */ for (let c; (c = block(d, o, b.end)); o = c.end) if (c.kind === 'VertexSet') corners(c, m); else if (c.kind === 'ElementArray') { children(c.at, c.end, e => element(e, m)); o = c.end; break; } else break; parts.push(m); m.node = node(o, b.end, b.name, up.place, up); m.place = m.node.place; };
  const floats = c => { const n = c.end - c.at >> 2, a = new Float32Array(n); if (LE) { new Uint8Array(a.buffer).set(d.subarray(c.at, c.at + n * 4)); return a; } for (let i = 0; i < n; i++) a[i] = F(c.at + i * 4); return a; };
  const corners = (b, m) => { m.count = u32(d, b.at); m.attributes = u32(d, b.at + 4); children(b.at + 12, b.end, c => { m[{ PositionArray: 'position', NormalArray: 'normal', TextureCoords: 'uv', IntensityArray: 'light', ColorArray: 'colour' }[c.kind] ?? c.kind] = floats(c); }); };
  const element = (b, m) => { const e = { index: [], texture: '', diffuse: [1, 1, 1, 1] }; children(b.at + 4, b.end, c => {
      if (c.kind === 'MeshFaceSet') { e.kind = u32(d, c.at + 8); children(c.at + 12, c.end, i => {
        if (e.kind === 1) {
          let tot = 0;
          for (let o = i.at; o + 1 < i.end;) { const n = u16(d, o); tot += (n > 2 ? n - 2 : 0) * 3; o += 2 + n * 2; }
          const prev = e.index, idx = new Uint16Array(prev.length + tot);
          if (prev.length) idx.set(prev);
          let w = prev.length;
          for (let o = i.at; o + 1 < i.end;) {
            const n = u16(d, o); o += 2;
            let a = u16(d, o), bb = u16(d, o + 2);
            for (let j = 2; j < n; j++) {
              const cc = u16(d, o + j * 2);
              if (j & 1) { idx[w++] = bb; idx[w++] = a; idx[w++] = cc; } else { idx[w++] = a; idx[w++] = bb; idx[w++] = cc; }
              a = bb; bb = cc;
            }
            o += n * 2;
          }
          e.index = idx;
        } else {
          const n = (i.end - i.at) >> 1, idx = new Uint16Array(n);
          for (let k = 0, o = i.at; k < n; k++, o += 2) idx[k] = u16(d, o);
          e.index = idx;
        }
      }); }
      else if (c.kind === 'SurfaceProperties') { const n = u32(d, c.at + 4); e.texture = td.decode(d.subarray(c.at + 8, c.at + 8 + n)).toLowerCase(); children(c.at + 8 + n, c.end, s => { if (s.kind === 'Material') e.diffuse = [F(s.at), F(s.at + 4), F(s.at + 8), F(s.at + 12)]; else if (s.kind === 'RenderStateGroup') { e.blend = u32(d, s.at + 4); e.clamp = u32(d, s.at + 12); e.cull = u32(d, s.at + 24); } }); } }); m.elements.push(e); };
  children(4, d.length, b => { if (b.kind === 'SceneNode') node(b.at, b.end, b.name, SAME, null); }); return { nodes, parts, odd }; }
// ---- textures
const SPREAD = new Uint32Array(1024); for (let v = 0; v < 1024; v++) { let r = 0; for (let i = 0; i < 10; i++) r |= (v >> i & 1) << 2 * i; SPREAD[v] = r; }
const C5 = new Uint8Array(32), C6 = new Uint8Array(64);
for (let i = 0; i < 32; i++) C5[i] = i * 255 / 31;
for (let i = 0; i < 64; i++) C6[i] = i * 255 / 63;
const put16 = (px, p, f, v) => { if (f === 0) { px[p] = C5[v >> 10 & 31]; px[p + 1] = C5[v >> 5 & 31]; px[p + 2] = C5[v & 31]; px[p + 3] = v >> 15 ? 255 : 0; } else if (f === 2) { px[p] = (v >> 8 & 15) * 17; px[p + 1] = (v >> 4 & 15) * 17; px[p + 2] = (v & 15) * 17; px[p + 3] = (v >> 12) * 17; } else { px[p] = C5[v >> 11]; px[p + 1] = C6[v >> 5 & 63]; px[p + 2] = C5[v & 31]; px[p + 3] = 255; } };
// -> { w, h, px: RGBA bytes }; only the largest size. Kinds: 1, 2 twiddled (2: with smaller sizes before it), 3, 4 the same as 2 x 2 blocks from a list of 256, 9 rows, 13 a rectangle, 16, 17 as 3, 4 with a shorter list
export function texture(d) { let o = 0; while (u32(d, o) !== 0x54525650) o += u32(d, o) === 0x58494247 ? 8 + u32(d, o + 4) : 4; const f = d[o + 8], kind = d[o + 9], w = u16(d, o + 12), h = u16(d, o + 14), px = new Uint8Array(w * h * 4); o += 16;
  if (kind === 3 || kind === 4 || kind === 16 || kind === 17) { const n = kind < 5 ? 256 : kind === 16 ? (w <= 16 ? 16 : w <= 32 ? 32 : w <= 64 ? 128 : 256) : w <= 16 ? 16 : w <= 32 ? 64 : w <= 64 ? 128 : 256, cb = new Uint8Array(n * 16);
    for (let i = 0; i < n; i++) { const q = o + i * 8, c = i * 16; put16(cb, c, f, u16(d, q)); put16(cb, c + 4, f, u16(d, q + 2)); put16(cb, c + 8, f, u16(d, q + 4)); put16(cb, c + 12, f, u16(d, q + 6)); }
    o += n * 8; if (kind === 4 || kind === 17) for (let s = 1; s < w; s *= 2) o += Math.max(1, s * s / 4);
    const hw = w >> 1, hh = h >> 1, m = Math.min(hw, hh), mask = m - 1, k = Math.log2(m), sh = 2 * k, wide = hw > hh;
    const px32 = new Uint32Array(px.buffer), cb32 = new Uint32Array(cb.buffer);
    for (let y = 0; y < hh; y++) { const sy = SPREAD[y & mask] | (y >= m && !wide ? (y >> k) << sh : 0), r0 = y * 2 * w, r1 = r0 + w;
      for (let x = 0; x < hw; x++) { const idx = d[o + (sy | SPREAD[x & mask] << 1 | (x >= m && wide ? (x >> k) << sh : 0))] << 2, p0 = r0 + (x << 1), p1 = r1 + (x << 1);
        px32[p0] = cb32[idx]; px32[p1] = cb32[idx + 1]; px32[p0 + 1] = cb32[idx + 2]; px32[p1 + 1] = cb32[idx + 3]; } }
  } else if (kind === 9 || kind === 11) { for (let i = 0, p = 0, n = w * h; i < n; i++, p += 4) put16(px, p, f, u16(d, o + i * 2)); }
  else { if (kind === 2) o = d.length - w * h * 2; const m = Math.min(w, h), mask = m - 1, k = Math.log2(m), sh = 2 * k, wide = w > h;
    for (let y = 0; y < h; y++) { const sy = SPREAD[y & mask] | (y >= m && !wide ? (y >> k) << sh : 0), row = y * w * 4;
      for (let x = 0; x < w; x++) put16(px, row + x * 4, f, u16(d, o + (sy | SPREAD[x & mask] << 1 | (x >= m && wide ? (x >> k) << sh : 0)) * 2)); } }
  return { w, h, px }; }
