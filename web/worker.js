// The game runs in this worker. It never returns to the event loop while a race is on: it sleeps on shared memory between frames, reads the disc image
// through a helper that it waits for, takes the controller state from shared memory, and hands pictures to the painter (painter.js) and sound to the page.
import { openDisc, openKept, reopenDisc } from './disc.js'; import { Engine, HEAP } from './engine.js'; import { Hand } from './ta.js'; import { save, makeBase } from './between.js'; import { N, track } from './world.js'; import { Motors, M } from './motors.js';
export const CTL = { WAKE: 0, BUTTONS: 1, AXES: 2, STATE: 3, WPOS: 4, RPOS: 5, AUDIO: 6, GAPS: 7, WIDE: 8, RESCUE: 9, STEER: 10, GAS: 11, BRAKE: 12, HANDBRAKE: 13, DEVICE: 14, SHIFT: 15, PLAIN: 16 }, RING = 16384, VBLANK = 1001 / 60; // ms per vertical blank (59.94 Hz)
class Stop extends Error {} class Over extends Error {} let disc, wasm, sin, engineReady, dropBlocks, reader, readerCtl, readerBuf, discMeta, runner, reserve, reserveP, simModP, simDataP, menuSoundP = Promise.resolve(), readerQ = Promise.resolve(), launchSeq = 0, dropTimer = 0, prepPort = null, prepP = Promise.resolve();
// disc files, read in blocks by a second worker (disc-reader.js); disc-reader holds the 20 MB LRU across races, and each worker keeps a small local window for sequential sub-reads
const BLOCK = 1 << 19, KEEP = 4;
function makeSources(files, send, ctl, buffer) {
  const kept = new Map(); dropBlocks = () => { kept.clear(); };
  const block = (file, i) => { const key = file * 1e6 + i; let b = kept.get(key); if (b) kept.delete(key); else { ctl[0] = 1; send({ file, a: i * BLOCK, b: Math.min(files[file].size, (i + 1) * BLOCK) }); Atomics.wait(ctl, 0, 1); if (ctl[0] !== 2) throw new Error(`Could not read ${files[file].name}: ${String.fromCharCode(...buffer.slice(0, ctl[1]))}`); b = buffer.slice(0, ctl[1]); if (kept.size >= KEEP) kept.delete(kept.keys().next().value); } kept.set(key, b); return b; };
  return files.map((f, n) => ({ name: f.name, size: f.size, read(o, len) { const e = Math.min(f.size, o + len), out = new Uint8Array(Math.max(0, e - o)); for (let p = o; p < e;) { const i = Math.floor(p / BLOCK), b = block(n, i), q = p - i * BLOCK, k = Math.min(e - p, b.length - q); out.set(b.subarray(q, q + k), p - o); p += k; } return out; } }));
}
async function discFiles(files, remote) { readerCtl = new Int32Array(new SharedArrayBuffer(8)); readerBuf = new Uint8Array(new SharedArrayBuffer(BLOCK)); reader = new Worker(new URL('disc-reader.js', import.meta.url)); await new Promise((r, no) => { reader.onmessage = r; reader.onerror = () => no(new Error('The disc reader could not be loaded.')); reader.postMessage({ files, remote, ctl: readerCtl.buffer, buffer: readerBuf.buffer }); });
  return makeSources(files, m => reader.postMessage(m), readerCtl, readerBuf); }
// the engine is kept packed (4 instead of 37 MB); a web server may already have told the browser to unpack it
const unpack = async b => new Uint8Array(b, 0, 2).join() === '31,139' ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b;
// the engine was made from exactly this program: with that of another version it would go wrong somewhere
const PROGRAM = '08016236b760df0ddeb3d39ef0b41eacceaf2e2f607ff8ff15dbbfa11cdf38c8', sum = async d => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map(b => b.toString(16).padStart(2, '0')).join('');
const text = async n => new TextDecoder('latin1').decode(await disc.load(n));
// "~name { Key value value … }" records
const records = (t, name) => t.split('~' + name).slice(1).map(b => Object.fromEntries([...b.matchAll(/^\s*(\w+)[ \t]+(?:"([^"]*)"|(\S+))/gm)].map(m => [m[1], m[2] ?? m[3]])));
// each race runs in a short-lived child worker so its 128 MB engine WASM, 64 MB sim WASM and 56 MB shared buffers are reclaimed immediately on quit instead of lingering across races;
// one lightweight reserve worker is kept pre-warmed (modules loaded, disc opened, compiled WASM modules posted, no large memories allocated yet) while idle on posters;
// disc-reader's kept block cache is dropped only after 30 s idle on posters so restarts and quick follow-up races stay warm.
const cancelDrop = () => { clearTimeout(dropTimer); dropTimer = 0; };
const scheduleDrop = (ms = 30000) => { cancelDrop(); dropTimer = setTimeout(() => { dropTimer = 0; if (!runner) reader?.postMessage({ clear: 1 }); }, ms); };
const wireReader = port1 => readerQ = readerQ.then(() => new Promise(r => { reader.onmessage = r; reader.postMessage({ port: port1 }, [port1]); }));
const getSimMod = () => simModP ??= fetch(new URL('./data/sim.wasm', import.meta.url)).then(q => q.ok ? q.arrayBuffer() : Promise.reject(new Error(`sim.wasm could not be loaded (${q.status}).`))).then(b => WebAssembly.compile(b));
function prepareReserve() {
  if (runner || reserve || reserveP || !discMeta || !reader) return;
  const seq = launchSeq, p = reserveP = (async () => {
    const w = new Worker(new URL('worker.js', import.meta.url), { type: 'module', name: 'race' });
    let alive = true;
    w.onerror = () => { alive = false; if (reserve === w) reserve = null; w.terminate(); };
    await engineReady;
    const simMod = await getSimMod().catch(() => null);
    if (!alive || runner || seq !== launchSeq || reserveP !== p) { w.terminate(); return; }
    const rc = new MessageChannel();
    await wireReader(rc.port1);
    if (!alive || runner || seq !== launchSeq || reserveP !== p) { rc.port2.close(); w.terminate(); return; }
    w.postMessage({ cmd: 'prep', wasm, sin, simMod, discMeta, readerPort: rc.port2, readerCtl: readerCtl.buffer, readerBuf: readerBuf.buffer }, [rc.port2]);
    reserve = w;
  })().finally(() => { if (reserveP === p) reserveP = null; });
}
async function launch(m) {
  const seq = ++launchSeq;
  cancelDrop();
  runner?.terminate(); runner = null;
  if (reserveP) await reserveP;
  if (seq !== launchSeq) return;
  let w, prepped = false;
  if (reserve) { w = runner = reserve; reserve = null; prepped = true; }
  const done = (refill = true) => { if (runner === w) { w.terminate(); runner = null; scheduleDrop(30000); if (refill) prepareReserve(); } };
  if (prepped) {
    w.onmessage = ({ data }) => { if (data.cmd === 'over') return done(true); if (data.cmd === 'end' || data.cmd === 'test') done(true); else if (data.cmd === 'error') done(false); postMessage(data); };
    w.onerror = e => { done(false); postMessage({ cmd: 'error', message: e.message || 'The game could not be loaded.' }); };
    const xfer = [m.port, ...(m.jobs ?? [])];
    w.postMessage({ ...m, cmd: 'go' }, xfer);
    return;
  }
  const rc = new MessageChannel(), wantSim = /^\s*#\s*sim\s+new\b/m.test(m.ini);
  const [simMod] = await Promise.all([wantSim ? getSimMod() : null, wireReader(rc.port1)]);
  if (seq !== launchSeq) { rc.port2.close(); return; }
  w = runner = new Worker(new URL('worker.js', import.meta.url), { type: 'module', name: 'race' });
  w.onmessage = ({ data }) => { if (data.cmd === 'over') return done(true); if (data.cmd === 'end' || data.cmd === 'test') done(true); else if (data.cmd === 'error') done(false); postMessage(data); };
  w.onerror = e => { done(false); postMessage({ cmd: 'error', message: e.message || 'The game could not be loaded.' }); };
  const xfer = [m.port, ...(m.jobs ?? []), rc.port2];
  w.postMessage({ ...m, cmd: 'run', wasm, sin, simMod, discMeta, readerPort: rc.port2, readerCtl: readerCtl.buffer, readerBuf: readerBuf.buffer }, xfer);
}
onmessage = async ({ data: m }) => { try {
  if (m.cmd === 'disc') { const load = async u => { const r = await fetch(new URL(u, import.meta.url)); if (!r.ok) throw new Error(`${u} could not be loaded (${r.status}).`); const all = +r.headers.get('Content-Length'); if (!all || !r.body) return r.arrayBuffer(); let n = 0, told = 0; // (the page shows how far it is: over a slow connection the engine takes a minute)
      return new Response(r.body.pipeThrough(new TransformStream({ transform(b, c) { n += b.length; const part = Math.min(1, n / all); if (all > 1e6 && part >= told + 0.01) postMessage({ cmd: 'loading', part: told = part }); c.enqueue(b); } }))).arrayBuffer(); };
    // compile the engine in the background so the posters can open as soon as the disc is checked
    simDataP = null; cancelDrop(); reserve?.terminate(); reserve = null; reserveP = null;
    engineReady = Promise.all([load('./data/engine.wasm.gz').then(unpack).then(b => WebAssembly.compile(b)), load('./data/sin.bin')]).then(r => { [wasm, sin] = r; getSimMod().catch(() => {}); }); engineReady.catch(() => {});
    const rawSources = await discFiles(m.files, m.remote);
    disc = await (m.kept ? openKept(rawSources[0], m.kept) : openDisc(rawSources));
    if (!disc.files.has('/LEMANS24.BIN') || await sum(await disc.load('/LEMANS24.BIN')) !== PROGRAM) throw new Error('This is not the USA version of Test Drive Le Mans for the Dreamcast. The page needs exactly that one.');
    const [tr, ca] = await Promise.all([text('/TRACKS.TXT'), text('/TEAMS.TXT')]);
    discMeta = { files: m.files.map(f => ({ name: f.name, size: f.size })), kept: m.kept, tracks: disc.tracks.map(t => ({ idx: rawSources.indexOf(t.src), name: t.name, lba: t.lba, sectors: t.sectors })), fs: disc.files, dirs: disc.dirs };
    dropBlocks?.();
    postMessage({ cmd: 'disc', tracks: records(tr, 'lmTrackInfo'), cars: records(ca, 'StaticTeamData') }); }
  else if (m.cmd === 'menuSound') {
    menuSoundP = (async () => {
      // Old stored images lack the stream. Neither a missing track nor a bad sound bank should stop the race.
      const { sounds, stream } = await import('./music.js'), path = '/MUSICUI.STREAM', f = disc.files.get(path);
      let effects, track;
      try { effects = sounds(await disc.load('/UISOUND.KAT')); } catch (e) { console.warn(e.message); }
      if (f && (!m.kept || m.kept.some(([a, n]) => a <= f.lba && f.lba < a + n))) {
        try { track = stream(await disc.load(path)); } catch (e) { console.warn(e.message); }
      }
      dropBlocks?.();
      postMessage({ cmd: 'menuSound', track, effects }, [...effects ?? [], ...track ? [track] : []].flatMap(s => s.channels.map(c => c.buffer)));
    })();
    await menuSoundP;
    if (!runner) { prepareReserve(); scheduleDrop(30000); }
  }
  else if (m.cmd === 'start') { cancelDrop(); await Promise.all([engineReady, menuSoundP]); await launch(m); }
  else if (m.cmd === 'prep') {
    wasm = m.wasm; sin = m.sin; simModP = m.simMod ? Promise.resolve(m.simMod) : null;
    const l = makeSources(m.discMeta.files, msg => m.readerPort.postMessage(msg), new Int32Array(m.readerCtl), new Uint8Array(m.readerBuf));
    disc = reopenDisc(l, m.discMeta); prepPort = m.readerPort;
    prepP = Promise.all([import('./sim.js'), import('./simdata.js'), import('./bridge.js'), import('./weather.js').then(m => m.hollows())]).catch(() => {});
  }
  else if (m.cmd === 'go') {
    await prepP;
    try { await start(m); } finally { prepPort?.close(); prepPort = null; }
  }
  else if (m.cmd === 'run') {
    wasm = m.wasm; sin = m.sin; simModP = m.simMod ? Promise.resolve(m.simMod) : null;
    const l = makeSources(m.discMeta.files, msg => m.readerPort.postMessage(msg), new Int32Array(m.readerCtl), new Uint8Array(m.readerBuf));
    disc = reopenDisc(l, m.discMeta);
    try { await start(m); } finally { m.readerPort.close(); }
  } } catch (e) { postMessage({ cmd: 'error', message: e.message, stack: e.stack }); } };

async function start({ ini, language, ctl, ring, port, rtc, test, pack, smooth = 1, jobs = [], graphics, motors: shared }) {
  const C = new Int32Array(ctl), CF = new Float32Array(ctl), R = new Int16Array(ring); const hand = new Hand(port, 3); let e, motors, showers, bridge = null, simRing = null, sub = 3, lastGame = 0, curSnap = null, lastShift = Atomics.load(C, CTL.SHIFT), lastRescue = Atomics.load(C, CTL.RESCUE), got = 0, next = 0, bar = false, racing = false; const stat = { t: performance.now(), v: 0, n: 0, busy: 0, before: 0, copy: 0, picture: 0 }; let began = 0; let woke = performance.now(), at = 0, off = 0; let delay = 9; const abs = performance.timeOrigin; // a picture is shown this many ms after the vertical blank it belongs to: as few as this computer can manage
  const wantSim = /^\s*#\s*sim\s+new\b/m.test(ini);
  const simSetup = wantSim ? (async () => {
    const [{ openSim }, { openSimData, parseIni }, { Bridge, SIM_RING_BYTES }, simMod] = await Promise.all([import('./sim.js'), import('./simdata.js'), import('./bridge.js'), simModP ??= fetch(new URL('./data/sim.wasm', import.meta.url)).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(`sim.wasm could not be loaded (${r.status}).`))).then(b => WebAssembly.compile(b))]);
    const iniCfg = parseIni(ini), wetRace = graphics === 'new' && iniCfg.weather && iniCfg.weather.kind !== 'dry';
    const [sim, sd] = await Promise.all([openSim(simMod), simDataP ??= openSimData(disc)]);
    const [bundle, shMod, , funMod] = await Promise.all([
      sd.preload(iniCfg.trackPath, iniCfg.trackModel, iniCfg.carModel),
      wetRace ? import('./showers.js') : null,
      wetRace ? import('./weather.js').then(m => m.hollows()) : null,
      iniCfg.bananas ? import('./funsound.js') : null,
    ]);
    if (graphics !== 'new') iniCfg.weather = null;
    simRing = new SharedArrayBuffer(SIM_RING_BYTES);
    bridge = new Bridge({ sim, bundle, ini: iniCfg, ring: simRing });
    if (shMod) showers = shMod.Showers;
    if (funMod) { bridge.funTouch = new funMod.FunTouch(); bridge.funSound = new funMod.FunSound(); }
    delay = 6;
  })() : Promise.resolve();
  const _rawIn = { steer: 0, throttle: 0, brake: 0, handbrake: 0, shiftUp: 0, shiftDown: 0, rescue: 0, device: 1 };
  const rawInput = () => {
    if (test?.pad) { const p = test.at(e.device.vblanks); _rawIn.steer = p.x != null ? -(p.x - 128) / 128 : 0; _rawIn.throttle = (p.rt ?? 0) / 255; _rawIn.brake = (p.lt ?? 0) / 255; _rawIn.handbrake = ((p.buttons ?? 0) >> 1) & 1; _rawIn.shiftUp = _rawIn.shiftDown = _rawIn.rescue = 0; _rawIn.device = 1; return _rawIn; }
    const sh = Atomics.load(C, CTL.SHIFT), up = (sh & 0xffff) !== (lastShift & 0xffff) ? 1 : 0, dn = (sh >>> 16) !== (lastShift >>> 16) ? 1 : 0; lastShift = sh;
    const rs = Atomics.load(C, CTL.RESCUE), rescue = rs !== lastRescue ? 1 : 0; lastRescue = rs;
    const cross = Atomics.load(C, CTL.BUTTONS), turn = Math.abs(CF[CTL.STEER]) > 0.05 || bridge.menuOpen ? 0 : (cross >> 6 & 1) - (cross >> 7 & 1); // the cross steers too, as in the original, like keys; but not while the pit menu needs it
    _rawIn.steer = turn || CF[CTL.STEER]; _rawIn.throttle = CF[CTL.GAS]; _rawIn.brake = CF[CTL.BRAKE]; _rawIn.handbrake = CF[CTL.HANDBRAKE]; _rawIn.shiftUp = up; _rawIn.shiftDown = dn; _rawIn.rescue = rescue; _rawIn.device = turn ? 2 : Atomics.load(C, CTL.DEVICE); return _rawIn;
  };
  const sentMeta = new Int32Array(jobs.length), PARTS = [[0], [1], [2], [3], [4]], _jobBody = { seq: 0, which: 0, state: null, game: 0, due: 0, pack: false, wide: 1, of: 4, parts: null, simSlot: undefined, noStep: false, plain: 0 }, _jobMsg = { job: _jobBody };
  const sendJob = (idx, snapObj, of, parts, due, simSlot, noStep) => {
    const full = sentMeta[idx] !== snapObj.state.metaSeq;
    if (full) sentMeta[idx] = snapObj.state.metaSeq;
    _jobBody.seq = snapObj.seq; _jobBody.which = snapObj.which; _jobBody.state = full ? snapObj.state : snapObj.slim; _jobBody.game = snapObj.game; _jobBody.due = due; _jobBody.pack = snapObj.pack; _jobBody.wide = snapObj.wide; _jobBody.of = of; _jobBody.parts = parts; _jobBody.simSlot = simSlot; _jobBody.noStep = noStep; _jobBody.plain = C[CTL.PLAIN]; // the new graphics have given up: the game's own road and sky are needed again
    jobs[idx].postMessage(_jobMsg);
  };
  // The game calculates step N+1 right after drawing picture N, two vertical blanks before it draws picture N+1. So the new simulation's four parts of a step come at their times between step N+1 and picture N+1, and belong to the state after the step (`curSnap`).
  // The fourth is the whole step; it takes the place of the game's own picture, which would come a step late
  // the realistic simulation speaks to the pad's two motors itself (touch.js)
  const feel = res => { const t = bridge.touch; if (!t || !pack || !res) return; if (res.paused) { if (!t.sent[0] && !t.sent[1]) return; t.still(); postMessage({ cmd: 'rumble', feel: [0, 0] }); return; } const o = t.order(performance.now()); if (o) postMessage({ cmd: 'rumble', feel: o }); };
  const dispatchSub = k => {
    const res = bridge.step120(e, lastGame, rawInput()); feel(res);
    if (k === 2 && motors) motors.stepped = true;
    if (!curSnap || !jobs.length) return; const run = res && !res.paused, idx = k % jobs.length;
    if (run && (k === 4 || smooth >= 4 || (smooth === 3 && (k === 1 || k === 3)) || (smooth === 2 && k === 2))) sendJob(idx, curSnap, 4, PARTS[k], curSnap.due, res.slot, false);
    else if (k === 4) sendJob(idx, curSnap, 4, PARTS[0], curSnap.due && curSnap.due + 2 * VBLANK, bridge.lastSlot, true);
    if (k === 4) coming = true;
  };
  // the memory after a step, for the pictures until the next one
  const _snap = { seq: 0, which: 0, state: null, slim: null, game: 0, due: 0, pack: false, wide: 1 }, _slim = { metaSeq: 0, cwd: '', packReply: undefined, handler: 0, pending: 0, ticks: 0, base: 0, vblanks: 0, renders: 0, soundAt: 0, soundDone: false };
  const fillSnap = (which, state, game, due, wide) => { _slim.metaSeq = state.metaSeq; _slim.cwd = state.cwd; _slim.packReply = state.packReply; _slim.handler = state.handler; _slim.pending = state.pending; _slim.ticks = state.ticks; _slim.base = state.base; _slim.vblanks = state.vblanks; _slim.renders = state.renders; _slim.soundAt = state.soundAt; _slim.soundDone = state.soundDone; _snap.seq = seq; _snap.which = which; _snap.state = state; _snap.slim = _slim; _snap.game = game; _snap.due = due; _snap.pack = pack; _snap.wide = wide; return _snap; };
  const snap = () => { stepped = false; const which = ++seq % bases.length; Atomics.store(seqs, which, 0); const t0 = performance.now(), state = save(e, bases[which]); stat.copy += performance.now() - t0; Atomics.store(seqs, which, seq); return fillSnap(which, state, lastGame, test ? 0 : at + abs + delay, C[CTL.WIDE] / 10000 || 1); };
  const settle = () => { const S = hand.state, m = Atomics.exchange(S, S.length - 1, 0) / 100; if (!m) return; if (m < 1.2) delay += Math.min(4, 2.2 - m); else if (m > 3.6) delay -= 0.5; delay = Math.max(bridge ? 4 : 5, Math.min(25, delay)); }; // m: how early almost all pictures of the last second were ready
  const sound = () => { const x = e.x, t = e.u32[x.soundSamples.value >> 2], b = x.soundOut() >> 1; if (got < t - 32768) got = t - 32768; const on = Atomics.load(C, CTL.AUDIO); let w = C[CTL.WPOS]; const free = RING - (w - Atomics.load(C, CTL.RPOS)); if (!on || !racing) { got = t; return; } if (t - got > free) got = t - free; for (; got < t; got++, w++) { const i = got % 32768 * 2, o = w % RING * 2; R[o] = e.i16[b + i]; R[o + 1] = e.i16[b + i + 1]; } if (bridge?.rain) (bridge.sound ??= new showers(bridge.rain)).mix(R, C[CTL.WPOS], w, bridge, e); if (bridge?.funSound) bridge.funSound.mix(R, C[CTL.WPOS], w, bridge, e); Atomics.store(C, CTL.WPOS, w); };
  // samples of sound in store. If the simulated motors were late, this computer is busy with other things: some more, and less again after half a minute without trouble
  const lates = shared && new Int32Array(shared); let ahead = 2600, late = lates?.[M.LATE], calm = 0; const store = () => { const l = lates?.[M.LATE]; if (l !== late) { late = l; calm = 0; ahead = Math.min(5000, ahead + 600); } else if (++calm > 30 && ahead > 2600) ahead -= 100; };
  // one vertical blank: hand over the sound, then sleep until it is due. The sound card's clock leads: the speed is trimmed to keep its queue at a constant length
  const frame = () => { if (Atomics.load(C, CTL.STATE) === 2) throw new Over(); const d = e.device, from = C[CTL.WPOS]; sound(); if (motors && racing) motors.frame(from, C[CTL.WPOS] - from); const loading = e.r32(0x8c26d010) !== 0; // the loading bar is in use
    if (racing) { if (loading) throw new Over(); } // the race was finished or given up: the game, without its own menus, would load the next one. ("Restart session" does not load anything.)
    else if (loading) bar = true; else if (bar) { racing = true; dropBlocks?.(); next = performance.now(); postMessage({ cmd: 'racing' }); }
    if (test) { if (d.vblanks >= test.frames) throw new Stop('done'); return; } if (!racing || !known) return; // loading (and waiting for first track handoff to painter) runs as fast as it can
    if (bridge?.attached && stepped && jobs.length) curSnap = snap();
    const now = performance.now(); stat.busy += now - woke; let k = 1; if (Atomics.load(C, CTL.AUDIO)) { const q = C[CTL.WPOS] - Atomics.load(C, CTL.RPOS); k = 1 + Math.max(-0.01, Math.min(0.01, (q - ahead) / 60000)); } next += VBLANK * k; if (next < now - 80 || next > now + 80) next = now; at = next;
    let left;
    if (bridge?.attached) {
      const mid = next - VBLANK * k * 0.5;
      while ((left = mid - performance.now()) > 0.2) Atomics.wait(C, CTL.WAKE, 0, left);
      if (Atomics.load(C, CTL.STATE) === 2) throw new Over();
      if (sub < 3) dispatchSub(++sub);
      while ((left = next - performance.now()) > 0.2) Atomics.wait(C, CTL.WAKE, 0, left);
      if (Atomics.load(C, CTL.STATE) === 2) throw new Over();
      if (sub === 1 || sub === 3) dispatchSub(++sub);
    } else {
      while ((left = next - performance.now()) > 0.2) Atomics.wait(C, CTL.WAKE, 0, left);
    }
    if (Atomics.load(C, CTL.STATE) === 1) { postMessage({ cmd: 'paused' }); while (Atomics.load(C, CTL.STATE) === 1) Atomics.wait(C, CTL.STATE, 1); if (Atomics.load(C, CTL.STATE) === 2) throw new Over(); at = next = woke = performance.now(); }
    woke = performance.now(); if (woke - stat.t > 1000) { const s = (woke - stat.t) / 1000; settle(); store(); postMessage({ cmd: 'stat', delay, ahead, before: stat.before / stat.n, copy: stat.copy / stat.n, picture: stat.picture / stat.n, speed: (d.vblanks - stat.v) / s * VBLANK / 1000, fps: stat.n / s, busy: stat.busy / s / 10, sound: (C[CTL.WPOS] - Atomics.load(C, CTL.RPOS)) / 44.1, gaps: C[CTL.GAPS] }); stat.t = woke; stat.v = d.vblanks; stat.n = 0; stat.busy = stat.before = stat.copy = stat.picture = 0; } };
  const _pad = { buttons: 0, rt: 0, lt: 0, x: 128, y: 128 }, hold = p => bridge?.attached ? bridge.gamePad(e, p) : p, pad = () => { if (test?.pad) return hold(test.at(e.device.vblanks)); const a = Atomics.load(C, CTL.AXES); _pad.buttons = Atomics.load(C, CTL.BUTTONS); _pad.rt = a & 255; _pad.lt = a >>> 8 & 255; _pad.x = a >>> 16 & 255; _pad.y = a >>> 24; return hold(_pad); };
  // vibration: the game sends the motor's state at every step; pass on changes, and what goes on for long
  let stop = 19, last = 0, sent = 0; const rumble = (op, word) => { if (bridge?.touch) return; if (op) { stop = word >>> 16 & 255; return; } const on = word & 0x7700, now = performance.now(); if (word === last && !(on && now - sent > 2000)) return; if (on || last & 0x7700) postMessage({ cmd: 'rumble', word, stop }); last = word; sent = now; };
  if (test) { const L = (test.pad ?? '').split(';').map(x => x.trim().match(/^(\d+)-(\d+) (.*)$/)).filter(Boolean).map(m => [+m[1], +m[2], Object.fromEntries(m[3].split(',').map(kv => { const [k, v] = kv.split('='); return [k, +v]; }))]); test.at = t => Object.assign({}, ...L.filter(x => t >= x[0] && t < x[1]).map(x => x[2])); }
  // the pictures in between: before every picture, a copy of the memory goes to the engines that draw them (`smooth` pictures per step in all)
  // In a wide picture (CTL.WIDE: how much wider than 4:3, times 10000) the game's own pictures lack what stands at the sides; there the other engines draw the whole step as well, and the game's own picture is only used for its changes of the graphics memory.
  let bases, seqs, seq = 0, stepped = false, covered = false, coming = false;
  const step = game => { stepped = true; if (motors) motors.stepped = true; if (!bridge) return; if (!bridge.attached) { if (bridge.attach(e, game)) { sub = 0; lastGame = game; } return; } lastGame = game; while (sub < 4) { feel(bridge.step120(e, game, rawInput())); sub++; } sub = 0; bridge.applyToEngine(e, game); };
  const draw = game => { began = performance.now(); if (racing) stat.before += began - at; covered = coming; coming = false; if (!jobs.length || !racing && !test) return; const wide = C[CTL.WIDE] / 10000 || 1;
    if (bridge?.attached) {
      if (test) { if (!stepped) return; coming = wide > 1.01; curSnap = snap(); if (coming) sendJob(0, curSnap, 4, PARTS[0], curSnap.due, bridge.lastSlot, true); }
      else if (racing && known && sub === 2 && !stepped) dispatchSub(++sub); // dispatch k=3 before Dreamcast's hidden 5 ms render so it runs in parallel instead of missing mid
      return;
    } // (otherwise see dispatchSub)
    if (!stepped) return;
    const all = wide > 1.01 ? smooth + 1 : smooth; coming = all > smooth; stepped = false; const which = ++seq % bases.length; Atomics.store(seqs, which, 0); const t0 = performance.now(), state = save(e, bases[which]); stat.copy += performance.now() - t0; Atomics.store(seqs, which, seq); const due = test ? 0 : at + abs + delay, snapObj = fillSnap(which, state, game, due, wide); for (let i = 0; i < jobs.length; i++) { const parts = []; for (let k = 1 + i; k < all; k += jobs.length) parts.push(k); if (parts.length) sendJob(i, snapObj, smooth, parts, due, undefined, false); } };
  let synced = false; const raw = graphics !== 'new' && graphics !== 'poster';
  const _sendInfo = { due: 0, hidden: 0 };
  const o = { wasm, disc, language, sinTable: new Uint32Array(sin), overrides: { '/LEMANS.INI': new TextEncoder().encode(ini) }, log: (...a) => console.log(...a), pad, pack, rumble, frame, render: ta => { stat.n++; if (test && e.device.renders % (test.show ?? 1)) return; if (!racing && !test && !raw) { e.u32[ta.l] = 0; return; } const must = racing && (!synced || !known); if (must || !racing && !test) e.device.touched(); _sendInfo.due = racing && known && !test ? at + abs + delay : 0; _sendInfo.hidden = covered && known && !test ? 1 : 0; const ok = hand.send(ta, _sendInfo, must); if (racing && ok) synced = true; if (!known && ok) show(ta); stat.picture += performance.now() - began; }, step, draw };
  // for the new graphics: the whole track, once, with the first picture of the race. The game waits until the painter has made what it needs from it
  let known = raw; const show = ta => { const U = new Uint32Array(ta.scene.buffer), n = U[N.GROUPS]; if (!racing || !n) return; known = true; const t = track(e, [...U.subarray(N.GROUP, N.GROUP + n)], U[N.LAMPS]), gate = new Int32Array(new SharedArrayBuffer(4)); port.postMessage({ track: t, gate: gate.buffer }, [t.vertices.buffer, t.indices.buffer]); if (jobs.length && bases && !test) { for (let i = 0; i < bases.length; i++) save(e, bases[i]); for (const p of jobs) p.postMessage({ warmup: 0 }); } Atomics.wait(gate, 0, 0, 60000); at = next = woke = performance.now(); };
  e = new Engine(o); if (rtc) e.device.rtc = rtc; e.i16 = new Int16Array(e.memory.buffer); await Promise.all([e.init(), simSetup]); if (shared) { motors = new Motors(e, shared); if (bridge) motors.bridge = bridge; }
  if (jobs.length) { const midnight = /^\s*m_secondsIntoDay\s+0+\s*$/m.test(ini), skipNew = graphics === 'poster' ? 2 : graphics === 'new' ? 1 : 0; bases = Array.from({ length: 2 }, () => makeBase(e)); seqs = new Int32Array(new SharedArrayBuffer(8)); for (const p of jobs) p.postMessage({ init: { wasm, sin, buffers: bases.map(b => b.mem ?? b.buffer), hashAt: bases[0].hashAt, seq: seqs.buffer, simRing, midnight, skipNew } }); }
  const t0 = performance.now(); try { e.run(); postMessage({ cmd: 'end' }); } catch (x) { if (x instanceof Over) return postMessage({ cmd: Atomics.load(C, CTL.STATE) === 2 ? 'over' : 'end' }); if (!(x instanceof Stop)) throw x; let h = 0; const b = HEAP >> 2; for (let i = 0x10000 >> 2; i < 0x1000000 >> 2; i++) h = Math.imul(h ^ e.u32[b + i], 0x01000193); postMessage({ cmd: 'test', hash: h >>> 0, samples: e.u32[e.x.soundSamples.value >> 2], renders: e.device.renders, vblanks: e.device.vblanks, ms: performance.now() - t0 }); } finally { dropBlocks?.(); e = motors = bridge = simRing = curSnap = bases = seqs = null; port.close(); for (const p of jobs) p.close(); } }
