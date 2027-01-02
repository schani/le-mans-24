// The new graphics. The game's own renderer (render.js) sees only the triangles of one picture; this one also knows the whole track (world.js), the cameras and the sun, and draws the same scene with real light:
// a sky with scattering air, shadows cast by the sun, surfaces with materials, reflections, haze, and a tone curve as on film. The displays over the picture are drawn last, as the game draws them.
import { surface } from './wet.js';
import { applyJelly, jellyStream } from './jelly.js';
import { lampsOf } from './lamps.js';
import { Air } from './air.js';
import { sunOf, usual } from './daytime.js';
import { Weather, KINDS } from './weather.js'; import { Renderer, HILLS, decode } from './render.js'; import { N } from './world.js'; import * as S from './shaders.js'; import { SCREEN, SIDE, SOFT } from './glsl.js'; import { Textures } from './textures.js'; import { material, racing, GRAVEL, fingerprint } from './materials.js'; import { Surround } from './surround.js'; import { Clouds } from './clouds.js'; import { Grass } from './grass.js'; import { Plants, green } from './plants.js'; import { Displays } from './hud.js'; import { Marks } from './marks.js'; import { Shape } from './shape.js'; import { Aloft } from './aloft.js'; import { garages } from './garage.js'; import { course, strokes, lonely } from './road.js'; import { coat } from './paint.js'; import { kerbs } from './kerbs.js'; import { wear, grid } from './wear.js'; import { windows } from './rooms.js'; import { Wood, picture } from './wood.js'; import { Wheels } from './wheels.js'; import { Things, thing } from './things.js'; import { Crowd, people } from './crowd.js'; import { Props } from './props.js';
const UNIT = { uTex: 0, uCarTex1: 20, uCarTex2: 28, uCarTex3: 30, uElements: 2, uTex0: 3, uTex1: 4, uTex2: 5, uTex3: 14, uShadowMap: 6, uSkyMap: 7, uDiffuse: 8, uMirror: 9, uDetail: 10, uLoss: 12, uMulti: 13, uEnv: 14, uPicture: 15, uBloom: 16, uVolumeMap: 17, uLampMap: 18, uHeight: 19, uFar: 20, uSum: 21, uOcclusion: 22, uNear: 23, uCloudShade: 25, uGroundY: 26, uGroundC: 27, uRaw: 29, uSource: 30, uClouds0: 11, uClouds1: 31, uFar0: 1, uFar1: 24, uMirrorSoft: 21, uGlow0: 30, uGlow1: 29, uGlow2: 20 };
const CAR_UNITS = [0, 20, 28, 30], MD_MAX = 32;
// what the game's objects are (method tables, engine/scene.cpp) and how they are drawn, see CAR_FS. -1: not at all, because the new graphics have their own
const KIND = new Map(Object.entries({ '1efe84': 0, '1e95fc': 1, '1e95bc': 1, '1e963c': 1, '1e9690': 1, '1e9584': 2, '1e8fc0': 2, '1eb2f0': 2, '1ea4d0': 4, '1ea508': 4, '1edc3c': 4, '1e936c': -1, '1e9310': 8, '1e925c': -1, '1e92b8': -1, '1e92e4': -1, '1ef56c': -1, '1f1be8': -1, '1ebc84': -1, '1f1048': 6, '1ef18c': 6, '1f0354': 6, '1e9710': -1, '1e96e4': -1 }).map(([k, v]) => [parseInt(k, 16), v]));
const TRACK = 0x1f1be8, CASCADES = [25, 82, 260, 900], MAP = 2048, SUN = 20, POWER = [SUN, SUN * 0.98, SUN * 0.95], WHITE_LAMP = [1900, 1750, 1450], TAIL_LAMP = [0.5, 0.024, 0.011], DEF_SKY = [1, 1, 1], EMPTY_ARR = []; // half widths of the shadow maps in metres; texels; light of the sun above the air
const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], smooth = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const CMP_CAR = (a, b) => a.d - b.d, CMP_BEAM = (a, b) => a[0].d - b[0].d, CMP_GLASS = (a, b) => a._z - b._z || a.q - b.q, CMP_SOLID = (a, b) => (a._k0 - b._k0) || (a._k1 - b._k1) || (a._k2 - b._k2) || (a._k3 - b._k3) || (a._k4 - b._k4) || (a._k5 - b._k5);
const mkCam = () => ({ M: new Float32Array(9), eye: [0, 0, 0], px: 0, py: 0, w: 0, inside: false, right: [0, 0, 0], up: [0, 0, 0], ahead: [0, 0, 0] });
const mkEye = () => ({ at: [0, 0, 0], time: 0, near: false, leapt: false, v: null, _v: [0, 0, 0], step: [0, 0, 0] });
// part of the sunlight that comes through the air, for a sun at height mu; the same formula as in glsl.js
function through(mu, dust, high = 0.1, out = [0, 0, 0]) { const R0 = 6360, R1 = 6460, r = R0 + high; if (r * r * (mu * mu - 1) + R0 * R0 > 0 && mu < 0) { out[0] = out[1] = out[2] = 0; return out; } const d = -r * mu + Math.sqrt(r * r * (mu * mu - 1) + R1 * R1), n = 64, invN = d / n, md = 3.996e-3 * 1.11 * dust; let t0 = 0, t1 = 0, t2 = 0; for (let i = 0; i < n; i++) { const s = (i + 0.5) * invN, h = Math.sqrt(r * r + s * s + 2 * r * s * mu) - R0, a = Math.exp(-h / 8), m = md * Math.exp(-h / 1.2), o = Math.max(0, 1 - Math.abs(h - 25) / 15); t0 += (5.802e-3 * a + m + 0.650e-3 * o) * invN; t1 += (13.558e-3 * a + m + 1.881e-3 * o) * invN; t2 += (33.1e-3 * a + m + 0.085e-3 * o) * invN; } out[0] = Math.exp(-t0); out[1] = Math.exp(-t1); out[2] = Math.exp(-t2); return out; }

const NOWHERE = new Float32Array(16), MIRROR_S = Math.hypot(1, 1.02), ALL_IN = { k: 0 };
const range = (d, rx, ry, rz, ux, uy, uz, fx, fy, fz, tx, ty, o) => { const sx = Math.hypot(1, tx), sy = Math.hypot(1, ty), ox = o[0], oy = o[1], oz = o[2]; return (x, y, z, r) => { x -= ox; y -= oy; z -= oz; const a = fx * x + fy * y + fz * z; if (a < -r || a > d + r) return false; return Math.abs(rx * x + ry * y + rz * z) - a * tx <= r * sx && Math.abs(ux * x + uy * y + uz * z) - a * ty <= r * sy; }; };
const toSrgb = x => x < 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
const GLOW = 0.05; // share of the glow in the finished picture, twice that at night
const STEPS = [0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.86, 0.93, 1];
const PORTION = 40000; // letters of shader text that are compiled in one go while the posters are shown
export class Scene extends Renderer {
  constructor(canvas, vram, options = {}) {
    super(canvas, vram, { ...options, smooth: false }); this.options = options; const { gl } = this; gl.getExtension('EXT_color_buffer_float'); gl.getExtension('OES_texture_float_linear'); this.s3tc = gl.getExtension('WEBGL_compressed_texture_s3tc'); this.s3tcSrgb = gl.getExtension('WEBGL_compressed_texture_s3tc_srgb'); this.multi = gl.getExtension('WEBGL_multi_draw'); this.control = gl.getExtension('EXT_clip_control'); this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.scale = options.scale ?? (canvas.width * canvas.height > 2.5e6 ? 0.75 : 1); this.dust = 2.2; this.frame = new Float32Array(16 + 4 * 9 + 64 + 16 + 4 + 96 + 4 + 8 + 12); this.ubo = gl.createBuffer(); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo); gl.bufferData(gl.UNIFORM_BUFFER, this.frame.byteLength, gl.DYNAMIC_DRAW); this.none = gl.createVertexArray(); this._pending = []; this._shCache = new Map(); this._sPool = []; this._lists3 = { solid: [], stickers: [], glass: [], hills: [] }; this._queued = []; this._sent = []; this._pacing = !!options.prewarm;
    const wet = this.wetStart = !this.printed && !!options.weather && options.weather.kind !== 'dry';
    const P = (v, f, u, tf) => this.program(v, f, u, tf); this.p = { castSolid: P(S.CAST_SOLID_VS, S.EMPTY_FS), cast: P(S.CAST_VS, S.CAST_FS), carCastSolid: P(S.CAR_CAST_SOLID_VS, S.EMPTY_FS), carCast: P(S.CAR_CAST_VS, S.CAR_CAST_FS), ...this.printed ? {} : { loss: P(SCREEN, S.LOSS_FS), multi: P(SCREEN, S.MULTI_FS), mirrorSoft: P(SCREEN, S.MIRROR_SOFT_FS), diffuse: P(SCREEN, S.DIFFUSE_FS), sense: P(S.SENSE_VS, S.SENSE_FS, null, ['oSky', 'oGround']), holes: P(S.TRACK_VS, S.TRACK_FS.replace('void main()', 'const int PASS = 1;\nvoid main()')), holesFast: P(S.TRACK_VS, S.TRACK_HOLES_FS), glass: P(S.TRACK_VS, S.TRACK_FS.replace('void main()', 'const int PASS = 2;\nvoid main()')), nearSolid: P(S.NEAR_SOLID_VS, S.EMPTY_FS), near: P(S.NEAR_VS, S.CAST_FS), carNearSolid: P(S.CAR_NEAR_SOLID_VS, S.EMPTY_FS), carNear: P(S.CAR_NEAR_VS, S.CAR_CAST_FS), corner: P(SCREEN, S.CORNER_FS), smooth: P(SCREEN, S.SMOOTH_FS), mirror: P(S.MIRROR_VS, S.MIRROR_FS), small: P(SCREEN, S.SMALL_FS), large: P(SCREEN, S.LARGE_FS), ...wet ? {} : this.dryPrograms() } };
    this.moulds = new Map(); // which lamps (lamps.js) each car has, as far as it has been seen from near
    this.textures = new Textures(this, options.textures); this.surround = new Surround(this); this.clouds = new Clouds(this, this.printed); this.marks = new Marks(this); this.shape = new Shape(this); this.aloft = new Aloft(this); if (!this.printed) this.grass = new Grass(this); this.plants = new Plants(this); this.wood = new Wood(this); this.wheels = new Wheels(this); this.things = new Things(this); this.crowd = new Crowd(this); this.props = new Props(this); if (wet) this.forecast(options.weather, true); if (!this.printed && !options.prewarm) gl.flush(); this.displays = new Displays(gl, !this.printed && !options.prewarm, canvas.height); this.cascades = CASCADES.map(r => ({ r, at: null, _buf: { r, track: null, to: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0], zGen: -1, deep: 0, a: 0, b: 0, d: 0, fresh: false, m: new Float32Array(16) } })); if (!options.prewarm) this.ensureShadows();
    this._cams = [mkCam(), mkCam()]; this._camIdx = 0; this._cars = []; this._carPool = []; this._player = [0, 0, 0]; this.game = new Float32Array(4);
    this._sun = [0, 0, 0]; this._moon = [0, 0, 0]; this._light = [0, 0, 0]; this._litCloud = [0, 0, 0]; this._throughT = [0, 0, 0]; this._air = { y: 0, power: POWER, night: 0 };
    this._lightOut = { L: null, light: this._light, night: 0, byMoon: false, lit: high => this._litAt(high, this._litCloud), sun: null, power: POWER };
    this._lightFromBuf = [0, 0, 0]; this._lightGen = 0; this._casOut = new Array(CASCADES.length); this._eyePool = [mkEye(), mkEye()]; this._lastCamBuf = { eye: [0, 0, 0], ahead: [0, 0, 0], time: 0 };
    this._others = []; this._othersPool = []; this._beams = []; this._beamPool = Array.from({ length: 8 }, () => ({ at: [0, 0, 0], to: [0, 0, 0], range: 0, beam: 0, colour: [0, 0, 0] }));
    this._ownTmp = { id: 0, at: [0, 0, 0], ahead: null, up: null, right: null }; this._shOpt = { p: null, far: 130, light: null, toward: null }; this._woodOpt = { share: 0.35, size: 1.15, how: 1, light: null, toward: null }; this._nearWoodOpt = { share: 0.6, size: 0.8, far: 170 };
    // the corners of the game's stream once more, with the normals (7 words / 28 bytes: pos, uv, col, normal; aOfs is unused by all scene shaders)
    this.cvao = gl.createVertexArray(); this._stVb = gl.createBuffer(); this._stIb = gl.createBuffer(); gl.bindVertexArray(this.cvao); gl.bindBuffer(gl.ARRAY_BUFFER, this._stVb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._stIb); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 28, 12); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 28, 20); gl.vertexAttribPointer(4, 4, gl.INT_2_10_10_10_REV, true, 28, 24); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2); gl.enableVertexAttribArray(4); gl.bindVertexArray(null); this._stStamp = new Uint32Array(65536); this._stMap = new Uint32Array(65536); this._stBase = new Uint32Array(65536); this._stGen = 0; this._stV = new Uint32Array(8192 * 7); this._stI = new Uint32Array(32768);
    this._mdCounts = new Int32Array(MD_MAX); this._mdStarts = new Int32Array(MD_MAX); this._mdDraw = new Int32Array(MD_MAX * 2); this._mdTexTcw = new Uint32Array(4); this._mdTexTp = new Int32Array(4); this._mdTexCar = new Int8Array(4); this._carTexMax = 4; this._mdCastC = new Int32Array(256); this._mdCastS = new Int32Array(256);
    const vf = (x, y, z, r) => { x -= vf.ox; y -= vf.oy; z -= vf.oz; const a = vf.fx * x + vf.fy * y + vf.fz * z; if (a < -r || a > vf.d + r) return false; return Math.abs(vf.rx * x + vf.ry * y + vf.rz * z) - a * vf.tx <= r * vf.sx && Math.abs(vf.ux * x + vf.uy * y + vf.uz * z) - a * vf.ty <= r * vf.sy; }; vf.k = 1; vf.d = 1e9; this._view = vf;
    const sf = (px, py, pz, pr) => Math.abs(px * sf.x0 + py * sf.x1 + pz * sf.x2 - sf.a) < sf.r + pr && Math.abs(px * sf.y0 + py * sf.y1 + pz * sf.y2 - sf.b) < sf.r + pr && px * sf.z0 + py * sf.z1 + pz * sf.z2 > sf.dr - pr; sf.k = 2; this._sh = sf;
    this._mir = { k: 3, f: 0, ax: 0, ay: 0, az: 0 };
    this._own0 = new Int32Array(2048); this._own4 = new Int32Array(2048); this._own2 = new Int32Array(2048); this._ownAll = new Int32Array(4096);
    this._spStamp = new Uint32Array(65536); this._spPart = new Int32Array(65536); this._spGen = 0;
    this._spX0 = new Float32Array(2048); this._spX1 = new Float32Array(2048); this._spY0 = new Float32Array(2048); this._spY1 = new Float32Array(2048);
    this._spGlow = new Uint8Array(2048); this._spS = new Int32Array(2048); this._spE = new Int32Array(2048); this._spV = new Int32Array(16384);
    this._spOrd = new Int32Array(2048); this._spPar = new Int32Array(2048); this._spG0 = new Float32Array(2048); this._spG1 = new Float32Array(2048);
    this._prepStep = 0; this._prepTimer = 0; this._khr = gl.getExtension('KHR_parallel_shader_compile');
    if (!this.printed) { if (options.prewarm) this.prewarm(); else this.prepare(); }
  }
  dryPrograms() { const P = (v, f, u) => this.program(v, f, u); return this._dry ??= { sky: P(SCREEN, S.SKY_FS), env: P(SCREEN, S.ENV_FS), mirrorSky: P(SCREEN, S.MIRROR_SKY_FS), back: P(S.BACK_VS, S.BACK_FS), solid: P(S.TRACK_VS, S.TRACK_FS.replace('void main()', 'const int PASS = 0;\nvoid main()')), solidRoad: P(S.TRACK_VS, S.TRACK_ROAD_FS), solidGrass: P(S.TRACK_VS, S.TRACK_GRASS_FS), solidRest: P(S.TRACK_VS, S.TRACK_REST_FS), car: P(S.CAR_VS, S.CAR_FS.replace('in vec3 vP', 'const int PASS = 0;\nin vec3 vP')), carHoles: P(S.CAR_VS, S.CAR_FS.replace('in vec3 vP', 'const int PASS = 1;\nin vec3 vP')), final: P(SCREEN, S.FINAL_FS) }; }
  // start compiling and linking all programs before asking for their status (KHR_parallel_shader_compile)
  program(vs, fs, units, tf) { const { gl } = this, p = gl.createProgram(), useMulti = !!this.multi && vs.includes('vDraw') && fs.includes('vDraw'), fix = (s, isVs) => { s = s.replaceAll('DEPTH(q.z)', this.control ? 'q.z' : 'q.z * 2.0 - 1.0').replaceAll('NEAR(', this.control ? '(' : '(1.0 - '); if (useMulti) s = s.replace('#version 300 es\n', isVs ? '#version 300 es\n#extension GL_ANGLE_multi_draw : enable\n#define MULTI_DRAW\n' : '#version 300 es\n#define MULTI_DRAW\n'); return s; }, s = this, o = { p, _vs: fix(vs, true), _fs: fix(fs, false), _sh: null, _src: null, _units: units, _tf: tf, _u: null, get u() { return this._u ?? s.finish(this); } }; if (this._pacing) this._queued.push(o); else this.compile(o); return o; }
  compile(o) { if (!o._vs) return; const { gl } = this, { p } = o, sh = [], src = [o._vs, o._fs]; for (const [t, s] of [[gl.VERTEX_SHADER, src[0]], [gl.FRAGMENT_SHADER, src[1]]]) { const k = t + '\0' + s; let c = this._shCache.get(k); if (!c) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); this._shCache.set(k, c = { h, n: 0, k }); } c.n++; gl.attachShader(p, c.h); sh.push(c); } if (o._tf) gl.transformFeedbackVaryings(p, o._tf, gl.INTERLEAVED_ATTRIBS); gl.linkProgram(p); o._sh = sh; o._src = src; o._vs = o._fs = o._tf = null; this._pending.push(o); }
  finish(o) { if (o._u) return o._u; if (o._vs) this.compile(o); const { gl } = this, { p, _sh: sh, _src: src, _units: units } = o; if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) { for (let i = 0; i < sh.length; i++) if (!gl.getShaderParameter(sh[i].h, gl.COMPILE_STATUS)) { const l = gl.getShaderInfoLog(sh[i].h), n = +(l.match(/0:(\d+)/)?.[1] ?? 0); throw new Error(l + '\n' + src[i].split('\n').slice(Math.max(0, n - 2), n + 1).map(x => x.slice(0, 600)).join('\n')); } throw new Error(gl.getProgramInfoLog(p)); }
    for (const c of sh) { gl.detachShader(p, c.h); if (--c.n === 0) { gl.deleteShader(c.h); this._shCache.delete(c.k); } } const u = {}; gl.useProgram(p); for (let i = 0, m = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < m; i++) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''), l = gl.getUniformLocation(p, n); if (!l) continue; u[n] = l; const at = units?.[n] ?? UNIT[n]; if (at !== undefined) gl.uniform1i(l, at); } const b = gl.getUniformBlockIndex(p, 'Frame'); if (b !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, b, 0); o._sh = o._src = o._units = null; return o._u = u; }
  finishPrograms() { for (const o of this._queued.splice(0)) this.compile(o); if (!this._pending.length) return; const khr = this._khr; if (khr) { let left = this._pending.splice(0); while (left.length) { const next = []; let done = false; for (const o of left) { if (o._u) continue; if (this.gl.getProgramParameter(o.p, khr.COMPLETION_STATUS_KHR)) { this.finish(o); done = true; } else next.push(o); } if (!done && next.length) this.finish(next.shift()); left = next; } } else for (const o of this._pending.splice(0)) this.finish(o); }
  prepareStep() { const { gl } = this; switch (this._prepStep++) { case 0: this.wood.bake(); break; case 1: if (!this.printed) this.textures.detail(); break; case 2: if (!this.printed) this.air(); break; case 3: this.clouds.body.bake(); break; case 4: if (this.crowd && !this.crowd.what) this.crowd.take(); this.wheels?.prepare(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); if (this.printed) this.inks(); break; } }
  // incremental non-blocking warmup while the user is still on the posters (largest shaders first, paused during key input so posters never stutter)
  // Work ahead of the race, while the posters are on the screen. They share the graphics card: so only two portions are on the way at any time, the one it works on and the next. While somebody chooses, it stands still (pausePrewarm); on the last poster, where nothing moves past, it is brisk
  room() { const { gl } = this; this._sent = this._sent.filter(f => gl.clientWaitSync(f, 0, 0) === gl.TIMEOUT_EXPIRED || gl.deleteSync(f)); return this.brisk || this._sent.length < 2; }
  sent() { const { gl } = this; if (!this.brisk) this._sent.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); gl.flush(); }
  prewarm(delay = 35) { clearTimeout(this._prepTimer); const size = o => o._vs.length + o._fs.length; if (this._queued.length > 1) this._queued.sort((a, b) => size(b) - size(a)); const step = () => { this._prepTimer = 0; const khr = this._khr, room = this.room(); if (this._pending.length) { if (khr) { for (let i = 0; i < this._pending.length;) { if (this.gl.getProgramParameter(this._pending[i].p, khr.COMPLETION_STATUS_KHR)) this.finish(this._pending.splice(i, 1)[0]); else i++; } } else this.finish(this._pending.shift()); } if (this._queued.length) { let sum = 0; while (room && this._queued.length && this._pending.length < (khr ? 8 : 4) && (!sum || this.brisk || sum + size(this._queued[0]) < PORTION)) { sum += size(this._queued[0]); this.compile(this._queued.shift()); } if (sum) this.sent(); this._prepTimer = setTimeout(step, this.brisk ? 20 : 8); return; } if (this._pending.length || !room) { this._prepTimer = setTimeout(step, room ? 20 : 8); return; } if (this._prepStep < 5) { this.prepareStep(); this.sent(); this._prepTimer = setTimeout(step, 20); return; } if (this.stepPreSky()) { this.sent(); this._prepTimer = setTimeout(step, 20); } }; this._prepTimer = setTimeout(step, delay); }
  prewarmSky(sky) { if (this._preSky?.seed === sky?.seed && this._preSky?.seconds === sky?.seconds && this._preSky?.weather === sky?.weather) return; this._preSky = sky; this.clouds._pre = null; if (!this._prepTimer) this.prewarm(30); }
  stepPreSky() { const ps = this._preSky; if (!ps?.seed || !ps.track) return false; if (this.clouds._pre) return this.clouds.stepPrebake(2);
    const { sun, moon } = sunOf(ps.track, ps.seconds), night = smooth(0.02, -0.12, sun[1]), byMoon = sun[1] < -0.06, L = byMoon ? moon : sun, power = [SUN, SUN * 0.98, SUN * 0.95];
    const cloud = ps.weather && ps.weather !== 'dry' ? (KINDS[ps.weather]?.cloud ?? 0) : 0, cover = Math.max(0, Math.min(1, (cloud - 0.48) / 0.5));
    let sunHigh, to;
    if (this.printed) { const up = Math.min(L[1], 0.17), w = Math.sqrt(1 - up * up) / (Math.hypot(L[0], L[2]) || 1); sunHigh = [1, 1, 1]; to = [L[0] * w, up, L[2] * w]; }
    else { const part = !byMoon ? smooth(-0.06, -0.005, sun[1]) : 0.012 * smooth(-0.05, 0.1, moon[1]) * smooth(-0.06, -0.14, sun[1]); let t = through(Math.max(byMoon ? 0.05 : -0.02, L[1]), this.dust, 2.2); if (byMoon) { const m = (t[0] + t[1] + t[2]) / 3 * 0.4; t = [m, m, m]; } else { const m = (t[0] + t[1] + t[2]) / 3, k = 0.35 * smooth(0.01, -0.045, sun[1]); t = t.map((x, i) => x + (m * [1.3, 0.85, 0.7][i] - x) * k); } sunHigh = power.map((p, i) => p * t[i] * part * (byMoon ? [0.62, 0.86, 1.3][i] : 1)); to = L; }
    if (!this.clouds.startPrebake(ps.seed, sunHigh, to, cover)) return false;
    if (!this.printed) { const { gl, frame: F } = this; F.fill(0); F.set([L[0], L[1], L[2], byMoon ? 1 : 0], 24); F.set([0, 0, 0, night], 40); F.set([1, 0, 0, 0, 0, 0, 1, 1], 236); gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, F); if (this.rain) this.rain.cover = cover; this.clouds.clear(); this.skyAt = null; this.sky({ y: sun[1] < -0.06 ? Math.max(sun[1], -0.3) : sun[1], power, night }); this.skyAt = null; }
    return this.clouds.stepPrebake(1); }
  pausePrewarm(ms = 400, brisk = false) { this.brisk = brisk; if (this._pacing && (this._queued.length || this._pending.length || this._prepStep < 5 || this.clouds._pre || this._preSky)) this.prewarm(ms); }
  ensurePrepared() { this._pacing = false; this._sent.forEach(f => this.gl.deleteSync(f)); this._sent = []; this._preSky = null; this.clouds._pre = null; clearTimeout(this._prepTimer); this._prepTimer = 0; if (this._queued.length || this._pending.length) this.finishPrograms(); while (this._prepStep < 5) this.prepareStep(); }
  ensureReady() { this.ensurePrepared(); this.size(); this.ensureShadows(); this.clouds.ensure(); this.grass?.ensure(); this.wood?.ensure(); if (!this.printed) this.displays.ensure(this.canvas.height); }
  prepare() { this.gl.flush(); }
  make(target, format, w, h, { layers = 0, levels = 1, filter } = {}) { const { gl } = this, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(target, t); filter ??= gl.LINEAR; if (layers) gl.texStorage3D(target, levels, format, w, h, layers); else gl.texStorage2D(target, levels, format, w, h); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, k, gl.CLAMP_TO_EDGE); return t; }
  plain() { const { gl } = this; gl.bindVertexArray(this.none); for (const k of [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.SAMPLE_ALPHA_TO_COVERAGE]) gl.disable(k); gl.colorMask(true, true, true, true); }
  bind(name, target, t) { // to its fixed place, for all programs
    const { gl } = this; gl.activeTexture(gl.TEXTURE0 + UNIT[name]); gl.bindTexture(target, t); gl.activeTexture(gl.TEXTURE0); }
  target(t, level = 0, face) { const { gl } = this, f = this.fb ??= gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, face === undefined ? gl.TEXTURE_2D : gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, t, level); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); }
  pass(p, w, h) { const { gl } = this; gl.useProgram(p.p); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  // tables for the sky that do not depend on the sun
  air() { const { gl } = this, T = gl.TEXTURE_2D, H = gl.RGBA16F; this.loss = this.make(T, H, 256, 64); this.multiple = this.make(T, H, 32, 32); this.skyMap = this.make(T, H, 192, 128); this.env = this.make(gl.TEXTURE_CUBE_MAP, H, 16, 16); this.diffuse = this.make(gl.TEXTURE_CUBE_MAP, H, 16, 16); this.plain();
    for (const [p, t, w, h] of [[this.p.loss, this.loss, 256, 64], [this.p.multi, this.multiple, 32, 32]]) { this.target(t); gl.useProgram(p.p); gl.uniform1f(p.u.uDust, this.dust); this.pass(p, w, h); this.bind('uLoss', T, this.loss); gl.deleteProgram(p.p); } this.p.loss = this.p.multi = null; this.bind('uMulti', T, this.multiple); this.bind('uSkyMap', T, this.skyMap); this.bind('uEnv', gl.TEXTURE_CUBE_MAP, this.env); this.bind('uDiffuse', gl.TEXTURE_CUBE_MAP, this.diffuse); this.mirror = this.make(T, gl.R11F_G11F_B10F, SIDE * 3, SIDE * 2); this.soft = [0, 1].map(() => this.make(T, gl.R11F_G11F_B10F, ...SOFT)); this.bind('uMirror', T, this.mirror); const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, SIDE * 3, SIDE * 2); this.mirrorTo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirrorTo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, this.mirror, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); this.skyAt = null; }
  ensureShadows() { if (this.shadowMap) return; const { gl } = this; this.shadowMap = this.make(gl.TEXTURE_2D_ARRAY, gl.DEPTH_COMPONENT16, MAP, MAP, { layers: 4, filter: gl.LINEAR }); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this._still = [null, null]; this._stillTo = [null, null]; this.shadowTo = CASCADES.map((_, k) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.shadowMap, 0, k); return f; }); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  ensureStill(k) { if (this._stillTo[k]) return this._stillTo[k]; const { gl } = this, t = this._still[k] = this.make(gl.TEXTURE_2D, gl.DEPTH_COMPONENT16, MAP, MAP, { filter: gl.NEAREST }), f = this._stillTo[k] = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); return f; }
  dropShadows() { const { gl } = this; if (!this.shadowMap) return; gl.deleteTexture(this.shadowMap); for (const t of this._still) if (t) gl.deleteTexture(t); for (const f of this._stillTo) if (f) gl.deleteFramebuffer(f); for (const f of this.shadowTo) gl.deleteFramebuffer(f); this.shadowMap = this._still = this._stillTo = this.shadowTo = null; }
  dropSize() { const { gl } = this; for (const r of [this.colour, this.depth]) if (r) gl.deleteRenderbuffer(r); if (this.picture) gl.deleteTexture(this.picture); if (this.shone) gl.deleteTexture(this.shone); for (const t of this.parts ?? []) gl.deleteTexture(t); this.colour = this.depth = this.picture = this.parts = this.near = this.raw = this.occlusion = this.shone = this.glow = null; this.w = this.h = 0; }
  // release per-race dynamic state while keeping compiled shaders, track and GPU targets warm for a quick restart or next race; transient GPU targets are freed in small steps after 30 s idle on posters (releaseSteps)
  idle(keepWorkers = false) { const { gl } = this; this.moulds.clear(); this.marks.clear(true); this.shape.clear(); this.wheels?.clear(); this.sparks?.clear(); if (this.prev) { gl.deleteTexture(this.prev); this.prev = null; } for (const x of this.tex.values()) gl.deleteTexture(x.t); this.tex.clear(); this.textures.clearCars(); this.textures.arrived.length = 0; if (this.textures.enlarger) { if (keepWorkers) this.textures.enlarger.drop(); else this.textures.enlarger.stop(); } this.beaming?.clear(); this.skyAt = null; this.lightReady = false; this._castRawN = 0; this.mirrored = false; this.lastEye = this.lastCam = this.lightFrom = this.flown = null; this.tooMuch = null; this.raised = false; this.patience = 15; this.calm = 0; this.heavy = 0; if (this.times) this.times.length = 0; this.count = -1; this.before = undefined; for (const c of this.cascades) c.at = null; }
  // small steps to free 200+ MB of transient GPU targets after long idle on posters without stuttering poster animations
  releaseSteps() { return [() => this.dropSize(), () => this.dropShadows(), () => this.clouds.idle(), () => this.grass?.idle(), () => this.wood?.idle(), () => this.surround.releaseLamps(), () => { this.water?.idle(); this.showers?.idle(); }, () => this.displays.idle()]; }
  geomSig(t) { const V = t.vertices, I = t.indices, E = t.elements; let h = Math.imul(V.length, 0x9e3779b1) ^ Math.imul(I.length, 0x85ebca6b) ^ E.length ^ ((t.lamps?.length ?? 0) << 16);
    const step = Math.max(1, V.length >> 10); for (let i = 0; i < V.length; i += step) h = Math.imul(h ^ V[i], 0x01000193);
    const istep = Math.max(1, I.length >> 10); for (let i = 0; i < I.length; i += istep) h = Math.imul(h ^ I[i], 0x01000193);
    for (let k = 0; k < E.length; k++) { const e = E[k]; h = Math.imul(h ^ e.first ^ (e.count << 13) ^ e.pcw ^ e.isp ^ (t.colours[k].length << 24), 0x01000193); }
    return `${h >>> 0}:${V.length}:${I.length}:${E.length}`; }
  rawTexSig(E, regs) { const seen = new Set(), v = this.vram, P = regs.palette; let h = Math.imul(regs.palFormat ^ (regs.textControl << 4), 0x9e3779b1) >>> 0, palHashed = false;
    const add = (tsp, tcw) => { const k = tcw * 64 + (tsp & 63); if (seen.has(k)) return; seen.add(k); h = Math.imul(h ^ (tcw >>> 0), 0x01000193) ^ (tsp & 63); const f = tcw >>> 27 & 7; if ((f === 5 || f === 6) && !palHashed) { palHashed = true; for (let i = 0; i < 1024; i++) h = Math.imul(h ^ P[i], 0x01000193); }
      const a = (tcw & 0x1fffff) << 3 & 0x7fffff, n = this.texSize(tsp, tcw), step = Math.max(1, n >> 8); h = Math.imul(h ^ n, 0x01000193); for (let i = 0; i < n; i += step) h = Math.imul(h ^ v[a + i & 0x7fffff], 0x01000193); };
    for (let i = 0; i < E.length; i++) add(E[i].tsp, E[i].tcw); for (let i = 0; i < E.length; i++) add(E[i].tspNight, E[i].tcwNight); return `${h >>> 0}:${seen.size}`; }
  texSig(E, regs) { const seen = new Set(), out = []; const add = (tsp, tcw) => { const k = tcw * 64 + (tsp & 63); if (seen.has(k)) return; seen.add(k); out.push(fingerprint(decode(this.vram, tsp, tcw, regs).out)); }; for (const e of E) add(e.tsp, e.tcw); for (const e of E) add(e.tspNight, e.tcwNight); return out.join(','); }
  // ---- the track, once per race: { vertices, indices, elements, colours } from world.js. The textures are taken from the graphics memory as it is now
  async setTrack(t) { const { gl } = this, regs = { palette: this.palette, palFormat: this.palFormat, textControl: this.textControl }, V = t.vertices, X = new Float32Array(V.buffer, V.byteOffset, V.length), I = t.indices, E = t.elements, n = E.length;
    if (!n) { this.track = null; this._trackGeom = null; return false; }
    const gSig = this.geomSig(t), rSig = this.track && this._trackGeom === gSig ? this.rawTexSig(E, regs) : null;
    if (this.track && this._trackGeom === gSig && (this._trackRaw === rSig || this._trackTex === this.texSig(E, regs))) { this._trackRaw = rSig; this.idle(true); this.track.day = -1; this.aloft.settle(this.track, this.plants.country, this.props.perches); this.clouds.onSeed?.(t.indices.length); if (this.clouds.seed !== t.indices.length || this.clouds.next < 0) this.clouds.track(t.indices.length); else if (this.clouds.shade) this.bind('uCloudShade', gl.TEXTURE_2D, this.clouds.shade[0]); for (let k = 0; k < 4; k++) this.bind('uTex' + k, gl.TEXTURE_2D_ARRAY, this.textures.track[k]); if (this.textures.fine) this.bind('uDetail', gl.TEXTURE_2D_ARRAY, this.textures.fine); this.bind('uElements', gl.TEXTURE_2D, this.track.table); this.textures.resume(regs); return true; }
    const old = this.track; this.track = null; this._trackGeom = this._trackTex = this._trackRaw = null; if (old) { gl.deleteVertexArray(old.vao); gl.deleteBuffer(old.vb); gl.deleteBuffer(old.ib); gl.deleteTexture(old.table); }
    this.marks.clear(true); this.shape.clear(); this.wheels?.clear(); if (this.prev) { gl.deleteTexture(this.prev); this.prev = null; } for (const x of this.tex.values()) gl.deleteTexture(x.t); this.tex.clear();
    // face normals first so texture enlarging can run on its workers in parallel with vertex welding, road geometry and garage detection
    const nv = V.length >> 3, tri = I.length / 3, fn = new Float32Array(tri * 3), fnL = new Float32Array(tri), cull = new Uint8Array(n); for (let k = 0; k < n; k++) { const e = E[k], c = e.isp >>> 27 & 3; cull[k] = c > 1; if (c === 3) for (let i = e.first; i < e.first + e.count; i += 3) { const x = I[i]; I[i] = I[i + 1]; I[i + 1] = x; } }
    for (let f = 0; f < tri; f++) { const a = I[f * 3] * 8, b = I[f * 3 + 1] * 8, c = I[f * 3 + 2] * 8, ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2], vx = X[c] - X[a], vy = X[c + 1] - X[a + 1], vz = X[c + 2] - X[a + 2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (ny < 0 && ny < -0.25 * l) { nx = -nx; ny = -ny; nz = -nz; } fn[f * 3] = nx; fn[f * 3 + 1] = ny; fn[f * 3 + 2] = nz; fnL[f] = l; }
    // textures, and per element: its textures, class, flags, colour, and a sphere around it
    const st0 = t.lines?.[0], sx = st0 ? st0[0] : 0, sz = st0 ? st0[2] : 0, list = [], known = new Map(), tex = (tsp, tcw, e, isDay) => { const k = tcw * 64 + (tsp & 63); let i = known.get(k); if (i === undefined) { known.set(k, i = list.length); list.push({ tsp, tcw, holes: false, rank: 0, up: 0, area: 0, near: 0, day: 0 }); } if (isDay) list[i].day = 1; if ((e.pcw >>> 24 & 7) !== 0 && !(e.tsp >>> 19 & 1)) list[i].holes = true; const v0 = I[e.first] * 8, dd = Math.hypot(X[v0] - sx, X[v0 + 2] - sz) + 35, x = list[i]; let ea = 0; for (let i3 = e.first / 3, e3 = (e.first + e.count) / 3; i3 < e3; i3++) { const l = fnL[i3], ny = fn[i3 * 3 + 1]; ea += l; x.up += ny < 0 ? -ny : ny; x.area += l; } if (isDay) list[i].near += ea / (dd * dd); return i; }, day = E.map(e => tex(e.tsp, e.tcw, e, true)), night = E.map(e => tex(e.tspNight, e.tcwNight, e, false)); for (const x of list) x.rank = x.day ? 1 / (1e-6 + x.near + x.area * 2e-5) : 1e6 + 1 / (1e-6 + x.area);
    const { list: T, ready: texReady } = this.textures.start(list, regs);
    // corners that lie at the same place share a normal, if the surfaces meet at less than about 45 degrees
    const at = new Map(), of = new Uint32Array(nv), owner = new Int32Array(nv).fill(-1); let nSpots = 0, nDeg = new Int32Array(Math.max(1024, nv >> 1));
    for (let f = 0; f < tri; f++) for (let k = 0; k < 3; k++) { const v = I[f * 3 + k]; let s; if (owner[v] < 0) { owner[v] = f; const p = v * 8, rx = Math.round(X[p] * 20) + 0x40000, ry = Math.round(X[p + 1] * 20) + 0x2000, rz = Math.round(X[p + 2] * 20) + 0x40000, key = (rx >>> 19 | ry >>> 14 | rz >>> 19) === 0 ? (rx * 0x4000 + ry) * 0x80000 + rz : rx + ',' + ry + ',' + rz; s = at.get(key); if (s === undefined) { at.set(key, s = nSpots++); if (s === nDeg.length) { const nb = new Int32Array(nDeg.length << 1); nb.set(nDeg); nDeg = nb; } } of[v] = s; } else s = of[v]; nDeg[s]++; }
    const nOff = new Int32Array(nSpots + 1); for (let i = 0; i < nSpots; i++) nOff[i + 1] = nOff[i] + nDeg[i];
    const nCur = nOff.slice(0, nSpots), nFaces = new Int32Array(tri * 3); for (let f = 0; f < tri; f++) { nFaces[nCur[of[I[f * 3]]]++] = f; nFaces[nCur[of[I[f * 3 + 1]]]++] = f; nFaces[nCur[of[I[f * 3 + 2]]]++] = f; }
    const out = new Uint32Array(V.length);
    for (let v = 0; v < nv; v++) { const f = owner[v], q = v * 8; let x = 0, y = 1, z = 0; if (f >= 0) { const a = fn[f * 3], b = fn[f * 3 + 1], c = fn[f * 3 + 2], l = fnL[f] || 1, s = of[v]; x = y = z = 0; for (let j = nOff[s], je = nOff[s + 1]; j < je; j++) { const g = nFaces[j], d = fn[g * 3], e = fn[g * 3 + 1], h = fn[g * 3 + 2]; if (a * d + b * e + c * h > 0.7 * l * (fnL[g] || 1)) { x += d; y += e; z += h; } } const len = Math.hypot(x, y, z) || 1; x /= len; y /= len; z /= len; }
      out[q] = V[q]; out[q + 1] = V[q + 1]; out[q + 2] = V[q + 2]; out[q + 3] = (Math.round(x * 511) & 1023) | (Math.round(y * 511) & 1023) << 10 | (Math.round(z * 511) & 1023) << 20; out[q + 4] = V[q + 3]; out[q + 5] = V[q + 4]; out[q + 6] = V[q + 5]; out[q + 7] = V[q + 6]; }
    const up = new Float32Array(T.length), area = new Float32Array(T.length), holes = new Uint8Array(T.length); for (let k = 0; k < n; k++) { const e = E[k], dk = day[k]; for (let i = e.first / 3, ie = (e.first + e.count) / 3; i < ie; i++) { const ny = fn[i * 3 + 1]; up[dk] += ny < 0 ? -ny : ny; area[dk] += fnL[i]; } if ((e.pcw >>> 24 & 7) === 4) holes[dk] = 1; } const cl = T.map((x, i) => material(x.px, { holes: holes[i], up: up[i] / (area[i] || 1), mean: x.mean, print: x.print })); const run = T.map((x, i) => cl[i] === 1 && racing(x.px, x.w, x.h)); const shows = T.map((x, i) => cl[i] === 6 ? picture(x.print) : null), uses = T.map(x => thing(x.print)), crowds = T.map(x => people(x.print)), gravel = T.map(x => GRAVEL.has(x.print)), tones = T.map(x => x.paint), fields = T.map((x, i) => cl[i] === 2 ? green(x.px, x.w, x.h) : null); const prints = T.map(x => x.print); for (const x of T) x.px = null;
    // how bright the baked light of the ground is, to tell it from the colour of the surface
    let g = 0, gn = 0; for (let k = 0; k < n; k++) { const c = cl[day[k]]; if (c !== 1 && c !== 2) continue; const e = E[k]; for (let i = e.first, ie = e.first + e.count; i < ie; i++) { g += ((V[I[i] * 8 + 3] >>> 8 & 255) / 255) ** 2.2; gn++; } } const level = gn ? gn / g : 1;
    // textures with holes that are not repeated end at their rim; otherwise the last row would show above the first one
    const once = new Uint8Array(n), uv = new Float32Array(out.buffer), uvStamp = new Int32Array(nv); let uvGen = 0;
    for (let k = 0; k < n; k++) { const e = E[k]; if (!(e.pcw >>> 24 & 7) || e.tsp >>> 19 & 1) continue; const first = e.first, end = first + e.count; for (let j = 0; j < 2; j++) { let lo = 1e9, hi = -1e9; for (let i = first; i < end; i++) { const x = uv[I[i] * 8 + 5 + j]; if (x < lo) lo = x; if (x > hi) hi = x; } const m = Math.floor(lo + 0.02); if (hi > m + 1.02 || m && e.tsp >>> 17 & 2 >> j) continue; once[k] |= 2 << j; if (m) { const gen = ++uvGen; for (let i = first; i < end; i++) { const idx = I[i]; if (uvStamp[idx] !== gen) { uvStamp[idx] = gen; uv[idx * 8 + 5 + j] -= m; } } } } }
    const rows = Math.ceil(n / 256), D = new Float32Array(1024 * rows * 4), ball = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) { const e = E[k], q = ((k >> 8) * 1024 + (k & 255) * 4) * 4, a = T[day[k]], b = T[night[k]], kind = e.pcw >>> 24 & 7, fl = e.tsp >>> 17 & 3, c = e.tsp >>> 15 & 3, opaque = kind === 0 || e.tsp >>> 19 & 1;
      D[q] = a.id; D[q + 1] = b.id; D[q + 2] = cl[day[k]]; D[q + 3] = (opaque ? 1 : 0) | (c & 2 ? 2 : 0) | (c & 1 ? 4 : 0) | (fl & 2 ? 8 : 0) | (fl & 1 ? 16 : 0) | once[k]; D[q + 4] = 1; D[q + 5] = 1; D[q + 6] = 1; D[q + 7] = a.mean ? toSrgb(0.2126 * a.mean[0] + 0.7152 * a.mean[1] + 0.0722 * a.mean[2]) : 0.5; D[q + 8] = a.w; D[q + 9] = a.h; D[q + 10] = level; D[q + 11] = t.colours[k].length > 1 ? 1 : 0;
      let lx = 1e9, ly = 1e9, lz = 1e9, hx = -1e9, hy = -1e9, hz = -1e9; for (let i = e.first, ie = e.first + e.count; i < ie; i++) { const p = I[i] * 8, x = X[p], y = X[p + 1], z = X[p + 2]; if (x < lx) lx = x; if (x > hx) hx = x; if (y < ly) ly = y; if (y > hy) hy = y; if (z < lz) lz = z; if (z > hz) hz = z; }
      const bq = k * 4; ball[bq] = (lx + hx) / 2; ball[bq + 1] = (ly + hy) / 2; ball[bq + 2] = (lz + hz) / 2; ball[bq + 3] = Math.hypot(hx - lx, hy - ly, hz - lz) / 2; }
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao); const vb = gl.createBuffer(), ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 4, gl.INT_2_10_10_10_REV, true, 32, 12); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 32, 16); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 32, 20); gl.vertexAttribIPointer(4, 1, gl.UNSIGNED_INT, 32, 28); for (let i = 0; i < 5; i++) gl.enableVertexAttribArray(i); gl.bindVertexArray(null);
    const table = this.make(gl.TEXTURE_2D, gl.RGBA32F, 1024, rows, { filter: gl.NEAREST }); this.bind('uElements', gl.TEXTURE_2D, table); gl.activeTexture(gl.TEXTURE0 + UNIT.uElements); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, rows, gl.RGBA, gl.FLOAT, D); gl.activeTexture(gl.TEXTURE0); const pick = f => E.map((_, k) => k).filter(f), kind = k => E[k].pcw >>> 24 & 7;
    const flat = new Array(n); for (let k = 0; k < n; k++) { const e = E[k]; let a = 0, b = 0; for (let i = e.first / 3, ie = (e.first + e.count) / 3; i < ie; i++) { a += fn[i * 3 + 1]; b += fnL[i]; } flat[k] = a > 0.6 * b; }
    const firsts = new Int32Array(n), countsAll = new Int32Array(n), countsKeep = new Int32Array(n); for (let k = 0; k < n; k++) { firsts[k] = E[k].first; countsAll[k] = countsKeep[k] = E[k].count; }
    const tr = { vao, vb, ib, table, D, rows, ball, E, firsts, countsAll, countsKeep, classOf: E.map((_, k) => cl[day[k]]), racing: E.map((_, k) => run[day[k]]), flat, colours: t.colours, day: -1, sets: { solid: [pick(k => kind(k) === 0 && cull[k]), pick(k => kind(k) === 0 && !cull[k])], holes: [pick(k => kind(k) === 4 && cull[k]), pick(k => kind(k) === 4 && !cull[k])], glass: pick(k => kind(k) === 2) }, counts: new Int32Array(n), starts: new Int32Array(n) }; for (const c of this.cascades) c.at = null;
    // the lie of the road: which side of the texture has the painted line (0: none), metres that one repeat is across and along, mean brightness of the texture
    { const T = tr, C = T.course = course(T, X, I); if (this.style) { C.strokes = strokes(T, X, I); C.lonely = lonely(T, X, I); } else C.edges.high = null; for (let k = 0; k < n; k++) { const l = C.lies[k]; if (l) { const c = C.is[k] ? T.racing[k] : 0, across = c ? c > 2 : l.turn ? true : false, q = ((k >> 8) * 1024 + (k & 255) * 4 + 3) * 4; T.D[q] = c + (across ? 8 : 0); T.D[q + 1] = 1 / Math.max(1e-3, across ? l.sv : l.su); T.D[q + 2] = 1 / Math.max(1e-3, across ? l.su : l.sv); T.D[q + 3] = T.D[q - 5]; } if (cl[day[k]] === 1) T.D[((k >> 8) * 1024 + (k & 255) * 4 + 3) * 4] += 32 * coat(tones[day[k]]); } }
    tr.garages = garages(tr, X, I); const lamps = (t.lamps ?? []).map(l => ({ at: [l.at[0], l.at[2], -l.at[1]], to: Math.abs(l.raw[14]) > 0.05 ? [l.raw[12], l.raw[14], -l.raw[13]] : [0, -1, 0], range: 34, colour: [0.34, 0.27, 0.17] })); E.forEach((e, k) => { if (day[k] === night[k]) return; const q = k * 4, m = T[night[k]].mean, f = Math.min(1, ball[q + 3] / 12) * 0.35; lamps.push({ at: [ball[q], ball[q + 1], ball[q + 2]], to: [0, -0.1, 0], range: 26 + ball[q + 3], colour: m.map(x => x ** 1.6 * f) }); }); for (const { at, out, d, h } of tr.garages) lamps.push({ at: [at[0] + out[0] * d * 0.6, at[1] + Math.min(h, 3), at[2] + out[1] * d * 0.6], to: [out[0] * 0.6, -0.8, out[1] * 0.6], range: 17, colour: [0.10, 0.095, 0.08] });
    await texReady; if (this._prepStep < 5) this.ensurePrepared(); grid(gl, this.p.solid, n); for (let k = 0; k < 4; k++) this.bind('uTex' + k, gl.TEXTURE_2D_ARRAY, this.textures.track[k]); if (this.textures.fine) this.bind('uDetail', gl.TEXTURE_2D_ARRAY, this.textures.fine);
    tr.lamps = lamps; this.track = tr; tr.lineAir = t.lines?.[0]; this.surround.build(this.track, X, lamps); { const T = this.track, { holes } = T.sets; T.sets.panels = holes; const moved = [this.things?.plant(T, X, V, I, day.map(i => uses[i])), this.crowd?.plant(T, X, V, I, day.map(i => crowds[i]), true)]; if (this.crowd) { for (const k of this.crowd.walls) T.D[(Math.floor(k / 256) * 1024 + k % 256 * 4 + 3) * 4] = 1; day.forEach((i, k) => { if (gravel[i]) T.D[(Math.floor(k / 256) * 1024 + k % 256 * 4 + 3) * 4] = 17; }); } if (moved.some(x => x)) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, I); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); for (let k = 0; k < n; k++) T.countsKeep[k] = E[k].keep ?? E[k].count; } if (this.wood) { this.wood.plant(T, X, I, day.map(i => shows[i])); T.sets.holes = holes.map(l => Int32Array.from(l.filter(k => !this.wood.hidden.has(k)))); T.sets.solid = T.sets.solid.map(l => Int32Array.from(l.filter(k => !this.wood.hidden.has(k) && !this.wood.hearts.has(k)))); /* (trunks, and tiles full of leaves) */ for (const k of this.wood.inside) T.D[(Math.floor(k / 256) * 1024 + k % 256 * 4 + 3) * 4] = 1; } else { T.sets.holes = holes.map(l => Int32Array.from(l)); T.sets.solid = T.sets.solid.map(l => Int32Array.from(l)); } T.sets.panels = holes.map(l => Int32Array.from(l)); T.sets.glass = Int32Array.from(T.sets.glass); T.glassD = new Float32Array(T.sets.glass.length); T.glassK = new Int32Array(T.sets.glass.length); } this.grass?.track(this.track); this.plants.track(this.track, X, I, day.map(i => fields[i])); this.props.plant(this.track, X, I, this.plants.country, day.map(i => gravel[i])); this.aloft.settle(this.track, this.plants.country, this.props.perches); { const T = this.track; this.worn ??= gl.createBuffer(); gl.bindVertexArray(T.vao); const data = kerbs(gl, T, out, I, wear(T, X, I, t.lines, this.wood?.trees).data, prints, day); if (this.wood) this.wood.trees = this.wood.hidden = this.wood.inside = this.wood.hearts = null; gl.bindBuffer(gl.ARRAY_BUFFER, this.worn); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(7, 4, gl.UNSIGNED_BYTE, true, 16, 8); gl.vertexAttribPointer(9, 2, gl.UNSIGNED_SHORT, false, 16, 12); gl.enableVertexAttribArray(9); gl.enableVertexAttribArray(6); gl.enableVertexAttribArray(7); gl.bindVertexArray(null); } { const T = this.track, W = windows(prints); T.panes = W.data; /* and windows with rooms behind them */ T.E.forEach((_, k) => { const w = W.of[day[k]], q = (Math.floor(k / 256) * 1024 + k % 256 * 4) * 4; if (!w || T.classOf[k] === 6) return; T.D[q + 3] |= 64; T.D.set([w[0], w[1], k * 0.6180339 % 1, 0], q + 12); }); for (const p of [this.p.solid, this.p.holes, this.p.glass]) if (p.u.uPane) { gl.useProgram(p.p); gl.uniform4fv(p.u.uPane, W.data); } if (this.p.holesFast) { const hasRoom = k => (T.D[((k >> 8) * 1024 + (k & 255) * 4) * 4 + 3] & 64) !== 0; T.sets.holesFast = T.sets.holes.map(l => Int32Array.from(l.filter(k => !hasRoom(k)))); T.sets.holesRoom = T.sets.holes.map(l => Int32Array.from(l.filter(hasRoom))); if (this.p.solidRoad) this.split(T); } } this.skyAt = null; this.lightReady = false; this.clouds.onSeed?.(t.indices.length); if (this.clouds.prebaked?.seed !== t.indices.length) this.clouds.track(t.indices.length); this._trackGeom = gSig; this._trackTex = prints.join(','); this._trackRaw = this.rawTexSig(E, regs); return false; }
  // colours of the elements at this time of day: between two entries of their tables
  tint(s) { const T = this.track, { gl } = this, t = s[N.SECONDS], mans = T.E.length === 6160;
    // Only Le Mans has a sequence of tints. Elsewhere take the cast of
    // the old sunlight out of the baked colour as the hour moves away.
    const day = mans ? (t === 0 ? 5 / 6 : s[N.DAY]) : smooth(0, 0.5, 1 - Math.cos((t - usual(T.E.length)) * Math.PI / 43200)); if (Math.abs(T.day - day) < 1e-4) return; T.day = day; T.colours.forEach((c, k) => { const n = c.length, q = (Math.floor(k / 256) * 1024 + k % 256 * 4 + 1) * 4; let a = c[0], b = a, f = 0; if (n > 1) { const x = day * n, i = Math.floor(x); f = x - i; a = c[i % n]; b = c[(i + 1) % n]; } for (let j = 0; j < 3; j++) T.D[q + j] = n === 1 ? a[j] + day * (Math.max(...a) - a[j]) : a[j] + (b[j] - a[j]) * f; }); gl.activeTexture(gl.TEXTURE0 + UNIT.uElements); gl.bindTexture(gl.TEXTURE_2D, T.table); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, T.rows, gl.RGBA, gl.FLOAT, T.D); gl.activeTexture(gl.TEXTURE0); }
  // draws those elements of a list that `inside(x, y, z, radius)` accepts. all: also the panels that things.js has replaced
  elements(list, inside, all = false) {
    const { gl, track: T } = this, { counts, starts, ball, firsts } = T, len = all ? T.countsAll : T.countsKeep, L = list.length, mode = inside.k;
    let n = 0, end = -1;
    if (mode >= 1 && mode <= 3 && L >= 32 && list.buffer !== T.glassK.buffer) {
      const map = all ? (T._packAll ??= new Map()) : (T._pack ??= new Map());
      let p = map.get(list);
      if (!p) {
        let m = 0; for (let i = 0; i < L; i++) if (len[list[i]]) m++;
        const pb = new Float32Array(m * 4), pf = new Int32Array(m), pc = new Int32Array(m), nc = m + 15 >> 4, cb = new Float32Array(nc * 4);
        for (let i = 0, j = 0; i < L; i++) {
          const k = list[i], c = len[k]; if (!c) continue;
          const q = k << 2, o = j << 2;
          pb[o] = ball[q]; pb[o + 1] = ball[q + 1]; pb[o + 2] = ball[q + 2]; pb[o + 3] = ball[q + 3];
          pf[j] = firsts[k]; pc[j] = c; j++;
        }
        for (let ci = 0; ci < nc; ci++) {
          const s = ci << 4, e = s + 16 < m ? s + 16 : m;
          let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
          for (let j = s; j < e; j++) {
            const o = j << 2, bx = pb[o], by = pb[o + 1], bz = pb[o + 2], r = pb[o + 3];
            if (bx - r < x0) x0 = bx - r; if (bx + r > x1) x1 = bx + r;
            if (by - r < y0) y0 = by - r; if (by + r > y1) y1 = by + r;
            if (bz - r < z0) z0 = bz - r; if (bz + r > z1) z1 = bz + r;
          }
          const co = ci << 2;
          cb[co] = (x0 + x1) * 0.5; cb[co + 1] = (y0 + y1) * 0.5; cb[co + 2] = (z0 + z1) * 0.5;
          cb[co + 3] = Math.hypot(x1 - x0, y1 - y0, z1 - z0) * 0.5 + 1e-4;
        }
        map.set(list, p = { m, pb, pf, pc, nc, cb });
      }
      const { m, pb, pf, pc, nc, cb } = p;
      if (mode === 1) {
        const { ox, oy, oz, rx, ry, rz, ux, uy, uz, fx, fy, fz, tx, ty, sx, sy, d } = inside;
        for (let ci = 0; ci < nc; ci++) {
          const co = ci << 2, cx = cb[co] - ox, cy = cb[co + 1] - oy, cz = cb[co + 2] - oz, cr = cb[co + 3], ca = fx * cx + fy * cy + fz * cz;
          if (ca < -cr || ca > d + cr) continue;
          const cax = rx * cx + ry * cy + rz * cz; if ((cax < 0 ? -cax : cax) - ca * tx > cr * sx) continue;
          const cay = ux * cx + uy * cy + uz * cz; if ((cay < 0 ? -cay : cay) - ca * ty > cr * sy) continue;
          for (let j = ci << 4, e = j + 16 < m ? j + 16 : m; j < e; j++) {
            const o = j << 2, x = pb[o] - ox, y = pb[o + 1] - oy, z = pb[o + 2] - oz, r = pb[o + 3], a = fx * x + fy * y + fz * z;
            if (a < -r || a > d + r) continue;
            const ax = rx * x + ry * y + rz * z; if ((ax < 0 ? -ax : ax) - a * tx > r * sx) continue;
            const ay = ux * x + uy * y + uz * z; if ((ay < 0 ? -ay : ay) - a * ty > r * sy) continue;
            const f = pf[j], count = pc[j]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
          }
        }
      } else if (mode === 2) {
        const { a, b, r: cr, dr, x0, x1, x2, y0, y1, y2, z0, z1, z2 } = inside;
        for (let ci = 0; ci < nc; ci++) {
          const co = ci << 2, cx = cb[co], cy = cb[co + 1], cz = cb[co + 2], cpr = cb[co + 3];
          const cda = cx * x0 + cy * x1 + cz * x2 - a; if ((cda < 0 ? -cda : cda) >= cr + cpr) continue;
          const cdb = cx * y0 + cy * y1 + cz * y2 - b; if ((cdb < 0 ? -cdb : cdb) >= cr + cpr) continue;
          if (cx * z0 + cy * z1 + cz * z2 <= dr - cpr) continue;
          for (let j = ci << 4, e = j + 16 < m ? j + 16 : m; j < e; j++) {
            const o = j << 2, px = pb[o], py = pb[o + 1], pz = pb[o + 2], pr = pb[o + 3];
            const da = px * x0 + py * x1 + pz * x2 - a; if ((da < 0 ? -da : da) >= cr + pr) continue;
            const db = px * y0 + py * y1 + pz * y2 - b; if ((db < 0 ? -db : db) >= cr + pr) continue;
            if (px * z0 + py * z1 + pz * z2 <= dr - pr) continue;
            const f = pf[j], count = pc[j]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
          }
        }
      } else {
        const { f: face, ax, ay, az } = inside;
        for (let ci = 0; ci < nc; ci++) {
          const co = ci << 2, cdx = cb[co] - ax, cdy = cb[co + 1] - ay, cdz = cb[co + 2] - az, cr = cb[co + 3];
          let cfa, cra, cua;
          if (face === 0) { cfa = cdx; cra = cdz; cua = cdy; } else if (face === 1) { cfa = -cdx; cra = cdz; cua = cdy; }
          else if (face === 2) { cfa = cdy; cra = cdx; cua = cdz; } else if (face === 3) { cfa = -cdy; cra = cdx; cua = cdz; }
          else if (face === 4) { cfa = cdz; cra = cdx; cua = cdy; } else { cfa = -cdz; cra = cdx; cua = cdy; }
          if (cfa < -cr || cfa > 500 + cr) continue;
          const clim = cfa * 1.02 + cr * MIRROR_S;
          if (cra > clim || -cra > clim || cua > clim || -cua > clim) continue;
          for (let j = ci << 4, e = j + 16 < m ? j + 16 : m; j < e; j++) {
            const o = j << 2, dx = pb[o] - ax, dy = pb[o + 1] - ay, dz = pb[o + 2] - az, r = pb[o + 3];
            let fa, ra, ua;
            if (face === 0) { fa = dx; ra = dz; ua = dy; } else if (face === 1) { fa = -dx; ra = dz; ua = dy; }
            else if (face === 2) { fa = dy; ra = dx; ua = dz; } else if (face === 3) { fa = -dy; ra = dx; ua = dz; }
            else if (face === 4) { fa = dz; ra = dx; ua = dy; } else { fa = -dz; ra = dx; ua = dy; }
            if (fa < -r || fa > 500 + r) continue;
            const lim = fa * 1.02 + r * MIRROR_S;
            if (ra > lim || -ra > lim || ua > lim || -ua > lim) continue;
            if (r * r <= 0.0004 * (dx * dx + dy * dy + dz * dz)) continue;
            const f = pf[j], count = pc[j]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
          }
        }
      }
    } else if (mode === 1) {
      const { ox, oy, oz, rx, ry, rz, ux, uy, uz, fx, fy, fz, tx, ty, sx, sy, d } = inside;
      for (let i = 0; i < L; i++) {
        const k = list[i], count = len[k]; if (!count) continue;
        const q = k << 2, x = ball[q] - ox, y = ball[q + 1] - oy, z = ball[q + 2] - oz, r = ball[q + 3], a = fx * x + fy * y + fz * z;
        if (a < -r || a > d + r) continue;
        const ax = rx * x + ry * y + rz * z; if ((ax < 0 ? -ax : ax) - a * tx > r * sx) continue;
        const ay = ux * x + uy * y + uz * z; if ((ay < 0 ? -ay : ay) - a * ty > r * sy) continue;
        const f = firsts[k]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
      }
    } else if (mode === 2) {
      const { a, b, r: cr, dr, x0, x1, x2, y0, y1, y2, z0, z1, z2 } = inside;
      for (let i = 0; i < L; i++) {
        const k = list[i], count = len[k]; if (!count) continue;
        const q = k << 2, px = ball[q], py = ball[q + 1], pz = ball[q + 2], pr = ball[q + 3];
        const da = px * x0 + py * x1 + pz * x2 - a; if ((da < 0 ? -da : da) >= cr + pr) continue;
        const db = px * y0 + py * y1 + pz * y2 - b; if ((db < 0 ? -db : db) >= cr + pr) continue;
        if (px * z0 + py * z1 + pz * z2 <= dr - pr) continue;
        const f = firsts[k]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
      }
    } else if (mode === 3) {
      const { f: face, ax, ay, az } = inside;
      for (let i = 0; i < L; i++) {
        const k = list[i], count = len[k]; if (!count) continue;
        const q = k << 2, dx = ball[q] - ax, dy = ball[q + 1] - ay, dz = ball[q + 2] - az, r = ball[q + 3];
        let fa, ra, ua;
        if (face === 0) { fa = dx; ra = dz; ua = dy; } else if (face === 1) { fa = -dx; ra = dz; ua = dy; }
        else if (face === 2) { fa = dy; ra = dx; ua = dz; } else if (face === 3) { fa = -dy; ra = dx; ua = dz; }
        else if (face === 4) { fa = dz; ra = dx; ua = dy; } else { fa = -dz; ra = dx; ua = dy; }
        if (fa < -r || fa > 500 + r) continue;
        const rs = r * MIRROR_S, lim = fa * 1.02 + rs;
        if (ra > lim || -ra > lim || ua > lim || -ua > lim) continue;
        if (r * r <= 0.0004 * (dx * dx + dy * dy + dz * dz)) continue;
        const f = firsts[k]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
      }
    } else if (mode === 0) {
      for (let i = 0; i < L; i++) {
        const k = list[i], count = len[k]; if (!count) continue;
        const f = firsts[k]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
      }
    } else {
      for (let i = 0; i < L; i++) {
        const k = list[i], q = k << 2; if (!inside(ball[q], ball[q + 1], ball[q + 2], ball[q + 3])) continue;
        const count = len[k]; if (!count) continue;
        const f = firsts[k]; if (f === end) counts[n - 1] += count; else { starts[n] = f * 4; counts[n++] = count; } end = f + count;
      }
    }
    if (!n) return; this.stats.draws++; if (this.multi) this.multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 0, gl.UNSIGNED_INT, starts, 0, n); else for (let k = 0; k < n; k++) gl.drawElements(gl.TRIANGLES, counts[k], gl.UNSIGNED_INT, starts[k]);
  }
  // ---- one picture
  size() { const { gl, canvas } = this, w = Math.max(64, Math.round(canvas.width * this.scale)), h = Math.max(48, Math.round(canvas.height * this.scale)); if (this.w === w && this.h === h) return; this.w = w; this.h = h; for (const r of [this.colour, this.depth]) if (r) gl.deleteRenderbuffer(r); if (this.picture) gl.deleteTexture(this.picture); this.colour = gl.createRenderbuffer(); this.depth = gl.createRenderbuffer(); this.many ??= gl.createFramebuffer(); this.one ??= gl.createFramebuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.colour); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGB10_A2, w, h); gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT32F, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, this.many); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.colour); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    this.picture = this.make(gl.TEXTURE_2D, gl.RGB10_A2, w, h); this.bind('uPicture', gl.TEXTURE_2D, this.picture); gl.bindFramebuffer(gl.FRAMEBUFFER, this.one); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.picture, 0);
    if (this.printed) return;
    // half size: what is near and far, shade in corners. Smaller and smaller: glow
    const T = gl.TEXTURE_2D, a = w + 1 >> 1, b = h + 1 >> 1; if (this.shone) { gl.deleteTexture(this.shone); this.shone = null; } for (const t of this.parts ?? []) gl.deleteTexture(t); this.near = this.make(T, gl.DEPTH_COMPONENT32F, a, b, { filter: gl.NEAREST }); this.raw = this.make(T, gl.RG16F, a, b, { filter: gl.NEAREST }); this.occlusion = this.make(T, gl.RG16F, a, b, { filter: gl.NEAREST }); this.nearTo ??= gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.nearTo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, T, this.near, 0); this.glow = [4, 16, 64].map(k => { const x = Math.max(4, Math.ceil(w / k)), y = Math.max(4, Math.ceil(h / k)); return { t: this.make(T, gl.R11F_G11F_B10F, x, y), w: x, h: y }; }); this.parts = [this.near, this.raw, this.occlusion, ...this.glow.map(g => g.t)]; this.bind('uNear', T, this.near); this.bind('uOcclusion', T, this.occlusion); this.bind('uRaw', T, this.raw); }
  camera(s) {
    const cam = this._cams[this._camIdx ^= 1], M = cam.M, o = N.SCENE;
    const m0 = M[0] = s[o], m1 = M[1] = s[o + 1], m2 = M[2] = s[o + 2];
    const m3 = M[3] = s[o + 8], m4 = M[4] = s[o + 9], m5 = M[5] = s[o + 10];
    const m6 = M[6] = -s[o + 4], m7 = M[7] = -s[o + 5], m8 = M[8] = -s[o + 6];
    const t0 = s[o + 12], t1 = s[o + 13], t2 = s[o + 14];
    const e = cam.eye; e[0] = -(m0 * t0 + m1 * t1 + m2 * t2); e[1] = -(m3 * t0 + m4 * t1 + m5 * t2); e[2] = -(m6 * t0 + m7 * t1 + m8 * t2);
    const w = s[o + 27]; cam.px = s[o + 16] / w; cam.py = s[o + 21] / w; cam.w = w; cam.inside = false;
    const r = cam.right, u = cam.up, a = cam.ahead;
    r[0] = m0; r[1] = m3; r[2] = m6; u[0] = m1; u[1] = m4; u[2] = m7; a[0] = m2; a[1] = m5; a[2] = m8;
    return cam;
  }
  // Size at which the scene is drawn. Once a second: `period` is the time between two pictures, `stat.gap` the longest that there was. What the graphics card needs should stay clearly below; the picture is enlarged to full size afterwards. A size that turned out too much is tried again later, after twice the time at each failure, so that the picture does not go soft and sharp all the time
  pace(period, stat) { const t = this.times?.splice(0).sort((a, b) => a - b) ?? []; if (!this.timing) { this.timing = !!this.timer; this.times = []; return; } if (t.length < 4 || !this.track) return; const took = this.took = t[t.length >> 1], S = STEPS, k = S.reduce((b, s, i) => Math.abs(s - this.scale) < Math.abs(S[b] - this.scale) ? i : b, 0); this.calm = (this.calm ?? 0) + 1; if (this.tooMuch && this.calm >= (this.patience ??= 15)) this.tooMuch = null;
    if (took > period * 0.90 && k > 0) { this.heavy = (this.heavy ?? 0) + 1; if (this.heavy >= 2 || took > period * 0.97) { let j = k - 1; if (took > period * 1.15) { const lo = Math.max(0, k - 4); while (j > lo && took * (0.35 + 0.65 * (S[j] / S[k]) ** 2) > period * 0.90) j--; } this.scale = S[j]; if (this.raised && this.calm < 6) { this.tooMuch = S[k]; this.patience = Math.min(2 * (this.patience ?? 15), 240); } this.raised = false; this.calm = 0; this.heavy = 0; } }
    else { this.heavy = 0; if (k < S.length - 1) { const est = took * (0.35 + 0.65 * (S[k + 1] / S[k]) ** 2); if (est < period * 0.78 && this.calm >= 4 && (S[k + 1] !== this.tooMuch || est < period * 0.65 && this.calm >= (this.patience ?? 15) / 2)) { this.scale = S[k + 1]; this.tooMuch = null; this.raised = true; this.calm = 0; } } } }
  begin() { const { gl, timer, times } = this; if (!this.timing) return; const Q = this.queries ??= []; while (Q.length && gl.getQueryParameter(Q[0], gl.QUERY_RESULT_AVAILABLE)) { const q = Q.shift(); if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) times.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); } if (Q.length > 4 || this.count % 5) return; Q.push(gl.createQuery()); gl.beginQuery(timer.TIME_ELAPSED_EXT, Q.at(-1)); this.open = true; }
  end() { if (this.open) this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.open = false; }
  // a test for balls: whether they reach into a pyramid with its tip at o; and the one that the camera sees
  view({ M, px, py, eye }) { const v = this._view, z = this.sparks?.zoom ?? 1, tx = 1 / (px / this.aspect * z), ty = 1 / (py * z); v.ox = eye[0]; v.oy = eye[1]; v.oz = eye[2]; v.rx = M[0]; v.ry = M[3]; v.rz = M[6]; v.ux = M[1]; v.uy = M[4]; v.uz = M[7]; v.fx = M[2]; v.fy = M[5]; v.fz = M[8]; v.tx = tx; v.ty = ty; v.sx = Math.hypot(1, tx); v.sy = Math.hypot(1, ty); return v; }
  // the weather (weather.js), by the clock of the race, or for single pictures as it is o.at seconds after the start; this.wx: what it is like in this picture
  forecast(o, defer = false) { this.weather = new Weather(o?.kind, o?.seed); this.held = o?.at; this.wx = this.power = null;
    surface(this, true);
    this.rain = !this.printed && !this.weather.dry ? (this.showers ??= new Air(this, true)) : null;
    this.showers?.start(!!this.rain);
    if (this.weather.dry) { this.water?.idle(); this.showers?.idle(); }
    if (!defer) { this.finishPrograms(); if (this.track?.panes && !this.printed) { grid(this.gl, this.p.solid, this.track.E.length); this.gl.useProgram(this.p.solid.p); this.gl.uniform4fv(this.p.solid.u.uPane, this.track.panes); } } }
  clockwork(t) { if (!this.weather) this.forecast(this.options?.weather); if (t < 0) { this.power ??= t; t = this.power - t; } t = this.held ?? t; this.wx = this.weather.at(t, this.wx ?? {}); this.wx.clock = t; }
  // A second race can reuse this world. Its clouds contain yesterday's light.
  hour(t) { if (Math.abs(t - this.hourAt) > 60) { if (Math.abs(t - this.hourAt) > 300) this.clouds.next = -1; this.lightReady = false; this.skyAt = null; this.beaming?.clear(); this.lastCam = null; for (const c of this.cascades) c.at = null; } this.hourAt = t; }
  localSky(pieces, seconds) {
    if (this.site !== pieces || this.seconds !== seconds) { this.site = pieces; this.seconds = seconds; this.local = sunOf(pieces, seconds); }
    return this.local;
  }
  _litAt(high, out) {
    const { _lByMoon: byMoon, _lSunY: sunY, _lLY: lY, _lShare: share } = this;
    const part = high > 1 && !byMoon ? smooth(-0.06, -0.005, sunY) : share;
    const t = through(Math.max(byMoon ? 0.05 : -0.02, lY), this.dust, high, this._throughT);
    let t0 = t[0], t1 = t[1], t2 = t[2];
    if (byMoon) { const m = (t0 + t1 + t2) / 3 * (high > 1 ? 0.4 : 1); t0 = m * 0.62; t1 = m * 0.86; t2 = m * 1.3; }
    else if (high > 1) { const m = (t0 + t1 + t2) / 3, k = 0.35 * smooth(0.01, -0.045, sunY); t0 += (m * 1.3 - t0) * k; t1 += (m * 0.85 - t1) * k; t2 += (m * 0.7 - t2) * k; }
    out[0] = POWER[0] * t0 * part; out[1] = POWER[1] * t1 * part; out[2] = POWER[2] * t2 * part;
    return out;
  }
  // the sun, or at night the moon: direction, light, and how much of the night it is
  lightOf(s) {
    const pieces = this.track.E.length, seconds = s[N.SECONDS], sky = this.localSky(pieces, seconds), mans = pieces === 6160 && seconds !== 0;
    let sun = sky.sun, moon = sky.moon;
    if (mans) {
      let x = s[N.SUN] / 1e5, y = s[N.SUN + 2] / 1e5, z = -s[N.SUN + 1] / 1e5, l = Math.hypot(x, y, z) || 1;
      sun = this._sun; sun[0] = x / l; sun[1] = y / l; sun[2] = z / l;
      x = s[N.MOON] / 1e5; y = s[N.MOON + 2] / 1e5; z = -s[N.MOON + 1] / 1e5; l = Math.hypot(x, y, z) || 1;
      moon = this._moon; moon[0] = x / l; moon[1] = y / l; moon[2] = z / l;
    }
    const wet = this.wx.rain > 0.1 || this.wx.wet > 0.48;
    // The shorter Suzuka and Catalunya races already ran with lamps on.
    const early = pieces === 936 || pieces === 1000 || pieces === 2141;
    this.lights = wet || (mans && s[N.LIGHTS]) ? 1 : early ? smooth(0.4, 0.29, sun[1]) : smooth(0.12, 0.01, sun[1]);
    this.mist = sky.morning ? smooth(-0.16, 0, sun[1]) * smooth(Math.min(0.32, sky.usualHeight), 0.04, sun[1]) : 0;
    const night = smooth(0.02, -0.12, sun[1]), byMoon = sun[1] < -0.06, L = byMoon ? moon : sun;
    const share = byMoon ? 0.012 * smooth(-0.05, 0.1, moon[1]) * smooth(-0.06, -0.14, sun[1]) : smooth(-0.025, 0.02, sun[1]);
    this._lByMoon = byMoon; this._lSunY = sun[1]; this._lLY = L[1]; this._lShare = share;
    const light = this._litAt(0.1, this._light);
    if ((this.night > 0.95) !== (night > 0.95)) this.cascades[1].at = null;
    this.night = night;
    const res = this._lightOut; res.L = L; res.light = light; res.night = night; res.byMoon = byMoon; res.sun = sun;
    return res;
  }
  // the solid parts of the track by what they are, each with a shader that can only do that (dry road, grass, the rest; and everything with rooms behind its windows)
  split(T) { const Q = T.sets, room = k => (T.D[((k >> 8) * 1024 + (k & 255) * 4) * 4 + 3] & 64) !== 0, only = f => Q.solid.map(l => Int32Array.from(l.filter(f))), c = T.classOf; grid(this.gl, this.p.solidRoad, T.E.length); Q.solidRoad = only(k => c[k] === 1 && !room(k)); Q.solidGrass = only(k => c[k] === 2 && !room(k)); Q.solidRest = only(k => c[k] !== 1 && c[k] !== 2 && !room(k)); Q.solidRoom = only(room); }
  _drawSet(p, set, seen) { if (!set[0].length && !set[1].length) return; const { gl, track: T } = this; gl.useProgram(p.p); gl.bindVertexArray(T.vao); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); this.elements(set[0], seen); gl.disable(gl.CULL_FACE); this.elements(set[1], seen); }
  // bananas effects (sparks.js): loaded lazily only when a picture carries SimFun words
  funFx(pic, cam, cars) { const W = pic.wheels; if (!W || W.length <= 4) { this.sparks?.idle(); return; } const U = W._u32 ??= new Uint32Array(W.buffer, W.byteOffset, W.length), sn = U[2], at = U[3] + sn * 28; if (!sn || at >= W.length || !U[at]) { this.sparks?.idle(); return; } if (this.sparks) this.sparks.step(pic, cam, cars, this.time); else if (!this._sparksLoad) this._sparksLoad = import('./sparks.js').then(({ Sparks }) => { this.sparks = new Sparks(this); }); }
  draw(pic, over) {
    const s = pic.scene, U = pic.sceneU; if (!over && !this.track && !this.failed) { this.readRegs(pic.regs); return; } if (over || !this.track || !U?.[N.GROUPS] || !pic.nv) return super.draw(pic, over);
    // `turn`: at 120 pictures a second clouds (1), light of the sky (3) and reflections (0 and 2) take turns
    const { gl, control } = this; this.readRegs(pic.regs); this.size(); this.tint(s); const cam = this.camera(s), { eye } = cam, cars = this.cars(s, U, cam); this._hasJelly = applyJelly(pic, cars, cam, this.wheels); const T = this.track; this.time = pic.time ?? (this.time ?? 0) + 1 / 120; this.clockwork(s[N.CLOCK]); this.hour(s[N.SECONDS]); this.count = (this.count ?? -1) + 1; const turn = this.time - (this.before ?? 0) < 0.012 && this.mirrored && this.clouds.next >= 0 ? this.count & 3 : -1; this.before = this.time; this.dome = this.clouds.step(this.time); this.marks.step(pic.wheels, this.time); this.textures.arrive(); this.begin();
    // the light: the sun, or at night the moon
    const { L, light, night, byMoon, lit, sun } = this.lightOf(s); this.rain?.light(light); if (night > 0) this.surround.needLamps();
    const air = this._air; air.y = sun[1] < -0.06 ? Math.max(sun[1], -0.3) : sun[1]; air.night = night;
    const cascades = this.fit(cam, L), eye0 = this.lastEye; this.funFx(pic, cam, cars); this.constants(pic, cam, cars, L, light, night, byMoon, cascades);
    // the first picture of a race: the clouds need the light of the sky, so the sky is made once without them
    if (this.clouds.prebaked && !this.clouds.usePrebaked(this.clouds.seed, L, this.rain?.cover ?? 0)) this.clouds.next = -1;
    if (this.skyAt === null || this.clouds.next < 0) { if (this.clouds.next < 0) this.clouds.clear(); this.skyAt = null; this.sky(air); this.skyAt = null; this.lastEye = eye0; this.constants(pic, cam, cars, L, light, night, byMoon, cascades); }
    // The original rear lamp sprites are two-sided and shine straight
    // through the bonnet when the driver looks back.
    let lookBack = false; if (!this.printed) for (let i = 0, cl = cars.length; i < cl; i++) { const c = cars[i]; if (c.own && dot(c.ahead, cam.ahead) < -0.5) { lookBack = true; break; } }
    this.sort(pic, lookBack); this.wheels?.find(pic, this.lists3, cars, cam, this.time); this.shape.find(pic, this.lists3, cars); this.upload(pic, cars, cam); gl.depthMask(true); gl.colorMask(true, true, true, true);
    this.mark?.('clouds'); if (turn < 0 || turn === 1) this.clouds.update(lit(2.2), L); this.mark?.('sky'); if (turn < 0 || turn === 3) this.sky(air);
    const seen = this.view(cam); const g = this.game; g[0] = 1 / cam.px; g[1] = 1 / cam.py; g[2] = 1 / cam.w; g[3] = 0;
    this.mark?.('shadow'); this.shadowsOfSun(pic, cam, cascades, turn); if (control) control.clipControlEXT(control.LOWER_LEFT_EXT, control.ZERO_TO_ONE_EXT); this.bind('uShadowMap', gl.TEXTURE_2D_ARRAY, this.shadowMap);
    this.eye = eye; this.mark?.('ground'); this.grass.map(eye, cam.ahead); this.mark?.('near'); this.depthOnly(seen); this.mark?.('mirror'); if (turn < 0 || !(turn & 1)) this.mirrors(cars, eye, range); this.mark?.('scene');
    // the scene: sky, solid things, blades of grass, leaves, then what one can see through, from back to front
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.many); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); this.plain(); this.pass(this.p.back, this.w, this.h); if (this.rain && this.wx.flash) this.rain.bolt(); gl.enable(gl.DEPTH_TEST); gl.depthFunc(this.nearer); gl.clearDepth(this.farthest); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    const lists = this.lists3; gl.useProgram(this.p.car.p); gl.uniform4fv(this.p.car.u.uGame, g); gl.useProgram(this.p.carHoles.p); gl.uniform4fv(this.p.carHoles.u.uGame, g); this.stream(lists.solid); this.wheels?.draw();
    if (this.rain) this.bind('uRaw', gl.TEXTURE_2D, this.water.tile);
    if (this.weather.dry && this.p.solidRoad) { const P = this.p, Q = T.sets; if (!Q.solidRoad) this.split(T); this._drawSet(P.solidRoad, Q.solidRoad, seen); this._drawSet(P.solidGrass, Q.solidGrass, seen); this._drawSet(P.solidRest, Q.solidRest, seen); this._drawSet(P.solid, Q.solidRoom, seen); } else this._drawSet(this.p.solid, T.sets.solid, seen); this.things?.draw(this.things.p); this.props.draw(this.props.p); this.marks.draw(seen); if (!this.noGrass) { this.grass.draw(eye, cam.ahead, seen); this.mark?.('plants'); this.plants.draw(eye, seen); }
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); this.mark?.('trees'); this.wood?.draw(this.wood.p, eye, seen); this.mark?.('holes'); if (this.p.holesFast && T.sets.holesFast) { this._drawSet(this.p.holesFast, T.sets.holesFast, seen); this._drawSet(this.p.holes, T.sets.holesRoom, seen); } else this._drawSet(this.p.holes, T.sets.holes, seen); this.crowd?.draw(eye, seen); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); this.mark?.('aloft'); this.aloft.step(cam, cars, this.time, this.player(s, U, eye), seen); this.aloft.draw();
    gl.depthMask(false); gl.enable(gl.BLEND); this.stream(lists.hills); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); this.stream(lists.stickers); gl.useProgram(this.p.glass.p); gl.bindVertexArray(T.vao); this.elements(this.behind(T.sets.glass, eye, seen), seen); this.stream(lists.glass); this.sparks?.draw(); this.plain(); gl.depthMask(true);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.many); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.one); gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); if (control) control.clipControlEXT(control.LOWER_LEFT_EXT, control.NEGATIVE_ONE_TO_ONE_EXT);
    // glow, tone curve, displays
    this.mark?.('glow'); this.shine(L, byMoon, night, cam);
    if (!this.weather.dry) this.water.draw(this, seen, cars, cam);
    if (this.rain) { this.mark?.('rain'); this.rain.draw(pic, cam, this.player(s, U, null)); this.water.show(); } this.mark?.('final'); this.bind('uPicture', gl.TEXTURE_2D, this.picture); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(this.p.final.p); gl.uniform1f(this.p.final.u.uGlow, GLOW + GLOW * night); gl.uniform1f(this.p.final.u.uGain, 0.03 + 0.07 * smooth(1, 0.85, this.scale)); if (this.p.final.u.uFuse) gl.uniform1f(this.p.final.u.uFuse, this._fuse ?? 0); this.pass(this.p.final, this.canvas.width, this.canvas.height); this.rain?.drops(); this.hud(pic); this.end(); }
  get nearer() { return this.control ? this.gl.GEQUAL : this.gl.LEQUAL; } get farthest() { return this.control ? 0 : 1; }
  // the numbers that all programs need, see FRAME in glsl.js
  constants(pic, cam, cars, L, light, night, byMoon, cascades) {
    const { gl, frame: F } = this, { M, eye } = cam, U = pic.sceneU, sky = this.average ?? DEF_SKY;
    this.aspect = cam.px / cam.py * this.canvas.width / this.canvas.height;
    F.fill(0);
    F[0] = M[0]; F[1] = M[1]; F[2] = M[2]; F[4] = M[3]; F[5] = M[4]; F[6] = M[5]; F[8] = M[6]; F[9] = M[7]; F[10] = M[8]; F[15] = 1;
    let q = 16;
    const z = this.sparks?.zoom ?? 1;
    F[q] = cam.px / this.aspect * z; F[q + 1] = cam.py * z; F[q + 2] = 0.05; F[q + 3] = this.control ? 1 : 0; q += 4;
    F[q] = eye[0]; F[q + 1] = eye[1]; F[q + 2] = eye[2]; F[q + 3] = this.time; q += 4;
    F[q] = L[0]; F[q + 1] = L[1]; F[q + 2] = L[2]; F[q + 3] = byMoon ? 1 : 0; q += 4;
    F[q] = light[0]; F[q + 1] = light[1]; F[q + 2] = light[2]; F[q + 3] = 0.75; q += 4;
    F[q] = sky[0]; F[q + 1] = sky[1]; F[q + 2] = sky[2]; F[q + 3] = 1; q += 4;
    const sunUp = Math.max(0, L[1]) / Math.PI;
    F[q] = (light[0] * sunUp + sky[0]) * 0.13; F[q + 1] = (light[1] * sunUp + sky[1]) * 0.13; F[q + 2] = (light[2] * sunUp + sky[2]) * 0.08; F[q + 3] = eye[1] - 2; q += 4;
    const dawn = this.mist * (1 - this.wx.rain), hazeD = 0.00035 * this.dust / 2 + 0.00075 * dawn + (this.rain ? this.wx.mist * 0.00185 : 0), sunXZ = Math.hypot(L[0] + 1e-5, L[2] + 1e-5);
    F[q] = hazeD; F[q + 1] = 1 / 400 + dawn / 24; F[q + 2] = hazeD * Math.exp(-Math.max(2 / 400, -1)); F[q + 3] = night; q += 4;
    F[q] = this.w; F[q + 1] = this.h; F[q + 2] = 1 / this.w; F[q + 3] = 1 / this.h; q += 4;
    F[q] = this.exposure(light, L, night); F[q + 1] = (L[0] + 1e-5) / sunXZ; F[q + 2] = (L[2] + 1e-5) / sunXZ; F[q + 3] = this.scale < 1 ? this.scale : 1; q += 4;
    for (let i = 0; i < cascades.length; i++) { F.set(cascades[i].m, q); q += 16; }
    for (let i = 0; i < cascades.length; i++) { const c = cascades[i]; F[q] = 2 * c.r / MAP; F[q + 1] = c.r; F[q + 2] = 1 / c.deep; F[q + 3] = 1; q += 4; }
    const ar = this.surround.area; F[q] = ar[0]; F[q + 1] = ar[1]; F[q + 2] = ar[2]; F[q + 3] = ar[3]; q += 4;
    // lights of the cars, and how far the camera has moved while the shutter was open
    const lamp = q, lights = this.lights ? this.headlights(cars, cam) : EMPTY_ARR, lm = this.lights;
    for (let i = 0, ll = lights.length; i < ll; i++) {
      const l = lights[i], a = l.at, to = l.to, co = l.colour;
      F[q] = a[0]; F[q + 1] = a[1]; F[q + 2] = a[2]; F[q + 3] = l.range; q += 4;
      F[q] = to[0]; F[q + 1] = to[1]; F[q + 2] = to[2]; F[q + 3] = +l.beam; q += 4;
      F[q] = co[0] * lm; F[q + 1] = co[1] * lm; F[q + 2] = co[2] * lm; F[q + 3] = 0; q += 4;
    }
    q = lamp + 96;
    const step = this.glide(eye, this.player(pic.scene, U, null));
    F[q] = lights.length; F[q + 1] = step[0]; F[q + 2] = step[1]; F[q + 3] = step[2]; q += 4;
    F.set(this.dome, q);
    const w = this.wx;
    F[q + 8] = w.rain; F[q + 9] = w.film; F[q + 10] = w.pools; F[q + 11] = w.line; F[q + 12] = w.cloud; F[q + 13] = w.dark; F[q + 14] = w.mist; F[q + 15] = w.flash; F[q + 16] = w.wind[0]; F[q + 17] = w.wind[1]; F[q + 18] = w.clock; F[q + 19] = w.wet;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, F);
    if (this.lightReady) { gl.bindBuffer(gl.COPY_READ_BUFFER, this.lightBuf); gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.UNIFORM_BUFFER, 0, 128, 12); gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.UNIFORM_BUFFER, 12, 192, 4); gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.UNIFORM_BUFFER, 16, 144, 12); gl.bindBuffer(gl.COPY_READ_BUFFER, null); }
  }
  // Half of the camera's way since the last picture. Another view is not a way: a camera that flies cannot be far from where it would be by now (leapt), so the picture then keeps the way it had, if both views go with the player's car, or none
  glide(eye, car) {
    const old = this.lastEye, dt = old ? this.time - old.time : 0;
    const gx = old ? eye[0] - old.at[0] : 0, gy = old ? eye[1] - old.at[1] : 0, gz = old ? eye[2] - old.at[2] : 0;
    const near = !!car && Math.hypot(eye[0] - car[0], eye[1] - car[1], eye[2] - car[2]) < 15;
    const v = old?.v;
    const leapt = this.leapt = !old || dt > 0.25 || Math.hypot(gx - (v ? v[0] : 0) * dt, gy - (v ? v[1] : 0) * dt, gz - (v ? v[2] : 0) * dt) > (v ? 1.5 : 160 * dt + 0.1);
    const stays = leapt && near && old?.near && !old.leapt;
    const now = this.lastEye = old === this._eyePool[0] ? this._eyePool[1] : this._eyePool[0];
    now.at[0] = eye[0]; now.at[1] = eye[1]; now.at[2] = eye[2]; now.time = this.time; now.near = near; now.leapt = leapt;
    if (leapt) {
      if (stays && v) { now._v[0] = v[0]; now._v[1] = v[1]; now._v[2] = v[2]; now.v = now._v; } else now.v = null;
      if (stays) { now.step[0] = old.step[0]; now.step[1] = old.step[1]; now.step[2] = old.step[2]; } else { now.step[0] = now.step[1] = now.step[2] = 0; }
    } else {
      if (dt > 0) { now._v[0] = gx / dt; now._v[1] = gy / dt; now._v[2] = gz / dt; now.v = now._v; }
      else if (v) { now._v[0] = v[0]; now._v[1] = v[1]; now._v[2] = v[2]; now.v = now._v; } else now.v = null;
      now.step[0] = gx * 0.5; now.step[1] = gy * 0.5; now.step[2] = gz * 0.5;
    }
    return now.step;
  }
  // distances at half size, and from them the shade in corners
  depthOnly(seen) { const { gl, track: T } = this, w = this.w + 1 >> 1, h = this.h + 1 >> 1; gl.bindFramebuffer(gl.FRAMEBUFFER, this.nearTo); this.plain(); gl.viewport(0, 0, w, h); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(this.nearer); gl.clearDepth(this.farthest); gl.clear(gl.DEPTH_BUFFER_BIT); this.cast(this.p.carNearSolid, this.p.carNear, 1); gl.bindVertexArray(T.vao); const prevD = seen.d; if (this.weather.dry) seen.d = 185; gl.useProgram(this.p.nearSolid.p); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); this.elements(T.sets.solid[0], seen); gl.disable(gl.CULL_FACE); this.elements(T.sets.solid[1], seen); gl.useProgram(this.p.near.p); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); this.elements(T.sets.holes[0], seen); gl.disable(gl.CULL_FACE); this.elements(T.sets.holes[1], seen); seen.d = prevD; this.things?.choose(this.eye, seen, 0); this.things?.draw(this.things.near, null, false, 1); this.props.choose(this.eye, seen); this.props.draw(this.props.near); this.wood?.draw(this.wood.near, this.eye, seen, this._nearWoodOpt);
    this.mark?.('corner'); this.plain(); this.target(this.raw); this.pass(this.p.corner, w, h); this.bind('uRaw', gl.TEXTURE_2D, this.raw); this.target(this.occlusion); this.pass(this.p.smooth, w, h); }
  // the surroundings of the car: the six sides of a cube, all in one picture
  mirrors(cars, eye) { const { gl, track: T } = this; let own = null; for (let i = 0, cl = cars.length; i < cl; i++) if (cars[i].own) { own = cars[i]; break; } const ax = own ? own.at[0] + eye[0] + own.up[0] * 0.6 : eye[0], ay = own ? own.at[1] + eye[1] + own.up[1] * 0.6 : eye[1], az = own ? own.at[2] + eye[2] + own.up[2] * 0.6 : eye[2], p = this.p.mirror, q = this.p.mirrorSky, mir = this._mir; mir.ax = ax; mir.ay = ay; mir.az = az; gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirrorTo); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); this.plain(); gl.depthMask(true); gl.clearDepth(this.farthest); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(q.p); const sh = this.clouds.shown; this.clouds.show(sh[0], sh[1], true); for (let f = 0; f < 6; f++) { gl.uniform1i(q.u.uFace, f); gl.viewport(f % 3 * SIDE, (f >= 3 ? SIDE : 0), SIDE, SIDE); gl.drawArrays(gl.TRIANGLES, 0, 3); } this.clouds.show(sh[0], sh[1]); gl.enable(gl.DEPTH_TEST); gl.depthFunc(this.nearer); gl.useProgram(p.p); gl.bindVertexArray(T.vao); gl.uniform3f(p.u.uFrom, ax, ay, az);
    const s0 = T.sets.solid, s1 = T.sets.panels;
    for (let f = 0; f < 6; f++) { mir.f = f; gl.viewport(f % 3 * SIDE, (f >= 3 ? SIDE : 0), SIDE, SIDE); gl.uniform1i(p.u.uFace, f); gl.uniform1i(p.u.uHoles, 0); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); this.elements(s0[0], mir, true); gl.disable(gl.CULL_FACE); this.elements(s0[1], mir, true); gl.uniform1i(p.u.uHoles, 1); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); this.elements(s1[0], mir, true); gl.disable(gl.CULL_FACE); this.elements(s1[1], mir, true); }
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); this.plain(); const sf = this.soft, old = sf[0], now = sf[1]; this.bind('uMirrorSoft', gl.TEXTURE_2D, old); this.target(now); this.pass(this.p.mirrorSoft, SOFT[0], SOFT[1]); this.bind('uMirrorSoft', gl.TEXTURE_2D, now); sf[0] = now; sf[1] = old; this.mirrored = true; }
  shine(L, byMoon, night, cam) { const { gl, glow: G } = this, p = this.p.small, q = this.p.large, T = gl.TEXTURE_2D; this.plain(); gl.useProgram(p.p); for (let k = 0, gln = G.length; k < gln; k++) { const g = G[k]; this.bind('uSource', T, k ? G[k - 1].t : this.picture); this.target(g.t); gl.uniform1i(p.u.uFirst, k ? 0 : 1); this.pass(p, g.w, g.h); } for (let k = 0, gln = G.length; k < gln; k++) this.bind(k === 0 ? 'uGlow0' : k === 1 ? 'uGlow1' : 'uGlow2', T, G[k].t);
    let shafts = byMoon ? 0 : 0.09 * smooth(0.75, 0.15, L[1]);
    if (shafts > 0 && cam) { const tx = this.aspect / cam.px, ty = 1 / cam.py, lz = dot(L, cam.ahead), s = Math.hypot(tx, ty), d = Math.hypot(1, s), ca = 1 / d, sa = s / d, mc = lz >= ca ? 1 : lz * ca + Math.sqrt(Math.max(0, 1 - lz * lz)) * sa; if (mc <= 0 || mc ** 6 * shafts <= 0.0029) shafts = 0; }
    this._fuse = shafts === 0 && this.weather.dry ? 0.26 * (1 - 0.75 * night) : 0;
    if (this._fuse) return;
    if (!this.shone) { this.shone = this.make(T, gl.RGBA16F, G[0].w, G[0].h); this.bind('uBloom', T, this.shone); }
    gl.useProgram(q.p); gl.uniform4f(q.u.uShafts, shafts, 1 - 0.75 * night, GLOW + GLOW * night, 0); this.target(this.shone); this.pass(q, G[0].w, G[0].h); }
  // the cars in the picture: place (seen from the camera, in the directions of the world) and axes. own: the player's
  cars(s, U, cam) {
    const M = cam.M, m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
    const cars = this._cars, pool = this._carPool; cars.length = 0;
    const nc = U[N.CARS];
    for (let k = 0, pn = 0; k < nc; k++) {
      const q = N.CAR + k * 16; if (U[q + 1]) continue;
      let c = pool[pn]; if (!c) pool[pn] = c = { id: 0, own: false, d: 0, at: [0, 0, 0], ahead: [0, 0, 0], up: [0, 0, 0], right: [0, 0, 0], steer: 0, braking: 0, speed: 0 };
      pn++;
      const vx = s[q + 13], vy = s[q + 14], vz = s[q + 15], d = Math.hypot(vx, vy, vz);
      c.id = U[q]; c.own = (U[q + 2] & 0x1fffff) === 0x1efe84 && d < 12; c.d = d; c.steer = c.braking = c.speed = 0;
      const at = c.at; at[0] = m0 * vx + m1 * vy + m2 * vz; at[1] = m3 * vx + m4 * vy + m5 * vz; at[2] = m6 * vx + m7 * vy + m8 * vz;
      let ax = s[q + 4], ay = s[q + 5], az = s[q + 6]; const ah = c.ahead; ah[0] = m0 * ax + m1 * ay + m2 * az; ah[1] = m3 * ax + m4 * ay + m5 * az; ah[2] = m6 * ax + m7 * ay + m8 * az;
      ax = s[q + 7]; ay = s[q + 8]; az = s[q + 9]; const up = c.up; up[0] = m0 * ax + m1 * ay + m2 * az; up[1] = m3 * ax + m4 * ay + m5 * az; up[2] = m6 * ax + m7 * ay + m8 * az;
      ax = s[q + 10]; ay = s[q + 11]; az = s[q + 12]; const rt = c.right; rt[0] = m0 * ax + m1 * ay + m2 * az; rt[1] = m3 * ax + m4 * ay + m5 * az; rt[2] = m6 * ax + m7 * ay + m8 * az;
      cars.push(c);
    }
    if (U[N.PLAYER + 3]) {
      const px = s[N.PLAYER] - cam.eye[0], py = s[N.PLAYER + 2] - cam.eye[1], pz = -s[N.PLAYER + 1] - cam.eye[2];
      cam.inside = Math.hypot(px, py, pz) < 3;
      let own = null, bestD = 4;
      for (let i = 0, cl = cars.length; i < cl; i++) {
        const c = cars[i]; c.own = false;
        const fd = Math.hypot(c.at[0] - px, c.at[1] - py, c.at[2] - pz);
        if (fd < bestD) { bestD = fd; own = c; }
      }
      if (own) own.own = true;
    } else cam.inside = true;
    return cars.sort(CMP_CAR);
  }
  player(s, U, eye) { if (!U[N.PLAYER + 3]) return eye; const p = this._player; p[0] = s[N.PLAYER]; p[1] = s[N.PLAYER + 2]; p[2] = -s[N.PLAYER + 1]; return p; }
  // headlights of the other cars, nearest first, with their strength. Only cars in the picture are known; light must not jump on and off when one comes into view or leaves it, so it fades, and a car that has gone out of view drives on for that time
  others(cars, cam) {
    const L = this.beaming ??= new Map(), { eye, ahead } = cam, old = this.lastCam, dt = old ? Math.min(0.1, Math.max(0, this.time - old.time)) : 0;
    const cut = !old || dot(old.ahead, ahead) < 0.9 || Math.hypot(eye[0] - old.eye[0], eye[1] - old.eye[1], eye[2] - old.eye[2]) > 10;
    const lc = this.lastCam = this._lastCamBuf;
    lc.eye[0] = eye[0]; lc.eye[1] = eye[1]; lc.eye[2] = eye[2]; lc.ahead[0] = ahead[0]; lc.ahead[1] = ahead[1]; lc.ahead[2] = ahead[2]; lc.time = this.time;
    if (cut) L.clear();
    for (let i = 0, cl = cars.length; i < cl; i++) {
      const c = cars[i]; if (c.own) continue;
      const ax = c.at[0] + eye[0], ay = c.at[1] + eye[1], az = c.at[2] + eye[2];
      let l = L.get(c.id);
      if (!l) L.set(c.id, l = { level: +cut, v: [0, 0, 0], at: [ax, ay, az], seen: true, c: { id: c.id, d: c.d, at: [c.at[0], c.at[1], c.at[2]], ahead: [c.ahead[0], c.ahead[1], c.ahead[2]], up: [c.up[0], c.up[1], c.up[2]], right: [c.right[0], c.right[1], c.right[2]] } });
      else {
        if (dt) { l.v[0] = (ax - l.at[0]) / dt; l.v[1] = (ay - l.at[1]) / dt; l.v[2] = (az - l.at[2]) / dt; }
        l.at[0] = ax; l.at[1] = ay; l.at[2] = az; l.seen = true;
        const sc = l.c; sc.id = c.id; sc.d = c.d;
        sc.at[0] = c.at[0]; sc.at[1] = c.at[1]; sc.at[2] = c.at[2];
        sc.ahead[0] = c.ahead[0]; sc.ahead[1] = c.ahead[1]; sc.ahead[2] = c.ahead[2];
        sc.up[0] = c.up[0]; sc.up[1] = c.up[1]; sc.up[2] = c.up[2];
        sc.right[0] = c.right[0]; sc.right[1] = c.right[1]; sc.right[2] = c.right[2];
      }
    }
    const out = this._others, op = this._othersPool; out.length = 0; let on = 0;
    for (const [id, l] of L) {
      l.level = Math.min(1, l.level + (l.seen ? dt : -dt) * 2);
      if (l.level <= 0 && !l.seen) { L.delete(id); continue; }
      if (!l.seen) {
        l.at[0] += l.v[0] * dt; l.at[1] += l.v[1] * dt; l.at[2] += l.v[2] * dt;
        const sc = l.c, rx = l.at[0] - eye[0], ry = l.at[1] - eye[1], rz = l.at[2] - eye[2];
        sc.at[0] = rx; sc.at[1] = ry; sc.at[2] = rz; sc.d = Math.hypot(rx, ry, rz);
      }
      l.seen = false;
      let pair = op[on]; if (!pair) op[on] = pair = [null, 0];
      pair[0] = l.c; pair[1] = l.level; out.push(pair); on++;
    }
    return out.sort(CMP_BEAM);
  }
  _addBeam(c, side, k, kind, out, bn) {
    const L = lampsOf(this.moulds.get(c.id)), inv = 0.001 / L.length;
    let m0 = 0, m1 = 0, m2 = 0; for (let i = 0; i < L.length; i++) { m0 += L[i][0]; m1 += L[i][1]; m2 += L[i][2]; }
    m0 *= inv; m1 *= inv; m2 *= inv;
    const x = Math.max(m0, (this.wheels?.frames?.get(c.id)?.shape[1] ?? 2.1) + 0.05), high = m1, down = high * 0.1;
    const py = high - (x - m0) * down, pz = side * m2, b = this._beamPool[bn];
    const jb = c.jelly, ca = jb ? jb.at : c.at, ah = jb ? jb.ahead : c.ahead, up = jb ? jb.up : c.up, rt = jb ? jb.right : c.right;
    const uah = jb ? jb.uAh : c.ahead, uup = jb ? jb.uUp : c.up;
    b.at[0] = ca[0] + ah[0] * x + up[0] * py + rt[0] * pz; b.at[1] = ca[1] + ah[1] * x + up[1] * py + rt[1] * pz; b.at[2] = ca[2] + ah[2] * x + up[2] * py + rt[2] * pz;
    const tx = uah[0] - uup[0] * down, ty = uah[1] - uup[1] * down, tz = uah[2] - uup[2] * down, tl = Math.hypot(tx, ty, tz) || 1;
    b.to[0] = tx / tl; b.to[1] = ty / tl; b.to[2] = tz / tl;
    b.range = 170; b.beam = kind; b.colour[0] = WHITE_LAMP[0] * k; b.colour[1] = WHITE_LAMP[1] * k; b.colour[2] = WHITE_LAMP[2] * k;
    out.push(b);
  }
  // from where the lamps of this car are (lamps.js), but no nearer than its nose, which they do not light; the middle of the beam meets the road 10 m on
  headlights(cars, cam) {
    const out = this._beams, pool = this._beamPool; out.length = 0; let bn = 0;
    let own = null; for (let i = 0, cl = cars.length; i < cl; i++) if (cars[i].own) { own = cars[i]; break; }
    if (!own && cam.inside) { own = this._ownTmp; own.id = this.ownId; own.at[0] = -0.98 * cam.up[0] - 0.72 * cam.ahead[0]; own.at[1] = -0.98 * cam.up[1] - 0.72 * cam.ahead[1]; own.at[2] = -0.98 * cam.up[2] - 0.72 * cam.ahead[2]; own.ahead = cam.ahead; own.up = cam.up; own.right = cam.right; }
    // The bulbs themselves burn on every car. Only the nearest beams
    // and the nearest red pool need a pass over every surface.
    const mans = this.track.E.length === 6160;
    if (own) { this.ownId = own.id; this._addBeam(own, -1, 0.6, 1, out, bn++); this._addBeam(own, 1, 0.6, 1, out, bn++); }
    const oth = this.others(cars, cam), maxHead = mans ? 6 : 4;
    for (let i = 0, ol = oth.length; i < ol; i++) { const c = oth[i][0]; if (c.d < 130 && out.length < maxHead) this._addBeam(c, 0, oth[i][1] * 0.7, 1.25, out, bn++); }
    if (this.printed) return out;
    const maxTail = mans ? 8 : 5;
    for (let i = 0, cl = cars.length; i < cl; i++) {
      const c = cars[i]; if (c.d < 60 && out.length < maxTail) {
        const b = pool[bn++], jb = c.jelly, ca = jb ? jb.at : c.at, ah = jb ? jb.ahead : c.ahead, up = jb ? jb.up : c.up;
        const uah = jb ? jb.uAh : c.ahead, uup = jb ? jb.uUp : c.up;
        b.at[0] = ca[0] - ah[0] * 1.9 + up[0] * 0.6; b.at[1] = ca[1] - ah[1] * 1.9 + up[1] * 0.6; b.at[2] = ca[2] - ah[2] * 1.9 + up[2] * 0.6;
        const tx = -uah[0] - uup[0] * 0.3, ty = -uah[1] - uup[1] * 0.3, tz = -uah[2] - uup[2] * 0.3, tl = Math.hypot(tx, ty, tz) || 1;
        b.to[0] = tx / tl; b.to[1] = ty / tl; b.to[2] = tz / tl;
        b.range = 9; b.beam = 2; b.colour[0] = TAIL_LAMP[0]; b.colour[1] = TAIL_LAMP[1]; b.colour[2] = TAIL_LAMP[2];
        out.push(b);
      }
    }
    return out;
  }
  exposure(light, L, night) { const s = this.average ?? DEF_SKY, k = Math.max(0.12, L[1]) / Math.PI, l = 0.2126 * (light[0] * k + s[0]) + 0.7152 * (light[1] * k + s[1]) + 0.0722 * (light[2] * k + s[2]); this.lit = l; return 1.55 / (l ** 0.86 * 3 ** 0.14 + 0.045); }
  // sky average, ground bounce and exposure computed on the GPU without reading back to JS
  sense() { const { gl } = this; if (!this.lightBuf) { this.lightBuf = gl.createBuffer(); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, this.lightBuf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 32, gl.DYNAMIC_COPY); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(this.none); gl.useProgram(this.p.sense.p); gl.enable(gl.RASTERIZER_DISCARD); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.lightBuf); gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, 1); gl.endTransformFeedback(); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.disable(gl.RASTERIZER_DISCARD); this.lightReady = true; }
  // light of the sky: a small map of it, a cube for reflections, and the light it throws on surfaces from all sides
  sky({ y, power, night }) { const { gl } = this, first = this.skyAt === null, moved = first || Math.abs(this.skyAt - y) > 2e-4; if (moved) { this.skyAt = y; this.skyDirty = true; this.plain(); const p = this.p.sky; gl.useProgram(p.p); gl.uniform1f(p.u.uDust, this.dust); gl.uniform1f(p.u.uSunY, y); if (this.rain) gl.uniform1f(p.u.uCover, this.rain.cover); gl.uniform1f(p.u.uHigh, 0.1); gl.uniform3f(p.u.uPower, power[0], power[1], power[2]); gl.uniform3f(p.u.uNight, 0.0016 * night, 0.0022 * night, 0.0036 * night); this.target(this.skyMap); this.pass(p, 192, 128); }
    if (this.clouds.fresh) { this.clouds.fresh = false; this.skyDirty = true; }
    const step = this.steps = ((this.steps ?? -1) + 1) % 12; this.plain();
    if (first || step < 6) { const sh = this.clouds.shown; this.clouds.show(sh[0], sh[1], true); gl.useProgram(this.p.env.p); const f0 = first ? 0 : step, f1 = first ? 6 : step + 1; for (let f = f0; f < f1; f++) { this.target(this.env, 0, f); gl.uniform1i(this.p.env.u.uFace, f); this.pass(this.p.env, 16, 16); } this.clouds.show(sh[0], sh[1]); }
    if (first || step > 5) { gl.useProgram(this.p.diffuse.p); const f0 = first ? 0 : step - 6, f1 = first ? 6 : step - 5; for (let f = f0; f < f1; f++) { this.target(this.diffuse, 0, f); gl.uniform1i(this.p.diffuse.u.uFace, f); this.pass(this.p.diffuse, 16, 16); } } if (!first && step !== 8) return;
    this.sense(); }
  // where the shadow maps lie: around a point ahead of the camera, moved in steps of whole texels so that edges do not crawl
  fit(cam, sun) {
    const beat = this.beat = ((this.beat ?? -1) + 1) % 8; // the light turns in small steps, so that shadows do not crawl; what stands still is drawn anew only now and then, the maps taking turns, and at once when the camera has moved too far from their middle
    if (!this.lightFrom || dot(this.lightFrom, sun) < Math.cos(0.0022)) { const lf = this.lightFrom = this._lightFromBuf; lf[0] = sun[0]; lf[1] = sun[1]; lf[2] = sun[2]; this._lightGen++; }
    const z = this.lightFrom, zGen = this._lightGen, z0 = z[0], z1 = z[1], z2 = z[2];
    const ax = Math.abs(z1) > 0.98 ? 1 : 0, ay = ax ? 0 : 1;
    let x0 = ay * z2, x1 = -ax * z2, x2 = ax * z1 - ay * z0; const xl = Math.hypot(x0, x1, x2) || 1; x0 /= xl; x1 /= xl; x2 /= xl;
    const y0 = z1 * x2 - z2 * x1, y1 = z2 * x0 - z0 * x2, y2 = z0 * x1 - z1 * x0;
    const e = cam.eye, ex = e[0], ey = e[1], ez = e[2], ah = cam.ahead, ah0 = ah[0], ah1 = ah[1], ah2 = ah[2];
    const out = this._casOut;
    for (let i = 0; i < this.cascades.length; i++) {
      const c = this.cascades[i], step = 2 * c.r / MAP * 8, r72 = c.r * 0.72, tx = ex + ah0 * r72, ty = ey + ah1 * r72, tz = ez + ah2 * r72, old = c.at;
      let now = old;
      const moved = old ? Math.hypot(tx - old.to[0], ty - old.to[1], tz - old.to[2]) : 1e9, turn = i ? i === 1 ? beat === 1 : beat === 3 + 2 * (i - 2) : !(beat & 3);
      if (!old || old.track !== this.track || moved > c.r * 0.24 || turn && (i < 2 || moved > c.r * 0.1 || old.zGen !== zGen)) {
        const deep = 2 * c.r + 600;
        now = c.at = c._buf;
        now.r = c.r; now.track = this.track; now.to[0] = tx; now.to[1] = ty; now.to[2] = tz;
        now.x[0] = x0; now.x[1] = x1; now.x[2] = x2; now.y[0] = y0; now.y[1] = y1; now.y[2] = y2; now.z[0] = z0; now.z[1] = z1; now.z[2] = z2; now.zGen = zGen;
        now.deep = deep; now.a = Math.round((tx * x0 + ty * x1 + tz * x2) / step) * step; now.b = Math.round((tx * y0 + ty * y1 + tz * y2) / step) * step; now.d = Math.round((tx * z0 + ty * z1 + tz * z2) / 10) * 10; now.fresh = true;
      }
      const { a, b, d, deep, x: X, y: Y, z: Z, m } = now, k = 0.5 / c.r, far = d + deep / 2, invD = 1 / deep;
      m[0] = X[0] * k; m[1] = Y[0] * k; m[2] = -Z[0] * invD; m[3] = 0;
      m[4] = X[1] * k; m[5] = Y[1] * k; m[6] = -Z[1] * invD; m[7] = 0;
      m[8] = X[2] * k; m[9] = Y[2] * k; m[10] = -Z[2] * invD; m[11] = 0;
      m[12] = (ex * X[0] + ey * X[1] + ez * X[2] - a) * k + 0.5;
      m[13] = (ex * Y[0] + ey * Y[1] + ez * Y[2] - b) * k + 0.5;
      m[14] = (far - (ex * Z[0] + ey * Z[1] + ez * Z[2])) * invD;
      m[15] = 1;
      out[i] = now;
    }
    return out;
  }
  shadowsOfSun(pic, cam, C, turn = -1) { this.ensureShadows(); const { gl, track: T } = this, ps = this.p.castSolid, p = this.p.cast, inside = this._sh; this.plain(); if (this.control) this.control.clipControlEXT(this.control.LOWER_LEFT_EXT, this.control.ZERO_TO_ONE_EXT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearDepth(1); gl.viewport(0, 0, MAP, MAP);
    // In moonlight only nearby cars need to cast a shadow. Fade them
    // into the static second cascade, saving a full depth copy and draw.
    const moving = this.night > 0.95 && T.E.length !== 6160 ? 1 : 2;
    if (moving < 2 && this._still[1]) { gl.deleteTexture(this._still[1]); gl.deleteFramebuffer(this._stillTo[1]); this._still[1] = this._stillTo[1] = null; }
    for (let k = 0; k < C.length; k++) { const c = C[k], fresh = c.fresh; if (fresh) { c.fresh = false; gl.bindFramebuffer(gl.FRAMEBUFFER, k < moving ? this.ensureStill(k) : this.shadowTo[k]); gl.clear(gl.DEPTH_BUFFER_BIT); const { a, b, d, x, y, z, r } = c; inside.a = a; inside.b = b; inside.r = r; inside.dr = d - r * 1.5; inside.x0 = x[0]; inside.x1 = x[1]; inside.x2 = x[2]; inside.y0 = y[0]; inside.y1 = y[1]; inside.y2 = y[2]; inside.z0 = z[0]; inside.z1 = z[1]; inside.z2 = z[2]; gl.bindVertexArray(T.vao); gl.useProgram(ps.p); gl.uniformMatrix4fv(ps.u.uLight, false, c.m); gl.uniform3f(ps.u.uFrom, cam.eye[0], cam.eye[1], cam.eye[2]); this.elements(T.sets.solid[0], inside); this.elements(T.sets.solid[1], inside); gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.uLight, false, c.m); gl.uniform3f(p.u.uFrom, cam.eye[0], cam.eye[1], cam.eye[2]); this.elements(T.sets.holes[0], inside); this.elements(T.sets.holes[1], inside); if (this.things) { this.things.choose(cam.eye, inside, k ? 2 : 1); this.things.draw(this.things.shade, q => { gl.uniformMatrix4fv(q.u.uLight, false, c.m); gl.uniform3f(q.u.uFrom, cam.eye[0], cam.eye[1], cam.eye[2]); }, true); } this.props.choose(cam.eye, inside, k > 2 ? 0 : 300); this.props.draw(this.props.shade, q => { gl.uniformMatrix4fv(q.u.uLight, false, c.m); gl.uniform3f(q.u.uFrom, cam.eye[0], cam.eye[1], cam.eye[2]); }); if (k < 2 && this.crowd) { const co = this._shOpt; co.p = this.crowd.shade; co.light = c.m; co.toward = c.z; this.crowd.draw(cam.eye, inside, co); } if (this.wood) { const wo = this._woodOpt; wo.how = k ? 2 : 1; wo.light = c.m; wo.toward = c.z; this.wood.draw(this.wood.shade, cam.eye, inside, wo); } }
      if (k < moving && !(k && turn >= 0 && turn & 1 && !fresh)) { // (at 120 pictures a second the cars further away throw a new shadow in every other one)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ensureStill(k)); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.shadowTo[k]); gl.blitFramebuffer(0, 0, MAP, MAP, 0, 0, MAP, MAP, gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTo[k]); this.cast(this.p.carCastSolid, this.p.carCast, 1, c); } } if (this.control) this.control.clipControlEXT(this.control.LOWER_LEFT_EXT, this.control.NEGATIVE_ONE_TO_ONE_EXT); }
  // the see-through parts of the track from back to front
  behind(list, eye, seen) { const { ball, glassD: D, glassK: K } = this.track, ex = eye[0], ey = eye[1], ez = eye[2]; let m = 0; for (let i = 0, L = list.length; i < L; i++) { const k = list[i], q = k << 2, bx = ball[q], by = ball[q + 1], bz = ball[q + 2]; if (!seen(bx, by, bz, ball[q + 3])) continue; const dx = bx - ex, dy = by - ey, dz = bz - ez, d = dx * dx + dy * dy + dz * dz; let j = m++; while (j > 0 && D[j - 1] < d) { D[j] = D[j - 1]; K[j] = K[j - 1]; j--; } D[j] = d; K[j] = k; } return K.subarray(0, m); }
  // ---- the game's polygon stream
  // which records belong to the scene, and to which part of it. Corners and triangles go to the graphics card
  sort(pic, back = false) { const { recs: R, zs, n } = pic, L3 = this._lists3, solid = L3.solid, stickers = L3.stickers, glass = L3.glass, hills = L3.hills, pool = this._sPool, printed = !!this.printed; solid.length = stickers.length = glass.length = hills.length = 0; let q = 0, pn = 0; this.pic = pic; for (let t = 0; t < 5; t++) for (let k = 0; k < n[t]; k++, q += 12) { const kind = R[q + 10], table = kind & 0x1fffff, count = R[q + 5]; if (!table || (back && table === 0x1ef18c) || kind >>> 21 & 7 || t === 1 || t === 3 || !count) continue; let c = KIND.get(table); if (c === -1 || (printed && c === 8)) continue; const geo = kind >>> 24, add = (R[q + 2] >>> 26 & 7) === 1; if (c === undefined) c = add ? 6 : t === 2 ? 5 : 4; if (add) c = 6; if (R[q + 2] >>> 26 === 0o22) c = 9; let r = pool[pn]; if (!r) pool[pn] = r = { q: 0, c: 0, t: 0, car: false, skip: false, body: null, own: null, at: 0, list: '', _z: 0 }; pn++; r.q = q; r.c = c; r.t = t; r.car = c < 2; r.skip = false; r.body = null; r.own = null; if (table === HILLS) { hills.push(r); continue; }
      if (c === 0) { if (t === 2) { r.c = 3; r._z = zs[q + 8]; glass.push(r); } else if (t === 4) stickers.push(r); else { if (geo === 1) r.c = 1; solid.push(r); } } else if (t === 2) { r._z = zs[q + 8]; glass.push(r); } else solid.push(r); }
    glass.sort(CMP_GLASS); this.lists3 = L3; }
  // compacts and uploads only the stream vertices and indices that stream() or cast() will actually draw
  upload(pic, cars, cam) { const { gl } = this, { recs: R, idx: I, corners: C } = pic, L = this.lists3;
    // sort opaque stream records by render state so raw draws merge contiguously in Ib and rounded body draws stay grouped per car for cast() and stream()
    if (L.solid.length > 1) {
      const solid = L.solid, frames = this.wheels?.frames;
      for (let i = 0, len = solid.length; i < len; i++) {
        const rec = solid[i], q = rec.q, Rr = rec.own ?? R, pcw = Rr[q], isp = Rr[q + 1], tsp = Rr[q + 2], tcw = Rr[q + 3], tex = pcw >>> 3 & 1;
        const c = rec.c, t = rec.t, holes = t === 4 ? 1 : 0, cu = isp >>> 27 & 3;
        const m0 = c === 0 && t === 0 ? 0 : tex, mode = m0 | (tsp >>> 6 & 3) << 1 | (tsp >>> 20 & 1) << 3 | (tsp >>> 19 & 1) << 4;
        const flat = pcw >>> 1 & 1 ^ 1, body = rec.body;
        if (body) {
          rec._k0 = (holes << 28) | (1 << 27);
          rec._k1 = Rr[q + 11];
          rec._k2 = body.k < 0 ? body.m.extra[0] : body.m.levels[body.level][body.k][0];
          rec._k3 = rec._k4 = rec._k5 = 0;
        } else {
          const id = frames && c < 2 && frames.has(Rr[q + 11]) ? Rr[q + 11] : 0;
          const geo = Rr[q + 10] >>> 24, base = geo === 1 || geo === 3 || geo === 4 ? Rr[q + 9] : 0;
          rec._k0 = (holes << 28) | (c << 22) | (cu << 20);
          rec._k1 = id;
          rec._k2 = tex ? tcw * 64 + (tsp & 63) : -1;
          rec._k3 = (mode << 10) | (flat << 9) | (tex ? (tsp >>> 13 & 63) : 0);
          rec._k4 = base;
          rec._k5 = q;
        }
      }
      solid.sort(CMP_SOLID);
    }
    if (C.length >> 3 > this._stStamp.length) { this._stStamp = new Uint32Array(C.length >> 3); this._stMap = new Uint32Array(C.length >> 3); this._stBase = new Uint32Array(C.length >> 3); }
    const stamp = this._stStamp, map = this._stMap, stBase = this._stBase; let gen = ++this._stGen; if (gen === 0xffffffff) { stamp.fill(0); gen = this._stGen = 1; }
    let nv = 0, ni = 0, V = this._stV, Ib = this._stI;
    for (let pass = 0; pass < 5; pass++) {
      const list = pass < 2 ? L.solid : pass === 2 ? L.stickers : pass === 3 ? L.glass : L.hills;
      const keepSkipped = pass < 2, filter = pass === 0 ? 1 : pass === 1 ? 2 : 0;
      for (let k = 0, len = list.length; k < len; k++) {
        const r = list[k]; if (r.body || (!keepSkipped && r.skip)) continue;
        if (filter === 1 && r.t === 4) continue; if (filter === 2 && r.t !== 4) continue;
        const q = r.q, a = R[q + 4], c = R[q + 5], geo = R[q + 10] >>> 24, base = geo === 1 || geo === 3 || geo === 4 ? R[q + 9] : 0; r.at = ni;
        if (ni + c > Ib.length) { let cap = Ib.length; while (cap < ni + c) cap <<= 1; const b = new Uint32Array(cap); b.set(Ib.subarray(0, ni)); Ib = this._stI = b; }
        const needV = (nv + c) * 7;
        if (needV > V.length) { let cap = V.length; while (cap < needV) cap <<= 1; const b = new Uint32Array(cap); b.set(V.subarray(0, nv * 7)); V = this._stV = b; }
        for (let i = a, e = a + c; i < e; i++) {
          const v = I[i];
          if (stamp[v] !== gen || stBase[v] !== base) {
            stamp[v] = gen; stBase[v] = base; const id = nv++; map[v] = id;
            const dst = id * 7, src = v << 3;
            V[dst] = C[src]; V[dst + 1] = C[src + 1]; V[dst + 2] = C[src + 2]; V[dst + 3] = C[src + 3];
            V[dst + 4] = C[src + 4]; V[dst + 5] = base ? ((C[src + 5] & 0xff000000) | (base & 0xffffff)) >>> 0 : C[src + 5]; V[dst + 6] = C[src + 7];
          }
          Ib[ni++] = map[v];
        }
      }
      if (pass === 0) this._castRawN = ni;
    }
    if (!ni) return;
    if (this._hasJelly && cars && cam) jellyStream(pic, L, cars, cam, V, Ib, nv);
    gl.bindVertexArray(this.cvao); gl.bindBuffer(gl.ARRAY_BUFFER, this._stVb); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STREAM_DRAW, 0, nv * 7);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._stIb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Ib, gl.STREAM_DRAW, 0, ni); gl.bindVertexArray(null); }
  _bindCarTex(unit, tsp, tcw, c, t) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (c < 5 && this.textures.car(tsp, tcw)) {
      if (t !== 4) { const k = tcw * 64 + (tsp & 63), x = this.tex.get(k); if (x && !x.sheet) { gl.deleteTexture(x.t); this.tex.delete(k); } }
    } else this.texture(tsp, tcw);
  }
  mixing(c, tsp) { return c === 9 ? 0o11 : c === 6 ? 0o31 : tsp >>> 26; } // how a see-through part is laid over the picture
  stream(list, filter = 0, programs = this.p) {
    const { gl, pic, multi } = this, frames = this.wheels?.frames;
    if (multi && programs.car.u.uDraw) {
      const mdC = this._mdCounts, mdS = this._mdStarts, mdD = this._mdDraw;
      const stTcw = this._mdTexTcw, stTp = this._mdTexTp, stCar = this._mdTexCar, texMax = this._carTexMax;
      gl.bindVertexArray(this.cvao);
      let lh = -1, lcu = -1, lid = -1, lb = -1, lbody = undefined, lwide = 4, p, u;
      let mn = 0, slotN = 0, ldx = -1, ldy = -1;
      for (let i = 0, L = list.length; i < L; i++) {
        const rec = list[i]; if (rec.skip) continue;
        const t = rec.t, c = rec.c;
        if (filter === 1 && t === 4 && c !== 0) continue;
        if (filter === 2 && (t !== 4 || c === 0)) continue;
        const body = rec.body, q = rec.q, R = rec.own ?? pic.recs;
        let first, count, wide;
        if (body) { const m = body.m, rng = body.k < 0 ? m.extra : m.levels[body.level][body.k]; first = rng[0]; count = rng[1]; wide = m.wide; }
        else { first = rec.at; count = R[q + 5]; wide = 4; }
        if (!count) continue;
        const pcw = R[q], isp = R[q + 1], tsp = R[q + 2], tcw = R[q + 3], tex = pcw >>> 3 & 1, cu = isp >>> 27 & 3;
        const geo = R[q + 10] >>> 24, base = body && (geo === 1 || geo === 3 || geo === 4) ? R[q + 9] : 0;
        const holes = t === 4 && c !== 0 ? 1 : 0;
        const m0 = c === 0 && t === 0 ? 0 : tex, mode = m0 | (tsp >>> 6 & 3) << 1 | (tsp >>> 20 & 1) << 3 | (tsp >>> 19 & 1) << 4, flat = pcw >>> 1 & 1 ^ 1;
        const tp = tsp & 0x7e03f, isCar = c < 5 ? 1 : 0;
        const id = this.wheels && c < 2 ? (frames?.has(R[q + 11]) ? R[q + 11] : 0) : lid;
        const blend = t === 2 ? this.mixing(c, tsp) : lb, bp = body ? body.place : NOWHERE;
        const outerSame = lh === holes && lcu === cu && lid === id && lb === blend && lbody === bp;
        let tSlot = 0, needBind = false, clash = false;
        if (tex) {
          tSlot = -1;
          for (let s = 0; s < slotN; s++) if (stTcw[s] === tcw && stCar[s] === isCar) {
            if (stTp[s] === tp) { tSlot = s; break; }
            if ((stTp[s] & 63) === (tp & 63)) clash = true;
          }
          if (tSlot < 0) needBind = true;
        }
        const dx = (c & 15) | (mode << 4) | (flat << 11), dy = base ? 0x1000000 | (base & 0xffffff) : 0;
        if (outerSame && !needBind && mn > 0 && ldx === (dx | (tSlot << 9)) && ldy === dy && mdS[mn - 1] + mdC[mn - 1] * lwide === first * wide) {
          mdC[mn - 1] += count; continue;
        }
        const needFlush = mn > 0 && (!outerSame || mn === MD_MAX || (needBind && (slotN === texMax || clash)));
        if (needFlush) {
          gl.uniform2iv(u.uDraw, mdD, 0, mn * 2);
          multi.multiDrawElementsWEBGL(gl.TRIANGLES, mdC, 0, lwide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mdS, 0, mn);
          this.stats.draws++; mn = 0;
          if (needBind && (slotN === texMax || clash)) slotN = 0;
        }
        if (!outerSame) {
          if (lh !== holes) { p = holes ? programs.carHoles : programs.car; u = p.u; gl.useProgram(p.p); lh = holes; lcu = lid = lb = -1; lbody = undefined; if (holes) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
          if (lcu !== cu) { lcu = cu; if (cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(cu === 2 ? gl.BACK : gl.FRONT); } }
          if (this.wheels && c < 2 && lid !== id) this.wheels.body(u, lid = id);
          if (t === 2 && lb !== blend) { lb = blend; gl.blendFunc(this.src[blend >> 3], this.dst[blend & 7]); }
          if (lbody !== bp) { gl.uniformMatrix4fv(u.uWhole, false, lbody = bp); gl.bindVertexArray(body ? body.m.vao : this.cvao); lwide = wide; }
        }
        if (needBind) {
          if (slotN === texMax || clash) slotN = 0;
          tSlot = slotN++; stTcw[tSlot] = tcw; stTp[tSlot] = tp; stCar[tSlot] = isCar;
          this._bindCarTex(CAR_UNITS[tSlot], tsp, tcw, c, t);
        }
        const dxs = dx | (tSlot << 9), o2 = mn << 1;
        mdS[mn] = first * wide; mdC[mn] = count; mdD[o2] = dxs; mdD[o2 + 1] = dy;
        ldx = dxs; ldy = dy; mn++;
      }
      if (mn) {
        gl.uniform2iv(u.uDraw, mdD, 0, mn * 2);
        multi.multiDrawElementsWEBGL(gl.TRIANGLES, mdC, 0, lwide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mdS, 0, mn);
        this.stats.draws++;
      }
      gl.activeTexture(gl.TEXTURE0); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.CULL_FACE);
      return;
    }
    gl.bindVertexArray(this.cvao); let lh = -1, lcu = -1, lc = -1, lid = -1, lmode = -1, lflat = -1, lbase = -1, lb = -1, lbody = undefined, ltcw = -1, ltsp = -1, lcar = -1, p, u;
    let rStart = 0, rCount = 0, rBody = null;
    for (let i = 0, L = list.length; i < L; i++) { const rec = list[i]; if (rec.skip) continue; const t = rec.t, c = rec.c; if (filter === 1 && t === 4 && c !== 0) continue; if (filter === 2 && (t !== 4 || c === 0)) continue;
      const q = rec.q, body = rec.body, R = rec.own ?? pic.recs, pcw = R[q], isp = R[q + 1], tsp = R[q + 2], tcw = R[q + 3], tex = pcw >>> 3 & 1, cu = isp >>> 27 & 3, geo = R[q + 10] >>> 24, base = body && (geo === 1 || geo === 3 || geo === 4) ? R[q + 9] : 0, holes = t === 4 && c !== 0 ? 1 : 0;
      const m0 = c === 0 && t === 0 ? 0 : tex, m1 = tsp >>> 6 & 3, m2 = tsp >>> 20 & 1, m3 = tsp >>> 19 & 1, mode = m0 | m1 << 1 | m2 << 3 | m3 << 4, flat = pcw >>> 1 & 1 ^ 1;
      const tp = tsp & 0x7e03f, isCar = c < 5 ? 1 : 0, id = this.wheels && c < 2 ? (frames?.has(R[q + 11]) ? R[q + 11] : 0) : lid, blend = t === 2 ? this.mixing(c, tsp) : lb, bp = body ? body.place : NOWHERE;
      const needTex = tex && (ltcw !== tcw || ltsp !== tp || lcar !== isCar);
      const sameState = lh === holes && lcu === cu && !needTex && lc === c && lid === id && lmode === mode && lflat === flat && lbase === base && lb === blend && lbody === bp;
      if (body) {
        const m = body.m, rng = body.k < 0 ? m.extra : m.levels[body.level][body.k], first = rng[0], count = rng[1];
        if (!count) continue;
        if (sameState && rCount && rBody && rStart + rCount === first) { rCount += count; continue; }
        if (rCount) { if (rBody) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); } else gl.drawElements(gl.TRIANGLES, rCount, gl.UNSIGNED_INT, rStart * 4); this.stats.draws++; rCount = 0; }
        if (lh !== holes) { p = holes ? programs.carHoles : programs.car; u = p.u; gl.useProgram(p.p); lh = holes; lcu = lc = lid = lmode = lflat = lbase = lb = -1; lbody = undefined; if (holes) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
        if (lcu !== cu) { lcu = cu; if (cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(cu === 2 ? gl.BACK : gl.FRONT); } }
        if (needTex) { ltcw = tcw; ltsp = tp; lcar = isCar; if (c < 5 && this.textures.car(tsp, tcw)) { const k = tcw * 64 + (tsp & 63), x = this.tex.get(k); if (x && !x.sheet) { gl.deleteTexture(x.t); this.tex.delete(k); } } else this.texture(tsp, tcw); }
        if (lc !== c) gl.uniform1i(u.uKind, lc = c);
        if (this.wheels && c < 2 && lid !== id) this.wheels.body(u, lid = id);
        if (lmode !== mode) { lmode = mode; gl.uniform4i(u.uMode, m0, m1, m2, m3); }
        if (lflat !== flat) gl.uniform1i(u.uFlat, lflat = flat);
        if (lbase !== base) { lbase = base; gl.uniform4f(u.uBase, (base >>> 16 & 255) / 255, (base >>> 8 & 255) / 255, (base & 255) / 255, base ? 1 : 0); }
        if (t === 2 && lb !== blend) { lb = blend; gl.blendFunc(this.src[blend >> 3], this.dst[blend & 7]); }
        if (lbody !== bp) { gl.uniformMatrix4fv(u.uWhole, false, lbody = bp); gl.bindVertexArray(m.vao); }
        rBody = body; rStart = first; rCount = count;
      } else {
        const count = R[q + 5], at = rec.at;
        if (!count) continue;
        if (sameState && rCount && !rBody && rStart + rCount === at) { rCount += count; continue; }
        if (rCount) { if (rBody) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); } else gl.drawElements(gl.TRIANGLES, rCount, gl.UNSIGNED_INT, rStart * 4); this.stats.draws++; rCount = 0; }
        if (lh !== holes) { p = holes ? programs.carHoles : programs.car; u = p.u; gl.useProgram(p.p); lh = holes; lcu = lc = lid = lmode = lflat = lbase = lb = -1; lbody = undefined; if (holes) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
        if (lcu !== cu) { lcu = cu; if (cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(cu === 2 ? gl.BACK : gl.FRONT); } }
        if (needTex) { ltcw = tcw; ltsp = tp; lcar = isCar; if (c < 5 && this.textures.car(tsp, tcw)) { const k = tcw * 64 + (tsp & 63), x = this.tex.get(k); if (x && !x.sheet) { gl.deleteTexture(x.t); this.tex.delete(k); } } else this.texture(tsp, tcw); }
        if (lc !== c) gl.uniform1i(u.uKind, lc = c);
        if (this.wheels && c < 2 && lid !== id) this.wheels.body(u, lid = id);
        if (lmode !== mode) { lmode = mode; gl.uniform4i(u.uMode, m0, m1, m2, m3); }
        if (lflat !== flat) gl.uniform1i(u.uFlat, lflat = flat);
        if (lbase !== base) { lbase = base; gl.uniform4f(u.uBase, (base >>> 16 & 255) / 255, (base >>> 8 & 255) / 255, (base & 255) / 255, base ? 1 : 0); }
        if (t === 2 && lb !== blend) { lb = blend; gl.blendFunc(this.src[blend >> 3], this.dst[blend & 7]); }
        if (lbody !== NOWHERE) { gl.uniformMatrix4fv(u.uWhole, false, lbody = NOWHERE); gl.bindVertexArray(this.cvao); }
        rBody = null; rStart = at; rCount = count;
      }
    }
    if (rCount) { if (rBody) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); } else gl.drawElements(gl.TRIANGLES, rCount, gl.UNSIGNED_INT, rStart * 4); this.stats.draws++; }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.CULL_FACE); }
  cast(ps, ph, coarse = 0, c = null) { const { gl, pic, multi } = this, list = this.lists3.solid, L = list.length;
    const cm = c?.m, crad = c ? 2.25 / c.r : 0;
    // opaque parts first (fast Z-only shader, no discard): all unrounded ones in one draw call, and all rounded parts per car merged via multiDraw
    let pl = undefined, hasHoles = false;
    gl.useProgram(ps.p); gl.uniform4fv(ps.u.uGame, this.game); if (cm) gl.uniformMatrix4fv(ps.u.uLight, false, cm);
    if (this._castRawN) { gl.uniformMatrix4fv(ps.u.uWhole, false, pl = NOWHERE); gl.bindVertexArray(this.cvao); gl.drawElements(gl.TRIANGLES, this._castRawN, gl.UNSIGNED_INT, 0); this.stats.draws++; }
    let rBody = null, rStart = 0, rCount = 0, mc = this._mdCastC, ms = this._mdCastS, mn = 0, mWide = 2;
    for (let i = 0; i < L; i++) {
      const r = list[i]; if (r.t === 4) { hasHoles = true; continue; }
      const body = r.body; if (!body) continue;
      if (cm) { const bp = body.place, bx = bp[12], by = bp[13], bz = bp[14], u = cm[0] * bx + cm[4] * by + cm[8] * bz + cm[12]; if (u < -crad || u > 1 + crad) continue; const v = cm[1] * bx + cm[5] * by + cm[9] * bz + cm[13]; if (v < -crad || v > 1 + crad) continue; }
      const m = body.m, rng = body.k < 0 ? m.extra : m.levels[Math.min(body.level + coarse, m.levels.length - 1)][body.k], first = rng[0], count = rng[1];
      if (!count) continue;
      if (multi) {
        if (pl === body.place) {
          if (mn > 0 && ms[mn - 1] + mc[mn - 1] * mWide === first * mWide) { mc[mn - 1] += count; continue; }
          if (mn === mc.length) { const nc = new Int32Array(mn * 2), ns = new Int32Array(mn * 2); nc.set(mc); ns.set(ms); mc = this._mdCastC = nc; ms = this._mdCastS = ns; }
          ms[mn] = first * mWide; mc[mn++] = count; continue;
        }
        if (mn) { multi.multiDrawElementsWEBGL(gl.TRIANGLES, mc, 0, mWide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, ms, 0, mn); this.stats.draws++; mn = 0; }
        gl.uniformMatrix4fv(ps.u.uWhole, false, pl = body.place); gl.bindVertexArray(m.vao); mWide = m.wide;
        ms[0] = first * mWide; mc[0] = count; mn = 1;
      } else {
        if (pl === body.place && rCount && rStart + rCount === first) { rCount += count; continue; }
        if (rCount) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); this.stats.draws++; rCount = 0; }
        if (pl !== body.place) { gl.uniformMatrix4fv(ps.u.uWhole, false, pl = body.place); gl.bindVertexArray(m.vao); }
        rBody = body; rStart = first; rCount = count;
      }
    }
    if (mn) { multi.multiDrawElementsWEBGL(gl.TRIANGLES, mc, 0, mWide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, ms, 0, mn); this.stats.draws++; }
    else if (rCount) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); this.stats.draws++; rCount = 0; }
    if (!hasHoles) return;
    // punch-through parts, deduplicating textures and merging contiguous draws
    gl.useProgram(ph.p); gl.uniform4fv(ph.u.uGame, this.game); if (cm) gl.uniformMatrix4fv(ph.u.uLight, false, cm); pl = undefined;
    let lt = -1, rawStart = 0, rawCount = 0;
    for (let i = 0; i < L; i++) {
      const r = list[i]; if (r.t !== 4) continue;
      const R = r.own ?? pic.recs, q = r.q, tk = R[q + 3] * 64 + (R[q + 2] & 63), body = r.body, bp = body ? body.place : NOWHERE;
      if (body) {
        if (cm) { const bx = bp[12], by = bp[13], bz = bp[14], u = cm[0] * bx + cm[4] * by + cm[8] * bz + cm[12]; if (u < -crad || u > 1 + crad) continue; const v = cm[1] * bx + cm[5] * by + cm[9] * bz + cm[13]; if (v < -crad || v > 1 + crad) continue; }
        const m = body.m, rng = body.k < 0 ? m.extra : m.levels[Math.min(body.level + coarse, m.levels.length - 1)][body.k], first = rng[0], count = rng[1];
        if (!count) continue;
        if (tk === lt && pl === bp && rCount && rStart + rCount === first) { rCount += count; continue; }
        if (rawCount) { gl.drawElements(gl.TRIANGLES, rawCount, gl.UNSIGNED_INT, rawStart * 4); this.stats.draws++; rawCount = 0; }
        if (rCount) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); this.stats.draws++; rCount = 0; }
        if (tk !== lt) { lt = tk; if (!(!r.skip && r.c < 5 && this.textures.car(R[q + 2], R[q + 3]))) this.texture(R[q + 2], R[q + 3]); }
        if (pl !== bp) { gl.uniformMatrix4fv(ph.u.uWhole, false, pl = bp); gl.bindVertexArray(m.vao); }
        rBody = body; rStart = first; rCount = count;
      } else {
        const count = R[q + 5], at = r.at;
        if (!count) continue;
        if (tk === lt && pl === NOWHERE && rawCount && rawStart + rawCount === at) { rawCount += count; continue; }
        if (rCount) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); this.stats.draws++; rCount = 0; }
        if (rawCount) { gl.drawElements(gl.TRIANGLES, rawCount, gl.UNSIGNED_INT, rawStart * 4); this.stats.draws++; rawCount = 0; }
        if (tk !== lt) { lt = tk; if (!(!r.skip && r.c < 5 && this.textures.car(R[q + 2], R[q + 3]))) this.texture(R[q + 2], R[q + 3]); }
        if (pl !== NOWHERE) { gl.uniformMatrix4fv(ph.u.uWhole, false, pl = NOWHERE); gl.bindVertexArray(this.cvao); }
        rawStart = at; rawCount = count;
      }
    }
    if (rCount) { const rm = rBody.m; gl.drawElements(gl.TRIANGLES, rCount, rm.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rm.wide); this.stats.draws++; }
    if (rawCount) { gl.drawElements(gl.TRIANGLES, rawCount, gl.UNSIGNED_INT, rawStart * 4); this.stats.draws++; } }
  // the displays: everything that is not part of the scene, drawn as the game does, but with drawn pictures (hud.js) in place of the game's own, known by their content
  decoded(t, px) { t.sheet = this.displays.known(px); }
  texture(tsp, tcw) { super.texture(tsp, tcw); const { sheet } = this.tex.get(tcw * 64 + (tsp & 63)); if (!this.failed && sheet) this.displays.bind(sheet, tsp, this.canvas.height); }
  hud(pic) {
    if ((this.count & 63) === 0) this.displays.sweep(this.count);
    const { recs: R, n } = pic;
    let o0 = this._own0, o4 = this._own4, o2 = this._own2, oa = this._ownAll;
    let n0 = 0, n4 = 0, n2 = 0, na = 0, q = 0;
    for (let t = 0; t < 5; t++) {
      const nt = n[t];
      for (let k = 0; k < nt; k++, q += 12) {
        if (!R[q + 5]) continue;
        const kind = R[q + 10];
        if (kind & 0x1fffff && !(kind >>> 21 & 7)) continue;
        if (na >= oa.length) { const nb = new Int32Array(oa.length * 2); nb.set(oa); oa = this._ownAll = nb; }
        oa[na++] = q;
        if (t === 0) { if (n0 >= o0.length) { const nb = new Int32Array(o0.length * 2); nb.set(o0); o0 = this._own0 = nb; } o0[n0++] = q; }
        else if (t === 4) { if (n4 >= o4.length) { const nb = new Int32Array(o4.length * 2); nb.set(o4); o4 = this._own4 = nb; } o4[n4++] = q; }
        else if (t === 2) { if (n2 >= o2.length) { const nb = new Int32Array(o2.length * 2); nb.set(o2); o2 = this._own2 = nb; } o2[n2++] = q; }
      }
    }
    if (na) this.spread(pic, oa, na);
    this.drawOver(pic, o0, n0, o4, n4, o2, n2);
  }
  // in a picture wider than 4:3 the displays keep their shape: what stands on the left stays at the left edge, and so on. Things that touch or nearly touch move together; a glow (light added to the picture, as around the start lights) reaches far beyond its lamp and joins nothing.
  // The start lights are a small scene with a camera of its own: in a wide picture the game has narrowed them already (setWide in scene.cpp), and a glow stands where its lamp is, so only its own size is left to do
  spread(pic, own, na = own.length) {
    const w = this.canvas.width / this.canvas.height * 0.75;
    if (Math.abs(w - 1) < 0.01 || pic.spread) return;
    pic.spread = true;
    const { recs: R, idx: I } = pic, Vc = pic.corners;
    const C = pic.cornersF ?? (this._spF?.buffer === Vc.buffer && this._spF.byteOffset === Vc.byteOffset && this._spF.length === Vc.length ? this._spF : this._spF = new Float32Array(Vc.buffer, Vc.byteOffset, Vc.length));
    const stamp = this._spStamp, partOf = this._spPart, GAP = 26;
    const P = pic.scene, seen = s => { const k = N.SCENE + s * 32 + 16; return P && P[k + 11] && P[k] ? 0.75 * P[k + 5] / P[k] : 1; }, ready = Math.abs(seen(0) / w - 1) < 0.02;
    let gen = ++this._spGen; if (gen === 0xffffffff) { stamp.fill(0); gen = this._spGen = 1; }
    let x0 = this._spX0, x1 = this._spX1, y0 = this._spY0, y1 = this._spY1, glow = this._spGlow, pS = this._spS, pE = this._spE, pv = this._spV;
    let np = 0, nv = 0;
    const growP = () => { const c = x0.length * 2, g = (a, T) => { const b = new T(c); b.set(a); return b; }; x0 = this._spX0 = g(x0, Float32Array); x1 = this._spX1 = g(x1, Float32Array); y0 = this._spY0 = g(y0, Float32Array); y1 = this._spY1 = g(y1, Float32Array); glow = this._spGlow = g(glow, Uint8Array); pS = this._spS = g(pS, Int32Array); pE = this._spE = g(pE, Int32Array); this._spOrd = new Int32Array(c); this._spPar = new Int32Array(c); this._spG0 = new Float32Array(c); this._spG1 = new Float32Array(c); };
    for (let oi = 0; oi < na; oi++) {
      const q = own[oi], isGlow = (R[q + 2] >>> 26 & 7) === 1 ? 1 : 0, s = R[q + 10] >>> 21 & 7;
      if (s && Math.abs(seen(s) / w - 1) < 0.02) continue;
      let last = -1;
      for (let i = R[q + 4], end = i + R[q + 5]; i < end; i += 3) {
        const c0 = I[i], c1 = I[i + 1], c2 = I[i + 2];
        let pid = last >= 0 && ((stamp[c0] === gen && partOf[c0] === last) || (stamp[c1] === gen && partOf[c1] === last) || (stamp[c2] === gen && partOf[c2] === last)) ? last : -1;
        if (pid < 0) {
          if (np >= x0.length) growP();
          pid = last = np++; x0[pid] = 1e9; x1[pid] = -1e9; y0[pid] = 1e9; y1[pid] = -1e9; glow[pid] = isGlow; pS[pid] = nv; pE[pid] = nv;
        }
        if (nv + 3 > pv.length) { const b = new Int32Array(pv.length * 2); b.set(pv); pv = this._spV = b; }
        let px0 = x0[pid], px1 = x1[pid], py0 = y0[pid], py1 = y1[pid];
        if (stamp[c0] !== gen) { stamp[c0] = gen; partOf[c0] = pid; pv[nv++] = c0; const X = C[c0 * 8], Y = C[c0 * 8 + 1]; if (X < px0) px0 = X; if (X > px1) px1 = X; if (Y < py0) py0 = Y; if (Y > py1) py1 = Y; }
        if (stamp[c1] !== gen) { stamp[c1] = gen; partOf[c1] = pid; pv[nv++] = c1; const X = C[c1 * 8], Y = C[c1 * 8 + 1]; if (X < px0) px0 = X; if (X > px1) px1 = X; if (Y < py0) py0 = Y; if (Y > py1) py1 = Y; }
        if (stamp[c2] !== gen) { stamp[c2] = gen; partOf[c2] = pid; pv[nv++] = c2; const X = C[c2 * 8], Y = C[c2 * 8 + 1]; if (X < px0) px0 = X; if (X > px1) px1 = X; if (Y < py0) py0 = Y; if (Y > py1) py1 = Y; }
        x0[pid] = px0; x1[pid] = px1; y0[pid] = py0; y1[pid] = py1; pE[pid] = nv;
      }
    }
    const ord = this._spOrd, par = this._spPar, g0 = this._spG0, g1 = this._spG1;
    let ns = 0;
    for (let pid = 0; pid < np; pid++) if (x1[pid] - x0[pid] < 600 && pE[pid] > pS[pid]) ord[ns++] = pid;
    for (let i = 1; i < ns; i++) { const cur = ord[i], cx = x0[cur]; let j = i - 1; while (j >= 0 && x0[ord[j]] > cx) { ord[j + 1] = ord[j]; j--; } ord[j + 1] = cur; }
    for (let k = 0; k < ns; k++) {
      const p = ord[k]; par[p] = p; g0[p] = x0[p]; g1[p] = x1[p];
      if (glow[p]) continue;
      const px0 = x0[p], py0 = y0[p], py1 = y1[p];
      for (let j = k - 1; j >= 0; j--) {
        const o = ord[j];
        if (glow[o] || x1[o] + GAP < px0 || y1[o] + 2 < py0 || py1 + 2 < y0[o]) continue;
        let a = o; while (par[a] !== a) a = par[a];
        let b = p; while (par[b] !== b) b = par[b];
        if (a !== b) { if (g0[b] < g0[a]) g0[a] = g0[b]; if (g1[b] > g1[a]) g1[a] = g1[b]; par[b] = a; }
      }
    }
    for (let k = 0; k < ns; k++) {
      const p = ord[k]; let r = p; while (par[r] !== r) r = par[r];
      const gx0 = g0[r], gx1 = g1[r], mid = (gx0 + gx1) * 0.5;
      const at = glow[p] ? ready ? mid : (mid < 230 ? 0 : mid > 410 ? 640 : 320) : (gx1 < 250 ? 0 : gx0 > 390 ? 640 : 320);
      for (let i = pS[p], e = pE[p]; i < e; i++) { const vx = pv[i] * 8; C[vx] = at + (C[vx] - at) / w; }
    }
  }
}
