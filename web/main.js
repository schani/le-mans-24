// The page: disc selection, menu, input, picture and sound output. The game itself runs in worker.js.
import './isolate.js'; import { MenuSound } from './music.js'; import { setOf, lettersOf } from './inks.js'; import { css, reads } from './sign.js'; import { tracks, cars, settings, fields, turn, options } from './settings.js'; import { Controllers, ASSIGNABLE, sourceName } from './controller.js'; import * as kept from './kept.js'; import { Selection, KEYBOARD } from './select.js'; import { M, SIZE as MOTORS, WORKERS } from './motors.js';
const $ = id => document.getElementById(id), fail = m => { $('error').textContent = m; $('error').hidden = !m; };
const NO_SHARED = 'The game needs shared memory, and the browser does not allow it here. If this is a private window, try a normal one.';
const CTL = { WAKE: 0, BUTTONS: 1, AXES: 2, STATE: 3, WPOS: 4, RPOS: 5, AUDIO: 6, WIDE: 8, RESCUE: 9, STEER: 10, GAS: 11, BRAKE: 12, HANDBRAKE: 13, DEVICE: 14, SHIFT: 15 }, RING = 16384;
let source, worker, unpacker, painter, painterMode = null, C, CF, ring, audio, gain, running = null, info, shown = 0;
const saved = (() => { try { return JSON.parse(localStorage.setup ?? '{}'); } catch { return {}; } })();
const music = new MenuSound(saved);
// ---- disc
function newWorker() { worker?.terminate(); worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' }); worker.onmessage = ({ data }) => on[data.cmd](data); worker.onerror = e => on.error({ message: e.message || 'The game could not be loaded.' }); return new Promise(r => { on.disc = d => { r(d); }; worker.postMessage({ cmd: 'disc', ...source }); }); }
async function useDisc(files, remote, disc) { music.reset(); $('missing').hidden = true; fail(''); stopUnpacking(); painter?.terminate(); painter = null; painterMode = null; source = { files, remote, kept: disc?.extents }; info = null; posters.close(); $('menu').hidden = false; $('discText').textContent = 'Reading the disc…'; info = await newWorker(); dirty = false; $('unpacked').hidden = true; $('disc').className = 'done'; $('discText').textContent = disc?.name ?? files.find(f => SHEET.test(f.name))?.name; $('pickLabel').firstChild.data = 'Change'; menu();
  if (disc && !disc.old) disc.old = await kept.store({ name: disc.name, extents: disc.extents, data: disc.data }); $('forget').hidden = !disc?.old; }
const useKept = disc => useDisc([new File([disc.data], disc.name)], false, disc), SHEET = /\.(cue|gdi)$/i, ARCHIVE = /\.(7z|zip)$/i;
// one archive: unpacked in the background, once; the browser remembers what the game needs of it
function stopUnpacking() { unpacker?.terminate(); unpacker = null; $('unpacked').hidden = true; }
function useArchive(file, remote) { fresh(); fail(''); stopUnpacking(); const say = part => { $('unpacked').value = part; $('discText').textContent = `Unpacking ${file.name}: ${Math.floor(part * 100)} %. This is needed only once.`; }, no = why => { stopUnpacking(); fresh(); fail(why); }; $('disc').className = 'busy'; $('pickLabel').firstChild.data = 'Choose another file'; $('forget').hidden = true; $('unpacked').hidden = false; say(0); unpacker = new Worker(new URL('unpack.js', import.meta.url), { type: 'module' });
  unpacker.onmessage = ({ data: m }) => { if (m.part != null) say(m.part); else if (m.error) no(m.error); else useKept({ name: file.name, extents: m.extents, data: m.data }); }; unpacker.onerror = e => no(e.message || 'The archive could not be unpacked.'); unpacker.postMessage(remote ? { url: '/disc/' + encodeURIComponent(file.name), size: file.size } : { file }); }
// nothing chosen yet, or no longer
const help = $('discText').innerHTML; function fresh() { music.reset(); source = null; self.tables = info = null; posters.close(); painter?.terminate(); painter = null; painterMode = null; $('menu').hidden = false; worker?.terminate(); $('disc').className = ''; $('discText').innerHTML = help; $('pickLabel').firstChild.data = 'Choose file'; $('forget').hidden = true; }
$('forget').onclick = () => $('remove').showModal();
$('cancel').onclick = () => $('remove').close();
$('erase').onclick = async () => { $('remove').close(); $('sheet').close(); fresh(); await kept.forget(); $('pick').focus(); };
$('change').onclick = () => $('pick').click();
const choose = files => { files = [...files]; if (!files.length) return; for (const d of document.querySelectorAll('dialog[open]')) d.close(); if (files.some(f => SHEET.test(f.name))) return useDisc(files, false); const a = files.find(f => ARCHIVE.test(f.name)) ?? (files.length === 1 && !/\.(bin|raw)$/i.test(files[0].name) ? files[0] : null); if (a) useArchive(a, false); else fail('Please choose the .7z or .zip file, or the .cue file together with all .bin files.'); };
$('pick').onchange = e => { choose(e.target.files); e.target.value = ''; }; addEventListener('dragover', e => { e.preventDefault(); $('disc').classList.add('over'); }); addEventListener('dragleave', () => $('disc').classList.remove('over')); addEventListener('drop', e => { e.preventDefault(); $('disc').classList.remove('over'); if (!running) choose(e.dataTransfer.files); });
// ---- the posters and their settings
function menu() { settings(info, saved); self.tables = info; choice.begin('track'); worker.postMessage({ cmd: 'menuSound', kept: source.kept }); }
const inks = () => saved.graphics === 'poster' ? saved.inks : 'track';
function start() { settings(info, saved); store(); $('volume').value = saved.volume; return race(options(saved)); }
const posters = new Selection($('posters'), $('still'), $('spoken'), {
  start, back: openSheet, music: toggleMusic, tap: key => music.tap(key), sheetKey(k) { if (dialog()) navigate(new Set([k])); else posters.key(k); },
  chosen(track, car) { saved.track = tracks(info.tracks[track]); saved.car = cars(info.cars[car]); store(); },
  adjust(id, d) { turn(saved, id, d); store(); if (id === 'gears') showPad(true); },
  failed(message) { music.show(false); console.warn(message); $('menu').hidden = false; fail('This browser cannot draw the racing posters. Use a browser with OffscreenCanvas and WebGL 2 and turn on hardware acceleration.'); }
});
const choice = {
  names() { const g = document.body.classList.contains('pad') && pads.current(); if (!g) return KEYBOARD; const l = pads.layout(g), n = p => sourceName(g, l[p]).replace(/^(D-pad|Button|Axis) /, ''); return { ...KEYBOARD, a: n('a'), b: n('b'), prev: n('prev'), next: n('next'), start: n('start') }; },
  begin(screen) { if (!Selection.able()) return posters.on.failed('No OffscreenCanvas'); music.show(true); posters.screen = screen; $('menu').hidden = true; posters.show({ source, tables: { tracks: info.tracks, cars: info.cars }, chosen: saved, fields: fields(saved), names: this.names() }); }
};
function openSheet() { if (!dialog()) { $('weatherChange').textContent = ''; lines(); $('sheet').showModal(); } }
function lines(focus) {
  const [paper, ink, a, b, , hot] = lettersOf(setOf(saved.track.split(' ')[0], inks()));
  for (const [name, colour] of Object.entries({ paper, ink, a, b, hot, type: reads(ink, paper, a) })) document.body.style.setProperty('--' + name, css(colour));
  $('lines').replaceChildren(...fields(saved, true).map(f => {
    const b = document.createElement('button'), value = document.createElement('span');
    b.dataset.id = f.id; value.textContent = (f.first ? '  ' : '‹ ') + f.text + (f.last ? '  ' : ' ›'); b.append(f.label, value);
    b.onclick = e => change(b, e.detail ? (e.clientX - b.getBoundingClientRect().left < b.offsetWidth * 0.68 ? -1 : 1) : f.last ? -1 : 1);
    return b;
  }));
  if (focus) $('lines').querySelector('[data-id=' + focus + ']').focus();
}
function change(b, d) { const id = b.dataset.id; if (!id) return; const changed = turn(saved, id, d); music.level(); store(); lines(id);
  if (changed.includes('weather')) {
    const note = $('weatherChange'); note.textContent = 'Weather changed to Dry'; clearTimeout(change.end); change.end = setTimeout(() => { note.textContent = ''; }, 1800);
  }
  posters.send({ cmd: 'settings', saved, inks: inks(), changed }); }
$('controls').onclick = () => { showPad(true); $('guide').showModal(); };
$('sheet').onclose = () => posters.send({ cmd: 'closed' });
$('done').onclick = () => $('sheet').close(); $('return').onclick = () => $('guide').close();
addEventListener('keydown', e => {
  if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !posters.open || pads.assigning) return;
  toggleMusic();
});
function toggleMusic() {
  saved.music = !saved.music; music.level(); store();
  if ($('sheet').open) lines(document.activeElement.dataset.id);
  $('spoken').textContent = saved.music ? 'Music on' : 'Music off';
}
addEventListener('click', e => { const b = e.target.closest?.('dialog button'); if (b) music.tap(['return', 'cancel', 'done', 'assignDone'].includes(b.id) ? 'b' : b.dataset.id ? 'move' : 'a'); }, true);
const store = () => { try { localStorage.setup = JSON.stringify(saved); } catch { /* private window */ } };
// ---- race
// Size of the picture. o.wide: it fills the window, from 4:3 up to 2.4:1, otherwise 4:3 as in the original; o.lines: its height, 0: that of the window; o.exact: the console's 480 lines, each a whole number of pixels high, and at least as large as the window (the browser makes it fit). (Tests give width and height themselves.)
function shape(o) { if (o.width) return { width: o.width, height: o.height, wide: o.wide ? Math.max(1, o.width / o.height * 0.75) : 1 }; const wide = o.wide ? Math.max(1, Math.min(1.8, innerWidth / innerHeight * 0.75)) : 1, high = Math.min(innerHeight, innerWidth * 0.75 / wide) * devicePixelRatio, height = o.exact ? 480 * Math.max(1, Math.min(8, Math.ceil(high / 480 - 0.02))) : o.lines || Math.max(480, Math.min(2160, Math.round(high))); return { width: Math.round(height * 4 / 3 * wide), height, wide }; }
function fit() { if (!running) return; const s = shape(running); $('screen').style.setProperty('--wide', s.wide); C[CTL.WIDE] = Math.round(s.wide * 10000); painter?.postMessage({ size: [s.width, s.height] }); }
addEventListener('resize', () => { clearTimeout(fit.soon); fit.soon = setTimeout(fit, 150); });
async function race(o) {
  music.show(false);
  if (!self.crossOriginIsolated) { posters.close(); $('menu').hidden = false; return fail(NO_SHARED); } fail(''); if (posters.open) { if (o.test) { posted = true; posters.close(); } else { posted = true; await posters.leave(); } } $('menu').hidden = true; $('race').hidden = false; $('loading').hidden = false; $('loading').textContent = 'Loading the track…'; building = o.graphics === 'new' || o.graphics === 'poster'; $('pause').hidden = true;
  const s = shape(o), mode = o.test ? null : `${o.graphics}:${o.options?.exact ? 1 : 0}:${o.options?.textures?.store ?? ''}`, reuse = !!(painter && mode && painterMode === mode);
  if (!reuse) { const c = $('screen').cloneNode(); c.width = s.width; c.height = s.height; $('screen').replaceWith(c); c.focus(); } else $('screen').focus();
  running = o; { const w = /^\s*#\s*weather\s+(\w+)(?:\s+(\d+))?/m.exec(o.ini); if (w && o.graphics === 'new') o.options = { ...o.options, weather: { kind: w[1], seed: +(w[2] ?? 1) } }; } o.manual = /^# gears manual$/m.test(o.ini); o.sim = /^\s*#\s*sim\s+new\b/m.test(o.ini); // (comments for the game, see Engine.gears / worker.js)
  C = new Int32Array(new SharedArrayBuffer(64)); CF = new Float32Array(C.buffer); ring = new SharedArrayBuffer(RING * 4); motors.reset(o); C[CTL.AXES] = 0x80800000 | 0; C[CTL.DEVICE] = 1; pads.hold(); if (!o.test) await sound(); if (dirty) await newWorker(); dirty = true;
  const { port1, port2 } = new MessageChannel();
  const smooth = o.smooth ?? (o.test ? 1 : Math.max(1, Math.min(8, Math.round(hz / 29.97)))), ports = [port2], jobs = []; stopHelpers(); for (let k = Math.min(o.wide ? smooth : smooth - 1, smooth > 4 ? 3 : 2); k > 0; k--) { const j = new MessageChannel(), p = new MessageChannel(), w = new Worker(new URL('between.js', import.meta.url), { type: 'module', name: 'between' }); w.onmessage = ({ data }) => on[data.cmd](data); w.onerror = e => on.error({ message: e.message || 'between.js could not be loaded.' }); w.postMessage({ jobs: j.port2, pictures: p.port1 }, [j.port2, p.port1]); helpers.push(w); jobs.push(j.port1); ports.push(p.port2); }
  if (reuse) { painter.postMessage({ cmd: 'start', ports, size: [s.width, s.height], options: o.options }, ports); }
  else { const canvas = $('screen').transferControlToOffscreen(); painter?.terminate(); painter = new Worker(new URL('painter.js', import.meta.url), { type: 'module', name: 'painter' }); painterMode = mode; painter.onmessage = ({ data }) => on[data.cmd](data); painter.onerror = e => on.error({ message: e.message || 'The renderer could not be loaded.' }); painter.postMessage({ canvas, ports, graphics: o.graphics, options: o.options }, [canvas, ...ports]); }
  fit();
  worker.postMessage({ cmd: 'start', ini: o.ini, port: port1, ctl: C.buffer, ring, smooth, jobs, graphics: o.graphics, motors: motors.shared.buffer, pack: !!o.pack, rtc: Math.floor(Date.now() / 1000) + 631152000 >>> 0, ...o.test && { test: o.test, rtc: o.test.rtc } }, [port1, ...jobs]); }
// the simulated motors (motor.js): their workers start when they are first needed; from then on the choice is only a word in shared memory
const motors = { workers: [], reset(o) { for (const w of this.workers.splice(0)) w.terminate(); this.count = Math.max(1, Math.min(WORKERS, Math.round((navigator.hardwareConcurrency ?? 4) / 4))); this.shared = new Int32Array(new SharedArrayBuffer(MOTORS)); this.rings = Array.from({ length: this.count }, () => new SharedArrayBuffer(RING * 8)); if (o.motors === 'simulated') this.choose(true); },
  choose(on) { if (on && !this.workers.length) { this.shared[M.WORKERS] = this.count; this.workers = this.rings.map((ring, me) => { const w = new Worker(new URL('motor.js', import.meta.url), { type: 'module', name: 'motor' }); w.onerror = e => { console.warn('The simulated motors are not available: ' + (e.message || 'motor.js could not be loaded.')); this.shared[M.ON] = 0; }; w.postMessage({ shared: this.shared.buffer, ring, me }); return w; }); } if (this.shared) this.shared[M.ON] = on ? 1 : 0; } };
function chooseMotors(value) { saved.motors = value; store(); $('motorsNow').value = value; if (running) { running.motors = value; motors.choose(value === 'simulated'); } }
$('motorsNow').onchange = () => chooseMotors($('motorsNow').value);
const helpers = [], stopHelpers = () => { for (const w of helpers.splice(0)) w.terminate(); }; let hz = 60, spans = []; // hz: refreshes of the screen per second, measured
let building = false; // the new graphics are not ready yet
let dirty = false; // the worker has run a race and must be replaced
async function sound() { audio ??= new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' }); audio.resume(); if (!gain) { await audio.audioWorklet.addModule(new URL('sound-output.js', import.meta.url)); gain = audio.createGain(); gain.connect(audio.destination); } gain.gain.value = $('volume').value ** 2; sound.node?.disconnect(); sound.node = new AudioWorkletNode(audio, 'game-sound', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { ctl: C.buffer, ring, motors: motors.shared.buffer, rings: motors.rings } }); sound.node.connect(gain); await Promise.race([audio.resume(), new Promise(r => setTimeout(r, 300))]); audible(); }
// Browsers allow sound only after a click or a key press on the page; a controller does not count. Without sound the game runs by the computer's clock.
function audible() { const ok = audio?.state === 'running'; if (C) C[CTL.AUDIO] = ok ? 1 : 0; $('soundHint').hidden = ok || !audio; } function allowSound() { if (running && $('pause').hidden && audio?.state === 'suspended') audio.resume().then(audible); } addEventListener('pointerdown', allowSound); addEventListener('keydown', allowSound);
const on = {
  menuSound(data) { $('missing').hidden = !!data.track; music.load(data); },
  loading({ part }) { if (info || running) return; $('unpacked').hidden = false; $('unpacked').value = part; $('discText').textContent = `Loading the engine: ${Math.floor(part * 100)} %`; },
  picture({ renders, vblanks }) { self.pictures = renders; self.vblanks = vblanks; shown++; if (!building) { $('loading').hidden = true; posters.gone(); } }, racing() { self.racing = true; if (running?.manual) { const g = document.body.classList.contains('pad') && pads.current(), n = p => sourceName(g, pads.layout(g)[p]); hint(g ? `Manual gears: ${n('next')} up, ${n('prev')} down` : 'Manual gears: S up, X down', 6000); } if (building) { $('loading').textContent = 'Preparing the graphics…'; posters.loading('Preparing the graphics'); } }, ready({ why }) { building = false; $('loading').hidden = true; posters.gone(); if (why) console.warn('The new graphics are not available: ' + why); }, plain({ message }) { if (running) { running.wide = false; fit(); } self.fallen = message; console.warn('The new graphics are not available: ' + message); }, paused() {}, end() { dirty = false; quit(); }, rumble({ word, stop }) { if (running && $('pause').hidden) pads.rumble(word, stop); },
  painted(p) { self.painted = p; }, helped(h) { const l = self.helped ??= []; l.push(h); if (l.length > 40) l.shift(); },
  stat(s) { s.fps = shown * 1000 / (performance.now() - (on.since ?? 0)); on.since = performance.now(); shown = 0; self.stat = s; const p = self.painted; $('stat').textContent = `${s.fps.toFixed(0)} pictures/s   speed ${(s.speed * 100).toFixed(1)} %   processor ${s.busy.toFixed(0)} %   sound ${s.sound.toFixed(0)} ms ahead, ${s.gaps} gaps${p?.shown ? `   drawing ${(p.ms / p.shown).toFixed(1)} ms${p.gpu ? ` + graphics card ${p.gpu.toFixed(1)} ms at ${Math.round(p.scale * 100)} %` : ''}, ${p.repeated} repeated, ${p.skipped} left out` : ''}`; }, test(t) { self.testResult = t; },
  error(e) { console.error(e.stack ?? e.message); self.lastError = e.message; posted = false; quit(); if (!info) fresh(); fail(e.message); } };
function pause(p, why) { if (!running || !self.racing) return; Atomics.store(C, CTL.STATE, p ? 1 : 0); Atomics.notify(C, CTL.STATE); $('pause').hidden = !p; $('motorsNow').value = running.motors ?? 'original'; $('lost').hidden = !(p && why); if (p) { $('lost').textContent = why ?? ''; pads.still(); $('resume').focus(); audio?.suspend(); } else { pads.hold(); $('screen').focus(); audio?.resume().then(audible); } }
function hint(text, ms = 2500) { $('hint').textContent = text; $('hint').hidden = false; clearTimeout(hint.end); hint.end = setTimeout(() => { $('hint').hidden = true; }, ms); }
let posted = false; // the race was chosen on the posters
function quit() { const live = self.racing && !building && !self.lastError; $('hint').hidden = true; running = null; pads.still(); self.racing = false; sound.node?.disconnect(); sound.node = null; audio?.suspend(); if (dirty) { if (worker && C && live) { Atomics.store(C, CTL.STATE, 2); Atomics.notify(C, CTL.STATE); Atomics.store(C, CTL.WAKE, 1); Atomics.notify(C, CTL.WAKE); dirty = false; } else { worker?.terminate(); worker = null; } } if (painter && live && !self.fallen && painterMode) painter.postMessage({ cmd: 'idle' }); else { painter?.terminate(); painter = null; painterMode = null; const c = $('screen').cloneNode(); c.width = c.height = 1; $('screen').replaceWith(c); } stopHelpers(); for (const w of motors.workers.splice(0)) w.terminate(); C = ring = motors.shared = motors.rings = null; $('race').hidden = true; posters.gone(); $('menu').hidden = false; $('soundHint').hidden = true; if (posted && info) choice.begin('race'); posted = false; }
$('resume').onclick = () => pause(false); $('quit').onclick = quit; $('restart').onclick = () => { const o = running, p = posted; posted = false; quit(); posted = p; race(o); }; $('volume').oninput = () => { saved.volume = $('volume').value; store(); if (gain) gain.gain.value = $('volume').value ** 2; }; document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
// ---- input: keyboard and game controller as a Dreamcast controller
const held = new Set(), BUTTONS = { KeyZ: 2, KeyX: 1, KeyC: 10, KeyV: 9, Enter: 3, KeyI: 4, KeyK: 5, KeyJ: 6, KeyL: 7 }, bitOf = key => key === 'KeyS' && running.manual ? 2 : BUTTONS[key], tapped = new Map(); let steer = 0, stamp = 0, before = 0, simDev = 2, shiftUpC = 0, shiftDnC = 0, prevShiftUp = false, prevShiftDn = false, rescueC = 0, prevRescue = false; const pads = new Controllers(saved.pads ??= {}); // tapped: buttons and until when they count as pressed: the game looks 30 times a second and would miss a quick tap
addEventListener('keydown', e => { if (pads.assigning) { if (e.code === 'Escape') pads.cancel(); e.preventDefault(); return; } if (!running) return; if (e.code === 'Escape') { if (!e.repeat) pause($('pause').hidden); return; } if (e.code === 'F2') { $('stat').hidden = !$('stat').hidden; e.preventDefault(); return; } if (!$('pause').hidden) return; if (e.code === 'KeyM' && !e.repeat) { chooseMotors(running.motors === 'simulated' ? 'original' : 'simulated'); hint(`Motors: ${$('motorsNow').selectedOptions[0].text}`); } held.add(e.code); if (!e.repeat && bitOf(e.code)) tapped.set(bitOf(e.code), performance.now() + 50); if (/^(Arrow|Space|Enter)/.test(e.code)) e.preventDefault(); }); addEventListener('keyup', e => held.delete(e.code)); addEventListener('blur', () => held.clear());
function input(t) { requestAnimationFrame(input); if (t - stamp > 1 && t - stamp < 60) { spans.push(t - stamp); if (spans.length >= 40) { hz = 1000 / spans.sort((a, b) => a - b)[20]; spans = []; } } const dt = Math.min(0.05, Math.max(0, (t - stamp) / 1000)); stamp = t; const hit = pads.poll(t); if (hit.size) usePad(true); showPad(); if (!running) { if (dialog()) { if (hit.size) navigate(hit); } else if (posters.open) { for (const k of hit) posters.key(k === 'menu' ? 'b' : k); const g = pads.current(), x = g?.mapping === 'standard' ? g.axes[2] ?? 0 : 0; if (Math.abs(x) > 0.2) posters.send({ cmd: 'drag', x: x * dt * 0.5 }); } return; }
  if (!$('pause').hidden) { if (hit.size) navigatePause(hit); return; } if (hit.has('menu')) return pause(true);
  const dir = held.has('ArrowRight') - held.has('ArrowLeft'), speed = dir === 0 ? 6 : dir * steer < 0 ? 9 : 3.5; steer += Math.max(-speed * dt, Math.min(speed * dt, dir - steer)); // keys turn the stick gradually
  const p = pads.dreamcast(running.manual); let b = p.buttons; for (let i = 1; i < 11; i++) if ((b & ~before) >> i & 1) tapped.set(i, t + 50); before = b; for (const k of held) if (bitOf(k)) b |= 1 << bitOf(k); for (const [i, end] of tapped) if (t < end) b |= 1 << i; else tapped.delete(i); const r = Math.max(p.rt, held.has('ArrowUp') ? 1 : 0), l = Math.max(p.lt, held.has('ArrowDown') ? 1 : 0), ax = v => Math.round(v < 0 ? 128 + v * 128 : 128 + v * 127); // like the original stick: 0 to 255, centre 128
  Atomics.store(C, CTL.BUTTONS, b); Atomics.store(C, CTL.AXES, Math.round(r * 255) | Math.round(l * 255) << 8 | ax(p.x || steer) << 16 | ax(p.y) << 24);
  if (running.sim) {
    const padActive = Math.abs(p.x) > 0.01 || p.rt > 0.02 || p.lt > 0.02 || p.buttons !== 0;
    const keyActive = dir !== 0 || held.has('ArrowUp') || held.has('ArrowDown');
    if (padActive) simDev = pads.isWheel() ? 0 : 1; else if (keyActive) simDev = 2;
    const simSteer = Math.abs(p.x) > 0.01 ? -p.x : -dir; // + left (sim.h)
    const hb = (held.has('Space') || (!running.manual && (held.has('KeyX') || ((p.buttons >> 1) & 1)))) ? 1 : 0;
    const upNow = running.manual && (held.has('KeyS') || ((p.buttons >> 2) & 1) !== 0), dnNow = running.manual && (held.has('KeyX') || ((p.buttons >> 1) & 1) !== 0);
    if (upNow && !prevShiftUp) shiftUpC = (shiftUpC + 1) & 0xffff;
    if (dnNow && !prevShiftDn) shiftDnC = (shiftDnC + 1) & 0xffff;
    prevShiftUp = upNow; prevShiftDn = dnNow;
    const g = pads.current(), resNow = held.has('KeyR') || !!(g?.mapping === 'standard' && g.buttons[10]?.pressed);
    if (resNow && !prevRescue) rescueC = (rescueC + 1) | 0;
    prevRescue = resNow;
    CF[CTL.STEER] = simSteer; CF[CTL.GAS] = r; CF[CTL.BRAKE] = l; CF[CTL.HANDBRAKE] = hb;
    Atomics.store(C, CTL.DEVICE, simDev); Atomics.store(C, CTL.SHIFT, shiftUpC | (shiftDnC << 16)); Atomics.store(C, CTL.RESCUE, rescueC);
  } }
addEventListener('gamepaddisconnected', e => { if (running && (pads.last === e.gamepad.index || !pads.pads().length)) pause(true, 'The controller was disconnected. Connect it again, or continue with the keyboard.'); });
// ---- the page's own menus with a controller
const usePad = on => { document.body.classList.toggle('pad', on); posters.called(choice.names()); }; addEventListener('pointerdown', () => usePad(false)); addEventListener('keydown', () => usePad(false));
function adjust(e, d) { if (e.type === 'checkbox') e.click(); else if (e.tagName === 'SELECT') { const i = e.selectedIndex + d; if (i < 0 || i >= e.length) return; e.selectedIndex = i; e.dispatchEvent(new Event('change', { bubbles: true })); } else { d > 0 ? e.stepUp(e.type === 'range' ? 5 : 1) : e.stepDown(e.type === 'range' ? 5 : 1); e.dispatchEvent(new Event('input', { bubbles: true })); } }
const dialog = () => ['assign', 'guide', 'remove', 'sheet'].map($).find(d => d.open);
function navigate(hit) {
  if (!hit.has('a')) music.tap(hit.has('b') || hit.has('menu') ? 'b' : 'move');
  const box = dialog(), l = [...box.querySelectorAll('button:not([hidden])')], b = document.activeElement, i = l.indexOf(b);
  if (hit.has('b') || hit.has('menu')) return box.close();
  if (hit.has('a')) return (l[i] ?? l[0]).click();
  const dy = hit.has('down') - hit.has('up'), dx = hit.has('right') - hit.has('left');
  if (dy) l[(i + dy + l.length) % l.length].focus(); else if (dx) change(b, dx);
}
addEventListener('keydown', e => { if (e.defaultPrevented || !dialog() || pads.assigning) return; const key = { ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Backspace: 'b', Escape: 'b' }[e.code]; if (key) { e.preventDefault(); if (!e.repeat || key !== 'a') navigate(new Set([key])); } });
function navigatePause(hit) { const l = [$('resume'), $('restart'), $('quit'), $('motorsNow'), $('volume')], i = Math.max(0, l.indexOf(document.activeElement)); if (hit.has('menu') || hit.has('b') || hit.has('start')) return pause(false); if (hit.has('a')) { if (i < 3) l[i].click(); return; } const dy = hit.has('down') - hit.has('up'), dx = hit.has('right') - hit.has('left'); if (dy) l[Math.max(0, Math.min(4, i + dy))].focus(); else if (dx && i > 2) adjust(l[i], dx); }
// what is connected, its position, and which button does what
let shownPad; function showPad(force) { if (running) return; const g = pads.current(), key = g ? g.id + g.index : ''; if (key !== shownPad || force) { shownPad = key; const n = p => g ? sourceName(g, pads.layout(g)[p]) : '';
  $('padName').textContent = g ? g.id.replace(/\s*\((STANDARD GAMEPAD )?.*(Vendor|Product).*\)/i, '').trim() || 'Controller' : 'No controller found. Connect one and press a button on it.'; $('assignOpen').hidden = $('padView').hidden = $('padKeys').hidden = $('padMenu').hidden = !g; if (!g) return;
  const manual = saved.gears === 'manual', t = [['rt', 'accelerate'], ['lt', manual ? 'brake' : 'brake and reverse'], ['right', 'steer'], ...manual ? [['next', 'shift up'], ['prev', 'shift down, reverse']] : [['b', 'handbrake']], ['x', 'look back'], ['y', 'change camera'], ['start', 'the game’s own pause menu, leaves the replay'], ['menu', 'pause, restart, quit']], text = p => p === 'right' && g.mapping === 'standard' && !pads.assigned[g.id]?.right ? 'Left stick' : n(p);
  $('padKeys').replaceChildren(...t.map(([p, what]) => { const d = document.createElement('span'), k = document.createElement('kbd'); k.textContent = text(p); d.append(k, ' ' + what); return d; })); $('padMenu').textContent = `Here: D-pad or stick to choose, ${n('a')} next, ${n('b')} back, ${n('prev')} / ${n('next')} class, ${n('start')} to start the race.`; }
  if (g) { const p = pads.dreamcast(); $('padSteer').style.left = 50 + p.x * 50 + '%'; $('padGas').style.width = p.rt * 100 + '%'; $('padBrake').style.width = p.lt * 100 + '%'; } }
function assignList(open) { const g = pads.current(); if (!g) return; const at = document.activeElement?.dataset.part; if (open) $('assign').showModal(); $('assignList').replaceChildren(...ASSIGNABLE.map(([p, label]) => { const b = document.createElement('button'), k = document.createElement('kbd'); b.type = 'button'; b.dataset.part = p; k.textContent = sourceName(g, pads.layout(g)[p]); b.append(label, k); b.onclick = () => { k.textContent = ['left', 'right'].includes(p) ? 'Move, then let go…' : 'Press, then let go…'; b.classList.add('wait'); pads.assign(p, () => { store(); assignList(); showPad(true); }, performance.now()); }; return b; })); (open ? $('assignList').firstChild : $('assignList').querySelector(`[data-part=${at}]`))?.focus(); }
$('assignOpen').onclick = () => assignList(true); $('assignDone').onclick = () => $('assign').close(); $('assign').onclose = () => pads.cancel(); $('assignReset').onclick = () => { const g = pads.current(); if (g) pads.reset(g); store(); assignList(); showPad(true); $('assignReset').focus(); };
requestAnimationFrame(input);
// ---- start: use the image the server offers, or the one that the browser remembers, or the archive the server offers
if (!self.crossOriginIsolated) fail(NO_SHARED); Object.assign(self, { settings: saved, startSelected: start, startRace: race, motors, shownPoster: () => posters.shown });
const [offered, old] = await Promise.all([fetch('/disc/').then(r => r.ok ? r.json() : []).catch(() => []), kept.load()]); if (!info && !source && !unpacker) { if (offered.some(f => SHEET.test(f.name))) useDisc(offered, true); else if (old) useKept({ ...old, old: true }); else if (offered.length) useArchive(offered[0], true); }
