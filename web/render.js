// WebGL2 renderer for the pictures the engine builds (see ta.js: a block of records, corners and triangles). Approximates the console's graphics chip:
// opaque and punch-through polygons with depth test, shadow volumes, sorted translucent polygons, table fog, background plane.
export const VS = `#version 300 es
layout(location=0) in vec3 pos; layout(location=1) in vec2 uv; layout(location=2) in vec4 col; layout(location=3) in vec4 ofs;
out vec2 vUv; out vec4 vCol, vOfs; flat out vec4 fCol, fOfs;
void main() { float w = 1.0 / max(pos.z, 1e-9); vUv = uv; vCol = fCol = col.bgra; vOfs = fOfs = ofs.bgra;
  gl_Position = vec4((pos.x / 320.0 - 1.0) * w, (1.0 - pos.y / 240.0) * w, 0.0, w); }`;
export const FS = `#version 300 es
precision highp float; precision highp int;
in vec2 vUv; in vec4 vCol, vOfs; flat in vec4 fCol, fOfs; out vec4 o;
uniform sampler2D tex, fogTab; uniform ivec4 m0; // textured, shading, use alpha, ignore texture alpha
uniform ivec4 m1; // fog mode, offset colour, flat, alpha test
uniform vec4 fogCol, vfogCol; uniform float density, alphaRef;
float fog(float w) { float z = clamp(w * density, 1.0, 255.9999); float e = floor(log2(z)); float m = z * 16.0 / exp2(e) - 16.0; float i = floor(m) + e * 16.0; vec4 t = texture(fogTab, vec2((i + 0.5) / 128.0, 0.5)); return mix(t.g, t.r, 1.0 - fract(m)); }
void main() { vec4 c = m1.z == 1 ? fCol : vCol, f = m1.z == 1 ? fOfs : vOfs; if (m0.z == 0) c.a = 1.0;
  if (m0.x == 1) { vec4 t = texture(tex, vUv); if (m0.w == 1) t.a = 1.0;
    if (m0.y == 0) c = t; else if (m0.y == 1) c = vec4(c.rgb * t.rgb, t.a); else if (m0.y == 2) c = vec4(mix(c.rgb, t.rgb, t.a), c.a); else c *= t;
    if (m1.y == 1) c.rgb += f.rgb; }
  if (m1.w == 1) { if (c.a < alphaRef) discard; c.a = 1.0; }
  float iw = gl_FragCoord.w; if (m1.x == 0) c.rgb = mix(c.rgb, fogCol.rgb, fog(iw)); else if (m1.x == 1 && m1.y == 1) c.rgb = mix(c.rgb, vfogCol.rgb, f.a); else if (m1.x == 3) c = vec4(fogCol.rgb, fog(iw));
  o = clamp(c, 0.0, 1.0); gl_FragDepth = log2(1.0 + iw * 100000.0) / 34.0; }`;
const VSQ = `#version 300 es
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }`;
const FSQ = `#version 300 es
precision mediump float; uniform vec4 c; out vec4 o; void main() { o = c; }`;
const FSP = `#version 300 es
precision highp float; uniform highp sampler2D prev; out vec4 o; void main() { o = texelFetch(prev, ivec2(gl_FragCoord.xy), 0); }`;
const VSM = `#version 300 es
layout(location=0) in vec3 pos; void main() { float w = 1.0 / max(pos.z, 1e-9); gl_Position = vec4((pos.x / 320.0 - 1.0) * w, (1.0 - pos.y / 240.0) * w, 0.0, w); }`;
const FSM = `#version 300 es
precision highp float; out vec4 o; void main() { o = vec4(0.0); gl_FragDepth = log2(1.0 + gl_FragCoord.w * 100000.0) / 34.0; }`;

const tw = new Uint32Array(1024); for (let i = 0; i < 1024; i++) { let r = 0; for (let b = 0; b < 10; b++) r |= (i >> b & 1) << 2 * b; tw[i] = r; }
const twiddle = (x, y, w, h) => { const m = Math.min(w, h), k = 31 - Math.clz32(m); return (tw[y & m - 1] | tw[x & m - 1] << 1) + ((x >> k) + (y >> k) << 2 * k); };
const c5 = v => v << 3 | v >> 2, c6 = v => v << 2 | v >> 4, c4 = v => v * 17;
const conv = [v => (v & 0x8000 ? 255 : 0) << 24 | c5(v & 31) << 16 | c5(v >> 5 & 31) << 8 | c5(v >> 10 & 31), v => 255 << 24 | c5(v & 31) << 16 | c6(v >> 5 & 63) << 8 | c5(v >> 11 & 31), v => c4(v >> 12 & 15) << 24 | c4(v & 15) << 16 | c4(v >> 4 & 15) << 8 | c4(v >> 8 & 15)];

// decode one texture (largest mip level) from graphics memory to RGBA
export function decode(vram, tsp, tcw, regs) {
  const w = 8 << (tsp >> 3 & 7), mip = tcw >>> 31, h = mip ? w : 8 << (tsp & 7), vq = tcw >>> 30 & 1, fmt = tcw >>> 27 & 7, pal = fmt === 5 || fmt === 6, linear = !pal && (tcw >>> 26 & 1); let a = (tcw & 0x1fffff) << 3 & 0x7fffff;
  const out = new Uint32Array(w * h), u16 = p => vram[p & 0x7fffff] | vram[p + 1 & 0x7fffff] << 8; let stride = w; if (linear && tcw >>> 25 & 1) stride = (regs.textControl & 31) * 32 || w;
  const cf = fmt === 7 ? 0 : fmt; const yuv = (y, u, v) => { y = y; u -= 128; v -= 128; const q = x => x < 0 ? 0 : x > 255 ? 255 : x | 0; return (255 << 24 | q(y + u * 2.03125) << 16 | q(y - u * 0.34375 - v * 0.6875) << 8 | q(y + v * 1.375)) >>> 0; };
  if (vq) { const cb = a; a += 2048; if (mip) a += 1 + ((w >> 1) * (w >> 1) - 1) / 3; const lut = new Uint32Array(1024); if (cf < 3) for (let i = 0; i < 1024; i++) lut[i] = conv[cf](u16(cb + i * 2));
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = vram[a + twiddle(x >> 1, y >> 1, w >> 1, h >> 1) & 0x7fffff]; const o = y * w + x; if (cf === 3) { const p = cb + i * 8, t = [0, 4, 2, 6].map(k => u16(p + k)); for (const [r, s] of [[0, 0], [w, 2]]) { const y0 = t[s] >> 8, u = t[s] & 255, y1 = t[s + 1] >> 8, v = t[s + 1] & 255; out[o + r] = yuv(y0, u, v); out[o + r + 1] = yuv(y1, u, v); } } else { out[o] = lut[i * 4]; out[o + w] = lut[i * 4 + 1]; out[o + 1] = lut[i * 4 + 2]; out[o + w + 1] = lut[i * 4 + 3]; } } return { w, h, out }; }
  if (pal) { const n = fmt === 5 ? 16 : 256, base = fmt === 5 ? (tcw >>> 21 & 63) << 4 : (tcw >>> 25 & 3) << 8, lut = new Uint32Array(n), pf = regs.palFormat; for (let i = 0; i < n; i++) { const v = regs.palette[base + i]; lut[i] = pf === 3 ? (v & 0xff00ff00 | (v & 255) << 16 | v >>> 16 & 255) >>> 0 : conv[pf](v & 0xffff); }
    if (mip) a += fmt === 6 ? 3 + (w * w - 1) / 3 : (3 + (w * w - 1) / 3) >> 1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = twiddle(x, y, w, h); out[y * w + x] = lut[fmt === 6 ? vram[a + t & 0x7fffff] : vram[a + (t >> 1) & 0x7fffff] >> (t & 1) * 4 & 15]; } return { w, h, out }; }
  if (mip) a += 6 + 2 * (w * w - 1) / 3; const at = linear ? (x, y) => a + (y * stride + x) * 2 : (x, y) => a + twiddle(x, y, w, h) * 2;
  if (cf === 3) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x += 2) { const p = u16(at(x, y)), q = u16(at(x + 1, y)); out[y * w + x] = yuv(p >> 8, p & 255, q & 255); out[y * w + x + 1] = yuv(q >> 8, p & 255, q & 255); } } else if (cf < 3) { const c = conv[cf]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = c(u16(at(x, y))); } else out.fill(0xffff8080);
  return { w, h, out }; }

const FN = ['NEVER', 'LESS', 'EQUAL', 'LEQUAL', 'GREATER', 'NOTEQUAL', 'GEQUAL', 'ALWAYS'], SRC = ['ZERO', 'ONE', 'DST_COLOR', 'ONE_MINUS_DST_COLOR', 'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'DST_ALPHA', 'ONE_MINUS_DST_ALPHA'], DST = ['ZERO', 'ONE', 'SRC_COLOR', 'ONE_MINUS_SRC_COLOR', ...SRC.slice(4)];
const rgb = v => [(v >>> 16 & 255) / 255, (v >>> 8 & 255) / 255, (v & 255) / 255, 1];
// The hills on the horizon (method table of the game's object) lie all around the car, up to 17 km away. The console sorts see-through shapes pixel by pixel; here whole shapes are sorted by their mean depth, and this one's would be 5 m, before everything else: it is always drawn first
export const HILLS = 0x1e9310;
export class Renderer {
  // vram: the graphics memory (8 MB), kept by the caller, who reports changes with `touch`
  // exact: as the console has it, 640 × 480 points without smoothed edges, each of them shown as a square of whole pixels
  constructor(canvas, vram, { keep = false, smooth = true, exact = false } = {}) { if (exact) smooth = false; this.vram = vram; const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: smooth, stencil: true, depth: true, preserveDrawingBuffer: keep, powerPreference: 'high-performance', desynchronized: false }); if (!gl) throw new Error('WebGL 2 is not available'); this.canvas = canvas; this.parallel = gl.getExtension('KHR_parallel_shader_compile'); this.aniso = exact ? null : gl.getExtension('EXT_texture_filter_anisotropic');
    const start = (v, f) => { const p = gl.createProgram(), sh = []; for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); sh.push(o); } gl.linkProgram(p); return { p, sh }; };
    const ps = [[VS, FS], [VSQ, FSQ], [VSM, FSM], [VSQ, FSP]].map(([v, f]) => start(v, f));
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); this.vb = gl.createBuffer(); this.ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 32, 20); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 32, 24); for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    this.mvao = gl.createVertexArray(); gl.bindVertexArray(this.mvao); this.mb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.mb); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.enableVertexAttribArray(0);
    this.fogTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.fogTex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); this.fogKey = new Uint32Array(128).fill(1 << 31); this.palette = new Uint32Array(1025); this.palVer = 0; this.tex = new Map(); this.pages = new Uint32Array(2048); this.changes = 1; this.stats = { uploads: 0, draws: 0 };
    this.fn = FN.map(n => gl[n]); this.src = SRC.map(n => gl[n]); this.dst = DST.map(n => gl[n]); this.order = new Uint16Array(8192); this.sorted = new Uint32Array(1 << 17);
    this.hudVao = gl.createVertexArray(); gl.bindVertexArray(this.hudVao); this.hudVb = gl.createBuffer(); this.hudIb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.hudVb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.hudIb); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 32, 20); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 32, 24); for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i); gl.bindVertexArray(null);
    this.hudStamp = new Uint32Array(65536); this.hudMap = new Uint32Array(65536); this.hudGen = 0; this.hudV = new Uint32Array(4096 * 8); this.hudI = new Uint32Array(16384); this.hudOrd = new Int32Array(4096);
    this._hudNv = -1; this._hudHv1 = 0; this._hudHv2 = 0; this._hudNi = -1; this._hudHi1 = 0; this._hudHi2 = 0;
    this._last = { df: -1, zw: -1, cu: -1, sh: -1, b: -1, tcw: -1, tsp: -1, st: -1 }; this.last = this._last;
    this.fogCol = new Float32Array([0, 0, 0, 1]); this.vfogCol = new Float32Array([0, 0, 0, 1]); this._fogBytes = new Uint8Array(512); this._points = [0, 0]; this._clip = [0, 0, 0, 0];
    const done = ({ p, sh }) => { if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) { for (const o of sh) if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); throw new Error(gl.getProgramInfoLog(p)); } for (const o of sh) { gl.detachShader(p, o); gl.deleteShader(o); } const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    [this.main, this.quad, this.mod, this.copy] = ps.map(done); gl.useProgram(this.main.p); gl.uniform1i(this.main.u.tex, 0); gl.uniform1i(this.main.u.fogTab, 1);
    if (exact) { this.exact = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.exact); for (const [at, kind] of [[gl.COLOR_ATTACHMENT0, gl.RGB8], [gl.DEPTH_STENCIL_ATTACHMENT, gl.DEPTH24_STENCIL8]]) { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorage(gl.RENDERBUFFER, kind, 640, 480); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); } }
  get points() { const p = this._points; if (this.exact) { p[0] = 640; p[1] = 480; } else { p[0] = this.canvas.width; p[1] = this.canvas.height; } return p; }
  // bytes a to a + n of the graphics memory have changed
  touch(a, n) { this.changes++; for (let p = a >> 12, e = a + n - 1 >> 12; p <= e; p++) this.pages[p & 2047] = this.changes; }
  version(a, n) { let v = 0; for (let p = a >> 12, e = a + n - 1 >> 12; p <= e; p++) { const x = this.pages[p & 2047]; if (x > v) v = x; } return v; }
  texSize(tsp, tcw) { const w = 8 << (tsp >> 3 & 7), h = tcw >>> 31 ? w : 8 << (tsp & 7), f = tcw >>> 27 & 7; let n = tcw >>> 30 & 1 ? 2048 + (w * h >> 2) : f === 5 ? w * h >> 1 : f === 6 ? w * h : w * h * 2; return tcw >>> 31 ? Math.ceil(n * 4 / 3) + 8 : n; }
  // binds the texture; decoded again only when its memory (or the palette) has changed since
  texture(tsp, tcw) { const gl = this.gl, key = tcw * 64 + (tsp & 63), f = tcw >>> 27 & 7; let t = this.tex.get(key); if (!t) { t = { t: gl.createTexture(), a: (tcw & 0x1fffff) << 3 & 0x7fffff, n: this.texSize(tsp, tcw), pal: f === 5 || f === 6, seen: 0, ver: -1, palVer: 0, par: -1, mip: false }; this.tex.set(key, t); } gl.bindTexture(gl.TEXTURE_2D, t.t);
    if (t.seen !== this.changes || t.pal && t.palVer !== this.palVer) { t.seen = this.changes; const v = this.version(t.a, t.n); if (t.ver !== v || t.pal && t.palVer !== this.palVer) { t.ver = v; t.palVer = this.palVer; t.par = -1; const { w, h, out } = decode(this.vram, tsp, tcw, { palette: this.palette, palFormat: this.palFormat, textControl: this.textControl }); this.decoded?.(t, out); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.buffer)); t.mip = w === h && w > 8 && tcw >>> 31; if (t.mip) { gl.generateMipmap(gl.TEXTURE_2D); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); } this.stats.uploads++; } }
    const par = tsp >>> 13 & 63; if (t.par !== par) { t.par = par; const fl = tsp >>> 17 & 3, cl = tsp >>> 15 & 3, wr = b => cl & b ? gl.CLAMP_TO_EDGE : fl & b ? gl.MIRRORED_REPEAT : gl.REPEAT; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr(2)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr(1)); const fm = tsp >>> 13 & 3; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, fm ? gl.LINEAR : gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, t.mip ? (fm ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST) : fm ? gl.LINEAR : gl.NEAREST); } }
  readRegs(R) { const gl = this.gl, P = this.palette; this.palFormat = R[0x108 >> 2] & 3; this.textControl = R[0xe4 >> 2]; let same = P[1024] === this.palFormat; for (let i = 0; i < 1024; i++) if (P[i] !== R[0x400 + i]) { P[i] = R[0x400 + i]; same = false; } if (!same) { P[1024] = this.palFormat; this.palVer++; }
    const d = R[0xb8 >> 2]; this.density = (d >> 8 & 255) / 128 * 2 ** ((d & 255) << 24 >> 24);
    const fc = R[0xb0 >> 2], vc = R[0xb4 >> 2], F = this.fogCol, VF = this.vfogCol;
    F[0] = (fc >>> 16 & 255) / 255; F[1] = (fc >>> 8 & 255) / 255; F[2] = (fc & 255) / 255; F[3] = 1;
    VF[0] = (vc >>> 16 & 255) / 255; VF[1] = (vc >>> 8 & 255) / 255; VF[2] = (vc & 255) / 255; VF[3] = 1;
    const K = this.fogKey; same = true; for (let i = 0; i < 128; i++) if (K[i] !== R[0x80 + i]) { K[i] = R[0x80 + i]; same = false; }
    if (!same) { const ft = this._fogBytes; for (let i = 0; i < 128; i++) { ft[i * 4] = K[i] >> 8 & 255; ft[i * 4 + 1] = K[i] & 255; } gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fogTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, ft); gl.activeTexture(gl.TEXTURE0); } this.alphaRef = (R[0x11c >> 2] & 255) / 255; this.shade = R[0x74 >> 2]; }
  background(pic) { const R = pic.regs, t = R[0x8c >> 2], a = (R[0x20 >> 2] & 0xf00000) + ((t >>> 3 & 0x1fffff) << 2) - pic.paramAt & 0x7ffffc, isp = pic.param[a >> 2], sk = 3 + (t >>> 24 & 7), p = a + 12 + (t & 7) * sk * 4 + 12 + (isp >>> 25 & 1 ? isp >>> 22 & 1 ? 4 : 8 : 0), c = pic.param[p >> 2] ?? 0; this.gl.clearColor((c >>> 16 & 255) / 255, (c >>> 8 & 255) / 255, (c & 255) / 255, 1); } // the plane behind everything: its colour
  // The game's loading screen draws only its bar into the finished picture: pixels outside the clip rectangle keep what earlier pictures left there.
  render(pic) { const gl = this.gl, R = pic.regs, pts = this.points, W = pts[0], H = pts[1], cx = R[0x68 >> 2], cy = R[0x6c >> 2], x0 = cx & 0x7ff, x1 = (cx >>> 16 & 0x7ff) + 1, y0 = cy & 0x3ff, y1 = (cy >>> 16 & 0x3ff) + 1, part = x1 > x0 && y1 > y0 && (x0 > 0 || y0 > 0 || x1 < 640 || y1 < 480); gl.viewport(0, 0, W, H); gl.disable(gl.SCISSOR_TEST); if (part) { const cl = this._clip; cl[0] = Math.round(x0 * W / 640); cl[1] = H - Math.round(y1 * H / 480); cl[2] = Math.round((x1 - x0) * W / 640); cl[3] = Math.round((y1 - y0) * H / 480); this.clip = cl; } else this.clip = null; if (this.exact) gl.bindFramebuffer(gl.FRAMEBUFFER, this.exact);
    if (part) { const cl = this.clip; gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.colorMask(true, true, true, true); if (this.prev) { gl.useProgram(this.copy.p); gl.bindTexture(gl.TEXTURE_2D, this.prev); gl.drawArrays(gl.TRIANGLES, 0, 3); } else { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } gl.enable(gl.SCISSOR_TEST); gl.scissor(cl[0], cl[1], cl[2], cl[3]); }
    this.draw(pic); gl.disable(gl.SCISSOR_TEST); if ((!this.setTrack || this.failed) && pic.nv < 3000) { if (!this.prev) { this.prev = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.prev); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); } gl.bindTexture(gl.TEXTURE_2D, this.prev); gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 0, 0, W, H, 0); }
    if (this.exact) { gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, W, H, 0, 0, this.canvas.width, this.canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null); } }
  // pic: { regs, param, paramAt, nv, ni, n: records per list, recs, zs (the same memory as floats), corners, idx, volume (floats) }. over: draw over what is there, without shadows
  draw(pic, over = false) { const gl = this.gl, { recs, zs, n, idx } = pic; if (!over) { this.readRegs(pic.regs); this.background(pic); } gl.depthMask(true); gl.stencilMask(255); gl.colorMask(true, true, true, true); gl.clearDepth(0); gl.clearStencil(0); gl.clear((over ? 0 : gl.COLOR_BUFFER_BIT) | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); if (!pic.nv) return;
    const start = [0, 0, 0, 0, 0]; for (let t = 1; t < 5; t++) start[t] = start[t - 1] + n[t - 1]; // first record of each list
    // see-through shapes from back to front: their triangles are copied in that order, so that neighbours with the same state can be drawn together
    let count = 0, m = 0; const order = this.order, sorted = this.sorted, z = k => (recs[k * 12 + 10] & 0x1fffff) === HILLS ? 0 : zs[k * 12 + 8]; /* 1 / w */ for (let k = start[2], e = k + n[2]; k < e; k++) if (recs[k * 12 + 5]) order[count++] = k; if (!(pic.regs[0x98 >> 2] & 1)) order.subarray(0, count).sort((a, b) => z(a) - z(b) || a - b); for (let k = 0; k < count; k++) { const r = order[k] * 12, a = recs[r + 4], c = recs[r + 5]; for (let i = a, e = a + c; i < e; i++) sorted[m++] = idx[i]; }
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, pic.corners, gl.STREAM_DRAW); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, (pic.ni + m) * 4, gl.STREAM_DRAW); gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, idx, 0, pic.ni); if (m) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, pic.ni * 4, sorted, 0, m);
    const M = this.main; gl.useProgram(M.p); gl.uniform4fv(M.u.fogCol, this.fogCol); gl.uniform4fv(M.u.vfogCol, this.vfogCol); gl.uniform1f(M.u.density, this.density); gl.uniform1f(M.u.alphaRef, this.alphaRef); this.resetLast();
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.STENCIL_TEST); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); gl.stencilMask(0x80); gl.disable(gl.BLEND); for (const [t, pass] of [[0, 0], [4, 1]]) { let at = 0, len = 0, s = -1; for (let k = start[t], e = k + n[t]; k < e; k++) { const r = k * 12, c = recs[r + 5]; if (!c) continue; if (s >= 0 && at + len === recs[r + 4] && this.same(recs, s, r)) { len += c; continue; } if (len) this.run(recs, s, pass, at, len); s = r; at = recs[r + 4]; len = c; } if (len) this.run(recs, s, pass, at, len); }
    gl.stencilMask(0); if (n[1] && !over && !this.noShadow) this.shadows(pic, start[1]); gl.disable(gl.STENCIL_TEST); gl.bindVertexArray(this.vao); gl.useProgram(M.p); this.resetLast(); gl.enable(gl.BLEND); { let at = pic.ni, len = 0, s = -1; for (let k = 0; k < count; k++) { const r = order[k] * 12, c = recs[r + 5]; if (s >= 0 && this.same(recs, s, r)) { len += c; continue; } if (len) this.run(recs, s, 2, at, len); at += len; len = c; s = r; } if (len) this.run(recs, s, 2, at, len); } gl.disable(gl.BLEND); gl.depthMask(true); this.stats.vertices = pic.nv; }
  resetLast() { const L = this._last; L.df = L.zw = L.cu = L.sh = L.b = L.tcw = L.tsp = L.st = -1; this.last = L; }
  // compact overlay draw (for Scene.hud): uploads only the vertices and indices used by the given record lists (t = 0, 4, 2)
  drawOver(pic, own0, n0, own4, n4, own2, n2) {
    const gl = this.gl, { recs, zs, idx, corners } = pic;
    gl.depthMask(true); gl.stencilMask(255); gl.colorMask(true, true, true, true); gl.clearDepth(0); gl.clearStencil(0); gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (!pic.nv || !(n0 | n4 | n2)) return;
    // sort translucent records (t = 2) back-to-front
    if (n2 > this.hudOrd.length) this.hudOrd = new Int32Array(n2 * 2); const ord = this.hudOrd;
    if (n2) {
      for (let i = 0; i < n2; i++) ord[i] = own2[i];
      if (!(pic.regs[0x98 >> 2] & 1)) {
        for (let i = 1; i < n2; i++) {
          const cur = ord[i], cz = (recs[cur + 10] & 0x1fffff) === HILLS ? 0 : zs[cur + 8];
          let j = i - 1;
          while (j >= 0) { const oj = ord[j], oz = (recs[oj + 10] & 0x1fffff) === HILLS ? 0 : zs[oj + 8]; if (oz < cz || (oz === cz && oj < cur)) break; ord[j + 1] = oj; j--; }
          ord[j + 1] = cur;
        }
      }
    }
    if (pic.corners.length >> 3 > this.hudStamp.length) { this.hudStamp = new Uint32Array(pic.corners.length >> 3); this.hudMap = new Uint32Array(pic.corners.length >> 3); } const stamp = this.hudStamp, map = this.hudMap; let gen = ++this.hudGen; if (gen === 0xffffffff) { stamp.fill(0); gen = this.hudGen = 1; }
    let nv = 0, ni = 0, V = this.hudV, I = this.hudI, hv1 = 2166136261 | 0, hv2 = 0x9e3779b9 | 0, hi1 = 2166136261 | 0, hi2 = 0x9e3779b9 | 0;
    let s0 = 0, s4 = 0, s2 = 0;
    for (let pass = 0; pass < 3; pass++) {
      const list = pass === 0 ? own0 : pass === 1 ? own4 : ord;
      const len = pass === 0 ? n0 : pass === 1 ? n4 : n2;
      if (pass === 0) s0 = ni; else if (pass === 1) s4 = ni; else s2 = ni;
      for (let k = 0; k < len; k++) {
        const r = list[k], a = recs[r + 4], c = recs[r + 5];
        if (ni + c > I.length) { let cap = I.length; while (cap < ni + c) cap <<= 1; const niBuf = new Uint32Array(cap); niBuf.set(I.subarray(0, ni)); I = this.hudI = niBuf; }
        for (let i = a, e = a + c; i < e; i++) {
          const v = idx[i];
          if (stamp[v] !== gen) {
            stamp[v] = gen; const id = nv++; map[v] = id;
            const dst = id * 8;
            if (dst + 8 > V.length) { let cap = V.length; while (cap < dst + 8) cap <<= 1; const nvBuf = new Uint32Array(cap); nvBuf.set(V.subarray(0, dst)); V = this.hudV = nvBuf; }
            const src = v * 8;
            const w0 = corners[src], w1 = corners[src + 1], w2 = corners[src + 2], w3 = corners[src + 3], w4 = corners[src + 4], w5 = corners[src + 5], w6 = corners[src + 6], w7 = corners[src + 7];
            V[dst] = w0; V[dst + 1] = w1; V[dst + 2] = w2; V[dst + 3] = w3; V[dst + 4] = w4; V[dst + 5] = w5; V[dst + 6] = w6; V[dst + 7] = w7;
            hv1 = Math.imul(hv1 ^ w0 ^ w2 ^ w4 ^ w6, 0x01000193); hv2 = Math.imul(hv2 + (w1 ^ w3 ^ w5 ^ w7), 0x5bd1e995);
          }
          const mv = map[v]; I[ni++] = mv;
          hi1 = Math.imul(hi1 ^ mv, 0x01000193); hi2 = Math.imul(hi2 + mv, 0x5bd1e995);
        }
      }
    }
    if (!ni) return;
    gl.bindVertexArray(this.hudVao);
    if (nv !== this._hudNv || hv1 !== this._hudHv1 || hv2 !== this._hudHv2) {
      this._hudNv = nv; this._hudHv1 = hv1; this._hudHv2 = hv2;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.hudVb); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STREAM_DRAW, 0, nv * 8);
    }
    if (ni !== this._hudNi || hi1 !== this._hudHi1 || hi2 !== this._hudHi2) {
      this._hudNi = ni; this._hudHi1 = hi1; this._hudHi2 = hi2;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.hudIb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STREAM_DRAW, 0, ni);
    }
    const M = this.main; gl.useProgram(M.p); gl.uniform4fv(M.u.fogCol, this.fogCol); gl.uniform4fv(M.u.vfogCol, this.vfogCol); gl.uniform1f(M.u.density, this.density); gl.uniform1f(M.u.alphaRef, this.alphaRef); this.resetLast();
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.STENCIL_TEST); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); gl.stencilMask(0x80); gl.disable(gl.BLEND);
    if (n0) this._emitOver(recs, own0, n0, 0, s0);
    if (n4) this._emitOver(recs, own4, n4, 1, s4);
    gl.stencilMask(0); gl.disable(gl.STENCIL_TEST);
    if (n2) { this.resetLast(); gl.enable(gl.BLEND); this._emitOver(recs, ord, n2, 2, s2); gl.disable(gl.BLEND); }
    if (!this.printed && pic.wheels) { const W = pic.wheels, U = W._u32 ??= new Uint32Array(W.buffer, W.byteOffset, W.length), sn = U[2], at = U[3] + sn * 28; if (sn && at < W.length && U[at]) (this._funHud ? this._funHud.hud(this, pic, own0, n0, own4, n4, own2, n2) : (this._funHudP ??= import('./funhud.js').then(m => { this._funHud = new m.FunHud(); }))); }
    gl.depthMask(true); this.stats.vertices = pic.nv;
  }
  _emitOver(recs, list, count, pass, off) {
    let at = off, len = 0, s = -1;
    for (let k = 0; k < count; k++) {
      const r = list[k], c = recs[r + 5];
      if (s >= 0 && this.same(recs, s, r)) { len += c; continue; }
      if (len) this.run(recs, s, pass, at, len);
      at += len; len = c; s = r;
    }
    if (len) this.run(recs, s, pass, at, len);
  }
  same(R, a, b) { return R[a + 3] === R[b + 3] && R[a + 2] === R[b + 2] && !((R[a + 1] ^ R[b + 1]) >>> 26) && !((R[a] ^ R[b]) & 0x8e); } // the bits that `run` looks at
  run(R, r, pass, at, n) { const gl = this.gl, u = this.main.u, L = this.last, pcw = R[r], isp = R[r + 1], tsp = R[r + 2], tcw = R[r + 3], tex = pcw >>> 3 & 1;
    const df = pass ? 6 : isp >>> 29; if (L.df !== df) gl.depthFunc(this.fn[L.df = df]); const zw = pass === 2 ? 0 : isp >>> 26 & 1 ^ 1; if (L.zw !== zw) gl.depthMask(!!(L.zw = zw)); const cu = isp >>> 27 & 3; if (L.cu !== cu) { L.cu = cu; if (cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(cu === 2 ? gl.BACK : gl.FRONT); } }
    if (pass < 2) { const sh = pcw >>> 7 & 1; if (L.sh !== sh) { L.sh = sh; gl.stencilFunc(gl.ALWAYS, sh ? 0x80 : 0, 255); } } else { const b = tsp >>> 26; if (L.b !== b) { L.b = b; gl.blendFunc(this.src[b >> 3], this.dst[b & 7]); } }
    if (tex) { const p = tsp & 0x7e03f; if (L.tcw !== tcw || L.tsp !== p) { L.tcw = tcw; L.tsp = p; this.texture(tsp, tcw); } }
    const st = tex | (tsp >>> 6 & 3) << 1 | (tsp >>> 20 & 1) << 3 | (tsp >>> 19 & 1) << 4 | (tsp >>> 22 & 3) << 5 | (pcw >>> 2 & 1) << 7 | (pcw >>> 1 & 1 ^ 1) << 8 | (pass === 1 ? 1 << 9 : 0); if (L.st !== st) { L.st = st; gl.uniform4i(u.m0, st & 1, st >> 1 & 3, st >> 3 & 1, st >> 4 & 1); gl.uniform4i(u.m1, st >> 5 & 3, st >> 7 & 1, st >> 8 & 1, st >> 9 & 1); }
    gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, at * 4); this.stats.draws++; }
  // shadow volumes: an odd number of volume faces in front of a pixel means it is inside. Each volume works on the part of the screen it covers.
  shadows(pic, first) { const gl = this.gl, V = pic.volume, R = pic.recs, [W, H] = this.points; if (!V.length) return; gl.bindVertexArray(this.mvao); gl.bindBuffer(gl.ARRAY_BUFFER, this.mb); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STREAM_DRAW); gl.colorMask(false, false, false, false); gl.depthMask(false); gl.disable(gl.CULL_FACE); if (!this.clip) gl.enable(gl.SCISSOR_TEST); let g = R[first * 12 + 6], X0 = W, X1 = 0, Y0 = H, Y1 = 0;
    for (let k = first, e = first + pic.n[1]; k < e; k++) { const r = k * 12; if (!(R[r + 1] >>> 29)) continue; const to = R[r + 6] + R[r + 7], n = (to - g) * 3, a = g * 3; g = to; if (n < 3) continue; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = a * 3, z = i + n * 3; i < z; i += 3) { const x = V[i], y = V[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      x0 = Math.max(0, Math.floor(x0 * W / 640) - 1); x1 = Math.min(W, Math.ceil(x1 * W / 640) + 1); const lo = y0; y0 = Math.max(0, H - Math.ceil(y1 * H / 480) - 1); y1 = Math.min(H, H - Math.floor(lo * H / 480) + 1); if (x1 <= x0 || y1 <= y0) continue; if (!this.clip) gl.scissor(x0, y0, x1 - x0, y1 - y0); X0 = Math.min(X0, x0); X1 = Math.max(X1, x1); Y0 = Math.min(Y0, y0); Y1 = Math.max(Y1, y1);
      gl.useProgram(this.mod.p); gl.depthFunc(gl.GREATER); gl.stencilMask(2); gl.stencilFunc(gl.ALWAYS, 0, 2); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT); gl.drawArrays(gl.TRIANGLES, a, n); gl.useProgram(this.quad.p); gl.depthFunc(gl.ALWAYS); gl.stencilMask(3); gl.stencilFunc(gl.NOTEQUAL, 1, 2); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.colorMask(true, true, true, true); if (X1 > X0 && Y1 > Y0) { if (!this.clip) gl.scissor(X0, Y0, X1 - X0, Y1 - Y0); gl.useProgram(this.quad.p); const k = this.shade & 256 ? (this.shade & 255) / 256 : 0.5; gl.uniform4f(this.quad.u.c, k, k, k, 1); gl.stencilMask(0); gl.depthFunc(gl.ALWAYS); gl.stencilFunc(gl.EQUAL, 0x81, 0x81); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.SRC_COLOR); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); } if (!this.clip) gl.disable(gl.SCISSOR_TEST); }
}
