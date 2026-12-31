// simbridge.mjs: Node tests for web/bridge.js (Hands filter, Suzuka race, countdown, pit service, restart, replay determinism, 120 Hz Between, Time Trial).
// Uses real web/data/sim.wasm (or SIM_WASM=path) if present, else the stand-in in build/sim/bridge/stub_sim.mjs.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { openDisc } from '../web/disc.js';
import { Engine, HEAP } from '../web/engine.js';
import { Between, baseSize, save } from '../web/between.js';
import { openSim } from '../web/sim.js';
import { openSimData, parseIni } from '../web/simdata.js';
import { Bridge, Hands, DEVICE, SIM_SLOT_WORDS, injectSim } from '../web/bridge.js';

let fail = 0;
const check = (ok, label, detail) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${detail}`); if (!ok) fail++; };

// ---- 1. Unit tests for Hands steering & gear filter
{
  const mkCar = (vx, vy, r, mu = 1.4, gears = 6) => ({
    speed_own: [vx, vy, 0], omega_own: [0, 0, r], mass: 1250, downforce_front: 0.3 * vx * vx, gear: 1, gears,
    wheel: [{ hub: [1.2, 0.8, 0.33], grip: mu }, { hub: [1.2, -0.8, 0.33], grip: mu }, { hub: [-1.2, 0.8, 0.34], grip: mu }, { hub: [-1.2, -0.8, 0.34], grip: mu }],
  });
  const out = {};
  // Wheel bypasses filter 1:1
  const hW = new Hands();
  hW.step({ steer: 0.73, throttle: 1, brake: 0, device: DEVICE.WHEEL }, mkCar(70, -4, 0.5), out, { aids: 'auto' });
  check(Math.abs(out.steer - 0.73) < 1e-9 && out.stability === 0, 'hands-wheel-1to1', `steer=${out.steer.toFixed(4)} stab=${out.stability}`);

  // Gamepad full lock narrows monotonically with speed (60, 150, 280 km/h)
  const capAt = kmh => { const h = new Hands(), o = {}, c = mkCar(kmh / 3.6, 0, 0); for (let i = 0; i < 60; i++) h.step({ steer: 1, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, c, o, { aids: 'auto' }); return o.steer; };
  const s60 = capAt(60), s150 = capAt(150), s280 = capAt(280);
  check(s60 > s150 && s150 > s280 && s280 > 0.1 && s60 <= 1, 'hands-speed-cap', `60=${s60.toFixed(3)} 150=${s150.toFixed(3)} 280=${s280.toFixed(3)}`);

  // Countersteer sign: left-turn oversteer (vy < 0, r > 0) commands right countersteer (< 0); right-turn oversteer (vy > 0, r < 0) commands left (> 0)
  const hL = new Hands(), oL = {}; for (let i = 0; i < 15; i++) hL.step({ steer: 0, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, mkCar(40, -6, 0.8), oL, { aids: 'auto' });
  const hR = new Hands(), oR = {}; for (let i = 0; i < 15; i++) hR.step({ steer: 0, throttle: 0.5, brake: 0, device: DEVICE.GAMEPAD }, mkCar(40, 6, -0.8), oR, { aids: 'auto' });
  check(oL.steer < -0.15 && oR.steer > 0.15 && Math.abs(oL.steer + oR.steer) < 1e-6, 'hands-countersteer', `leftSlide=${oL.steer.toFixed(3)} rightSlide=${oR.steer.toFixed(3)}`);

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
  const fuelPre = pc.fuel, rescBefore = br.rescues ?? 0;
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

process.exit(fail ? 1 : 0);
