// The models and textures on the disc, read directly, without the game: for the choice of track and car (stage.js). Everything lies in DATA.ZIP: .VBIN files hold a tree of named blocks (nodes with a place, meshes, elements with one texture and one material), .PVR files a texture,
// .CLONE files say "this model, with those textures and colours in place of these". The formats were worked out from the one model that lies on the disc in words, too (CARS/PORSCHE70/PORSCHE70.VTXT).
const td = new TextDecoder('latin1'), LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const u32 = (d, o) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0, u16 = (d, o) => d[o] | d[o + 1] << 8;
const inflate = async d => new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
// The archive: its list of files comes first, not last as usual; places count from the end of that list. read(offset, length) -> bytes
export async function openData(disc) { const f = disc.files.get('/DATA.ZIP'), read = async (o, n) => { const a = Math.floor(o / 2048), b = Math.ceil((o + n) / 2048); return (await disc.read(f.lba + a, b - a)).slice(o - a * 2048, o - a * 2048 + n); };
  let d = await read(0, 1 << 19), o = 0; const files = new Map(); for (;;) { if (o + 600 > d.length) d = await read(0, d.length * 2); if (u32(d, o) !== 0x02014b50) break; const n = u16(d, o + 28), name = td.decode(d.subarray(o + 46, o + 46 + n)).replaceAll('\\', '/').toUpperCase(); files.set(name, { how: u16(d, o + 10), packed: u32(d, o + 20), size: u32(d, o + 24), at: u32(d, o + 42) }); o += 46 + n + u16(d, o + 30) + u16(d, o + 32); }
  const start = o; let base = null; return { files, has: n => files.has(n.toUpperCase()), async load(name) { const e = files.get(name.toUpperCase()); if (!e) return null; if (!e.size) return new Uint8Array(0); const off = await (base ??= read(e.at, 4).then(h => u32(h, 0) === 0x04034b50 ? 0 : start)); const h = await read(off + e.at, 30 + name.length + 64 + e.packed), p = 30 + u16(h, 26) + u16(h, 28), body = h.length >= p + e.packed ? h.subarray(p, p + e.packed) : await read(off + e.at + p, e.packed); return e.how ? inflate(body) : body; } }; }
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
          const idx = e.index;
          for (let o = i.at; o + 1 < i.end;) {
            const n = u16(d, o); o += 2;
            let a = u16(d, o), bb = u16(d, o + 2);
            for (let j = 2; j < n; j++) {
              const cc = u16(d, o + j * 2);
              if (j & 1) idx.push(bb, a, cc); else idx.push(a, bb, cc);
              a = bb; bb = cc;
            }
            o += n * 2;
          }
        } else {
          const n = (i.end - i.at) >> 1, idx = new Array(n);
          for (let k = 0, o = i.at; k < n; k++, o += 2) idx[k] = u16(d, o);
          e.index = idx;
        }
      }); }
      else if (c.kind === 'SurfaceProperties') { const n = u32(d, c.at + 4); e.texture = td.decode(d.subarray(c.at + 8, c.at + 8 + n)).toLowerCase(); children(c.at + 8 + n, c.end, s => { if (s.kind === 'Material') e.diffuse = [F(s.at), F(s.at + 4), F(s.at + 8), F(s.at + 12)]; else if (s.kind === 'RenderStateGroup') { e.blend = u32(d, s.at + 4); e.clamp = u32(d, s.at + 12); e.cull = u32(d, s.at + 24); } }); } }); m.elements.push(e); };
  children(4, d.length, b => { if (b.kind === 'SceneNode') node(b.at, b.end, b.name, SAME, null); }); return { nodes, parts, odd }; }
// ---- textures
const SPREAD = new Uint32Array(1024); for (let v = 0; v < 1024; v++) { let r = 0; for (let i = 0; i < 10; i++) r |= (v >> i & 1) << 2 * i; SPREAD[v] = r; }
const put16 = (px, p, f, v) => { if (f === 0) { px[p] = (v >> 10 & 31) * 255 / 31; px[p + 1] = (v >> 5 & 31) * 255 / 31; px[p + 2] = (v & 31) * 255 / 31; px[p + 3] = v >> 15 ? 255 : 0; } else if (f === 2) { px[p] = (v >> 8 & 15) * 17; px[p + 1] = (v >> 4 & 15) * 17; px[p + 2] = (v & 15) * 17; px[p + 3] = (v >> 12) * 17; } else { px[p] = (v >> 11) * 255 / 31; px[p + 1] = (v >> 5 & 63) * 255 / 63; px[p + 2] = (v & 31) * 255 / 31; px[p + 3] = 255; } };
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
