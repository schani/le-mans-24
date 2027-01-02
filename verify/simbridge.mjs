// simbridge.mjs: Node tests for web/bridge.js (Hands filter, Suzuka race, countdown, pit service, restart, replay determinism, 120 Hz Between, Time Trial).
// Uses real web/data/sim.wasm (or SIM_WASM=path) if present, else the stand-in in build/sim/bridge/stub_sim.mjs.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { openDisc } from '../web/disc.js';
import { Engine, HEAP } from '../web/engine.js';
import { Between, baseSize, save } from '../web/between.js';
import { openSim } from '../web/sim.js';
import { openSimData, parseIni } from '../web/simdata.js';
import { Bridge, Hands, DEVICE, SIM_SLOT_WORDS, injectSim, slide } from '../web/bridge.js';

let fail = 0;
const check = (ok, label, detail) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${detail}`); if (!ok) fail++; };

// ---- 1. Unit tests for Hands steering & gear filter
{
  const mkCar = (vx, vy, r, tyre = {}, gears = 6) => ({
    speed_own: [vx, vy, 0], omega_own: [0, 0, r], accel: [0, vx * r, 0], mass: 1250, gear: 1, gears,
    wheel: [[1.2, 0.8, 0.33], [1.2, -0.8, 0.33], [-1.2, 0.8, 0.34], [-1.2, -0.8, 0.34]].map(hub => ({ hub, load: 3000, grip: 1.3, slip_angle: 0, slip_ratio: 0, slip_speed: 0, ...(hub[0] < 0 ? tyre : {}) })),
  });
  const out = {};
  // Wheel bypasses filter 1:1
  const hW = new Hands();
  hW.step({ steer: 0.73, throttle: 1, brake: 0, device: DEVICE.WHEEL }, mkCar(70, -4, 0.5), out, { aids: 'auto' });
  check(Math.abs(out.steer - 0.73) < 1e-9 && out.stability === 0, 'hands-wheel-1to1', `steer=${out.steer.toFixed(4)} stab=${out.stability}`);

  // Full steering turns the front wheels as far as the tyres hold best (0.155 rad), at any speed, and up to the stop only when walking; half the stick asks for much less; keys take longer
  const run = (kmh, steer, time, device, aids = 'auto') => { const h = new Hands(), o = {}, c = mkCar(kmh / 3.6, 0, 0); for (let i = 0; i < time * 120; i++) h.step({ steer, throttle: 0.5, brake: 0, device }, c, o, { aids }); return Math.abs(o.steer * 0.45); };
  const full = [60, 150, 280].map(v => run(v, 1, 1, DEVICE.GAMEPAD)), half = run(100, 0.5, 1, DEVICE.GAMEPAD), slow = run(5, 1, 1, DEVICE.GAMEPAD), tap = run(100, 1, 0.1, DEVICE.KEYBOARD);
  check(full.every(d => Math.abs(d - 0.15) < 0.002) && slow > 0.4, 'hands-full', `60/150/280 km/h: ${full.map(d => d.toFixed(3)).join(' ')} rad, 5 km/h: ${slow.toFixed(3)}`);
  check(half > 0.03 && half < 0.06 && tap > 0.015 && tap < 0.05, 'hands-gentle', `half the stick ${half.toFixed(3)} rad, a key for 0.1 s ${tap.toFixed(3)}`);
  // The right foot: full gas as long as the rear tyres hold, less when they slide in a bend; not for a wheel with pedals, not without aids
  const gas = (tyre, device, aids = 'auto') => { const h = new Hands(), o = {}, c = mkCar(20, 0, 0, tyre); for (let i = 0; i < 60; i++) h.step({ steer: 0, throttle: 1, brake: 0, device }, c, o, { aids }); return o.throttle; };
  const spin = { slip_ratio: 0.2, slip_angle: 0.08 }, holds = gas({ slip_ratio: 0.08, slip_angle: 0.08 }, DEVICE.KEYBOARD), ahead = gas({ slip_ratio: 0.2 }, DEVICE.KEYBOARD), spins = gas(spin, DEVICE.KEYBOARD), pedal = gas(spin, DEVICE.WHEEL), bare = gas(spin, DEVICE.KEYBOARD, 'off');
  check(holds === 1 && ahead === 1 && spins < 0.3 && pedal === 1 && bare === 1, 'hands-foot', `holds ${holds} spins straight ahead ${ahead} in a bend ${spins.toFixed(2)} pedals ${pedal} off ${bare}`);

  // Countersteer sign: left-turn oversteer (vy < 0, r > 0) commands right countersteer (< 0); right-turn oversteer (vy > 0, r < 0) commands left (> 0)
  const hL = new Hands(), oL = {}; for (let i = 0; i < 15; i++) hL.step({ steer: 0, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, mkCar(40, -6, 0.8), oL, { aids: 'auto' });
  const hR = new Hands(), oR = {}; for (let i = 0; i < 15; i++) hR.step({ steer: 0, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, mkCar(40, 6, -0.8), oR, { aids: 'auto' });
  check(oL.steer < -0.15 && oR.steer > 0.15 && Math.abs(oL.steer + oR.steer) < 1e-6, 'hands-countersteer', `leftSlide=${oL.steer.toFixed(3)} rightSlide=${oR.steer.toFixed(3)}`);

  // Without help the stick asks for grip as well (not for an angle: 15 % of it turned the car round once), the wheels follow a slide half the way, and the true lock of the car counts for it, not the original's
  const bare2 = (steer, c, lock) => { const h = new Hands(), o = {}; for (let i = 0; i < 120; i++) h.step({ steer, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, c, o, { aids: 'off', maxSteer: 0.305, lock }); return o.steer * lock; }, flat = mkCar(200 / 3.6, 0, 0), tail = mkCar(40, -6, 0.8), lets = bare2(0, tail, 0.5236) / Math.atan2(-6 + 1.2 * 0.8, 40);
  check([0.4363, 0.5236].every(l => Math.abs(bare2(1, flat, l) - 0.15) < 0.01 && bare2(0.15, flat, l) < 0.012) && lets > 0.3 && lets < 0.7, 'hands-off', `200 km/h: all of the stick ${bare2(1, flat, 0.5236).toFixed(3)} rad, 15 % ${bare2(0.15, flat, 0.5236).toFixed(4)}; let go in a slide they follow ${(lets * 100).toFixed(0)} %`);

  // Tyre noise, smoke and marks: a tyre that holds makes none, however fast it creeps over the road; one beyond its best does; not one in the air
  const w = (slip_angle, slip_ratio, slip_speed, load = 3500) => slide({ slip_angle, slip_ratio, slip_speed, load }), holding = w(0.05, 0.03, 4), edge = w(0.11, 0, 5), burning = w(0.3, 0.2, 8), light = w(0.3, 0.2, 8, 100);
  check(holding < 1 && edge < 1.4 && burning > 4 && light < 1.6, 'slide', `half the grip ${holding.toFixed(2)}, all of it ${edge.toFixed(2)}, beyond ${burning.toFixed(2)}, hardly touching ${light.toFixed(2)}`);

  // Manual gear edges
  const hM = new Hands(), oM = {}, cM = mkCar(30, 0, 0);
  hM.step({ steer: 0, throttle: 1, brake: 0, shiftUp: 1, device: DEVICE.GAMEPAD }, cM, oM, { manual: true });
  const gUp = oM.gear;
  hM.step({ steer: 0, throttle: 0, brake: 0, shiftDown: 1, device: DEVICE.GAMEPAD }, cM, oM, { manual: true });
  const gDn = oM.gear;
  check(gUp === 2 && gDn === 1 && oM.auto_gear === 0 && oM.auto_clutch === 1, 'hands-manual-gears', `up=${gUp} down=${gDn}`);
}

// ---- 2. Full Engine + Bridge + Between test on Suzuka
const dir = process.env.DISC ?? (fs.readdirSync('.').some(f => /\.cue$/i.test(f)) ? '.' : '/home/schani/Work/le-mans-24');
const disc = await openDisc(fs.readdirSync(dir).filter(f => /\.(cue|bin)$/i.test(f)).map(name => {
  const fd = fs.openSync(`${dir}/${name}`, 'r'), size = fs.statSync(`${dir}/${name}`).size;
  return { name, size, read(o, n) { const b = new Uint8Array(Math.max(0, Math.min(n, size - o))); const k = fs.readSync(fd, b, 0, b.length, o); return b.subarray(0, k); } };
}));
const wasm = new WebAssembly.Module(zlib.gunzipSync(fs.readFileSync('web/data/engine.wasm.gz')));
const sinBuf = fs.readFileSync('web/data/sin.bin');
const sinTable = new Uint32Array(sinBuf.buffer, sinBuf.byteOffset, sinBuf.byteLength >> 2);
const simData = await openSimData(disc);

const simWasmPath = process.env.SIM_WASM ?? (fs.existsSync('web/data/sim.wasm') ? 'web/data/sim.wasm' : null);
const makeSim = async () => {
  if (simWasmPath) return openSim(fs.readFileSync(simWasmPath));
  const { createStubSim } = await import('/home/schani/Work/le-mans-24/build/sim/bridge/stub_sim.mjs');
  return createStubSim();
};

// ---- 1b. The hands must not make the front wheels tremble: stick held still, gas on and off, hard cold tyres, a flat plain (the first version of these hands did at 58 km/h, as their own feeling for the car fed itself)
{
  const sim = await makeSim(); let worst = [0, 'none'], n = 0;
  if (sim.service) for (const name of ['porsche64', 'toyota28', 'viper51', 'panoz44']) { const txt = (await simData.car('', name)).physics;
    for (const kmh of [30, 45, 58, 80, 110, 160, 240]) for (const stick of [0.03, 0.5]) { sim.clear(8); sim.car(0, txt, name, { trim: 1, fuel: 75 }); sim.place(0, 0, 0, 0, 0, kmh / 3.6); sim.service(0, 75, 2); const h = new Hands(), c = sim.cars[0], o = sim.inputs[0]; h.gear = c.gear; let lo = 9, hi = -9; n++;
      for (let k = 0; k < 360; k++) { h.step({ steer: k < 10 ? 0.4 : stick, throttle: c.speed < kmh / 3.6 && k % 24 < 12 ? 0.95 : 0, brake: 0, handbrake: 0, device: DEVICE.GAMEPAD }, c, o, { aids: 'auto', maxSteer: 0.45 }); sim.step(); if (k >= 180) { lo = Math.min(lo, o.steer * 0.45); hi = Math.max(hi, o.steer * 0.45); } }
      if (hi - lo > worst[0]) worst = [hi - lo, `${name} ${kmh} km/h stick ${stick}`]; } }
  // The same on the road: without help a little of the stick is a gentle bend at any speed, three quarters do not turn the car round
  if (sim.lock) { const txt = (await simData.car('', 'porsche64')).physics, bend = (kmh, stick, style) => { sim.clear(8); sim.weather.style = style; sim.car(0, txt, 'porsche64', { trim: 1, fuel: 25 }); sim.place(0, 0, 0, 0, 0, kmh / 3.6); const h = new Hands(), c = sim.cars[0], o = sim.inputs[0]; h.gear = c.gear; let g = 0, side = 0; for (let k = 0; k < 360; k++) { h.step({ steer: k < 30 ? 0 : stick, throttle: clamp01(0.25 + (kmh / 3.6 - c.speed) * 0.6), brake: 0, handbrake: 0, device: DEVICE.GAMEPAD }, c, o, { aids: 'off', maxSteer: 0.305, lock: sim.lock(0), arcade: !!style }); sim.step(); g = Math.max(g, Math.abs(c.omega_own[2]) * c.speed / 9.81); side = Math.max(side, Math.abs(Math.atan2(c.speed_own[1], c.speed_own[0])) * 57.3); } return [g, side]; }, clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
    const little = [], much = []; for (const style of [0, 1]) for (const kmh of [60, 130, 200, 250]) { little.push(bend(kmh, 0.15, style)[0]); much.push(bend(kmh, 0.75, style)[1]); } sim.weather.style = 0;
    check(sim.lock(0) > 0.4 && Math.max(...little) < 0.45 && Math.max(...much) < 12, 'hands-off-road', `lock ${sim.lock(0).toFixed(3)}; 15 % of the stick ${Math.max(...little).toFixed(2)} g at most, 75 % ${Math.max(...much).toFixed(1)} degrees sideways at most`); }
  check((n === 56 || !sim.service) && worst[0] < 0.04, 'hands-no-trembling', `${n} runs, front wheels move ${worst[0].toFixed(3)} rad at most (${worst[1]})`);
}
console.log('INFO sim backend:', simWasmPath ?? 'stub_sim.mjs');

const fnv = buf => { let h = 2166136261 >>> 0; for (let i = 0; i < buf.length; i++) h = Math.imul(h ^ buf[i], 16777619) >>> 0; return h; };
const ramHash = e => { let h = 0; for (let k = HEAP >> 2, z = k + (0x1000000 >> 2); k < z; k++) h = Math.imul(h ^ e.u32[k], 0x01000193); return h >>> 0; };

async function runScenario({ iniText, maxSteps, driver, onCheck }) {
  const ini = parseIni(iniText);
  const bundle = await simData.preload(ini.trackPath, ini.trackModel, ini.carModel);
  const sim = await makeSim();
  const bridge = new Bridge({ sim, bundle, ini });
  class Stop extends Error {}
  let steps = 0, gamePtr = 0;
  const e = await new Engine({
    wasm, disc, sinTable, overrides: { '/LEMANS.INI': new TextEncoder().encode(iniText) }, log: () => {},
    pad: () => ({ buttons: 0, rt: 0, lt: 0, x: 128, y: 128 }),
    step(game) {
      gamePtr = game;
      if (!bridge.attached) { if (!bridge.attach(e, game)) return; }
      steps++;
      for (let k = 0; k < 4; k++) bridge.step120(e, game, driver(steps, k, e, bridge));
      bridge.applyToEngine(e, game);
      if (onCheck) onCheck(steps, e, game, bridge);
      if (steps >= maxSteps) throw new Stop();
    },
  }).init();
  e.device.rtc = 0x5bf0c7e5;
  try { e.run(); } catch (x) { if (!(x instanceof Stop)) throw x; }
  return { e, gamePtr, bridge, sim, steps };
}

// Scenario A: Suzuka 12-car race — countdown hold, acceleration, Between 120 Hz, pit service, restart & replay determinism
const suzukaIni = '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType 2\nm_raceLaps 2\nm_aiCars 11\nm_gridPosition 12\nm_difficultyLevel 2\nm_secondsIntoDay 41400\nm_track1Path tracks/suzuka\nm_track1ModelName suzuka\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n# aids auto\n';
let holdDrift = 0, holdRpm = 0, greenStep = 0, betweenOk = false, betweenMs = 0, ramUnchanged = false, liveHashAt360 = 0;
const between = await new Between({ wasm, sinTable }).init();
const baseBuf = new Uint8Array(baseSize(between.e));

const resA = await runScenario({
  iniText: suzukaIni,
  maxSteps: 360,
  driver(step, k, e, br) {
    const started = e.r8(br.race + 0x98) !== 0;
    if (!started) return { steer: 0, throttle: 0.7, brake: 0, device: DEVICE.GAMEPAD };
    if (!greenStep) greenStep = step;
    const t = step - greenStep;
    return { steer: t > 60 && t < 90 ? 0.25 : 0, throttle: 1, brake: 0, device: DEVICE.GAMEPAD };
  },
  onCheck(step, e, game, br) {
    const pMeta = br.meta.find(m => m.isPlayer), pCar = br.sim.cars[pMeta.slot];
    if (step === 60) {
      holdDrift = Math.hypot(pCar.pos[0] - pMeta.x, pCar.pos[1] - pMeta.y);
      holdRpm = pCar.rpm;
    }
    if (step === 300) {
      // Test Between 120 Hz sub-steps using packed simRing slots!
      const hBefore = ramHash(e);
      const snap = save(e, baseBuf);
      // Generate 3 future 120 Hz states on a saved snapshot of sim, draw each in Between
      const savedSim = br.sim.save(), savedHands = br.hands.save();
      const savedMeta = br.meta.map(m => [m.badTicks, m.stuckTicks, m.rescueCooldown, m.pitStopTicks, m.pitServiced, m.goodX, m.goodY, m.goodZ, m.goodH]);
      const xs = [], t0 = performance.now();
      let allDrawn = true;
      for (let k = 1; k <= 3; k++) {
        br.step120(e, game, { steer: 0, throttle: 1, brake: 0, device: DEVICE.GAMEPAD });
        const slotOff = br.lastSlot * SIM_SLOT_WORDS;
        between.e.step = () => { injectSim(between.e, br.ringF, br.ringU, slotOff); };
        const ok = between.draw(baseBuf, snap, game, k / 4, null, 1, 1.2);
        allDrawn = allDrawn && ok;
        xs.push(between.e.rf(pMeta.pp + 0xa4));
      }
      betweenMs = (performance.now() - t0) / 3;
      between.e.step = null;
      br.sim.restore(savedSim); br.hands.restore(savedHands);
      br.meta.forEach((m, i) => { [m.badTicks, m.stuckTicks, m.rescueCooldown, m.pitStopTicks, m.pitServiced, m.goodX, m.goodY, m.goodZ, m.goodH] = savedMeta[i]; });
      br.log.length -= 3; br.tick -= 3;
      const d1 = Math.abs(xs[1] - xs[0]), d2 = Math.abs(xs[2] - xs[1]);
      betweenOk = allDrawn && d1 > 0.05 && d2 > 0.05;
      ramUnchanged = ramHash(e) === hBefore;
    }
    if (step === 360) liveHashAt360 = fnv(br.sim.save());
  },
});

const pMetaA = resA.bridge.meta.find(m => m.isPlayer), pCarA = resA.sim.cars[pMetaA.slot];
check(resA.bridge.meta.length === 12, 'suzuka-attach', `cars=${resA.bridge.meta.length} player=${pMetaA.model}`);
check(holdDrift < 0.05 && holdRpm > 2000, 'countdown-hold', `drift=${holdDrift.toFixed(4)} m rpm=${holdRpm.toFixed(0)}`);
check(pCarA.speed > 20 && pCarA.gear >= 2, 'suzuka-drive', `speed=${(pCarA.speed * 3.6).toFixed(1)} km/h gear=${pCarA.gear} rpm=${pCarA.rpm.toFixed(0)}`);
const aiMoving = resA.bridge.meta.filter(m => !m.isPlayer && resA.sim.cars[m.slot].speed > 15).length;
check(aiMoving >= 9, 'ai-opponents-drive', `moving=${aiMoving}/11`);
check(betweenOk && ramUnchanged, 'between-120hz', `drawn=${betweenOk} avg=${betweenMs.toFixed(2)} ms ramUnchanged=${ramUnchanged}`);

// Test trackside cones: placed from lmCollidablesManager (*_WITCHESHATS.VTXT), knock cone 0 -> moves in sim AND Dreamcast plPhysics, resets on restart!
{
  const br = resA.bridge, e = resA.e;
  const nCones = br.conesMeta.length;
  check(nCones > 0 && br.sim.coneCount() === nCones, 'cones-placed', `count=${nCones}`);
  if (nCones > 0) {
    const c0 = br.conesMeta[0], st0 = br.sim.coneStates[0];
    const x0 = st0.pos[0], y0 = st0.pos[1], z0 = st0.pos[2];
    const savedW = br.sim.save();
    // Place player car 2 m behind cone 0 heading straight into it at 25 m/s
    br.sim.place(pMetaA.slot, x0 - 2.0, y0, z0, 0, 25);
    for (let k = 0; k < 40; k++) { br.sim.inputs[pMetaA.slot].mode = 1; br.sim.inputs[pMetaA.slot].throttle = 0.5; br.sim.inputs[pMetaA.slot].brake = 0; br.sim.step(); }
    const moved = Math.hypot(st0.pos[0] - x0, st0.pos[1] - y0);
    br.lastSlot = (br.lastSlot + 1) % 8;
    const { packSim } = await import('../web/bridge.js');
    packSim(br.sim, br.meta.length, br.meta, br.ringF, br.ringU, br.lastSlot * SIM_SLOT_WORDS, ++br.seq, br.tick, br.conesMeta);
    injectSim(e, br.ringF, br.ringU, br.lastSlot * SIM_SLOT_WORDS);
    const ppCone = e.r32(c0.rec);
    const dcDist = Math.hypot(e.rf(ppCone + 0xa4) - st0.pos[0], e.rf(ppCone + 0xa8) - st0.pos[1]);
    check(st0.hit > 0.5 && moved > 1.0 && dcDist < 0.01, 'cones-knock-and-sync', `hit=${st0.hit} moved=${moved.toFixed(2)}m dcErr=${dcDist.toFixed(4)}m`);
    // Restore (restart / replay) puts cone back upright at initial pos
    br.sim.restore(savedW);
    packSim(br.sim, br.meta.length, br.meta, br.ringF, br.ringU, br.lastSlot * SIM_SLOT_WORDS, ++br.seq, br.tick, br.conesMeta);
    injectSim(e, br.ringF, br.ringU, br.lastSlot * SIM_SLOT_WORDS);
    const resetErr = Math.hypot(e.rf(ppCone + 0xa4) - x0, e.rf(ppCone + 0xa8) - y0);
    check(st0.hit < 0.5 && resetErr < 0.01, 'cones-reset', `hit=${st0.hit} resetErr=${resetErr.toFixed(4)}m`);
  }
}

// Test pit service via Dreamcast CPPitObserver memory writes (fuel bump + Inter tyre compound = 2 -> sim 3)
{
  const br = resA.bridge, e = resA.e;
  const savedW = br.sim.save();
  const fuelBefore = pCarA.fuel;
  br.sim.service(pMetaA.slot, 15, 1); // drain to 15 kg
  br.lastFuelLitres = pMetaA.lastFuelLitres = 20;
  pMetaA.lastDcWear = 0.2; pMetaA.lastDcTyre = 0;
  e.u8[HEAP + (pMetaA.carPtr + 0x50 & 0xffffff)] = 1; // in pit lane
  e.f32[HEAP + (pMetaA.cp + 0x450 & 0xffffff) >> 2] = e.rf(pMetaA.pd + 0x3e0) * 0.9; // 90% tank refuel
  e.f32[HEAP + (pMetaA.cp + 0xec & 0xffffff) >> 2] = 0; // fresh tyres
  e.w32(pMetaA.cp + 0x48c, 2); // Inter in Dreamcast enum -> sim 3
  br.applyToEngine(e, resA.gamePtr);
  const fuelAfter = pCarA.fuel;
  e.u8[HEAP + (pMetaA.carPtr + 0x50 & 0xffffff)] = 0;
  check(fuelAfter > 50 && br.pitEvents.size > 0 && br.pitEvents.get(br.tick)?.[0]?.cmp === 3, 'pit-service-compound', `fuel 15 -> ${fuelAfter.toFixed(1)} kg cmp=${br.pitEvents.get(br.tick)?.[0]?.cmp}`);
  br.sim.restore(savedW); br.pitEvents.clear(); pMetaA.pitServiced = false; pMetaA.lastDcTyre = 0; e.w32(pMetaA.cp + 0x48c, 0);
}

// Test deterministic replay: flip game's replayState to 0 so Bridge itself enters replay mode and replays its recorded log!
{
  const br = resA.bridge, nTicks = br.log.length;
  const rep = resA.e.r32(br.race + 0xcc);
  resA.e.w32(rep + 0xa0, 0); // enter replay playback
  for (let i = 0; i < nTicks; i++) br.step120(resA.e, resA.gamePtr, null);
  const replayHash = fnv(br.sim.save());
  check(br.inReplay && replayHash === liveHashAt360, 'replay-determinism', `live=0x${liveHashAt360.toString(16)} replay=0x${replayHash.toString(16)} ticks=${nTicks}`);
  // Leave replay, test manual rescue + off-map rescue
  resA.e.w32(rep + 0xa0, 1);
  const pm = br.meta.find(m => m.isPlayer), pc = br.sim.cars[pm.slot];
  pm.rescueCooldown = 0;
  const rescBefore = br.rescues ?? 0;
  const home = br.sim.line(...pc.pos);
  br.sim.place(pm.slot, home.x, home.y, home.z, home.heading, 55);
  br.step120(resA.e, resA.gamePtr, { steer: 1, throttle: 1, brake: 0, rescue: 1, device: DEVICE.GAMEPAD });
  check((br.rescues ?? 0) === rescBefore && pc.speed > 54, 'stick-click-at-speed', `speed=${pc.speed.toFixed(1)}m/s`);
  br.sim.place(pm.slot, home.x, home.y, home.z, home.heading, 0);
  const fuelPre = pc.fuel;
  br.step120(resA.e, resA.gamePtr, { steer: 0, throttle: 0, brake: 0, rescue: 1, device: DEVICE.KEYBOARD });
  const upZ = 1 - 2 * (pc.q[1] * pc.q[1] + pc.q[2] * pc.q[2]);
  const ln = br.sim.line(pc.pos[0], pc.pos[1], pc.pos[2]);
  check((br.rescues ?? 0) === rescBefore + 1 && upZ > 0.95 && Math.abs(ln.side) < 1.5 && Math.abs(pc.fuel - fuelPre) < 0.05 && pc.speed > 4 && pc.speed < 8, 'rescue-manual', `upZ=${upZ.toFixed(3)} side=${ln.side.toFixed(2)}m spd=${pc.speed.toFixed(1)}m/s fuelDelta=${Math.abs(pc.fuel - fuelPre).toFixed(4)}`);
  // Stuck against wall (walking pace + full throttle for 4 s = 480 ticks) triggers auto rescue
  pm.rescueCooldown = 0; pm.stuckTicks = 479;
  br.sim.place(pm.slot, pc.pos[0], pc.pos[1], pc.pos[2], 0, 0.2);
  const rescStuck0 = br.rescues ?? 0;
  br.step120(resA.e, resA.gamePtr, { steer: 0, throttle: 1, brake: 0, rescue: 0, device: DEVICE.GAMEPAD });
  check((br.rescues ?? 0) === rescStuck0 + 1 && pc.speed > 4, 'rescue-stuck-4s', `rescues=${br.rescues} spd=${pc.speed.toFixed(1)}m/s`);
}

// Scenario B: Time trial (m_raceType 1) -> 1 car, 25 kg fuel
const ttIni = '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType 1\nm_raceLaps 2\nm_aiCars 0\nm_gridPosition 1\nm_difficultyLevel 2\nm_secondsIntoDay 41400\nm_track1Path tracks/suzuka\nm_track1ModelName suzuka\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n';
const resB = await runScenario({ iniText: ttIni, maxSteps: 10, driver: () => ({ steer: 0, throttle: 0, brake: 0 }) });
check(resB.bridge.meta.length === 1 && Math.abs(resB.sim.cars[0].fuel - 25) < 0.2, 'time-trial', `cars=${resB.bridge.meta.length} fuel=${resB.sim.cars[0].fuel.toFixed(2)} kg`);

// Scenario C: Practice with traffic (m_raceType 6) -> starts immediately without red-light countdown
const prIni = '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType 6\nm_raceLaps 2\nm_aiCars 5\nm_gridPosition 1\nm_difficultyLevel 2\nm_secondsIntoDay 41400\nm_track1Path tracks/suzuka\nm_track1ModelName suzuka\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n';
const resC = await runScenario({ iniText: prIni, maxSteps: 60, driver: () => ({ steer: 0, throttle: 1, brake: 0 }) });
const pCarC = resC.sim.cars[resC.bridge.meta.find(m => m.isPlayer).slot];
check(resC.bridge.meta.length === 6 && pCarC.speed > 10, 'practice', `cars=${resC.bridge.meta.length} speed=${(pCarC.speed * 3.6).toFixed(1)} km/h`);

// The two feels of the new simulation: the same two tries in the middle of the main straight (hard on the brakes from 180 km/h; the stick to the side at 110 km/h, over before the car
// reaches the edge) with the realistic and the arcade tyres. Arcade turns far better and stops as the original does (verify/simgears.mjs), stays on the asphalt, and its replay is exact too (the hands remember more there)
{
  const feel = async arcade => {
    let side = 0, stop = 0, off = 0, green = 0, home = null;
    const r = await runScenario({
      iniText: ttIni + (arcade ? '# feel arcade\n' : ''), maxSteps: 420,
      driver: (step, k, e, br) => {
        const c = br.sim.cars[0]; if (!green && e.r8(br.race + 0x98)) { green = step; home = br.sim.line(...c.pos); }
        const t = green ? step - green : -1, put = v => { br.sim.place(0, home.x, home.y, home.z, home.heading, v); br.hands.reset(); br.hands.gear = 3; };
        if (k === 0 && t === 0) put(50); if (k === 0 && t === 60) put(30.6);
        return { steer: t >= 66 && t < 84 ? 0.9 : 0, throttle: 0, brake: t >= 6 && t < 40 ? 1 : 0, device: DEVICE.GAMEPAD };
      },
      onCheck(step, e, game, br) {
        const c = br.sim.cars[0], t = green ? step - green : -1; 
        if (t >= 12 && t < 30) stop -= c.accel[0] / 9.81 / 18; if (t >= 76 && t < 84) { side += Math.abs(c.accel[1]) / 9.81 / 8; off = Math.max(off, Math.abs(br.sim.line(...c.pos).side)); }
      },
    });
    return { side, stop, off, r };
  };
  const real = await feel(false), arc = await feel(true), g = x => `side ${x.side.toFixed(2)} g, brakes ${x.stop.toFixed(2)} g, ${x.off.toFixed(1)} m from the line`;
  check(real.r.sim.weather.style === 0 && arc.r.sim.weather.style === 1 && real.off < 5 && arc.off < 5 && real.side > 0.9 && real.stop > 0.9 && arc.side > real.side * 1.2 && arc.stop > real.stop && arc.stop < 2.3, 'arcade-feel', `realistic: ${g(real)}; arcade: ${g(arc)}`);
  const run = await runScenario({ iniText: ttIni + '# feel arcade\n', maxSteps: 420, driver: (step, k) => ({ steer: 0.5 * Math.sin((step * 4 + k) / 50), throttle: step % 90 < 70 ? 1 : 0, brake: step % 90 > 80 ? 0.7 : 0, device: step % 200 < 100 ? DEVICE.GAMEPAD : DEVICE.KEYBOARD }) });
  const br = run.bridge, e = run.e, live = fnv(br.sim.save()), rep = e.r32(br.race + 0xcc), gone = br.sim.cars[0].speed;
  e.w32(rep + 0xa0, 0); for (let i = 0, n = br.log.length; i < n; i++) br.step120(e, run.gamePtr, null);
  const again = fnv(br.sim.save()); check(br.inReplay && again === live && gone > 8, 'arcade-replay', `${(gone * 3.6).toFixed(0)} km/h live=0x${live.toString(16)} replay=0x${again.toString(16)}`);
}

// ---- 3. Scenario D: Player pit stops & human-proof edge cases on Suzuka Short
// Verifies Original-matching crew messages, crew sounds, tyre/fuel/damage service, pit-lane lap counting (1->2),
// plus wrong-place stop (no Pit Menu input), drive-through without stopping, and early exit before pit-exit gate.
if (simWasmPath) {
  const pitIniText = '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType 2\nm_raceLaps 2\nm_aiCars 1\nm_gridPosition 1\nm_difficultyLevel 2\nm_secondsIntoDay 41400\nm_track1Path tracks/suzuka_s\nm_track1ModelName suzuka_s\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n# aids auto\n';
  const pitIni = parseIni(pitIniText);
  const pitBundle = await simData.preload(pitIni.trackPath, pitIni.trackModel, pitIni.carModel);
  const isSndPlaying = (e, snd) => {
    if ((snd >>> 24) !== 0x8c) return false;
    const vt = e.r32(snd); if ((vt >>> 24) !== 0x8c) return false;
    const fn = e.r32(vt + 0x30); if ((fn >>> 24) !== 0x8c) return false;
    const entry = e.x.entry.value >> 2, spPtr = e.x.spPtr() >> 2, savedSp = e.u32[spPtr];
    e.u32[entry + 4] = snd; e.u32[entry + 15] = (savedSp - 256) & ~15;
    e.x.callFn(fn); e.u32[spPtr] = savedSp;
    return (e.u32[entry] & 0xff) !== 0;
  };
  const drivePts = (c, pts, wrap, startIdx, vTgt) => {
    let best = startIdx, bestD = 1e18;
    const end = wrap ? pts.length : Math.min(pts.length, startIdx + 10);
    for (let i = wrap ? 0 : startIdx; i < end; i++) {
      const d = (pts[i][0] - c.pos[0]) ** 2 + (pts[i][1] - c.pos[1]) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    const n = pts.length; let la = wrap ? Math.max(2, Math.min(7, Math.round(c.speed / 11))) : 2; if (!wrap) while (best + la < n - 1 && Math.hypot(pts[best + la][0] - c.pos[0], pts[best + la][1] - c.pos[1]) < c.speed * 0.6) la++; // (whoever looks less than half a second ahead weaves)
    const tgt = wrap ? pts[(best + la) % n] : pts[Math.min(best + la, n - 1)];
    const h = Math.atan2(2 * (c.q[1] * c.q[2] + c.q[0] * c.q[3]), 1 - 2 * (c.q[2] * c.q[2] + c.q[3] * c.q[3]));
    let err = (Math.atan2(tgt[1] - c.pos[1], tgt[0] - c.pos[0]) - h + Math.PI) % (2 * Math.PI);
    if (err < 0) err += 2 * Math.PI; err -= Math.PI;
    let vCap = vTgt;
    if (wrap) {
      for (let k = 1; k <= 8; k++) {
        const p0 = pts[(best + k - 1) % n], p1 = pts[(best + k) % n], p2 = pts[(best + k + 1) % n];
        const ax = p1[0] - p0[0], ay = p1[1] - p0[1], bx = p2[0] - p1[0], by = p2[1] - p1[1];
        const la1 = Math.hypot(ax, ay) || 1, lb1 = Math.hypot(bx, by) || 1;
        const kappa = Math.abs(ax * by - ay * bx) / (la1 * lb1 * 0.5 * (la1 + lb1));
        if (kappa > 0.002) vCap = Math.min(vCap, Math.sqrt(11.0 / kappa));
      }
    }
    return { best, steer: Math.max(-1, Math.min(1, err * 2.4)), throttle: c.speed < vCap ? 0.95 : 0, brake: c.speed > vCap + 2.5 ? Math.min(1, (c.speed - vCap) / 10) : 0, handbrake: 0, device: DEVICE.GAMEPAD };
  };

  async function runPitCase(mode) {
    const sim = await makeSim();
    const bridge = new Bridge({ sim, bundle: pitBundle, ini: pitIni });
    class Stop extends Error {}
    let steps = 0, greenStep = 0, pitPhase = 0, pitI = 0, pitEnterStep = 0, pitExitStep = 0;
    let mainPts = [], pitPts = [], pm = null, prevLap = -1, prevMsg = '';
    let padOut = { buttons: 0, rt: 0, lt: 0, x: 128, y: 128 };
    const msgs = [];
    let lap2InPit = false, lap2X = 0, airSnd = false, fuelSnd = false, fuelStop = false, fuelBefore = 0, dcTyreAfter = -1, dmgAfter = -1, gearShown = 9, tyreSeen = -1, tyrePressed = -99, menuMoved = 0, earlyPlaced = false, fastSkip = 0;

    const e = await new Engine({
      wasm, disc, sinTable, overrides: { '/LEMANS.INI': new TextEncoder().encode(pitIniText) }, log: () => {},
      pad: () => bridge.attached ? bridge.gamePad(e, padOut) : padOut, // (as worker.js does)
      step(game) {
        if (!bridge.attached) {
          if (!bridge.attach(e, game)) return;
          pm = bridge.meta.find(m => m.isPlayer);
          const LINES = 0x8c1f6bb8, n = e.r32(LINES + 0x10), p = e.r32(LINES + 0x20) >>> 0, m = e.r32(e.r32(LINES + 0x30) >>> 0);
          for (let i = 0; i < m; i++) mainPts.push([e.rf(p + i * 80 + 4), e.rf(p + i * 80 + 8), e.rf(p + i * 80 + 12)]);
          const rawPit = []; for (let i = m; i < n; i++) rawPit.push([e.rf(p + i * 80 + 4), e.rf(p + i * 80 + 8), e.rf(p + i * 80 + 12)]);
          pitPts = [...rawPit.slice(12), ...rawPit.slice(0, 12)];
          sim.service(pm.slot, (sim.cars[pm.slot].fuel_max || 75) * 0.45, 1);
          return;
        }
        steps++;
        bridge.syncCarPtrs(e);
        const c = sim.cars[pm.slot], started = e.r8(bridge.race + 0x98) !== 0;
        if (started && !greenStep) greenStep = steps;

        const pCar = pm.carPtr, lap = e.r32(pCar + 0x164) | 0, cpIdx = e.r32(pCar + 0x168) | 0, inPit = e.r8(pCar + 0x50);
        const hud = e.r32(pCar + 0x74), menuClosed = (hud >>> 24) === 0x8c ? e.r8(hud + 0x354) : -1;
        let msg = ''; if ((hud >>> 24) === 0x8c) { try { msg = e.str(hud + 0x40); } catch {} }
        if (msg && msg !== prevMsg) { msgs.push(msg); prevMsg = msg; }
        if (lap === 2 && prevLap === 1) { lap2InPit = inPit !== 0; lap2X = c.pos[0]; }
        prevLap = lap;

        if (inPit && !pitEnterStep) {
          pitEnterStep = steps; fuelBefore = c.fuel;
          e.w32(pCar + 0x1f4, e.r32(pCar + 0x1f4) | 2); // front bodywork damage to verify repair
        }
        if (pitEnterStep && !inPit && !pitExitStep) pitExitStep = steps;

        const pitSnd = e.r32(0x8c27a238);
        if ((pitSnd >>> 24) === 0x8c) {
          if (isSndPlaying(e, e.r32(pitSnd + 4))) airSnd = true;
          const rp = isSndPlaying(e, e.r32(pitSnd));
          if (rp) fuelSnd = true;
          if (fuelSnd && !rp && pm.pitServiced) fuelStop = true;
        }

        // For the 3 edge-case modes, fast-forward through CP 1 -> CP 2 once Lap 1 starts so tests stay snappy
        if (mode !== 'full' && started && lap === 1 && pitPhase === 0) {
          if (cpIdx === 0 && fastSkip === 0 && steps > greenStep + 20) {
            fastSkip = 1; const ln = sim.line(350, -160, 0); sim.place(pm.slot, ln.x, ln.y, ln.z, ln.heading, 38);
          } else if (cpIdx === 1 && fastSkip === 1) {
            fastSkip = 2; const ln = sim.line(-295, -126, 0); sim.place(pm.slot, ln.x, ln.y, ln.z, ln.heading, 34);
          }
        }

        if (started && pitPhase === 0 && lap === 1 && cpIdx === 2 && Math.hypot(c.pos[0] - pitPts[0][0], c.pos[1] - pitPts[0][1]) < 48) {
          pitPhase = 1; pitI = 0;
        }

        const boxX = e.rf(pCar + 0xa8), boxY = e.rf(pCar + 0xac), dBox = Math.hypot(c.pos[0] - boxX, c.pos[1] - boxY);
        let raw = { steer: 0, throttle: 0, brake: 0, handbrake: 0, device: DEVICE.GAMEPAD };
        padOut = { buttons: 0, rt: 0, lt: 0, x: 128, y: 128 };
        if (!started) {
          raw = { steer: 0, throttle: 0.4, brake: 0, handbrake: 0, device: DEVICE.GAMEPAD };
        } else if (pitPhase === 1) {
          const d = drivePts(c, pitPts, false, pitI, 16);
          pitI = d.best; raw = d;
          if (mode === 'full' && inPit) {
            const dt = steps - pitEnterStep;
            if (dt >= 15 && dt <= 18) padOut.buttons = 1 << 6; // Left -> Hard Slicks
            if (dt >= 28 && dt <= 31) padOut.buttons = 1 << 4; // Up -> OK
            if (dt >= 40 && dt <= 43) padOut.buttons = 1 << 2; // A -> Confirm
            if (!pm.pitServiced && dBox < 24) raw = { steer: d.steer, throttle: 0, brake: 1, handbrake: 0, device: DEVICE.GAMEPAD };
          } else if (mode === 'wrong-place' && inPit) {
            if (!pm.pitServiced && dBox > 65 && dBox < 90) raw = { steer: d.steer, throttle: 0, brake: 1, handbrake: 0, device: DEVICE.GAMEPAD };
          } else if (mode === 'early-exit' && inPit) {
            if (!earlyPlaced && steps > pitEnterStep + 90) {
              earlyPlaced = true; const ln = sim.line(-180, 6, 0); sim.place(pm.slot, ln.x, ln.y, ln.z, ln.heading, 15);
            }
            if (earlyPlaced) raw = drivePts(c, mainPts, true, 0, 52);
          }
          if (pitExitStep && steps > pitExitStep + 10) pitPhase = 2;
        } else {
          raw = drivePts(c, mainPts, true, 0, 58);
        }

        Object.assign(padOut, { x: Math.max(0, Math.min(255, Math.round(128 - raw.steer * 127))), rt: Math.round(raw.throttle * 255), lt: Math.round(raw.brake * 255) }); // the game gets the same stick and pedals the player drives with: they must not work the pit menu
        if (inPit && !menuClosed && !padOut.buttons) { const now = e.r32(hud + 852 + 0x1c); if (tyreSeen >= 0 && now !== tyreSeen && steps - tyrePressed > 10) menuMoved++; tyreSeen = now; } else if (padOut.buttons) { tyrePressed = steps; tyreSeen = -1; }
        for (let k = 0; k < 4; k++) bridge.step120(e, game, raw);
        bridge.applyToEngine(e, game);
        if (pm.pitCrewStarted) gearShown = e.r32(pm.cp + 0x3b8) | 0; // (braking to a standstill puts the car in reverse; the crew works on it in first gear)
        if (pm.pitServiced && dcTyreAfter < 0) { dcTyreAfter = e.r32(pm.cp + 0x48c) | 0; dmgAfter = e.r32(pm.carPtr + 0x1f4) & 0x1e; }

        if ((pitExitStep && lap >= 2 && steps > pitExitStep + 60) || steps >= 4500) {
          throw Object.assign(new Stop(), {
            result: {
              lap, inPit, vt: e.r32(pm.carPtr), menuClosed, trkMode: e.r32(e.r32(pm.carPtr + 0x2c) + 0x20),
              kmh: c.speed * 3.6, fuelBefore, fuelAfter: c.fuel, dcTyreAfter, dmgAfter,
              lap2InPit, lap2X, airSnd, fuelSnd, fuelStop, msgs, gearShown, menuMoved,
            },
          });
        }
      },
    }).init();
    e.device.rtc = 0x5bf0c7e5;
    try { e.run(); } catch (x) { if (x instanceof Stop) return x.result; throw x; }
  }

  const rFull = await runPitCase('full');
  const fullMsgs = rFull.msgs.includes('CHANGING TIRES') && rFull.msgs.includes('REFUELING') && rFull.msgs.includes('PIT COMPLETED');
  check(
    fullMsgs && rFull.airSnd && rFull.fuelSnd && rFull.fuelStop && rFull.lap === 2 && rFull.lap2InPit && Math.abs(rFull.lap2X + 98) < 5 &&
    rFull.fuelAfter > 70 && rFull.dcTyreAfter === 1 && rFull.dmgAfter === 0 && rFull.vt === 0x8c1e8e68 && rFull.inPit === 0 && rFull.menuClosed === 1 && rFull.trkMode === 0 && rFull.kmh > 75 && rFull.gearShown === 1 && rFull.menuMoved === 0,
    'pit-stop-full-suzuka-s',
    `lap=${rFull.lap}(inPit=${rFull.lap2InPit} x=${rFull.lap2X.toFixed(1)}) fuel=${rFull.fuelBefore.toFixed(1)}->${rFull.fuelAfter.toFixed(1)}kg tyre=${rFull.dcTyreAfter} dmg=${rFull.dmgAfter} snd=${rFull.airSnd}/${rFull.fuelSnd}/${rFull.fuelStop} exit=${rFull.kmh.toFixed(0)}km/h gear shown=${rFull.gearShown} menu moved by itself=${rFull.menuMoved}`,
  );

  const rWrong = await runPitCase('wrong-place');
  const wrongMsgs = rWrong.msgs.includes('CHANGING TIRES') && rWrong.msgs.includes('REFUELING') && rWrong.msgs.includes('PIT COMPLETED');
  check(
    wrongMsgs && rWrong.airSnd && rWrong.fuelSnd && rWrong.fuelStop && rWrong.lap === 2 && rWrong.lap2InPit &&
    rWrong.fuelAfter > 70 && rWrong.vt === 0x8c1e8e68 && rWrong.inPit === 0 && rWrong.menuClosed === 1 && rWrong.trkMode === 0 && rWrong.kmh > 75 && rWrong.menuMoved === 0 && rWrong.dcTyreAfter === 0,
    'pit-stop-wrong-place',
    `lap=${rWrong.lap} fuel=${rWrong.fuelBefore.toFixed(1)}->${rWrong.fuelAfter.toFixed(1)}kg menu=${rWrong.menuClosed} tyre=${rWrong.dcTyreAfter} menu moved by itself=${rWrong.menuMoved} exit=${rWrong.kmh.toFixed(0)}km/h`,
  );

  const rThru = await runPitCase('drive-through');
  check(
    rThru.lap === 2 && rThru.lap2InPit && !rThru.msgs.includes('CHANGING TIRES') && rThru.vt === 0x8c1e8e68 &&
    rThru.inPit === 0 && rThru.menuClosed === 1 && rThru.trkMode === 0 && rThru.kmh > 75,
    'pit-drive-through',
    `lap=${rThru.lap}(inPit=${rThru.lap2InPit}) menu=${rThru.menuClosed} trkMode=${rThru.trkMode} exit=${rThru.kmh.toFixed(0)}km/h`,
  );

  const rEarly = await runPitCase('early-exit');
  check(
    rEarly.lap === 2 && !rEarly.lap2InPit && rEarly.vt === 0x8c1e8e68 &&
    rEarly.inPit === 0 && rEarly.menuClosed === 1 && rEarly.trkMode === 0 && rEarly.kmh > 90,
    'pit-early-exit',
    `lap=${rEarly.lap}(inPit=${rEarly.lap2InPit}) menu=${rEarly.menuClosed} trkMode=${rEarly.trkMode} exit=${rEarly.kmh.toFixed(0)}km/h`,
  );
}

process.exit(fail ? 1 : 0);
