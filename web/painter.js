// The pictures are drawn in this worker. The game's own worker never returns to the event loop, and browsers do not reliably show what is drawn from such a worker.
// Pictures arrive in blocks of shared memory (ta.js), from the game and from the engines that draw the pictures in between (between.js), each with the time it is meant for. At every refresh of the screen the one that is due is drawn.
import { Renderer } from './render.js'; import { Scene } from './scene.js'; import { Poster } from './poster.js'; import { H, view, picture } from './ta.js';
const vram = new Uint8Array(0x800000), queue = [], attached = []; let r, game, latest, period = 1000 / 60, last = 0, seen = [], shownAt = 0, rafId = 0, timerId = 0, releaseTimer = 0, active = false; const stat = { shown: 0, repeated: 0, skipped: 0, ms: 0, worst: 0, between: 0, tardy: 0, gap: 0 }; const margins = []; // tardy: arrived after their time; gap: longest time between two refreshes; margins: how early pictures in between and others arrived
function source({ slots, state, vram: whole }) { return { state: new Int32Array(state), whole: whole && new Uint8Array(whole), slots: slots.map(view) }; }
// changes of the graphics memory that come with a picture. What a picture in between wrote is taken back afterwards: the game itself will write it, or not.
const words = new Uint32Array(vram.buffer); let undo = null;
function writes(s, src) { const h = s.head; if (h[H.FULL]) { const w = src.whole, F = src.slots.length, a = new BigUint64Array(w.buffer), b = new BigUint64Array(vram.buffer); for (let p = 0; p < 2048; p++) for (let i = p << 9, e = i + 512; i < e; i++) if (a[i] !== b[i]) { b.set(a.subarray(p << 9, p + 1 << 9), p << 9); r.touch(p << 12, 4096); break; } Atomics.store(src.state, F, 0); Atomics.notify(src.state, F); }
  undo = h[H.BETWEEN] && h[H.WRITES] ? [] : null; for (let k = 0, q = 0; k < h[H.WRITES]; k++, q += 9) { const a = s.writes[q]; if (a >= 0x800000) continue; const i = a >> 2; let same = true; for (let j = 0; j < 8; j++) if (words[i + j] !== s.writes[q + 1 + j]) { same = false; break; } if (same) continue; undo?.push([i, words.slice(i, i + 8)]); for (let j = 0; j < 8; j++) words[i + j] = s.writes[q + 1 + j]; r.touch(a, 32); } }
// The track as a whole, for the new graphics: comes once, after loading. The game waits until everything has been made from it.
async function build({ track, gate }) { const g = new Int32Array(gate), open = why => { Atomics.store(g, 0, 1); Atomics.notify(g, 0); postMessage({ cmd: 'ready', why }); }; try { while (queue.length) { const { src, k } = queue.shift(), s = src.slots[k]; writes(s, src); undo = null; latest = picture(s); free(src, k); } if (r.setTrack) { if (latest) r.readRegs(latest.regs); const reused = await r.setTrack(track); warm(reused); } open(); } catch (e) { r.track = null; r.failed = true; postMessage({ cmd: 'plain', message: e.message }); if (latest) r.render(latest); open(e.message); } } // (when it fails, the original's pictures are shown)
// The first pictures with everything in them take long: the graphics card's driver finishes its programs only when they are used, and the sky, the clouds and the reflections are made for the first time. So some are drawn before the game goes on, of the picture that came just before the track (its block of memory stays as it is, for the game waits); the later ones take turns with what is not made for every picture, see render() in scene.js
function warm(reused = false) { if (!latest) return; const t = (performance.timeOrigin + performance.now() - began) / 1000, n = reused ? 2 : 6; for (let i = 0; i < n; i++) { latest.time = t + i / 120; r.render(latest); } const { gl } = r; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); } // (reading a point waits until all of it is drawn; finish() does not)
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
function take(src, k) { if (!active) return; try { const due = src.slots[k].due[0], p = { src, k, due }; if (!due) { while (queue.length) skipBetween(queue.shift()); draw(p); return; } const early = due - performance.timeOrigin - performance.now(); const h = hidden(p); if (early < 0 && !h) stat.tardy++; if (margins.length < 400 && !h) margins.push(src.slots[k].head[H.BETWEEN], early); let i = queue.length; while (i > 0 && queue[i - 1].due > due) i--; queue.splice(i, 0, p); } catch (e) { fail(e); } } // without a time (loading, tests): at once
function attachPorts(ports) { for (const port of ports ?? []) { attached.push(port); let src; port.onmessage = ({ data: d }) => { if (d.slots) { src = source(d); if (src.whole) game = src; } else if (d.track) build(d); else take(src, d); }; } }
function startLoop() { active = true; rafId = requestAnimationFrame(refresh); clearInterval(timerId); timerId = setInterval(() => { const early = margins.filter((_, i) => i & 1).sort((a, b) => a - b); if (game && early.length > 20) Atomics.store(game.state, game.slots.length + 1, Math.round(early[Math.floor(early.length * 0.04)] * 100) || 1); if (r.pace) r.pace(period, stat); postMessage({ cmd: 'painted', ...stat, margins: margins.splice(0), hz: 1000 / period, scale: r.scale, gpu: r.took, clock: r.wx?.clock, rain: r.wx?.rain, draws: r.stats.draws, uploads: r.stats.uploads, sharpening: r.textures?.enlarger?.left ?? 0 }); for (const k in stat) stat[k] = 0; r.stats.draws = r.stats.uploads = 0; }, 1000); }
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
function goIdle() { active = false; cancelAnimationFrame(rafId); clearInterval(timerId); for (const p of attached.splice(0)) { p.onmessage = null; p.close(); } queue.length = 0; latest = null; game = null; undo = null; r?.idle?.(); }
if (globalThis.WorkerGlobalScope && self.name === 'painter') { onmessage = ({ data: m }) => { try {
  if (m.cmd === 'idle') { goIdle(); scheduleRelease(30000); return; }
  if (m.cmd === 'prewarm') { cancelRelease(); if (m.graphics === 'new' || m.graphics === 'poster') try { if (software()) throw 0; r = new (m.graphics === 'poster' ? Poster : Scene)(m.canvas, vram, { ...m.options, prewarm: true }); if (r.clouds) { r.clouds.onTested = d => postMessage({ cmd: 'cloudSpeed', ...d }); r.clouds.onSeed = seed => postMessage({ cmd: 'cloudSeed', seed }); } if (m.sky) r.prewarmSky?.(m.sky); } catch { r = null; postMessage({ cmd: 'prewarmFailed' }); } return; }
  if (m.cmd === 'pausePrewarm') { if (!active) r?.pausePrewarm?.(m.ms); return; }
  if (m.cmd === 'prewarmSky') { if (!active) r?.prewarmSky?.(m.sky); return; }
  if (m.cmd === 'prewarmWeather') { if (!active && r?.forecast) { r.options = { ...r.options, weather: m.weather }; r.forecast(m.weather, true); if (m.sky) r.prewarmSky?.(m.sky); r.prewarm?.(); } return; }
  if (m.cmd === 'start') { cancelRelease(); goIdle(); const c = r?.canvas; if (c && m.size && (c.width !== m.size[0] || c.height !== m.size[1])) { c.width = m.size[0]; c.height = m.size[1]; } r?.ensureReady?.(); if (r && r.only !== undefined) { r.only = m.options?.inks; r.set = null; } if (r?.forecast) { r.options = m.options; r.forecast(m.options?.weather); } vram.fill(0); r?.touch?.(0, 0x800000); r?.textures?.enlarger?.spawn?.(); last = 0; seen = []; shownAt = 0; margins.length = 0; for (const k in stat) stat[k] = 0; if (r) { r.stats.draws = r.stats.uploads = 0; } attachPorts(m.ports); startLoop(); return; }
  if (m.size) { const c = r?.canvas; if (c && (c.width !== m.size[0] || c.height !== m.size[1])) { c.width = m.size[0]; c.height = m.size[1]; } return; }
  if (m.canvas) { if (m.graphics === 'new' || m.graphics === 'poster') try { if (software()) throw new Error('there is no graphics card that the browser can use'); r = new (m.graphics === 'poster' ? Poster : Scene)(m.canvas, vram, m.options); if (r.clouds) { r.clouds.onTested = d => postMessage({ cmd: 'cloudSpeed', ...d }); r.clouds.onSeed = seed => postMessage({ cmd: 'cloudSeed', seed }); } } catch (e) { postMessage({ cmd: 'plain', message: e.message }); } r ??= new Renderer(m.canvas, vram, m.options?.exact ? { exact: true } : {}); startLoop(); }
  attachPorts(m.ports); } catch (e) { fail(e); } }; }
