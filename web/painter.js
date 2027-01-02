// The pictures are drawn in this worker. The game's own worker never returns to the event loop, and browsers do not reliably show what is drawn from such a worker.
// Pictures arrive in blocks of shared memory (ta.js), from the game and from the engines that draw the pictures in between (between.js), each with the time it is meant for. At every refresh of the screen the one that is due is drawn.
import { Renderer } from './render.js'; import { H, view, picture } from './ta.js';
const loadGfx = async g => g === 'poster' ? (await import('./poster.js')).Poster : (await import('./scene.js')).Scene;
const vram = new Uint8Array(0x800000), queue = [], attached = []; let r, game, latest, period = 1000 / 60, last = 0, seen = [], shownAt = 0, rafId = 0, timerId = 0, releaseTimer = 0, active = false, awaitingTrack = false, pipeTimer = 0; const stat = { shown: 0, repeated: 0, skipped: 0, ms: 0, worst: 0, between: 0, tardy: 0, gap: 0 }; const margins = []; // tardy: arrived after their time; gap: longest time between two refreshes; margins: how early pictures in between and others arrived
function source({ slots, state, vram: whole }) { return { state: new Int32Array(state), whole: whole && new Uint8Array(whole), slots: slots.map(view) }; }
// changes of the graphics memory that come with a picture. What a picture in between wrote is taken back afterwards: the game itself will write it, or not.
const words = new Uint32Array(vram.buffer); let undo = null;
function writes(s, src) { const h = s.head; if (h[H.FULL]) { const w = src.whole, F = src.slots.length, a = new BigUint64Array(w.buffer), b = new BigUint64Array(vram.buffer); for (let p = 0; p < 2048; p++) for (let i = p << 9, e = i + 512; i < e; i++) if (a[i] !== b[i]) { b.set(a.subarray(p << 9, p + 1 << 9), p << 9); r.touch(p << 12, 4096); break; } Atomics.store(src.state, F, 0); Atomics.notify(src.state, F); }
  undo = h[H.BETWEEN] && h[H.WRITES] ? [] : null; for (let k = 0, q = 0; k < h[H.WRITES]; k++, q += 9) { const a = s.writes[q]; if (a >= 0x800000) continue; const i = a >> 2; let same = true; for (let j = 0; j < 8; j++) if (words[i + j] !== s.writes[q + 1 + j]) { same = false; break; } if (same) continue; undo?.push([i, words.slice(i, i + 8)]); for (let j = 0; j < 8; j++) words[i + j] = s.writes[q + 1 + j]; r.touch(a, 32); } }
// Pre-compile GPU backend render pipelines in 1x1 dummy draws (using tiny 1x1 scratch FBOs during prewarm on posters so GPU memory stays minimal), so the first race frame does not stall 1.5-2.5 s in the driver.
let warmState = null;
function stopWarmPipes() { clearTimeout(pipeTimer); pipeTimer = 0; warmState?.cleanup(); warmState = null; }
function startWarmPipes(paced = false) {
  stopWarmPipes();
  if (!r || !r.setTrack || !r.gl) return;
  const key = `${r.printed ? 'p' : 'n'}:${r.weather?.dry === false ? 'w' : 'd'}`;
  if (r._warmKey === key) return;
  if (paced && r._prepStep < 5) { pipeTimer = setTimeout(() => startWarmPipes(true), 40); return; }
  const { gl, control } = r, pr = !!r.printed, scratch = [];
  const mkRb = (fmt, msaa) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); if (msaa) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, fmt, 1, 1); else gl.renderbufferStorage(gl.RENDERBUFFER, fmt, 1, 1); scratch.push(['rb', b]); return b; };
  const mkTex = (target, fn) => { const t = gl.createTexture(); gl.bindTexture(target, t); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST); fn(); scratch.push(['tx', t]); return t; };
  const mkFbo = fn => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); fn(); scratch.push(['fb', f]); return f; };
  gl.activeTexture(gl.TEXTURE0);
  const fMany = r.many ?? mkFbo(() => { gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, mkRb(gl.RGB10_A2, true)); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, mkRb(gl.DEPTH_COMPONENT32F, true)); });
  const fTile = r.clouds?.tileTo ?? mkFbo(() => { const c0 = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)); const c1 = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, null)); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c0, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, c1, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); });
  const fShad = r.shadowTo?.[0] ?? mkFbo(() => { const d = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT16, 1, 1, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT, null)); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); gl.drawBuffers([gl.NONE]); });
  const fNear = pr ? null : (r.nearTo ?? mkFbo(() => { const d = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, 1, 1, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null)); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); gl.drawBuffers([gl.NONE]); }));
  const jobs = [];
  // opts bits: 1=depthTest, 2=cull, 4=a2c, 8=blendAlpha, 16=zeroToOne, 32=noDepthMask, 64=lequal, 128=blendMul, 256=noAlphaMask
  const add = (p, fbo, opts = 0) => { if (!p || !fbo) return; if (Array.isArray(p)) { for (const q of p) add(q, fbo, opts); return; } if (p.p) jobs.push([p, fbo, opts]); };
  add(r.clouds?.p, fTile, 0);
  add(r.p.back, fMany, 16);
  add(r.p.solid, fMany, 1 | 2 | 16); add(r.p.solid, fMany, 1 | 16); for (const q of [r.p.solidRoad, r.p.solidGrass, r.p.solidRest]) { add(q, fMany, 1 | 2 | 16); add(q, fMany, 1 | 16); }
  add(r.p.car, fMany, 1 | 16); add(r.p.carHoles, fMany, 1 | 16);
  if (pr) { add(r.p.car, fMany, 1 | 16 | 256); add(r.p.carHoles, fMany, 1 | 16 | 256); }
  add(r.things?.p, fMany, 1 | 2 | 16); add(r.things?.p, fMany, 1 | 16);
  add(r.props?.p, fMany, 1 | 16); add(r.wheels?.p, fMany, 1 | 16); add(r.wheels?.q, fMany, 1 | 8 | 16 | 32 | 256);
  add(r.grass?.p, fMany, 1 | 16); add(r.plants?.p, fMany, 1 | 16 | (pr ? 32 : 0));
  add(r.marks?.p, fMany, 1 | 128 | 16 | 32);
  add(r.wood?.p, fMany, 1 | 4 | 16); add(r.wood?.p?.far, fMany, 1 | 4 | 16);
  add(r.p.holes, fMany, 1 | 2 | 4 | 16); add(r.p.holes, fMany, 1 | 4 | 16); add(r.p.holesFast, fMany, 1 | 2 | 4 | 16); add(r.p.holesFast, fMany, 1 | 4 | 16);
  add(r.crowd?.p, fMany, 1 | 4 | 16);
  add(r.aloft?.p, fMany, 1 | 8 | 16 | (pr ? 256 : 0));
  add(r.p.glass, fMany, 1 | 8 | 16 | 32 | (pr ? 256 : 0));
  add(r.p.castSolid, fShad, 1 | 64); add(r.p.cast, fShad, 1 | 64);
  add(r.p.carCastSolid, fShad, 1 | 64); add(r.p.carCast, fShad, 1 | 64);
  add(r.things?.shade, fShad, 1 | 64); add(r.props?.shade, fShad, 1 | 64);
  add(r.wood?.shade, fShad, 1 | 64); add(r.wood?.shade?.far, fShad, 1 | 64);
  add(r.crowd?.shade, fShad, 1 | 64);
  if (fNear) {
    add(r.p.nearSolid, fNear, 1 | 16); add(r.p.near, fNear, 1 | 16);
    add(r.p.carNearSolid, fNear, 1 | 16); add(r.p.carNear, fNear, 1 | 16);
    add(r.things?.near, fNear, 1 | 16); add(r.props?.near, fNear, 1 | 16);
    add(r.wood?.near, fNear, 1 | 16); add(r.wood?.near?.far, fNear, 1 | 16);
  }
  if (!jobs.length) { r._warmKey = key; return; }
  // Bind tiny 1x1 dummy textures on unbound units so WebGL2 never warns on incomplete samplers.
  const d2 = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)));
  const d2a = mkTex(gl.TEXTURE_2D_ARRAY, () => gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)));
  const d3 = mkTex(gl.TEXTURE_3D, () => gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)));
  const d2f = mkTex(gl.TEXTURE_2D, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array(1)));
  const d2s = mkTex(gl.TEXTURE_2D_ARRAY, () => { gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT16, 1, 1, 1); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); });
  const units = [[0, gl.TEXTURE_2D, d2], [1, gl.TEXTURE_2D, d2], [2, gl.TEXTURE_2D, d2], [3, gl.TEXTURE_2D_ARRAY, d2a], [4, gl.TEXTURE_2D_ARRAY, d2a], [5, gl.TEXTURE_2D_ARRAY, d2a], [11, gl.TEXTURE_2D, d2], [14, gl.TEXTURE_2D_ARRAY, d2a], [17, gl.TEXTURE_3D, d3], [18, gl.TEXTURE_2D, d2], [19, gl.TEXTURE_2D, d2f], [20, gl.TEXTURE_2D, d2], [21, gl.TEXTURE_2D, d2], [22, gl.TEXTURE_2D, d2], [23, gl.TEXTURE_2D, d2f], [24, gl.TEXTURE_2D, d2], [25, gl.TEXTURE_2D, d2], [26, gl.TEXTURE_2D, d2f], [27, gl.TEXTURE_2D, d2], [28, gl.TEXTURE_2D, d2], [28, gl.TEXTURE_2D_ARRAY, d2a], [29, gl.TEXTURE_2D, d2], [29, gl.TEXTURE_2D_ARRAY, d2a], [30, gl.TEXTURE_2D, d2], [31, gl.TEXTURE_2D, d2], [0, gl.TEXTURE_3D, d3], [1, gl.TEXTURE_3D, d3], [2, gl.TEXTURE_3D, d3], [3, gl.TEXTURE_3D, d3], [4, gl.TEXTURE_3D, d3], [5, gl.TEXTURE_3D, d3], [28, gl.TEXTURE_3D, d3]];
  if (!r.shadowMap) units.push([6, gl.TEXTURE_2D_ARRAY, d2s]);
  if (r.clouds?.body?.depth) r.clouds.body.ready();
  const doneSet = r._warmDone ??= new Set();
  let idx = 0;
  const cleanup = () => {
    clearTimeout(pipeTimer); pipeTimer = 0;
    if (control) control.clipControlEXT(control.LOWER_LEFT_EXT, control.NEGATIVE_ONE_TO_ONE_EXT);
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.colorMask(true, true, true, true); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0);
    for (const [k, o] of scratch) if (k === 'fb') gl.deleteFramebuffer(o); else if (k === 'rb') gl.deleteRenderbuffer(o); else gl.deleteTexture(o);
    scratch.length = 0;
    if (r.shadowMap) r.bind('uShadowMap', gl.TEXTURE_2D_ARRAY, r.shadowMap);
    if (r.picture) r.bind('uPicture', gl.TEXTURE_2D, r.picture);
    if (r.near) r.bind('uNear', gl.TEXTURE_2D, r.near);
    if (r.occlusion) r.bind('uOcclusion', gl.TEXTURE_2D, r.occlusion);
    if (r.raw) r.bind('uRaw', gl.TEXTURE_2D, r.raw);
    if (r.shone) r.bind('uBloom', gl.TEXTURE_2D, r.shone);
  };
  const step = () => {
    pipeTimer = 0;
    if (!r || (!paced && (!active || !awaitingTrack)) || (paced && active)) { stopWarmPipes(); return; }
    if (paced && !r.room()) { pipeTimer = setTimeout(step, 6); return; }
    for (const [u, target, t] of units) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(target, t); }
    gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(r.none); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 1, 1); gl.viewport(0, 0, 1, 1);
    const batch = !paced ? 4 : r.brisk ? 3 : 1;
    let ran = 0;
    while (ran < batch && idx < jobs.length) {
      const [p, fbo, o] = jobs[idx++];
      const id = `${key}:${jobs.length}:${idx}:${o}`;
      if (doneSet.has(id)) continue;
      doneSet.add(id); ran++;
      if (control) control.clipControlEXT(control.LOWER_LEFT_EXT, o & 16 ? control.ZERO_TO_ONE_EXT : control.NEGATIVE_ONE_TO_ONE_EXT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.colorMask(true, true, true, !(o & 256));
      if (o & 1) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(o & 64 ? gl.LEQUAL : r.nearer); } else gl.disable(gl.DEPTH_TEST);
      gl.depthMask(!(o & 32));
      if (o & 2) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); } else gl.disable(gl.CULL_FACE);
      if (o & 4) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      if (o & 8) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
      else if (o & 128) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE); }
      else gl.disable(gl.BLEND);
      gl.useProgram(p.p); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (idx < jobs.length && paced) { if (ran) r.sent(); pipeTimer = setTimeout(step, r.brisk ? 20 : 6); return; }
    if (ran) gl.flush();
    if (idx < jobs.length) pipeTimer = setTimeout(step, 4);
    else { r._warmKey = key; stopWarmPipes(); }
  };
  warmState = { cleanup, pause(ms) { if (!paced) return; clearTimeout(pipeTimer); pipeTimer = setTimeout(step, ms); } };
  pipeTimer = setTimeout(step, paced ? 25 : 0);
}
// The track as a whole, for the new graphics: comes once, after loading. The game waits until everything has been made from it.
async function build({ track, gate }) { stopWarmPipes(); awaitingTrack = false; const g = new Int32Array(gate); let woke = false; const wake = () => { if (woke) return; woke = true; Atomics.store(g, 0, 1); Atomics.notify(g, 0); }, open = why => { wake(); startLoop(); postMessage({ cmd: 'ready', why }); }; try { while (queue.length) { const { src, k } = queue.shift(), s = src.slots[k]; writes(s, src); undo = null; latest = picture(s); free(src, k); } if (r.setTrack) { if (latest) r.readRegs(latest.regs); const reused = await r.setTrack(track); warm(reused, wake); } open(); } catch (e) { r.track = null; r.failed = true; postMessage({ cmd: 'plain', message: e.message }); if (latest) r.render(latest); open(e.message); } } // (when it fails, the original's pictures are shown)
// The first pictures with everything in them take long: the graphics card's driver finishes its programs only when they are used, and the sky, the clouds and the reflections are made for the first time. So some are drawn before the game goes on, of the picture that came just before the track (its block of memory stays as it is, for the game waits); the later ones take turns with what is not made for every picture, see render() in scene.js
function warm(reused = false, wake) { if (!latest) return; const t = (performance.timeOrigin + performance.now() - began) / 1000, n = reused ? 2 : 6; for (let i = 0; i < n; i++) { latest.time = t + i / 120; r.render(latest); } wake?.(); const { gl } = r; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); } // (reading a point waits until all of it is drawn; finish() does not)
const free = (src, k) => { Atomics.store(src.state, k, 0); Atomics.notify(src.state, 0); };
const began = performance.timeOrigin + performance.now();
function draw({ src, k, due }) { const s = src.slots[k], h = s.head, t0 = performance.now(); writes(s, src); const p = latest = picture(s); p.time = ((due || performance.timeOrigin + t0) - began) / 1000; r.render(p);
  if (undo) { for (const [i, w] of undo.reverse()) { words.set(w, i); r.touch(i * 4, 32); } undo = null; } const info = { cmd: 'picture', renders: h[H.RENDERS], vblanks: h[H.VBLANKS], between: h[H.BETWEEN] }; free(src, k); const ms = performance.now() - t0; stat.shown++; stat.between += info.between; stat.ms += ms; stat.worst = Math.max(stat.worst, ms); postMessage(info); }
const skip = ({ src, k }) => { writes(src.slots[k], src); undo = null; free(src, k); stat.skipped++; };
// the game's own picture where a wider one is shown instead: only its changes of the graphics memory count
const pass = ({ src, k }) => { writes(src.slots[k], src); undo = null; free(src, k); }, hidden = p => p.src.slots[p.k].head[H.HIDDEN];
function skipBetween(p) { if (hidden(p)) return pass(p); if (p.src.slots[p.k].head[H.BETWEEN]) { free(p.src, p.k); stat.skipped++; } else skip(p); }
// One picture per refresh, in order. Times of pictures and refreshes drift against each other (59.94 against 60 or 120 Hz), so a picture is only repeated or left out when it is off by most of a refresh.
function refresh(t) { if (!active) return; rafId = requestAnimationFrame(refresh); try { const now = performance.timeOrigin + t; if (last && t - last < 100) { seen.push(t - last); if (seen.length >= 60) { period = seen.sort((a, b) => a - b)[30]; seen = []; } } if (last) stat.gap = Math.max(stat.gap, t - last); last = t; while (queue.length && hidden(queue[0]) && queue[0].due < now + period * 0.75) pass(queue.shift()); if (!queue.length) { if (now - shownAt < 200) stat.repeated++; return; }
    if (queue[0].due > now + period * 0.75) { if (queue[0].due > now + 200) queue[0].due = 0; else { stat.repeated++; return; } } while (queue.length > 1 && (hidden(queue[0]) || queue[0].due < now - period * 0.75 && queue[1].due < now + period * 0.75)) skipBetween(queue.shift()); if (hidden(queue[0])) { pass(queue.shift()); stat.repeated++; return; } draw(queue.shift()); shownAt = now; } catch (e) { fail(e); } }
// a browser that has to draw without a graphics card is far too slow for the new graphics
const software = () => { const g = new OffscreenCanvas(1, 1).getContext('webgl2'), x = g?.getExtension('WEBGL_debug_renderer_info'); return !!x && /swiftshader|llvmpipe|softpipe|basic render/i.test(g.getParameter(x.UNMASKED_RENDERER_WEBGL)); };
const fail = e => postMessage({ cmd: 'error', message: e.message, stack: e.stack });
function take(src, k) { if (!active) return; try { const due = src.slots[k].due[0], p = { src, k, due }; if (!due) { while (queue.length) skipBetween(queue.shift()); if (awaitingTrack) { const s = src.slots[k]; writes(s, src); undo = null; latest = picture(s); free(src, k); return; } draw(p); return; } const early = due - performance.timeOrigin - performance.now(); const h = hidden(p); if (early < 0 && !h) stat.tardy++; if (margins.length < 400 && !h) margins.push(src.slots[k].head[H.BETWEEN], early); let i = queue.length; while (i > 0 && queue[i - 1].due > due) i--; queue.splice(i, 0, p); } catch (e) { fail(e); } } // without a time (loading, tests): at once
function attachPorts(ports) { for (const port of ports ?? []) { attached.push(port); let src; port.onmessage = ({ data: d }) => { if (d.slots) { src = source(d); if (src.whole) game = src; } else if (d.track) build(d); else take(src, d); }; } }
function startLoop() { cancelAnimationFrame(rafId); clearInterval(timerId); active = true; last = 0; rafId = requestAnimationFrame(refresh); timerId = setInterval(() => { const early = margins.filter((_, i) => i & 1).sort((a, b) => a - b); if (game && early.length > 20) Atomics.store(game.state, game.slots.length + 1, Math.round(early[Math.floor(early.length * 0.04)] * 100) || 1); if (r.pace) r.pace(period, stat); postMessage({ cmd: 'painted', ...stat, margins: margins.splice(0), hz: 1000 / period, scale: r.scale, gpu: r.took, clock: r.wx?.clock, rain: r.wx?.rain, draws: r.stats.draws, uploads: r.stats.uploads, sharpening: r.textures?.enlarger?.left ?? 0 }); for (const k in stat) stat[k] = 0; r.stats.draws = r.stats.uploads = 0; }, 1000); }
const cancelRelease = () => { clearTimeout(releaseTimer); releaseTimer = 0; };
function scheduleRelease(ms = 30000) {
  cancelRelease();
  if (!r?.releaseSteps) return;
  releaseTimer = setTimeout(() => {
    releaseTimer = 0;
    if (active || !r?.releaseSteps) return;
    const steps = r.releaseSteps();
    const next = () => {
      releaseTimer = 0;
      if (active || !steps.length) return;
      steps.shift()();
      r.gl?.flush?.();
      if (steps.length) releaseTimer = setTimeout(next, 50);
    };
    next();
  }, ms);
}
function goIdle() { stopWarmPipes(); awaitingTrack = false; active = false; cancelAnimationFrame(rafId); clearInterval(timerId); for (const p of attached.splice(0)) { p.onmessage = null; p.close(); } queue.length = 0; latest = null; game = null; undo = null; r?.idle?.(); }
if (globalThis.WorkerGlobalScope && self.name === 'painter') { let chain = Promise.resolve(); const handle = async m => { try {
  if (m.cmd === 'idle') { goIdle(); scheduleRelease(30000); return; }
  if (m.cmd === 'prewarm') { cancelRelease(); if (m.graphics === 'new' || m.graphics === 'poster') try { if (software()) throw 0; const Gfx = await loadGfx(m.graphics); r = new Gfx(m.canvas, vram, { ...m.options, prewarm: true }); if (r.clouds) { r.clouds.onTested = d => postMessage({ cmd: 'cloudSpeed', ...d }); r.clouds.onSeed = seed => postMessage({ cmd: 'cloudSeed', seed }); } if (m.sky) r.prewarmSky?.(m.sky); if (!r.printed) r.displays?.warm(r.canvas.height); startWarmPipes(true); } catch { r = null; postMessage({ cmd: 'prewarmFailed' }); } return; }
  if (m.cmd === 'pausePrewarm') { if (!active) { r?.pausePrewarm?.(m.ms, m.brisk); warmState?.pause(m.ms); } return; }
  if (m.cmd === 'prewarmSky') { if (!active) r?.prewarmSky?.(m.sky); return; }
  if (m.cmd === 'prewarmWeather') { if (!active && r?.forecast) { stopWarmPipes(); r.options = { ...r.options, weather: m.weather }; r.forecast(m.weather, true); if (m.sky) r.prewarmSky?.(m.sky); r.prewarm?.(); startWarmPipes(true); } return; }
  if (m.cmd === 'start') { cancelRelease(); goIdle(); const c = r?.canvas; if (c && m.size && (c.width !== m.size[0] || c.height !== m.size[1])) { c.width = m.size[0]; c.height = m.size[1]; } r?.ensureReady?.(); if (r && r.only !== undefined) { r.only = m.options?.inks; r.set = null; } if (r?.forecast) { r.options = m.options; r.forecast(m.options?.weather); } vram.fill(0); r?.touch?.(0, 0x800000); r?.textures?.enlarger?.spawn?.(); last = 0; seen = []; shownAt = 0; margins.length = 0; for (const k in stat) stat[k] = 0; if (r) { r.stats.draws = r.stats.uploads = 0; } awaitingTrack = !!r?.setTrack; active = true; attachPorts(m.ports); if (!awaitingTrack) startLoop(); else startWarmPipes(false); return; }
  if (m.size) { const c = r?.canvas; if (c && (c.width !== m.size[0] || c.height !== m.size[1])) { c.width = m.size[0]; c.height = m.size[1]; } return; }
  if (m.canvas) { if (m.graphics === 'new' || m.graphics === 'poster') try { if (software()) throw new Error('there is no graphics card that the browser can use'); const Gfx = await loadGfx(m.graphics); r = new Gfx(m.canvas, vram, m.options); if (r.clouds) { r.clouds.onTested = d => postMessage({ cmd: 'cloudSpeed', ...d }); r.clouds.onSeed = seed => postMessage({ cmd: 'cloudSeed', seed }); } } catch (e) { postMessage({ cmd: 'plain', message: e.message }); } r ??= new Renderer(m.canvas, vram, m.options?.exact ? { exact: true } : {}); awaitingTrack = !!r?.setTrack; active = true; if (!awaitingTrack) startLoop(); else startWarmPipes(false); }
  attachPorts(m.ports); } catch (e) { fail(e); } }; onmessage = ({ data: m }) => { chain = chain.then(() => handle(m)); }; }
