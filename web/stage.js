import { Sheet } from './sheet.js';
import { fields as rows, tracks } from './settings.js';
// The choice of circuit, car and race inside the game, as a series of racing posters. This worker draws; scout.js reads the models from the disc for it; the page (main.js) sends keys and gets the choice. One poster each: circuits.js, showroom.js, race.js.
import { Circuits } from './circuits.js'; import { Showroom } from './showroom.js'; import { Race } from './race.js'; import { Cards, words, long, slab, lean, button, clean, css, reads } from './sign.js'; import { setOf, inksOf, lettersOf } from './inks.js'; import { film, GRAIN, reel } from './grain.js';
const FINAL = { vs: `#version 300 es
out vec2 vAt; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; vAt = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`,
  // the inks lie a hair beside each other, as after the third pass through the press, and everything has the grain of film
  fs: `#version 300 es
precision highp float; in vec2 vAt; layout(location = 0) out vec4 o; uniform sampler2D uPicture; uniform vec2 uCanvas; ${GRAIN}
void main() { vec2 e = vec2(0.9, 0.5) / 1080.0 * vec2(uCanvas.y / uCanvas.x, 1.0); vec3 c = vec3(texture(uPicture, vAt + e).r, texture(uPicture, vAt).g, texture(uPicture, vAt - e).b); o = vec4(grain(c), 1.0); }` };
// from one poster to the next: four broad strokes of ink run across the picture, one after the other, and off it again. uWipe: how far they have come on (0 to 1) and off again (0 to 1), direction, width : height
const WIPE = `#version 300 es
precision highp float; in vec2 vAt; layout(location = 0) out vec4 o; uniform vec4 uWipe; uniform vec3 uStroke[4];
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); } float value(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() { float x = uWipe.z > 0.0 ? vAt.x : 1.0 - vAt.x, dry = 0.10 * (value(vec2(x * 3.0, vAt.y * 70.0)) - 0.5) + 0.07 * (value(vec2(x * 9.0, vAt.y * 260.0)) - 0.5), at = x + (0.21 * vAt.y / uWipe.w) * uWipe.z + dry; o = vec4(0.0);
  for (int i = 0; i < 4; i++) { float k = float(i) * 0.14, e = 1.0 / 900.0; float on = smoothstep(-e, e, uWipe.x * 1.80 - 0.10 - k - at), off = smoothstep(-e, e, uWipe.y * 1.80 - 0.10 - (0.42 - k) - at); float a = on * (1.0 - off); o = mix(o, vec4(uStroke[i], 1.0), a); } }`;
const PAINTED = { toyota28: '28', toyota29: '29', ferrari333: '19', jaguarxjr9: '2', peugeot905: '1' }; // the numbers that these cars wear; the disc's table has others
export class Stage {
  constructor(canvas, tell, scout) { this.canvas = canvas; this.tell = tell; this.ask = scout; const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('no WebGL 2'); this._khr = gl.getExtension('KHR_parallel_shader_compile'); this._progs = []; this.final = this.program(FINAL.vs, FINAL.fs); this.wiper = this.program(FINAL.vs, WIPE); this.cards = new Cards(this); this.none = gl.createVertexArray();
    this.wipe = { on: 0, dir: 1 }; this.track = this.car = 0; this.screens = { track: new Circuits(this), car: new Showroom(this), race: new Race(this) }; this.screen = 'track'; this.shown = null;
    { const f = film(); this.film = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.film); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, f.size, f.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, f.data); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    this.size(canvas.width, canvas.height); this.finishPrograms(); }
  program(vs, fs) { const { gl } = this, p = gl.createProgram(), sh = []; for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); sh.push([h, s]); } gl.linkProgram(p); const out = { p, u: {} }; this._progs.push([out, sh]); return out; }
  finishOne(out, sh) { const { gl } = this, { p, u } = out; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { for (const [h, s] of sh) if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h) + '\n' + s.split('\n').map((l, i) => (i + 1) + ' ' + l.slice(0, 160)).join('\n')); throw new Error(gl.getProgramInfoLog(p)); } for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, name); } }
  finishPrograms() { for (const [out, sh] of this._progs.splice(0)) this.finishOne(out, sh); }
  pollPrograms() { if (!this._progs.length || !this._khr) return; for (let i = 0; i < this._progs.length;) { const [out, sh] = this._progs[i]; if (this.gl.getProgramParameter(out.p, this._khr.COMPLETION_STATUS_KHR)) { this._progs.splice(i, 1); this.finishOne(out, sh); } else i++; } }
  size(w, h) { const { gl, canvas } = this; canvas.width = w; canvas.height = h; this.width = w; this.height = h; for (const t of [this.many, this.one]) if (t) { gl.deleteFramebuffer(t.f); t.b?.forEach(b => gl.deleteRenderbuffer(b)); if (t.t) gl.deleteTexture(t.t); } const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rb = (format, at) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, format, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); return b; };
    this.many = { f: gl.createFramebuffer() }; gl.bindFramebuffer(gl.FRAMEBUFFER, this.many.f); this.many.b = [rb(gl.RGBA8, gl.COLOR_ATTACHMENT0), rb(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT)]; const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); this.one = { f: gl.createFramebuffer(), t }; gl.bindFramebuffer(gl.FRAMEBUFFER, this.one.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    this.unit = Math.min(h / 1080, w / 1300); this.W = w / this.unit; this.H = h / this.unit; this.aspect = w / h; }
  // everything is drawn into this.many; f draws somewhere else in between
  target(f) { const { gl } = this; f(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.many.f); gl.viewport(0, 0, this.width, this.height); }
  // ---- the posters
  get here() { return this.screens[this.screen]; }
  get info() { return this.tables.tracks[this.track]; }
  get set() { return setOf(this.info.TrackPath, this.inks); }
  get letters() { return lettersOf(this.set); }
  // to another poster
  async go(screen, dir) { if (this.screen === screen || !this.screens[screen]) return; this.cover(dir); this.screen = screen; if (screen === 'race') this.screens.race.at = -1; this.lay(); this.here.say(); await this.here.enter(); }
  // (called by a poster when it is ready to be seen and the ink covers the picture)
  present(p) { if (this.shown !== p) { this.shown?.leave(); this.shown = p; } this.uncover(); this.tell({ cmd: 'shown', screen: this.screen }); }
  // strokes of ink over the picture, and off again
  cover(dir) { if (this.saved) { this.saved.track = tracks(this.info); this.fields = rows(this.saved); } this.tell({ cmd: 'chosen', track: this.track, car: this.car, screen: this.screen }); const w = this.wipe; if (!w.on || w.off) { w.on = this.now; w.off = 0; w.dir = dir; w.inks = this.strokes(); } }
  strokes() { const [paper, ink, a, b] = this.letters; return [...b, ...paper, ...a, ...ink]; }
  covered() { const left = this.wipe.on + 0.34 - performance.now() / 1000; return new Promise(r => setTimeout(r, Math.max(0, left * 1000))); }
  uncover() { this.wipe.off = -1; } // (from the next picture on, which may take a moment)
  // ---- the cards
  lay() { if (!this.tables) return; const view = this.panel ? Object.create(this) : this;
    if (this.panel) {
      view.unit = Math.min(this.height / 1080, this.width / (this.aspect < 0.58 ? 1020 : 1300));
      view.W = this.width / view.unit; view.H = this.height / view.unit;
    }
    const cards = this.panel ? this.panel.cards(view) : this.here.cards();
    this.cards.put([...cards, view.foot()], this.now, view.unit, this.width, this.height);
    this.spots = view.spots; this.hitUnit = view.unit; }
  // the name of what is chosen in large letters, and two lines on slabs below it
  title(large, small, line, most = 196) { const [paper, ink, a, b] = this.letters, { W } = this, high = Math.min(most, most * W * (this.panel ? 0.82 : 0.46) / long(large, most)), wide = long(large, high), turn = -0.05, out = [];
    out.push({ name: 'place', key: large + this.set + high, again: true, x: 64, y: 58 + wide * -Math.sin(turn), w: wide, h: high, edge: 70, from: [-W * 0.7, 40], paint: g => { g.rotate(turn); lean(g, high, () => { g.fillStyle = g.strokeStyle = css(ink); for (let k = 15; k >= 0; k -= 1.5) words(g, large, k * 0.9, k, high, { stroke: 15 }); g.fillStyle = css(paper); words(g, large, 0, 0, high); }); } });
    const row = (id, text, y, x, h, back, front, wait) => { const w = long(text, h * 0.56, 3) + h * 0.95; out.push({ name: id, key: text + this.set, again: true, wait, x, y: y + w * -Math.sin(turn), w, h, edge: 30, from: [-W * 0.6, 34], paint: g => { g.rotate(turn); g.fillStyle = css(ink); slab(g, 7, 8, w, h); g.fillStyle = css(back); slab(g, 0, 0, w, h); g.fillStyle = css(front); lean(g, h / 2, () => words(g, text, h * 0.475, h * 0.22, h * 0.56, { apart: 3 })); } }); };
    let y = 58 + high + 34; if (small) { row('kind', small, y, 56, 82, a, reads(ink, paper, a), 0.05); y += 94; } row('where', line, y, 40, Math.min(62, (W - 100) * 62 / (long(line, 62 * 0.56, 3) + 62)), b, reads(ink, paper, b), 0.1); this.below = y + 62; return out; }
  // what the buttons do, on a bar at the bottom: each poster says it as [[buttons], words]
  foot() { const [paper, ink] = this.letters, { W, H } = this, k = this.names, items = W >= 1650 && k.a === 'ENTER' ? [...(this.panel ?? this.here).keys, [['music'], 'MUSIC']] : (this.panel ?? this.here).keys, size = W < 1200 ? 36 : 44, gap = W < 1200 ? 22 : 58, wide = items.map(([b, t]) => b.reduce((s, n) => s + Math.max(size, long(clean(k[n]), size * 0.46) + size * 0.62) + 8, 0) + 10 + long(t, 25, 3)), all = wide.reduce((s, v) => s + v + gap, -gap), start = (W - all) / 2; this.spots = []; { let x = start; items.forEach(([b], i) => { const e = x + wide[i]; if (b.length > 1) b.forEach((n, j) => this.spots.push([n, x + j * (size + 8), x + (j + 1) * (size + 8)])); else this.spots.push([b[0], x - 10, e + 10]); x = e + gap; }); }
    return { name: 'foot', key: JSON.stringify([items, k, W, this.set]), x: 0, y: H - 74, w: W, h: 74, from: [0, 90], paint: g => { g.fillStyle = css(ink); g.fillRect(0, 0, W, 74); let x = start; for (const [b, t] of items) { for (const n of b) x += button(g, k[n], x, 37, paper, ink, size) + 8; x += 10; g.fillStyle = css(paper); lean(g, 37, () => { x += words(g, t, x, 24.5, 25, { apart: 3 }); }); x += gap; } } }; }
  // ---- what the player does
  sheet() { this.panel = new Sheet(this); this.lay(); this.panel.say(); }
  key(k) {
    if (k === 'music') {
      this.saved.music = !this.saved.music; this.tell({ cmd: 'music' });
      if (this.panel) this.lay();
    } else if (this.panel) this.panel.key(k);
    else if (k === 'start') this.tell({ cmd: 'start' });
    else this.here.key(k);
  }
  hit(x, y) { const unit = this.hitUnit ?? this.unit; x /= unit; y /= unit; if (y > this.height / unit - 74) { const b = this.spots?.find(([, a, e]) => x >= a && x <= e); if (b) this.key(b[0]); } else (this.panel ?? this.here).hit(x, y); }
  // ---- one picture
  draw(t) { const { gl, width, height, aspect } = this, w = this.wipe; this.now = t; this.pollPrograms(); if (w.off === -1) w.off = t; if (w.off && t - w.off > 0.6) w.on = w.off = 0; gl.bindFramebuffer(gl.FRAMEBUFFER, this.many.f); gl.viewport(0, 0, width, height); gl.clearColor(...(this.tables ? this.letters[1] : [0, 0, 0]), 1); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT); // Let the landscape drift more slowly behind the controls.
    this.drift = (this.drift ?? t) + (t - (this.lastFrame ?? t)) * (this.panel ? 0.25 : 1);
    this.lastFrame = t; this.shown?.draw(t);
    if (w.on) { const { p, u } = this.wiper; gl.useProgram(p); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform4f(u.uWipe, Math.min(1, (t - w.on) / 0.34), w.off ? Math.min(1, (t - w.off) / 0.55) : 0, w.dir, aspect); gl.uniform3fv(u.uStroke, w.inks); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); }
    this.cards.draw(t);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.many.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.one.f); gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST);
    const { p, u } = this.final; gl.useProgram(p); gl.uniform1i(u.uPicture, 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.one.t); gl.uniform1i(u.uFilm, 1); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.film); gl.activeTexture(gl.TEXTURE0); gl.uniform2f(u.uCanvas, width, height); gl.uniform4f(u.uReel, ...reel(t)); gl.uniform4f(u.uStock, Math.max(1.6, height / 512), 0.10, 0.35, -0.3); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLES, 0, 3); }
}
// ---- the worker
if (typeof WorkerGlobalScope !== 'undefined' && self.name === 'stage') { let stage; const tables = () => stage.tables, canvas = () => stage.canvas, tell = m => postMessage(m), fail = e => postMessage({ cmd: 'error', message: e.message, stack: e.stack }), next = self.requestAnimationFrame ? f => requestAnimationFrame(f) : f => setTimeout(f, 16);
  const scout = new Worker(new URL('scout.js', import.meta.url), { type: 'module', name: 'scout' }), waiting = new Map(); let id = 0; scout.onmessage = ({ data }) => { const [ok, no] = waiting.get(data.id); waiting.delete(data.id); if (data.error) no(Object.assign(new Error(data.error), { stack: data.stack })); else ok(data.r); }; scout.onerror = e => fail(new Error(e.message || 'scout.js could not be loaded.')); const ask = m => { const p = new Promise((ok, no) => { waiting.set(++id, [ok, no]); scout.postMessage({ ...m, id }); }); p.catch(() => {}); return p; };
  let there; const opened = new Promise(r => { there = r; }); // what is pressed before the disc's lists are here waits for them
  let frames = 0, spent = 0; const loop = () => { if (stage.waits) return; try { const t = performance.now(); stage.draw(t / 1000); spent += performance.now() - t; if (++frames % 60 === 0) { self.postMessage({ cmd: 'pace', ms: spent / 60, t }); spent = 0; } next(loop); } catch (e) { fail(e); } };
  const on = { async open({ device, canvas, source, tables, chosen = {}, names, fields, reduced }) {
      const trackIdx = Math.max(0, tables.tracks.findIndex(t => t.TrackPath + ' ' + t.TrackModel === chosen.track));
      const screen = chosen.screen ?? 'track';
      let first = null;
      if (screen === 'track') { const t0 = tables.tracks[trackIdx], u = Math.min(canvas.height / 1080, canvas.width / 1300), H = canvas.height / u, y = v => 1 - 2 * v / H, sky = Math.max(320, H * 0.30); first = { path: t0.TrackPath, model: t0.TrackModel, aspect: canvas.width / canvas.height, room: [[-0.88, y(H - 206 - 46), 0.92, y(sky + 34)], [-0.1, y(430)], y(sky)] }; }
      const asked = ask({ job: 'open', source, tracks: tables.tracks.map(t => t.TrackPath), first });
      stage = new Stage(canvas, tell, ask); stage.device = device; stage.reduced = reduced; stage.now = performance.now() / 1000; stage.names = names; stage.saved = chosen; stage.fields = fields; stage.inks = chosen.graphics === 'poster' ? chosen.inks : 'track';
      const { maps, track } = await asked; stage.maps = maps; for (const c of tables.cars) c.CarNumber = PAINTED[c.CarModel] ?? c.CarNumber; stage.tables = tables; stage.track = trackIdx; stage.car = Math.max(0, tables.cars.findIndex(c => c.CarPath + ' ' + c.CarModel === chosen.car)); stage.screen = screen;
      if (track && first) stage.screens.track.kept.set(first.path + stage.aspect, Promise.resolve(track));
      stage.wipe.on = -9; stage.wipe.inks = stage.strokes(); tell({ cmd: 'open' }); next(loop); stage.lay(); there(); await stage.here.enter(); if (stage.screen === 'track') setTimeout(() => { if (stage && !stage.waits) stage.screens.car.warmParade(); }, 16); },
    async pick({ track, car, inks, screen }) { const find = (l, f, v) => l.findIndex(x => f(x) === v), t = find(tables().tracks, x => x.TrackPath + ' ' + x.TrackModel, track), c = find(tables().cars, x => x.CarPath + ' ' + x.CarModel, car); if (t >= 0) stage.track = t; if (c >= 0) stage.car = c; stage.inks = inks ?? stage.inks; stage.screen = screen ?? stage.screen; stage.cover(1); stage.lay(); await stage.here.enter(); },
    async still() { stage.waits = true; stage.wipe.on = stage.wipe.off = 0; stage.draw(performance.now() / 1000); const bitmap = await createImageBitmap(canvas()); self.postMessage({ cmd: 'still', bitmap, inks: stage.letters }, [bitmap]); scout.terminate(); stage.gl.getExtension('WEBGL_lose_context')?.loseContext(); },
    motion({ reduced }) { stage.reduced = reduced; }, key({ key }) { if (!stage.waits) stage.key(key); }, hit({ x, y }) { stage.hit(x, y); }, drag({ x }) { stage.here.drag?.(x); }, names({ names }) { stage.names = names; stage.lay(); }, device({ device, done }) { stage.device = device; if (stage.panel) { if (done) stage.panel.waiting = null; stage.lay(); if (done) stage.panel.say(); } },
    axes({ axes }) { stage.axes = axes; if (stage.panel) { stage.meterOnly = true; stage.lay(); stage.meterOnly = false; } },
    async size({ width, height }) { stage.size(width, height); for (const s of Object.values(stage.screens)) s.resized(); stage.cover(1); stage.lay(); await stage.here.enter(); } };
  self.onunhandledrejection = e => { e.preventDefault(); fail(e.reason ?? new Error('?')); }; onmessage = ({ data: m }) => (m.cmd === 'open' ? Promise.resolve() : opened).then(() => on[m.cmd](m)).catch(fail); }
