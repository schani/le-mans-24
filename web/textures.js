// Textures for the new graphics: the track's own, enlarged and with cleaned-up edges, in three arrays (256, 512 and 1024 texels wide); small-scale structure for the ground, made by formula.
import { Enlarger } from './enlarge.js'; import { HEAD, SCREEN } from './glsl.js'; import { decode } from './render.js'; import { fingerprint, material } from './materials.js'; import { paint } from './paint.js';
export const SIZES = [256, 512, 1024, 1024], SHIFT = 9; // 0..2: BC3 (alpha/paint), 3: 1024 BC1 (opaque, half size)
// fallback BC3 -> BC1 strip (workers already return BC1 when requested)
function toBC1(d) { const n = d.length >> 4, o = new Uint8Array(n << 3); for (let i = 0; i < n; i++) { const s = i * 16 + 8, t = i * 8; let a = d[s] | d[s + 1] << 8, b = d[s + 2] | d[s + 3] << 8, bits = (d[s + 4] | d[s + 5] << 8 | d[s + 6] << 16 | d[s + 7] << 24) >>> 0; if (a < b) { const m = a; a = b; b = m; bits = (bits ^ 0x55555555) >>> 0; } else if (a === b) bits = 0; o[t] = a; o[t + 1] = a >> 8; o[t + 2] = b; o[t + 3] = b >> 8; o[t + 4] = bits; o[t + 5] = bits >> 8; o[t + 6] = bits >> 16; o[t + 7] = bits >> 24; } return o; }
let bleedBuf = null;
// Texels that are fully transparent get the colour of their neighbours, so that no wrong colour shows at the edges
export function bleed(px, w, h) { const len = px.length; let any = false; for (let i = 0; i < len; i++) if (px[i] >>> 24 < 8) { any = true; break; } if (!any) return;
  let total = 0; for (let sw = w, sh = h;; sw >>= 1, sh >>= 1) { total += sw * sh * 4; if (sw <= 1 || sh <= 1) break; }
  if (!bleedBuf || bleedBuf.length < total) { bleedBuf?.buffer.transfer?.(0); bleedBuf = new Float32Array(total); }
  const b = bleedBuf;
  for (let i = 0, q = 0; i < len; i++, q += 4) { const p = px[i], a8 = p >>> 24; if (a8 === 0) { b[q] = 0; b[q + 1] = 0; b[q + 2] = 0; b[q + 3] = 0; } else if (a8 === 255) { b[q] = p & 255; b[q + 1] = p >> 8 & 255; b[q + 2] = p >> 16 & 255; b[q + 3] = 1; } else { const a = a8 / 255; b[q] = (p & 255) * a; b[q + 1] = (p >> 8 & 255) * a; b[q + 2] = (p >> 16 & 255) * a; b[q + 3] = a; } }
  const offs = [0], ws = [w]; let sw = w, sh = h, prev = 0, off = len * 4;
  while (sw > 1 && sh > 1) { const nw = sw >> 1, nh = sh >> 1, row = sw * 4; offs.push(off); ws.push(nw); let dst = off; for (let y = 0; y < nh; y++) { let s0 = prev + y * 2 * row, s1 = s0 + row; for (let x = 0; x < nw; x++, s0 += 8, s1 += 8, dst += 4) { b[dst] = b[s0] + b[s0 + 4] + b[s1] + b[s1 + 4]; b[dst + 1] = b[s0 + 1] + b[s0 + 5] + b[s1 + 1] + b[s1 + 5]; b[dst + 2] = b[s0 + 2] + b[s0 + 6] + b[s1 + 2] + b[s1 + 6]; b[dst + 3] = b[s0 + 3] + b[s0 + 7] + b[s1 + 3] + b[s1 + 7]; } } prev = off; off = dst; sw = nw; sh = nh; }
  const nL = offs.length;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { const p = px[i]; if (p >>> 24 >= 128) continue; for (let l = 1; l < nL; l++) { const q = offs[l] + ((y >> l) * ws[l] + (x >> l)) * 4, a = b[q + 3]; if (a < 0.5) continue; const bl = b[q + 2] / a, gr = b[q + 1] / a, re = b[q] / a; px[i] = (p & 0xff000000 | (bl > 255 ? 255 : bl) << 16 | (gr > 255 ? 255 : gr) << 8 | (re > 255 ? 255 : re)) >>> 0; break; } } }
const GROW = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTo;
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec4 cubic(vec2 p) { vec2 s = vec2(textureSize(uTex, 0)); p = p * s - 0.5; vec2 i = floor(p), f = p - i; vec4 c = vec4(0.0), lo = vec4(1e3), hi = vec4(-1e3); vec4 wx = vec4(((-0.5 * f.x + 1.0) * f.x - 0.5) * f.x, (1.5 * f.x - 2.5) * f.x * f.x + 1.0, ((-1.5 * f.x + 2.0) * f.x + 0.5) * f.x, (0.5 * f.x - 0.5) * f.x * f.x), wy = vec4(((-0.5 * f.y + 1.0) * f.y - 0.5) * f.y, (1.5 * f.y - 2.5) * f.y * f.y + 1.0, ((-1.5 * f.y + 2.0) * f.y + 0.5) * f.y, (0.5 * f.y - 0.5) * f.y * f.y);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec4 t = texture(uTex, (i + vec2(x, y) - 0.5) / s); c += t * wx[x] * wy[y]; if (x > 0 && x < 3 && y > 0 && y < 3) { lo = min(lo, t); hi = max(hi, t); } } return clamp(c, lo - 0.02, hi + 0.02); }
void main() { vec4 c = cubic(uv); o = vec4(toLinear(clamp(c.rgb, 0.0, 1.0)), clamp(c.a, 0.0, 1.0)); }`;
// small-scale structure: bumps in red and green, brightness (0.5: as it is) in blue, height in alpha. Repeats at the edges
const DETAIL = HEAD + `in vec2 uv; out vec4 o; uniform int uLayer;
vec2 h2(vec2 p, float n) { p = mod(p, n); vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float value(vec2 p, float n) { p *= n; vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i, n).x, h2(i + vec2(1, 0), n).x, f.x), mix(h2(i + vec2(0, 1), n).x, h2(i + vec2(1, 1), n).x, f.x), f.y); }
float fbm(vec2 p, float n) { return value(p, n) * 0.5 + value(p, n * 2.0) * 0.25 + value(p, n * 4.0) * 0.14 + value(p, n * 8.0) * 0.11; }
vec3 cells(vec2 p, float n) { p *= n; vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0, id = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), q = h2(i + g, n), r = g + q - f; float d = dot(r, r); if (d < a) { b = a; a = d; id = h2(i + g + 31.0, n).y; } else if (d < b) b = d; } return vec3(sqrt(a), sqrt(b), id); }
vec2 surface(vec2 p) { // height, brightness
  if (uLayer == 0) { vec3 c = cells(p, 88.0), d = cells(p + 0.37, 47.0); float st = smoothstep(0.55, 0.1, c.x) * (0.5 + 0.5 * c.z), big = smoothstep(0.5, 0.15, d.x) * step(0.6, d.z); return vec2(max(st, big) * 0.8 + fbm(p, 9.0) * 0.4, 0.40 + 0.14 * st * (0.4 + c.z) + 0.16 * big * d.z + 0.16 * (fbm(p, 6.0) - 0.5)); }
  if (uLayer == 1) { float h = 0.0, s = 0.0; for (int k = 0; k < 4; k++) { float a = float(k); vec2 q = p + 0.03 * vec2(value(p + a * 0.31, 7.0), value(p.yx + a * 0.17, 7.0)); q = k == 0 ? q : k == 1 ? q.yx : k == 2 ? q + q.yx * vec2(1, -1) : q - q.yx * vec2(1, -1); float b = value(q * vec2(1.0, 1.0), 90.0) * 0.6 + value(vec2(q.x, q.y * 4.0), 32.0) * 0.4; h = max(h, b - 0.05 * a); s += b; } float c = fbm(p, 5.0); return vec2(h * 1.4 + c * 0.6, 0.12 + 0.42 * h * h + 0.22 * c + 0.04 * s); }
  if (uLayer == 2) { vec3 c = cells(p, 34.0), d = cells(p + 0.61, 71.0); float a = sqrt(max(0.0, 1.0 - sq2(c.x / max(c.y, 0.2)))) * (0.5 + 0.5 * c.z), b = sqrt(max(0.0, 1.0 - sq2(d.x / max(d.y, 0.2)))) * 0.45; return vec2(max(a, b), 0.22 + 0.26 * max(a, b) * (0.7 + 0.5 * c.z) + 0.22 * fbm(p, 6.0)); }
  float f = fbm(p, 7.0), e = fbm(p + 0.4, 31.0); vec3 c = cells(p, 41.0); float pit = smoothstep(0.16, 0.05, c.x) * step(0.72, c.z); return vec2(e * 0.5 + f * 0.3 - pit * 0.8, 0.32 + 0.2 * f + 0.18 * e - 0.16 * pit); }
// what years do to a road: cracks (red; above 0.5: sealed with tar), pieces that were laid anew (green: how far inside, 0.5: the rim), stains (blue)
vec4 worn(vec2 p) { vec2 q = p + 0.05 * (vec2(fbm(p, 5.0), fbm(p + 0.5, 5.0)) - 0.5) + 0.012 * (vec2(fbm(p + 0.2, 23.0), fbm(p + 0.7, 23.0)) - 0.5); vec3 a = cells(q, 3.0), b = cells(q + 0.13, 11.0); float some = smoothstep(0.42, 0.6, fbm(p + 0.6, 2.0)), e = (a.y - a.x) / 3.0, g = (b.y - b.x) / 11.0, web = smoothstep(0.0022, 0.0006, g) * smoothstep(0.56, 0.66, fbm(p + 0.15, 4.0)) * 0.45, tar = smoothstep(0.0032, 0.0018, e + 0.0014 * fbm(p, 60.0)) * some;
  vec2 k = floor(p * 4.0), r = h2(k + 3.0, 4.0), z = abs(fract(p * 4.0) - 0.3 - 0.4 * r) - vec2(0.12 + 0.2 * r.y, 0.08 + 0.16 * r.x); float laid = r.x + r.y > 1.2 ? clamp(0.5 - max(z.x, z.y) * 6.0 + 0.05 * (fbm(p, 40.0) - 0.5), 0.0, 1.0) : 0.0;
  float spots = 0.0; for (int i = 0; i < 3; i++) { vec3 c = cells(p + float(i) * 0.29, 5.0 + 6.0 * float(i)); spots = max(spots, smoothstep(0.34 - 0.07 * float(i), 0.06, c.x + 0.12 * (fbm(p, 30.0) - 0.5)) * step(0.72, c.z)); }
  return vec4(max(tar, web), laid, clamp(0.5 + (fbm(p, 4.0) - 0.5) * 1.1 + (fbm(p + 0.4, 17.0) - 0.5) * 0.5 - 0.45 * spots, 0.0, 1.0), 1.0); }
void main() { if (uLayer == 4) { o = worn(uv); return; } const float E = 1.0 / 512.0; vec2 s = surface(uv); float x = surface(uv + vec2(E, 0)).x - surface(uv - vec2(E, 0)).x, y = surface(uv + vec2(0, E)).x - surface(uv - vec2(0, E)).x; o = vec4(clamp(vec2(x, y) * 0.9 + 0.5, 0.0, 1.0), clamp(s.y, 0.0, 1.0), clamp(s.x, 0.0, 1.0)); }`.replace('vec2 surface', 'float sq2(float x) { return x * x; }\nvec2 surface');
const CHUNK = 262144; // max compressed bytes uploaded per frame slice (~256 KB: 1024x256 BC3 strip)
export class Textures {
  constructor(s, options = {}) { this.s = s; const { gl } = s, s3tc = s.s3tc !== undefined ? s.s3tc : gl.getExtension('WEBGL_compressed_texture_s3tc'), packed = s.s3tcSrgb !== undefined ? s.s3tcSrgb : gl.getExtension('WEBGL_compressed_texture_s3tc_srgb'); this.format = packed?.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT; this.formatRGB = packed?.COMPRESSED_SRGB_S3TC_DXT1_EXT; this.carRGB = s3tc?.COMPRESSED_RGB_S3TC_DXT1_EXT; this.carRGBA = s3tc?.COMPRESSED_RGBA_S3TC_DXT5_EXT; this.enlarger = packed && options.sharper !== false && globalThis.Worker ? new Enlarger({ ...options, lazy: !!s.options?.prewarm }) : null; this.arrived = []; this.grow = this.enlarger ? null : s.program(SCREEN, GROW, { uTex: 0 }); this.detailP = s.printed ? null : s.program(SCREEN, DETAIL, {}); }
  array(size, layers, format) { const { gl } = this.s, t = gl.createTexture(), n = Math.log2(size) + 1; gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, n, format, size, size, layers); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v); const a = this.s.aniso; if (a) gl.texParameterf(gl.TEXTURE_2D_ARRAY, a.TEXTURE_MAX_ANISOTROPY_EXT, 16); return t; }
  detail() { const { gl } = this.s, p = this.detailP, t = this.array(512, 5, gl.RGBA8), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, 512, 512); gl.useProgram(p.p); this.s.plain(); for (let k = 0; k < 5; k++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, k); gl.uniform1i(p.u.uLayer, k); gl.drawArrays(gl.TRIANGLES, 0, 3); } gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); gl.deleteFramebuffer(f); gl.deleteProgram(p.p); this.detailP = null; this.fine = t; }
  clearCars() { const { gl } = this.s; if (this.carTex) { for (const e of this.carTex.values()) { if (e.t) gl.deleteTexture(e.t); e.t = null; e.freed = true; } this.carTex.clear(); this.carBytes = 0; } this.cars?.clear(); if (this.arrived?.length) { for (const it of this.arrived) if (it[0].car && it[2]?.dst) { gl.deleteTexture(it[2].dst); it[2].dst = null; } this.arrived = this.arrived.filter(([x]) => !x.car); } }
  // all sizes of a packed picture into one layer of an array (or, without layer, into a texture of its own)
  put(data, S, H, layer, format, bc1 = false) { const { gl } = this.s, bpb = bc1 ? 8 : 16; if (bc1) { let need = 0; for (let w = S, h = H;;) { need += (w + 3 >> 2) * (h + 3 >> 2) * 8; if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); } if (data.length > need) data = toBC1(data); } for (let l = 0, w = S, h = H, at = 0;; l++) { const n = (w + 3 >> 2) * (h + 3 >> 2) * bpb, d = data.subarray(at, at + n); if (layer === undefined) gl.compressedTexSubImage2D(gl.TEXTURE_2D, l, 0, 0, w, h, format, d); else gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, w, h, 1, format, d); at += n; if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); } }
  // upload at most one ~256 KB slice of a packed picture so live-race arrivals never stall a frame > ~1 ms; returns true when finished
  putStep(st, layer, format) {
    const { gl } = this.s, bpb = st.bc1 ? 8 : 16;
    if (st.bc1 && st.l === 0 && st.y === 0) { let need = 0; for (let w = st.w, h = st.h;;) { need += (w + 3 >> 2) * (h + 3 >> 2) * 8; if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); } if (st.data.length > need) st.data = toBC1(st.data); }
    const data = st.data;
    if (st.l === 0 && st.h > 256 && (st.w + 3 >> 2) * (st.h + 3 >> 2) * bpb > CHUNK) {
      const strip = Math.min(256, st.h - st.y), rowBytes = (st.w + 3 >> 2) * bpb, n = (strip + 3 >> 2) * rowBytes;
      const d = data.subarray(st.at, st.at + n);
      if (layer === undefined) gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, st.y, st.w, strip, format, d);
      else gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, st.y, layer, st.w, strip, 1, format, d);
      st.at += n; st.y += strip;
      if (st.y < st.h) return false;
      st.l = 1; st.y = 0; st.w = Math.max(1, st.w >> 1); st.h = Math.max(1, st.h >> 1);
      return false;
    }
    let sent = 0;
    for (;;) {
      const n = (st.w + 3 >> 2) * (st.h + 3 >> 2) * bpb;
      if (sent > 0 && sent + n > CHUNK) return false;
      const d = data.subarray(st.at, st.at + n);
      if (layer === undefined) gl.compressedTexSubImage2D(gl.TEXTURE_2D, st.l, 0, 0, st.w, st.h, format, d);
      else gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, st.l, 0, 0, layer, st.w, st.h, 1, format, d);
      st.at += n; sent += n;
      if (st.w === 1 && st.h === 1) return true;
      st.l++; st.w = Math.max(1, st.w >> 1); st.h = Math.max(1, st.h >> 1);
    }
  }
  _askTrack(sharp, state, spec, job) {
    return new Promise(done => {
      sharp.ask(job, (data, final) => {
        if (state.track !== this.track) return;
        if (spec.there) this.arrived.push([spec, data]);
        else { spec.there = true; if (final) spec.sharp = true; const { gl } = this.s, k = spec.k; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, state.track[k]); this.put(data, SIZES[k], SIZES[k], spec.id & (1 << SHIFT) - 1, k === 3 ? this.formatRGB : this.format, k === 3); done(); }
      });
    });
  }
  // the track's textures. start() decodes them and kicks off the enlarger workers; await ready before drawing with uTex0..3
  start(list, regs) { const { gl, vram } = this.s, counts = [0, 0, 0, 0], sharp = this.enlarger, seen = new Map(), unique = [], specs = [], pending = [], state = { track: null };
    this.clearCars();
    if (sharp) sharp.drop();
    const out = list.map(({ tsp, tcw, holes, rank, up, area }) => {
      const { w, h, out: px } = decode(vram, tsp, tcw, regs), len = px.length;
      // hash decoded texels BEFORE bleed/opaque forcing so material/wood/things/crowd/rooms fingerprint tables match bit-for-bit; enlarger workers run bleed in WASM
      let h1 = 0x811c9dc5, h2 = 0x9e3779b9, hasAlpha = false;
      if (holes) {
        for (let i = 0; i < len; i++) { const p = px[i]; if (p >>> 24 < 255) hasAlpha = true; h1 = Math.imul(h1 ^ p, 0x01000193); h1 ^= h1 >>> 15; h2 = Math.imul(h2 + p, 0x85ebca6b); h2 ^= h2 >>> 13; }
      } else {
        for (let i = 0; i < len; i++) { const p = px[i], op = (p | 0xff000000) >>> 0; if (p !== op) hasAlpha = true; px[i] = op; h1 = Math.imul(h1 ^ p, 0x01000193); h1 ^= h1 >>> 15; h2 = Math.imul(h2 + op, 0x85ebca6b); h2 ^= h2 >>> 13; }
      }
      const print = h1 >>> 0, h2u = h2 >>> 0;
      if (!sharp && holes) bleed(px, w, h);
      let r = 0, g = 0, b = 0, n = 0;
      if (holes) { for (let i = 0; i < len; i += 7) { const p = px[i]; if (p >>> 24 < 128) continue; r += p & 255; g += p >> 8 & 255; b += p >> 16 & 255; n++; } }
      else { for (let i = 0; i < len; i += 7) { const p = px[i]; r += p & 255; g += p >> 8 & 255; b += p >> 16 & 255; n++; } }
      n = Math.max(1, n) * 255;
      const m = Math.max(w, h) * (sharp ? 2 : 1), mode = b => tsp >>> 15 & b ? 1 : tsp >>> 17 & b ? 2 : 0;
      const mean = [r / n, g / n, b / n], pnt = holes || material(px, { holes, up: up / (area || 1), mean, print }) !== 1 ? null : paint(px, w), hasHoles = holes && hasAlpha, mu = mode(2), mv = mode(1);
      // keep the first 1024 texture in uTex2[0] (default branch of layer() if Mesa AGX passes a NaN flat lane)
      let k = m > 256 ? 2 : m > 128 ? 1 : 0; if (k === 2 && sharp && this.formatRGB && !hasHoles && !pnt && counts[2]) k = 3;
      const ck = `${w}x${h}:${mu}:${mv}:${hasHoles || !!pnt ? 1 : 0}:${print}:${h2u}`; let dup = seen.get(ck);
      if (dup) { if (rank < dup.rank) { dup.rank = rank; if (dup.job) dup.job.rank = rank; } return { w, h, px, paint: pnt, print, k: dup.k, id: dup.id, mean, holes: hasHoles, rank, mu, mv }; }
      const id = k << SHIFT | counts[k]++, entry = { w, h, px, paint: pnt, print, k, id, mean, holes: hasHoles, rank, mu, mv, tsp, tcw, sharp: false }; seen.set(ck, entry); unique.push(entry);
      if (sharp) {
        const spec = { tsp, tcw, holes: hasHoles, hasPaint: !!pnt, rank, mu, mv, k, id, sharp: false, there: false }; specs.push(spec);
        const preHash = !hasHoles && !pnt && !hasAlpha;
        const job = { px, w, h, mu, mv, holes: hasHoles || !!pnt, needBleed: hasHoles, W: SIZES[k], H: SIZES[k], rank, bc1: k === 3, h1: preHash ? print : undefined, h2: preHash ? h2u : undefined };
        entry.job = job;
        pending.push(this._askTrack(sharp, state, spec, job));
      }
      return entry;
    });
    if (bleedBuf) { bleedBuf.buffer.transfer?.(0); bleedBuf = null; }
    for (const t of this.track ?? []) gl.deleteTexture(t); state.track = this.track = SIZES.map((s, k) => this.array(counts[k] ? s : 4, Math.max(1, counts[k]), sharp ? (k === 3 ? this.formatRGB : this.format) : gl.SRGB8_ALPHA8)); this.arrived = [];
    this._trackSpec = sharp ? specs : null;
    if (sharp) { for (const e of unique) e.job = null; seen.clear(); unique.length = 0; return { list: out, ready: Promise.all(pending) }; }
    const f = gl.createFramebuffer(), t = gl.createTexture(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.useProgram(this.grow.p); this.s.plain(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const x of unique) { const S = SIZES[x.k]; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, x.w, x.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(x.px.buffer)); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.track[x.k], 0, x.id & (1 << SHIFT) - 1); gl.viewport(0, 0, S, S); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.deleteFramebuffer(f); gl.deleteTexture(t); for (const a of this.track) { gl.bindTexture(gl.TEXTURE_2D_ARRAY, a); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); } return { list: out, ready: Promise.resolve() }; }
  async build(list, regs) { const { list: out, ready } = this.start(list, regs); await ready; return out; }
  // resume background neural sharpening for any track textures still at their quick placeholder when a track is reused
  resume(regs) { const sharp = this.enlarger, spec = this._trackSpec, track = this.track; if (!sharp || !spec || !track) return; const { vram } = this.s; for (const e of spec) { if (e.sharp) continue; const { w, h, out: px } = decode(vram, e.tsp, e.tcw, regs); if (e.hasPaint) paint(px, w); sharp.ask({ px, w, h, mu: e.mu, mv: e.mv, holes: e.holes || e.hasPaint, needBleed: e.holes, forceOpaque: !e.holes && !e.hasPaint, W: SIZES[e.k], H: SIZES[e.k], rank: e.rank, bc1: e.k === 3, onlySharp: true }, data => { if (track !== this.track) return; this.arrived.push([e, data]); }); } }
  // before a picture: upload ready texture slices within a ~0.8 ms budget so live arrivals never hitch a frame
  arrive(n = 1) {
    const { s } = this, { gl } = s, live = n <= 4 && (s.count ?? 0) >= 6, t0 = live ? performance.now() : 0;
    while (n > 0 && this.arrived.length) {
      const item = this.arrived[0], x = item[0], data = item[1];
      if (x.car) {
        if (x.freed || this.carTex?.get(x.ck) !== x) { if (item[2]?.dst) gl.deleteTexture(item[2].dst); this.arrived.shift(); continue; }
        gl.activeTexture(gl.TEXTURE0);
        const F = x.bc1 ? this.carRGB : this.carRGBA;
        if (!live) {
          this.arrived.shift();
          const old = x.t, t = gl.createTexture(), levels = Math.log2(Math.max(x.W, x.H)) + 1;
          gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, F, x.W, x.H);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          if (s.aniso) gl.texParameterf(gl.TEXTURE_2D, s.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
          x.par = -1; this.put(data, x.W, x.H, undefined, F, x.bc1); x.t = t;
          if (old) gl.deleteTexture(old); else this.carBytes = (this.carBytes ?? 0) + x.bytes;
        } else {
          let st = item[2];
          if (!st) {
            const t = gl.createTexture(), levels = Math.log2(Math.max(x.W, x.H)) + 1;
            gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, F, x.W, x.H);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            if (s.aniso) gl.texParameterf(gl.TEXTURE_2D, s.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
            st = item[2] = { dst: t, data, w: x.W, h: x.H, l: 0, y: 0, at: 0, bc1: x.bc1 };
          } else gl.bindTexture(gl.TEXTURE_2D, st.dst);
          if (!this.putStep(st, undefined, F)) { n--; break; }
          this.arrived.shift();
          const old = x.t; x.par = -1; x.t = st.dst;
          if (old) gl.deleteTexture(old); else this.carBytes = (this.carBytes ?? 0) + x.bytes;
          n--;
        }
        if (this.carBytes > 96 * 1048576) { const now = s.count ?? 0, stale = [...this.carTex.entries()].filter(([, e]) => e.t && now - e.usedAt > 600).sort((a, b) => a[1].usedAt - b[1].usedAt); for (const [sk, e] of stale) { if (this.carBytes <= 72 * 1048576) break; gl.deleteTexture(e.t); e.t = null; e.freed = true; this.carBytes -= e.bytes; this.carTex.delete(sk); } }
      } else {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.track[x.k]);
        const F = x.k === 3 ? this.formatRGB : this.format, layer = x.id & (1 << SHIFT) - 1;
        if (!live) {
          this.arrived.shift();
          this.put(data, SIZES[x.k], SIZES[x.k], layer, F, x.k === 3); x.sharp = true; n--;
        } else {
          const st = item[2] ?? (item[2] = { data, w: SIZES[x.k], h: SIZES[x.k], l: 0, y: 0, at: 0, bc1: x.k === 3 });
          if (!this.putStep(st, layer, F)) { n--; break; }
          this.arrived.shift(); x.sharp = true; n--;
        }
      }
      if (live && performance.now() - t0 > 0.8) break;
    }
  }
  // a texture of the cars: the enlarged one if there is one, else null. Decoding, bleeding, and cache-key hashing all run in enlarger workers
  car(tsp, tcw) { const { s, enlarger } = this, { gl } = s; if (!enlarger) return null; const cars = this.cars ??= new Map(), tex = this.carTex ??= new Map(); this.carBytes ??= 0; const f = tcw >>> 27 & 7, pal = f === 5 || f === 6, key = tcw * 64 + (tsp & 63); let c = cars.get(key); if (!c) cars.set(key, c = { a: (tcw & 0x1fffff) << 3 & 0x7fffff, n: s.texSize(tsp, tcw), seen: -1, ver: -1, pal: -1, ck: null, e: null });
    const evicted = c.e && c.e.freed;
    if (c.seen !== s.changes || pal && c.pal !== s.palVer || evicted) {
      c.seen = s.changes; const v = s.version(c.a, c.n);
      if (c.ver !== v || pal && c.pal !== s.palVer || evicted) {
        c.ver = v; c.pal = s.palVer;
        const w = 8 << (tsp >> 3 & 7), mip = tcw >>> 31, h = mip ? w : 8 << (tsp & 7);
        if (w * h < 64) { c.ck = null; c.e = null; return null; }
        const linear = !pal && (tcw >>> 26 & 1);
        let rawLen = c.n; if (linear && (tcw >>> 25 & 1)) rawLen = Math.max(rawLen, h * ((s.textControl & 31) * 32 || w) * 2);
        rawLen = Math.min(0x800000, (rawLen + 15) & ~3);
        // fast word hash directly over raw VRAM bytes (4-16x fewer words than decoded RGBA, zero allocation on hit)
        const vram = s.vram; let q1 = w * 31 + h, q2 = 0x9e3779b9;
        if (c.a + rawLen <= 0x800000 && !(c.a & 3)) {
          const u = new Uint32Array(vram.buffer, vram.byteOffset + c.a, rawLen >> 2);
          for (let i = 0; i < u.length; i++) { q1 = Math.imul(q1 ^ u[i], 0x01000193) ^ q1 >>> 13; q2 = Math.imul(q2 + u[i], 0x85ebca6b) ^ q2 >>> 15; }
        } else {
          for (let i = 0; i < rawLen; i += 4) { const p = c.a + i; const wd = (vram[p & 0x7fffff] | vram[p + 1 & 0x7fffff] << 8 | vram[p + 2 & 0x7fffff] << 16 | vram[p + 3 & 0x7fffff] << 24) >>> 0; q1 = Math.imul(q1 ^ wd, 0x01000193) ^ q1 >>> 13; q2 = Math.imul(q2 + wd, 0x85ebca6b) ^ q2 >>> 15; }
        }
        if (pal) { const pn = f === 5 ? 16 : 256, base = f === 5 ? (tcw >>> 21 & 63) << 4 : (tcw >>> 25 & 3) << 8, P = s.palette; for (let i = 0; i < pn; i++) { const wd = P[base + i]; q1 = Math.imul(q1 ^ wd, 0x01000193) ^ q1 >>> 13; q2 = Math.imul(q2 + wd, 0x85ebca6b) ^ q2 >>> 15; } }
        const W = Math.min(1024, w * 4), H = Math.min(1024, h * 4), mu = tsp >>> 15 & 2 ? 1 : tsp >>> 17 & 2 ? 2 : 0, mv = tsp >>> 15 & 1 ? 1 : tsp >>> 17 & 1 ? 2 : 0;
        const ck = `${q1 >>> 0}:${q2 >>> 0}:${w}x${h}:${tcw >>> 25}:${mu}:${mv}:${pal ? s.palFormat : 0}`;
        if (ck !== c.ck || !tex.has(ck)) {
          c.ck = ck; let e = tex.get(ck);
          if (!e) {
            const raw = new Uint8Array(rawLen);
            if (c.a + rawLen <= 0x800000) raw.set(vram.subarray(c.a, c.a + rawLen));
            else { const p1 = 0x800000 - c.a; raw.set(vram.subarray(c.a)); raw.set(vram.subarray(0, rawLen - p1), p1); }
            const palData = pal ? s.palette.slice(0, 1024) : null;
            e = { car: true, ck, t: null, W, H, bc1: false, par: -1, bytes: 0, usedAt: s.count ?? 0, freed: false };
            tex.set(ck, e);
            enlarger.ask({ raw, tsp, tcw, pal: palData, palFormat: s.palFormat, textControl: s.textControl, w, h, mu, mv, W, H, allowBC1: !!this.carRGB, rank: 0.05 + (this.order = (this.order ?? 0) + 0.02) }, (data, sharp, info) => { if (!e.freed && tex.get(ck) === e) { e.bc1 = !!info?.bc1; e.bytes = Math.ceil(W * H * (e.bc1 ? 2 / 3 : 4 / 3)); this.arrived.push([e, data]); } });
          }
          c.e = e;
        }
      }
    }
    const e = c.e; if (!e || !e.t) return null; e.usedAt = s.count ?? 0;
    gl.bindTexture(gl.TEXTURE_2D, e.t); const par = tsp >>> 15 & 15; if (e.par !== par) { e.par = par; for (const [k, b] of [[gl.TEXTURE_WRAP_S, 2], [gl.TEXTURE_WRAP_T, 1]]) gl.texParameteri(gl.TEXTURE_2D, k, par & b ? gl.CLAMP_TO_EDGE : par >> 2 & b ? gl.MIRRORED_REPEAT : gl.REPEAT); } return e.t; }
}
