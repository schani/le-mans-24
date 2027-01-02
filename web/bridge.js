// Bridge between the new 120 Hz simulation (engine/sim, web/sim.js) and the original Dreamcast engine (web/engine.js).
// Nothing here runs when the original simulation is chosen.
import { roadWeather } from './weather.js';
import { Climate } from './climate.js';
import { Touch } from './touch.js';
import { HEAP } from './engine.js';
import { FIELDS } from './simfields.js';

const fOff = (name, field) => FIELDS[name].fields.find(f => f[0] === field)[1];
const CF = {
  pos: fOff('SimCarState', 'pos'), q: fOff('SimCarState', 'q'), vel: fOff('SimCarState', 'vel'), omega: fOff('SimCarState', 'omega'),
  speed_own: fOff('SimCarState', 'speed_own'), speed: fOff('SimCarState', 'speed'), rpm: fOff('SimCarState', 'rpm'), rpm_max: fOff('SimCarState', 'rpm_max'),
  gear: fOff('SimCarState', 'gear'), throttle: fOff('SimCarState', 'throttle'), fuel: fOff('SimCarState', 'fuel'), fuel_max: fOff('SimCarState', 'fuel_max'),
  limiter: fOff('SimCarState', 'limiter'), shifting: fOff('SimCarState', 'shifting'), stalled: fOff('SimCarState', 'stalled'), hit: fOff('SimCarState', 'hit'),
  wheel: fOff('SimCarState', 'wheel'), wheelSize: FIELDS.SimWheelState.size,
};
const WF = {
  contact: fOff('SimWheelState', 'contact'), normal: fOff('SimWheelState', 'normal'), travel: fOff('SimWheelState', 'travel'),
  steer: fOff('SimWheelState', 'steer'), camber: fOff('SimWheelState', 'camber'), turned: fOff('SimWheelState', 'turned'), spin: fOff('SimWheelState', 'spin'),
  load: fOff('SimWheelState', 'load'), slip_ratio: fOff('SimWheelState', 'slip_ratio'), slip_angle: fOff('SimWheelState', 'slip_angle'),
  slip_speed: fOff('SimWheelState', 'slip_speed'), wear: fOff('SimWheelState', 'wear'), brake_temp: fOff('SimWheelState', 'brake_temp'),
  brake_torque: fOff('SimWheelState', 'brake_torque'), surface: fOff('SimWheelState', 'surface'), touching: fOff('SimWheelState', 'touching'),
};
const IF = { mode: fOff('SimInput', 'mode'), brake: fOff('SimInput', 'brake') };
const NF = { pos: fOff('SimCone', 'pos'), q: fOff('SimCone', 'q'), active: fOff('SimCone', 'active') };

export const SIM_CARS = 24, SIM_HEAD = 4, SIM_CAR_WORDS = 88, SIM_CONES = 128, SIM_CONE_WORDS = 8, SIM_CONES_OFF = SIM_HEAD + SIM_CARS * SIM_CAR_WORDS, SIM_FUN_WORDS = FIELDS.SimFun.size, SIM_FUN_OFF = SIM_CONES_OFF + SIM_CONES * SIM_CONE_WORDS, SIM_SLOT_WORDS = SIM_FUN_OFF + 1 + SIM_CARS * SIM_FUN_WORDS, SIM_SLOTS = 8, SIM_RING_BYTES = SIM_SLOTS * SIM_SLOT_WORDS * 4;
export const DEVICE = { WHEEL: 0, GAMEPAD: 1, KEYBOARD: 2 };
export const AIDS = {
  // Without help the stick still asks for grip, not for an angle: a thumb has two centimetres for what a steering wheel does in two turns, and the 30 degrees the wheels can turn are three times what the tyres can use. What goes is the help: no right foot that eases off, no anti-lock brakes, and the wheels follow a slide only half the way, as the caster of a real car does; the rest is the driver's.
  // slip: how far the front tyres are turned against the way they roll at full steering (radians; they hold best at about 0.16 and have nine tenths of it at 0.09); align: how far the wheels follow that way by themselves, as a steering wheel does that one lets run; foot: how much the right foot gives way when the rear tyres slide; bend: what such wheels lack in a tight bend is added to the stick
  // exact: reckoned with the true lock of the car. Auto and strong are not: their numbers meet the original's lock of 17.5 degrees while these cars turn their wheels 25 or 30, so they steer 1.4 to 1.7 times as much as written here. That is how they were driven and found right: leave them
  auto:   { slip: 0.150, align: 0.90, foot: 1.0, abs: 1.0, tc: 0.5, stability: 0.0 },
  mild:   { slip: 0.175, align: 0.65, foot: 0.5, abs: 0.5, tc: 0.0, stability: 0.0, bend: 1, exact: true },
  off:    { slip: 0.150, align: 0.50, foot: 0.0, abs: 0.0, tc: 0.0, stability: 0.0, bend: 1, exact: true },
  strong: { slip: 0.130, align: 0.95, foot: 1.3, abs: 1.0, tc: 1.0, stability: 0.3  },
};
// The arcade style (SimWeather.style = 1): hands in a hurry. The tyres answer sooner there, so less is asked of them; half a stick means more, a key turns in at once, and the right foot gives way less. turn: how hard the hands see to it that the car turns as fast as the stick says (less for a short car like the kart), at once and no faster
const REAL = { slip: 1, stick: 1.4, low: 0.72, time: 1, foot: 1, turn: 0, stability: 0 }, ARCADE = { slip: 0.92, stick: 1.15, low: 0.88, time: 0.6, foot: 0.4, turn: 0.14, stability: 0.15 };
const DT = 1 / 120, EMPTY_FN = 0x8c026d8c;
const VT_PLAYER = 0x8c1e8e68, VT_AI = 0x8c1e8c04, VT_PHYS = 0x8c1e9538, VT_COLLIDABLES = 0x8c1f1bbc, VT_CONE_PHYS = 0x8c1ef4e0, ENVIRONMENT = 0x8c27a898;
const VT_PATCHES = [[0x8c1f18cc + 0x2c, EMPTY_FN], [0x8c1e8a08 + 0x2c, EMPTY_FN], [VT_PLAYER + 0xa8, EMPTY_FN], [VT_AI + 0xa8, EMPTY_FN]];
const SURF_FLAGS = [0, 8, 4, 8, 8, 0x40, 0x40, 0x20, 0x20, 0x20]; // enum AIR..DIRT -> Dreamcast surface flags
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const ptr = a => (a >>> 24) === 0x8c;
const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };
const dcTyreToSim = c => (c >= 0 && c <= 3) ? c + 1 : 1; // 0 Soft, 1 Hard, 2 Inter, 3 Wet -> sim.h 1..4
const weatherCompound = wet => wet >= 0.60 ? 4 : wet >= 0.25 ? 3 : 1;
const readWetness = e => { const env = e.r32(ENVIRONMENT); return ptr(env) ? clamp(e.rf(env + 0xac), 0, 1) : 0; };

// ---- What the driver's hands do: the stick and the keys ask for a force to the side, not for an angle of the wheels (deterministic at 120 Hz; never adds a force of its own)
export class Hands {
  constructor() { this.reset(); }
  reset() { this.delta = 0; this.gear = 1; this.revHold = 0; this.reversing = false; this.want = 0; this.foot = 1; this.pull = 0; this.hold = 0; }
  save() { return [this.delta, this.gear, this.revHold, this.reversing ? 1 : 0, this.want, this.foot, this.pull, this.hold]; }
  restore(s) { [this.delta, this.gear, this.revHold] = s; this.reversing = !!s[3]; this.want = s[4] ?? 0; this.foot = s[5] ?? 1; this.pull = s[6] ?? 0; this.hold = s[7] ?? 0; }
  // raw: { steer (-1..1, + left), throttle (0..1), brake (0..1), handbrake (0..1), shiftUp, shiftDown, device }
  // bananas (SimWeather.style 2): arcade, and the sim is told how the player holds the stick and the drift button (engine/sim/drift.cpp)
  step(raw, car, out, { bananas = false, manual = false, aids = 'auto', maxSteer = 0.45, lock = 0, speedLimit = 0, wet = 0, arcade = false } = {}) {
    const dev = raw.device ?? DEVICE.GAMEPAD;
    const preset = AIDS[aids] ?? AIDS.auto, style = arcade ? ARCADE : REAL;
    const isWheel = dev === DEVICE.WHEEL;
    const most = preset.exact && lock || maxSteer, dMax = most > 0.1 && most < 1.2 ? most : 0.45;
    const x = clamp(raw.steer ?? 0, -1, 1);

    let outSteer;
    if (isWheel) {
      this.delta = x * dMax;
      outSteer = x;
    } else {
      const vx = car.speed_own[0], v = Math.max(0, vx), front = car.wheel[0].hub[0] || 1.25, keys = dev === DEVICE.KEYBOARD;
      // a key is pressed or not: the hands take their time to turn in, more of it at speed, and less to go back
      const goal = keys ? 0.95 * x : Math.sign(x) * Math.abs(x) ** style.stick, back = goal * this.want < 0 || Math.abs(goal) < Math.abs(this.want), time = style.time * (keys ? (back ? 0.16 : 0.26 + 0.24 * Math.min(1, v / 70)) : back ? 0.07 : 0.12 + 0.08 * Math.min(1, v / 70));
      this.want += clamp(goal - this.want, -DT / time, DT / time);
      // the way the front axle moves, seen from the car: wheels that point there roll freely. In a slide this alone steers against it.
      // And hands that feel the car turn faster than its way bends (calm) give a little. The pull to the side is felt slowly: taken as it is it feeds itself when slow, and the wheels tremble (verify/simbridge.mjs)
      this.pull += (car.accel[1] - this.pull) * DT / 0.2;
      const way = Math.atan2(car.speed_own[1] + front * car.omega_own[2], Math.max(vx, 5)), calm = 0.2 * clamp((v - 8) / 20, 0, 1) * (this.pull / Math.max(v, 8) - car.omega_own[2]), slow = clamp((v - 3) / 6, 0, 1), turn = this.want * (style.low + (1 - style.low) * this.want * this.want);
      const long = front - (car.wheel[2].hub[0] || -1.25); if (style.turn || preset.bend) { let hold = 0; for (const w of car.wheel) hold += w.grip * w.load; this.hold += (hold / Math.max(car.mass, 100) - this.hold) * (this.hold ? DT / 0.4 : 1); } // (m/s² to the side that the tyres can give)
      const lead = style.turn ? style.turn * Math.min(1, long / 2.2) * clamp((v - 4) / 24, 0, 1) * (turn * 0.9 * this.hold / Math.max(v, 8) - car.omega_own[2]) : 0, bend = preset.bend ? preset.bend * (1 - preset.align) * Math.min(dMax, long * this.hold / Math.max(v * v, 1)) : 0;
      const bite = wet ? 1 - wet * ((arcade ? 0.12 : 0.22) + 0.20 * clamp((v - 38) / 30, 0, 1)) : 1;
      const target = clamp(turn * (dMax * (1 - slow) + preset.slip * style.slip * slow * bite + bend * slow) + slow * (preset.align * way + calm + lead), -dMax, dMax);
      this.delta += clamp(target - this.delta, -6 * DT, 6 * DT);
      outSteer = clamp(this.delta / dMax, -1, 1);
    }

    let thr = clamp(raw.throttle ?? 0, 0, 1), brk = clamp(raw.brake ?? 0, 0, 1), hb = clamp(raw.handbrake ?? 0, 0, 1);
    const maxG = Math.max(1, Math.round(car.gears || 6));
    if (preset.foot && !isWheel && !bananas) { // the right foot: full gas is asked for, not given, while the rear tyres that hold the car sideways are beyond their best: a key knows nothing in between, and 600 horsepower would turn the car round. (Straight ahead they may spin: lifting there would only empty the turbo)
      let far = 0; for (const w of car.wheel) if (w.hub[0] < 0 && w.load > 600) { const side = Math.abs(Math.tan(w.slip_angle)) / 0.16; far = Math.max(far, (Math.hypot(side, Math.max(0, w.slip_ratio) / 0.11) - 1) * Math.min(1, side * 3)); }
      this.foot += clamp(clamp(1 - 2 * preset.foot * style.foot * far * (arcade ? 1 - 0.7 * wet : 1 + 0.4 * wet), 0.15, 1) - this.foot, -DT / 0.05, DT / 0.3); thr *= this.foot;
      if (wet) thr *= 1 - wet * Math.min(1, Math.abs(this.want) * 2) * (arcade ? 0.08 : 0.20);
    }
    if (manual) {
      if (this.gear === 0 && car.gear !== 0) this.gear = Math.round(car.gear);
      if (raw.shiftUp) this.gear = Math.min(maxG, this.gear + 1);
      if (raw.shiftDown) this.gear = Math.max(-1, this.gear - 1);
      out.auto_gear = 0; out.auto_clutch = 1; out.gear = this.gear;
    } else {
      const vx = car.speed_own[0];
      if (!this.reversing) {
        if (vx < 0.6 && brk > 0.35 && thr < 0.05) { if ((this.revHold += DT) > 0.25) this.reversing = true; }
        else this.revHold = 0;
      } else {
        if (thr > 0.1 || (vx > -0.4 && brk < 0.05)) { this.reversing = false; this.revHold = 0; }
      }
      if (this.reversing) { out.auto_gear = 0; out.gear = -1; const t = brk; brk = thr; thr = t; }
      else { out.auto_gear = 1; out.gear = Math.max(1, Math.round(car.gear || 1)); }
      out.auto_clutch = 1;
    }

    out.mode = 1; out.throttle = thr; out.brake = brk; out.clutch = 0; out.handbrake = hb; out.steer = outSteer;
    out.abs = preset.abs; out.tc = preset.tc; if (wet && preset.foot && !isWheel) out.tc = preset.tc * (1 - 0.8 * wet * (arcade ? 1 : 0.4)); out.stability = isWheel ? 0 : aids === 'off' ? 0 : Math.max(preset.stability, style.stability) * (1 - wet); // (rain is to be felt: wheels that spin, a tail that steps out. So the helpers do not hide it, in arcade least of all)
    out.speed_limit = speedLimit; out.skill = 0; out.side = 0;
    if (bananas) { out.stick = x; out.drift = hb > 0.5 ? 1 : 0; out.handbrake = 0; out.lights = 0; out.abs = Math.max(preset.abs, 0.8); out.tc = Math.max(preset.tc, wet ? 0.85 : 0.65); out.stability = Math.max(preset.stability, wet ? 0.65 : 0.40); }
  }
}

// How much a tyre slides, as the original means it: about 1 at the edge of its grip; it squeals from 1.4 on, smokes from 1.7 (rear) and 4 (front). A tyre that holds also creeps over the road, the faster it rolls the more: that is no slide; nor does a wheel burn that hardly touches the road
export const slide = w => { const far = Math.hypot(Math.tan(w.slip_angle) / 0.115, w.slip_ratio / 0.085); return Math.min(1, far * far) + w.slip_speed * Math.max(0, 1 - 1.15 / Math.max(far, 1)) * Math.min(1, w.load / 1500); };

// ---- Pack SimCarState[] and SimCone[] into compact f32 ring slot (for between.js, wheels.js, motors.js)
export function packSim(sim, nCars, meta, f32, u32, off, seq, tick, conesMeta = null) {
  const nCones = conesMeta ? Math.min(conesMeta.length, sim.coneCount ? sim.coneCount() : 0, SIM_CONES) : 0;
  u32[off] = seq >>> 0; u32[off + 1] = tick >>> 0; u32[off + 2] = nCars >>> 0; u32[off + 3] = nCones >>> 0;
  const cars = sim.cars, inputs = sim.inputs;
  const cPos = CF.pos, cQ = CF.q, cVel = CF.vel, cOm = CF.omega, cSo = CF.speed_own, cSpd = CF.speed;
  const cRpm = CF.rpm, cRpmM = CF.rpm_max, cGear = CF.gear, cThr = CF.throttle, cFuel = CF.fuel, cFuelM = CF.fuel_max;
  const cLim = CF.limiter, cShf = CF.shifting, cStl = CF.stalled, cHit = CF.hit, cW = CF.wheel, wSz = CF.wheelSize;
  const wCon = WF.contact, wNrm = WF.normal, wTrv = WF.travel, wStr = WF.steer, wCmb = WF.camber, wTrn = WF.turned, wSpn = WF.spin;
  const wLd = WF.load, wSr = WF.slip_ratio, wSa = WF.slip_angle, wSs = WF.slip_speed, wWr = WF.wear, wBt = WF.brake_temp, wBq = WF.brake_torque, wSf = WF.surface, wTc = WF.touching;
  const iMode = IF.mode, iBrk = IF.brake;
  for (let i = 0; i < nCars; i++) {
    const cn = cars[i].numbers, inpn = inputs[i].numbers, b = off + SIM_HEAD + i * SIM_CAR_WORDS;
    f32[b] = cn[cPos]; f32[b + 1] = cn[cPos + 1]; f32[b + 2] = cn[cPos + 2];
    f32[b + 3] = cn[cQ]; f32[b + 4] = cn[cQ + 1]; f32[b + 5] = cn[cQ + 2]; f32[b + 6] = cn[cQ + 3];
    f32[b + 7] = cn[cVel]; f32[b + 8] = cn[cVel + 1]; f32[b + 9] = cn[cVel + 2];
    f32[b + 10] = cn[cOm]; f32[b + 11] = cn[cOm + 1]; f32[b + 12] = cn[cOm + 2];
    f32[b + 13] = cn[cSo]; f32[b + 14] = cn[cSo + 1]; f32[b + 15] = cn[cSpd];
    f32[b + 16] = cn[cRpm]; f32[b + 17] = cn[cRpmM] || 8000; f32[b + 18] = cn[cGear];
    f32[b + 19] = cn[cThr];
    f32[b + 20] = inpn[iMode] === 3 ? (cn[cW + wBq] + cn[cW + wSz + wBq] > 200 ? 0.6 : 0) : inpn[iBrk];
    f32[b + 21] = cn[cFuel]; f32[b + 22] = cn[cFuelM] || 75;
    const shf = cn[cShf];
    const fl = (cn[cLim] > 0.5 ? 1 : 0) | (shf > 0.2 ? 2 : 0) | (shf < -0.2 ? 4 : 0) | (cn[cStl] > 0.5 ? 8 : 0);
    const mi = meta[i];
    u32[b + 23] = fl | (((mi.raceIdx ?? i) & 0xff) << 8);
    u32[b + 24] = mi.carPtr >>> 0;
    f32[b + 25] = cn[cHit];
    for (let k = 0; k < 4; k++) {
      const wo = cW + k * wSz, q = b + 26 + k * 15;
      f32[q] = cn[wo + wCon]; f32[q + 1] = cn[wo + wCon + 1]; f32[q + 2] = cn[wo + wCon + 2];
      f32[q + 3] = cn[wo + wNrm]; f32[q + 4] = cn[wo + wNrm + 1]; f32[q + 5] = cn[wo + wNrm + 2];
      f32[q + 6] = cn[wo + wTrv]; f32[q + 7] = cn[wo + wStr]; f32[q + 8] = cn[wo + wCmb];
      f32[q + 9] = cn[wo + wTrn]; f32[q + 10] = cn[wo + wSpn];
      const sx = Math.tan(cn[wo + wSa]) / 0.115, sy = cn[wo + wSr] / 0.085, far = Math.hypot(sx, sy);
      const load = cn[wo + wLd];
      f32[q + 11] = (far < 1 ? far * far : 1) + cn[wo + wSs] * (far > 1.15 ? 1 - 1.15 / far : 0) * (load < 1500 ? load / 1500 : 1);
      f32[q + 12] = cn[wo + wBt];
      const sf = Math.round(cn[wo + wSf]);
      u32[q + 13] = ((sf < 0 ? 0 : sf > 9 ? 9 : sf) & 15) | (cn[wo + wTc] > 0.5 ? 16 : 0);
      f32[q + 14] = cn[wo + wWr];
    }
  }
  const fun = sim.weather?.style === 2 && !!sim.funs; u32[off + SIM_FUN_OFF] = fun ? SIM_FUN_WORDS : 0;
  if (fun) for (let i = 0; i < nCars; i++) { const fn = sim.funs[i].numbers, b = off + SIM_FUN_OFF + 1 + i * SIM_FUN_WORDS; for (let k = 0; k < SIM_FUN_WORDS; k++) f32[b + k] = fn[k]; } // (bananas: world.js hands it on to the painter)
  if (nCones > 0) {
    const cStates = sim.coneStates, nPos = NF.pos, nQ = NF.q, nAct = NF.active;
    for (let i = 0; i < nCones; i++) {
      const cn = cStates[i].numbers, b = off + SIM_CONES_OFF + i * SIM_CONE_WORDS;
      u32[b] = cn[nAct] > 0.5 ? (conesMeta[i].rec >>> 0) : 0;
      f32[b + 1] = cn[nPos]; f32[b + 2] = cn[nPos + 1]; f32[b + 3] = cn[nPos + 2];
      f32[b + 4] = cn[nQ]; f32[b + 5] = cn[nQ + 1]; f32[b + 6] = cn[nQ + 2]; f32[b + 7] = cn[nQ + 3];
    }
  }
}

// ---- Inject a packed simRing slot into Dreamcast RAM (used in both worker.js and between.js)
export function injectSim(e, f32, u32, off) {
  if (e.r32(0x8c26d010) !== 0) return false;
  const nCars = u32[off + 2]; if (!nCars || nCars > SIM_CARS) return false;
  const U32 = e.u32, F32 = e.f32, U8 = e.u8, H4 = HEAP >> 2;

  // Keep original collision manager empty
  const cm = U32[H4 + ((0x8c23f438 & 0xffffff) >> 2)];
  if (ptr(cm)) { U32[H4 + (((cm + 0x0c) & 0xffffff) >> 2)] = 0; U32[H4 + (((cm + 0x24) & 0xffffff) >> 2)] = 0; }

  const game = U32[H4 + ((0x8c23dab0 & 0xffffff) >> 2)], race = ptr(game) ? U32[H4 + (((game + 0x48) & 0xffffff) >> 2)] : 0;
  const list = ptr(race) ? U32[H4 + (((race + 0x04) & 0xffffff) >> 2)] : 0, nList = ptr(race) ? (U32[H4 + (((race + 0x0c) & 0xffffff) >> 2)] >>> 0) : 0;

  const hasFun = u32[off + SIM_FUN_OFF] > 0;
  let wrote = 0;
  for (let i = 0; i < nCars; i++) {
    const b = off + SIM_HEAD + i * SIM_CAR_WORDS;
    const inDrift = hasFun && f32[off + SIM_FUN_OFF + 1 + i * SIM_FUN_WORDS] !== 0;
    const rIdx = (u32[b + 23] >>> 8) & 0xff;
    let car = (ptr(list) && rIdx < nList) ? U32[H4 + (((list + rIdx * 4) & 0xffffff) >> 2)] : u32[b + 24];
    if (!ptr(car)) car = u32[b + 24];
    if (!ptr(car)) continue;
    const vt = U32[H4 + ((car & 0xffffff) >> 2)]; if (vt !== VT_PLAYER && vt !== VT_AI) continue;
    const cp = U32[H4 + (((car + 0x190) & 0xffffff) >> 2)]; if (!ptr(cp)) continue;
    const pd = U32[H4 + (((cp + 4) & 0xffffff) >> 2)], pp = U32[H4 + (((cp + 0x24) & 0xffffff) >> 2)];
    if (!ptr(pd) || !ptr(pp) || U32[H4 + ((pp & 0xffffff) >> 2)] !== VT_PHYS) continue;

    const px = f32[b], py = f32[b + 1], pz = f32[b + 2];
    const qw = f32[b + 3], qx = f32[b + 4], qy = f32[b + 5], qz = f32[b + 6];
    const vx = f32[b + 7], vy = f32[b + 8], vz = f32[b + 9];
    const wx = f32[b + 10], wy = f32[b + 11], wz = f32[b + 12];
    const spd = f32[b + 15];

    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wxq = qw * qx, wyq = qw * qy, wzq = qw * qz;
    const r00 = 1 - 2 * (yy + zz), r01 = 2 * (xy + wzq),    r02 = 2 * (xz - wyq);
    const r10 = 2 * (xy - wzq),    r11 = 1 - 2 * (xx + zz), r12 = 2 * (yz + wxq);
    const r20 = 2 * (xz + wyq),    r21 = 2 * (yz - wxq),    r22 = 1 - 2 * (xx + yy);

    const pd4 = H4 + ((pd & 0xffffff) >> 2), pp4 = H4 + ((pp & 0xffffff) >> 2), cp4 = H4 + ((cp & 0xffffff) >> 2);
    const midAxleX = 0.5 * (F32[pd4 + (0x1a0 >> 2)] + F32[pd4 + ((0x1a0 + 2 * 52) >> 2)]);
    const ox = px - midAxleX * r00, oy = py - midAxleX * r01, oz = pz - midAxleX * r02;
    const cx = F32[pp4 + (0x74 >> 2)], cy = F32[pp4 + (0x78 >> 2)], cz = F32[pp4 + (0x7c >> 2)];

    F32[pp4 + 1] = ox + cx * r00 + cy * r10 + cz * r20;
    F32[pp4 + 2] = oy + cx * r01 + cy * r11 + cz * r21;
    F32[pp4 + 3] = oz + cx * r02 + cy * r12 + cz * r22;
    F32[pp4 + 4] = vx; F32[pp4 + 5] = vy; F32[pp4 + 6] = vz;
    F32[pp4 + 11] = qw; F32[pp4 + 12] = qx; F32[pp4 + 13] = qy; F32[pp4 + 14] = qz;
    F32[pp4 + 15] = wx; F32[pp4 + 16] = wy; F32[pp4 + 17] = wz;
    if (spd > 1e-4) { F32[pp4 + 24] = vx / spd; F32[pp4 + 25] = vy / spd; F32[pp4 + 26] = vz / spd; }
    else { F32[pp4 + 24] = r00; F32[pp4 + 25] = r01; F32[pp4 + 26] = r02; }
    F32[pp4 + 27] = spd;
    F32[pp4 + 32] = r00; F32[pp4 + 33] = r01; F32[pp4 + 34] = r02;
    F32[pp4 + 35] = r10; F32[pp4 + 36] = r11; F32[pp4 + 37] = r12;
    F32[pp4 + 38] = r20; F32[pp4 + 39] = r21; F32[pp4 + 40] = r22;
    F32[pp4 + 41] = ox; F32[pp4 + 42] = oy; F32[pp4 + 43] = oz;

    const maxSteer = F32[pd4 + (0x74 >> 2)];
    const w0Steer = f32[b + 26 + 7], w1Steer = f32[b + 26 + 15 + 7];
    // Dreamcast carPhysics+0x08 is + right (fn_8c03b078 negates Z axis via 0x8c1d3f40); sim.h steer is + left
    F32[cp4 + 2] = maxSteer > 1e-4 ? clamp(-(w0Steer + w1Steer) / maxSteer, -1.2, 1.2) : 0;
    F32[cp4 + 7] = 0;
    const thr = f32[b + 19], brk = f32[b + 20];
    F32[cp4 + 3] = thr; F32[cp4 + 4] = brk; F32[cp4 + (0x470 >> 2)] = thr; F32[cp4 + (0x474 >> 2)] = brk;
    F32[cp4 + 16] = f32[b + 13]; F32[cp4 + 17] = f32[b + 14];

    const rpm = f32[b + 16], rpmMax = f32[b + 17] || 8000, rpmNorm = clamp(rpm / rpmMax, 0, 1);
    const visMax = F32[pd4 + (0x278 >> 2)] || rpmMax, visRpm = rpmNorm * visMax;
    F32[cp4 + (0x398 >> 2)] = rpm * (Math.PI / 30); F32[cp4 + (0x39c >> 2)] = visRpm; F32[cp4 + (0x3a0 >> 2)] = visRpm; F32[cp4 + (0x3a4 >> 2)] = rpmNorm;
    U32[cp4 + (0x3b8 >> 2)] = Math.round(f32[b + 18]) | 0;
    F32[cp4 + (0x3c8 >> 2)] = 0;
    const fuel = f32[b + 21], fuelMax = f32[b + 22] || 75, tank = F32[pd4 + (0x3e0 >> 2)] || 100;
    F32[cp4 + (0x450 >> 2)] = clamp(fuel / fuelMax, 0, 1) * tank;
    const flags = u32[b + 23];
    U8[HEAP + ((cp + 0x464) & 0xffffff)] = (flags & 4) ? 1 : 0; F32[cp4 + (0x468 >> 2)] = (flags & 4) ? 0.8 : 0;

    for (let k = 0; k < 4; k++) {
      const q = b + 26 + k * 15, w = cp + 0x58 + k * 172, w4 = H4 + ((w & 0xffffff) >> 2), hd4 = pd4 + ((0x1a0 + k * 52) >> 2);
      const travel = f32[q + 6], surfPack = u32[q + 13], surf = surfPack & 15, touch = (surfPack & 16) ? 1 : 0;
      F32[w4] = travel;
      U8[HEAP + ((w + 0x0d) & 0xffffff)] = touch;
      U32[w4 + 5] = touch ? (SURF_FLAGS[surf] ?? 8) : 0;
      F32[w4 + 6] = -wrapPi(f32[q + 9]);
      // World hub from model rest mount + travel
      const hx = F32[hd4], hy = F32[hd4 + 1], hz = F32[hd4 + 2] + travel;
      F32[w4 + 7] = ox + hx * r00 + hy * r10 + hz * r20;
      F32[w4 + 8] = oy + hx * r01 + hy * r11 + hz * r21;
      F32[w4 + 9] = oz + hx * r02 + hy * r12 + hz * r22;
      if (touch) { F32[w4 + 11] = f32[q + 3]; F32[w4 + 12] = f32[q + 4]; F32[w4 + 13] = f32[q + 5]; }
      else { F32[w4 + 11] = r20; F32[w4 + 12] = r21; F32[w4 + 13] = r22; }
      F32[w4 + 14] = f32[q]; F32[w4 + 15] = f32[q + 1]; F32[w4 + 16] = f32[q + 2];
      F32[w4 + 21] = f32[q + 12];
      const slip = inDrift ? Math.min(f32[q + 11], 1.32) : f32[q + 11];
      F32[w4 + 22] = slip; U8[HEAP + ((w + 0x68) & 0xffffff)] = slip > 2.0 ? 1 : 0;
      F32[w4 + 29] = f32[q + 10]; F32[w4 + 37] = f32[q + 14];
    }
    wrote++;
  }

  // Inject live trackside cone poses into lmCollidablesManager's plPhysicsDynamicBody instances
  const nCones = u32[off + 3];
  for (let i = 0; i < nCones && i < SIM_CONES; i++) {
    const b = off + SIM_CONES_OFF + i * SIM_CONE_WORDS, rec = u32[b];
    if (!ptr(rec)) continue;
    const pp = U32[H4 + ((rec & 0xffffff) >> 2)];
    if (!ptr(pp) || U32[H4 + ((pp & 0xffffff) >> 2)] !== VT_CONE_PHYS) continue;
    const px = f32[b + 1], py = f32[b + 2], pz = f32[b + 3];
    const qw = f32[b + 4], qx = f32[b + 5], qy = f32[b + 6], qz = f32[b + 7];
    const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wxq = qw * qx, wyq = qw * qy, wzq = qw * qz;
    const r00 = 1 - 2 * (yy + zz), r01 = 2 * (xy + wzq),    r02 = 2 * (xz - wyq);
    const r10 = 2 * (xy - wzq),    r11 = 1 - 2 * (xx + zz), r12 = 2 * (yz + wxq);
    const r20 = 2 * (xz + wyq),    r21 = 2 * (yz - wxq),    r22 = 1 - 2 * (xx + yy);
    const pp4 = H4 + ((pp & 0xffffff) >> 2), rec4 = H4 + ((rec & 0xffffff) >> 2);
    const cx = F32[pp4 + (0x74 >> 2)], cy = F32[pp4 + (0x78 >> 2)], cz = F32[pp4 + (0x7c >> 2)];
    F32[pp4 + 1] = px + cx * r00 + cy * r10 + cz * r20;
    F32[pp4 + 2] = py + cx * r01 + cy * r11 + cz * r21;
    F32[pp4 + 3] = pz + cx * r02 + cy * r12 + cz * r22;
    F32[pp4 + 11] = qw; F32[pp4 + 12] = qx; F32[pp4 + 13] = qy; F32[pp4 + 14] = qz;
    F32[pp4 + 32] = r00; F32[pp4 + 33] = r01; F32[pp4 + 34] = r02;
    F32[pp4 + 35] = r10; F32[pp4 + 36] = r11; F32[pp4 + 37] = r12;
    F32[pp4 + 38] = r20; F32[pp4 + 39] = r21; F32[pp4 + 40] = r22;
    F32[pp4 + 41] = px; F32[pp4 + 42] = py; F32[pp4 + 43] = pz;
    U32[rec4 + 9] = 0; F32[rec4 + 10] = 0;
  }

  const sv = e.simView ?? (e.simView = { f32, u32, off, nCars });
  sv.f32 = f32; sv.u32 = u32; sv.off = off; sv.nCars = nCars;
  return wrote > 0;
}

function callDc(e, addr, r4 = 0, r5 = 0, r6 = 0, r7 = 0, f4 = 0, f5 = 0) {
  const entry = e.x.entry.value >> 2, spPtr = e.x.spPtr() >> 2, savedSp = e.u32[spPtr];
  const sp = (savedSp - 256) & ~15;
  e.u32[entry + 4] = r4; e.u32[entry + 5] = r5; e.u32[entry + 6] = r6; e.u32[entry + 7] = r7;
  e.u32[entry + 15] = sp; e.f32[entry + 20] = f4; e.f32[entry + 21] = f5;
  e.x.callFn(addr); e.u32[spPtr] = savedSp;
  return e.u32[entry];
}

function callCrashSound(e, carPtr, otherPtr, push, angle) {
  try {
    if (e.r8(e.r32(0x8c23dbf8) + 0x65) !== 0) return;
    const cp = e.r32(carPtr + 0x190), pp = e.r32(cp + 0x24), colA = e.r32(cp + 0x28);
    if (!ptr(colA) || !ptr(pp)) return;
    const colB = otherPtr && ptr(otherPtr) ? e.r32(e.r32(otherPtr + 0x190) + 0x28) : 0;
    let mgr = e.r32(0x8c2b7580);
    if (!ptr(mgr)) {
      mgr = callDc(e, 0x8c010338, 196);
      if (ptr(mgr)) { callDc(e, 0x8c18ca28, mgr); e.w32(0x8c2b7580, mgr); }
    }
    if (ptr(mgr)) callDc(e, 0x8c18c084, mgr, colA, colB, pp, push, angle);
  } catch { /* sound manager not ready */ }
}

function stopPitRefuelSound(e) {
  try {
    const pitSnd = e.r32(0x8c27a238), fuelSnd = ptr(pitSnd) ? e.r32(pitSnd) : 0;
    if (ptr(fuelSnd)) {
      const vt = e.r32(fuelSnd);
      if (ptr(vt)) {
        const stopFn = e.r32(vt + 0x1c);
        if (ptr(stopFn)) callDc(e, stopFn, fuelSnd);
      }
    }
  } catch { /* sound node not ready */ }
}

// ---- Main Bridge controller (lives in worker.js or Node test)
export class Bridge {
  constructor({ sim, bundle, ini, ring = new ArrayBuffer(SIM_RING_BYTES) }) {
    this.sim = sim; this.bundle = bundle; this.ini = ini; this.ring = ring;
    this.ringF = new Float32Array(ring); this.ringU = new Uint32Array(ring);
    this.hands = new Hands();
    this.attached = false; this.race = 0; this.meta = []; this.conesMeta = []; this.byPtr = new Map();
    this.seq = 0; this.lastSlot = 0; this.tick = 0;
    this.wasStarted = false; this.inReplay = false; this.prevRepState = 1; this.replayTick = 0;
    this.log = { length: 0, f: new Float64Array(4096 * 4), u: new Uint32Array(4096 * 4) };
    this._raw = { steer: 0, throttle: 0, brake: 0, handbrake: 0, shiftUp: 0, shiftDown: 0, rescue: 0, device: DEVICE.GAMEPAD, started: 1, lights: 0, pitMask: 0, finMask: 0, holdMask: 0 };
    this._slStage = 0; this._slElap = 0; this._slSub = 0;
    this._stepOut = { slot: 0, seq: 0, tick: 0, paused: false };
    this._savedFuels = new Float32Array(SIM_CARS);
    this.pitEvents = new Map(); this.pendingEvents = []; this._evPool = []; this.t0 = null; this.hands0 = null;
  }

  modelOf(e, carPtr) {
    try { return e.str(e.r32(e.r32(e.r32(e.r32(e.r32(carPtr + 0xa4) + 4)) + 20) + 12)).toLowerCase(); }
    catch { return ''; }
  }

  attach(e, game) {
    if (e.r32(0x8c26d010) !== 0) return false;
    const race = e.r32(game + 0x48); if (!ptr(race)) return false;
    const nCars = e.r32(race + 0x0c), list = e.r32(race + 0x04);
    if (!nCars || nCars > 40 || !ptr(list)) return false;

    // Validate car structs exist before patching (skip ghost cars etc. that are not player/AI)
    const meta = [];
    for (let i = 0; i < nCars && meta.length < SIM_CARS; i++) {
      const carPtr = e.r32(list + i * 4); if (!ptr(carPtr)) return false;
      const vt = e.r32(carPtr); if (vt !== VT_PLAYER && vt !== VT_AI) continue;
      const cp = e.r32(carPtr + 0x190); if (!ptr(cp)) return false;
      const pd = e.r32(cp + 4), pp = e.r32(cp + 0x24);
      if (!ptr(pd) || !ptr(pp) || e.r32(pp) !== VT_PHYS) return false;
      const midAxleX = 0.5 * (e.rf(pd + 0x1a0) + e.rf(pd + 0x1a0 + 2 * 52));
      const maxSteer = e.rf(pd + 0x74) * 0.5 || 0.45;
      const ox = e.rf(pp + 0xa4), oy = e.rf(pp + 0xa8), oz = e.rf(pp + 0xac);
      const fx = e.rf(pp + 0x80), fy = e.rf(pp + 0x84), fz = e.rf(pp + 0x88);
      const isPlayer = vt === VT_PLAYER;
      const model = this.modelOf(e, carPtr) || (isPlayer ? this.ini.carModel : '');
      meta.push({
        slot: meta.length, raceIdx: i, carPtr, cp, pd, pp, isPlayer, model, midAxleX, maxSteer,
        x: ox + midAxleX * fx, y: oy + midAxleX * fy, z: oz + midAxleX * fz, heading: Math.atan2(fy, fx),
        goodX: ox + midAxleX * fx, goodY: oy + midAxleX * fy, goodZ: oz + midAxleX * fz, goodH: Math.atan2(fy, fx),
        lastFuelLitres: e.rf(cp + 0x450), lastDcWear: e.rf(cp + 0xec), lastDcTyre: e.r32(cp + 0x48c) | 0,
        wasInPit: false, pitEntryX: 0, pitEntryY: 0, pitDist: 0, pitRoadTicks: 0, pitStopTicks: 0,
        pitCrewActive: false, pitCrewStarted: false, pitCrewSteps: 0, pitStepToggle: 0, pitMenuIdle: 0, pitMenuSig: -1,
        pitServiced: false, pitEarlyExit: false, badTicks: 0, stuckTicks: 0, rescueCooldown: 0,
      });
    }
    if (!meta.length) return false;

    // Patch old car physics & input vtables (ONLY in new-sim mode)
    for (const [addr, fn] of VT_PATCHES) e.w32(addr, fn);
    const cm = e.r32(0x8c23f438);
    if (ptr(cm)) { e.w32(cm + 0x0c, 0); e.w32(cm + 0x24, 0); }

    const { sim, bundle, ini } = this;
    sim.clear(0);
    this.rain = ini.weather && roadWeather(sim, ini.weather, ini.seconds);
    const wet = this.rain ? sim.weather.wet : readWetness(e);
    sim.weather.wet = wet; sim.weather.style = ini.bananas ? 2 : ini.arcade ? 1 : 0; // (the cars are built accordingly)
    this.climate = ini.arcade || !ini.trackModel ? null : new Climate(ini.trackModel, ini.seconds, ini.day, this.rain); this.climate?.update(0, sim.weather);
    this.touch = ini.bananas ? (this.funTouch ?? null) : ini.arcade ? null : new Touch(); // (arcade: the original's own orders to the pad)
    this.touch?.still(); this.funSound?.reset();
    if (!sim.track(bundle.track.collision, bundle.track.line)) throw new Error('sim_track failed');

    // Place trackside cones from lmCollidablesManager (parsed from disc *_WITCHESHATS.VTXT)
    const conesMeta = [];
    const colMgr = e.r32(game + 0x58);
    if (ptr(colMgr) && e.r32(colMgr) === VT_COLLIDABLES && sim.cones) {
      const nCones = Math.min(SIM_CONES, e.r32(colMgr + 0x44) >>> 0), arr = e.r32(colMgr + 0x48);
      if (nCones > 0 && ptr(arr)) {
        const xyz = new Float64Array(nCones * 3);
        let k = 0;
        for (let i = 0; i < nCones; i++) {
          const rec = e.r32(arr + i * 4);
          if (!ptr(rec)) continue;
          const x = e.rf(rec + 0x18), y = e.rf(rec + 0x1c), z = e.rf(rec + 0x20);
          xyz[k * 3] = x; xyz[k * 3 + 1] = y; xyz[k * 3 + 2] = z;
          conesMeta.push({ rec, x, y, z });
          e.w32(rec + 0x24, 0);
          k++;
        }
        if (k > 0) sim.cones(xyz.subarray(0, k * 3));
      }
    }

    const trim = bundle.track.trim, defFuel = ini.raceType === 1 ? 25 : -1;
    const aiSkill = [0.6, 0.8, 1.0][clamp((ini.difficulty || 2) - 1, 0, 2)];

    for (const m of meta) {
      const cd = bundle.car(m.model);
      if (!sim.car(m.slot, cd.physics, cd.name, { trim, fuel: defFuel })) throw new Error(`sim_car failed for ${cd.name}`);
      m.lock = sim.lock?.(m.slot) || m.maxSteer;
      // There is no AI pit route. Intermediates last through both halves of a shower.
      if (this.rain) {
        const cmp = !m.isPlayer && ini.weather.kind === 'showers' ? 3 : weatherCompound(wet);
        sim.service(m.slot, -1, cmp);
        e.w32(m.cp + 0x48c, m.lastDcTyre = cmp - 1);
      }
      // Honour workshop tyre compound choice (1..3 = Hard/Inter/Wet) and fuel fraction for the player; otherwise keep weather-appropriate default
      if (m.isPlayer) {
        const dcTyre = m.lastDcTyre;
        const dcFuelFrac = e.rf(m.cp + 0x484);
        const wantFuel = ini.raceType !== 1 && dcFuelFrac > 0.05 && dcFuelFrac < 0.99 ? dcFuelFrac * (sim.cars[m.slot].fuel_max || 75) : -1;
        const wantTyre = !this.rain && (dcTyre >= 1 && dcTyre <= 3) ? dcTyreToSim(dcTyre) : 0;
        if (wantFuel >= 0 || wantTyre > 0) sim.service(m.slot, wantFuel, wantTyre);
      }
      sim.place(m.slot, m.x, m.y, m.z, m.heading, 0);
      const inp = sim.inputs[m.slot];
      inp.mode = m.isPlayer ? 1 : 3;
      inp.skill = m.isPlayer ? 0 : aiSkill;
      inp.auto_gear = m.isPlayer && ini.manual ? 0 : 1;
      inp.auto_clutch = 1;
    }

    this.race = race; this.meta = meta; this.player = meta.find(m => m.isPlayer) ?? null; this.conesMeta = conesMeta; this.byPtr = new Map(meta.map(m => [m.carPtr, m]));
    this.hands.reset(); this.t0 = sim.save(); this.hands0 = this.hands.save();
    this.attached = true; this.tick = 0; this.seq = 1; this.lastSlot = 0;
    this.wasStarted = false; this.inReplay = false; this.prevRepState = 1; this.replayTick = 0;
    this._slStage = 0; this._slElap = 0; this._slSub = 0;
    this.log.length = 0; this.pitEvents.clear(); this.pendingEvents.length = 0;
    this.touch?.still(); this.funSound?.reset();
    packSim(sim, meta.length, meta, this.ringF, this.ringU, 0, this.seq, this.tick, conesMeta);
    injectSim(e, this.ringF, this.ringU, 0);
    return true;
  }

  // steps since the race began; a replay counts them again. The weather goes by this clock, here and in the picture
  get clock() { return this.inReplay ? this.replayTick : this.log.length; }

  reset() {
    if (!this.attached) return;
    this.sim.restore(this.t0); this.hands.restore(this.hands0);
    this.tick = 0; this.wasStarted = false; this.inReplay = false; this.replayTick = 0;
    this._slStage = 0; this._slElap = 0; this._slSub = 0;
    this.log.length = 0; this.pitEvents.clear(); this.pendingEvents.length = 0;
    this.touch?.still(); this.funSound?.reset();
    for (const m of this.meta) {
      m.wasInPit = false; m.pitDist = 0; m.pitRoadTicks = 0; m.pitStopTicks = 0;
      m.pitCrewActive = false; m.pitCrewStarted = false; m.pitCrewSteps = 0; m.pitStepToggle = 0;
      m.pitMenuIdle = 0; m.pitMenuSig = -1; m.pitServiced = false; m.pitEarlyExit = false;
      m.badTicks = 0; m.stuckTicks = 0; m.rescueCooldown = 0;
    }
  }

  // Dreamcast swaps lmPlayerCar <-> lmAiCar in race->cars[raceIdx] via fn_8c04cb18 on pit entry, pit exit, and finish.
  // Keep every car's cached pointers and motors.js lookup table bound to the live object.
  syncCarPtrs(e) {
    const list = e.r32(this.race + 0x04); if (!ptr(list)) return false;
    let changed = false;
    for (const m of this.meta) {
      const cur = e.r32(list + m.raceIdx * 4);
      if (!ptr(cur) || cur === m.carPtr) continue;
      const vt = e.r32(cur); if (vt !== VT_PLAYER && vt !== VT_AI) continue;
      const cp = e.r32(cur + 0x190); if (!ptr(cp)) continue;
      const pd = e.r32(cp + 4), pp = e.r32(cp + 0x24);
      if (!ptr(pd) || !ptr(pp) || e.r32(pp) !== VT_PHYS) continue;
      this.byPtr.delete(m.carPtr >>> 0);
      m.carPtr = cur; m.cp = cp; m.pd = pd; m.pp = pp;
      this.byPtr.set(cur >>> 0, m);
      changed = true;
    }
    return changed;
  }

  // Place a flipped, hanging, off-map or stuck car back onto its wheels on the nearest free spot of the racing line.
  rescueCar(m) {
    const { sim, meta } = this, c = sim.cars[m.slot];
    let ln = sim.line(c.pos[0], c.pos[1], c.pos[2]);
    let bx = ln.found ? ln.x : m.goodX, by = ln.found ? ln.y : m.goodY, bz = ln.found ? ln.z : m.goodZ, bh = ln.found ? ln.heading : m.goodH;
    const fx = Math.cos(bh), fy = Math.sin(bh);
    const pMeta = meta.find(o => o.isPlayer), pCar = pMeta ? sim.cars[pMeta.slot] : null;
    const isFree = (x, y, z, minOther = 6.5) => {
      for (const o of meta) {
        if (o.slot === m.slot) continue;
        const oc = sim.cars[o.slot];
        if (Math.hypot(oc.pos[0] - x, oc.pos[1] - y, oc.pos[2] - z) < minOther) return false;
      }
      return true;
    };
    let rx = bx, ry = by, rz = bz, rh = bh, curve = ln.curve;
    for (const ds of [0, -8, -16, 8, -24, 16, -32, 24, -40]) {
      const tx = bx + fx * ds, ty = by + fy * ds;
      const cl = sim.line(tx, ty, bz);
      const cx = cl.found ? cl.x : tx, cy = cl.found ? cl.y : ty, ch = cl.found ? cl.heading : bh;
      const cg = sim.ground(cx, cy, (cl.found ? cl.z : bz) + 1.5);
      const cz = cg.found ? cg.z : (cl.found ? cl.z : bz);
      if (!isFree(cx, cy, cz)) continue;
      if (!m.isPlayer && pCar && Math.hypot(pCar.pos[0] - cx, pCar.pos[1] - cy) < 12 && ds !== -40) continue;
      rx = cx; ry = cy; rz = cz; rh = ch; curve = cl.curve;
      break;
    }
    // Rejoin arcade/bananas traffic rolling, with room to turn even in a hairpin.
    const speed = this.ini.bananas
      ? Math.min(28, Math.sqrt(14 / Math.max(0.001, Math.abs(curve))))
      : this.ini.arcade ? Math.min(22, Math.sqrt(9 / Math.max(0.001, Math.abs(curve)))) : 6;
    sim.place(m.slot, rx, ry, rz, rh, speed);
    m.badTicks = 0; m.stuckTicks = 0; m.rescueCooldown = this.ini.bananas ? 120 : 240;
    if (m.isPlayer) { this.hands.delta = 0; this.hands.reversing = false; this.hands.revHold = 0; this.hands.gear = c.gear; }
    this.rescues = (this.rescues ?? 0) + 1;
  }

  isLive(e, game) {
    if (!this.attached || e.r32(0x8c26d010) !== 0) return false;
    const curRace = e.r32(game + 0x48);
    if (!ptr(curRace)) return false;
    if (curRace !== this.race) {
      // Dreamcast recreates lmRace on post-race replay and on "Restart session"; rebind seamlessly if car count matches
      const nCars = e.r32(curRace + 0x0c) >>> 0, list = e.r32(curRace + 0x04);
      if (!nCars || nCars > 40 || !ptr(list)) return false;
      this.race = curRace;
      this.syncCarPtrs(e);
    }
    return true;
  }

  // The controller as the game itself gets it. On the Dreamcast the computer drives through the pit lane and the whole controller works the pit menu, the triggers and the stick too; here the player drives there, and accelerating, braking and steering would choose other tyres.
  // So in the pit lane the pedals never reach the menu, the stick only while the car stands with the crew and after it has been let go once; the cross and the buttons always do.
  gamePad(e, p) {
    const m = this.player ??= this.meta.find(m => m.isPlayer), list = m && e.r32(this.race + 0x04), car = ptr(list) ? e.r32(list + m.raceIdx * 4) : 0;
    this.menuOpen = false; if (!ptr(car) || e.r8(car + 0x50) === 0 || e.r8(car + 0x15c) !== 0) return p;
    const hud = e.r32(car + 0x74); this.menuOpen = ptr(hud) && e.r8(hud + 0x354) === 0;
    if (!m.pitCrewActive) m.stickFree = false; else if (Math.abs((p.x ?? 128) - 128) < 24) m.stickFree = true;
    return { ...p, rt: 0, lt: 0, ...!m.stickFree && { x: 128, y: 128 } };
  }

  isPaused(e, game) {
    const st = e.r32(game + 0x44);
    return ptr(st) && e.r8(st + 0x37e) === 0 && e.r8(st + 0x3a3) === 0;
  }

  // Advance simulation by one 1/120 s step and pack into simRing. Returns { slot, seq, tick, paused }.
  step120(e, game, rawInput) {
    if (!this.isLive(e, game)) return null;
    if (this.isPaused(e, game)) { this.funSound?.pause(true); const o = this._stepOut; o.slot = this.lastSlot; o.seq = this.seq; o.tick = this.tick; o.paused = true; return o; }
    this.syncCarPtrs(e);

    const race = this.race, { sim, meta, ini } = this;
    const started = e.r8(race + 0x98) !== 0 || (ini.raceType === 6 && e.r32(race + 0x9c) > 0);
    const timer = e.rf(race + 0x9c);
    const rep = e.r32(race + 0xcc), repState = ptr(rep) ? e.r32(rep + 0xa0) : 1;

    // Detect replay start / end
    if (this.prevRepState !== 0 && repState === 0 && this.log.length > 0) {
      sim.restore(this.t0); this.hands.restore(this.hands0);
      for (const m of meta) {
        m.wasInPit = false; m.pitDist = 0; m.pitRoadTicks = 0; m.pitStopTicks = 0;
        m.pitCrewActive = false; m.pitCrewStarted = false; m.pitCrewSteps = 0; m.pitStepToggle = 0;
        m.pitMenuIdle = 0; m.pitMenuSig = -1; m.pitServiced = false; m.pitEarlyExit = false;
        m.badTicks = 0; m.stuckTicks = 0; m.rescueCooldown = 0;
        m.goodX = m.x; m.goodY = m.y; m.goodZ = m.z; m.goodH = m.heading;
      }
      this.inReplay = true; this.replayTick = 0; this.pendingEvents.length = 0;
      this._slStage = 0; this._slElap = 0; this._slSub = 0;
    } else if (this.prevRepState === 0 && repState !== 0) {
      this.inReplay = false;
    }
    this.prevRepState = repState;
    // Prevent Dreamcast's original-physics position checksum (fn_8c14a658) from falsely aborting new-sim replays on tick 0
    if (this.inReplay && ptr(rep)) {
      for (const m of meta) {
        const ctrl = e.r32(rep + m.raceIdx * 4);
        if (ptr(ctrl)) {
          e.u8[HEAP + (ctrl + 0x60 & 0xffffff)] = 1;
          e.u8[HEAP + (ctrl + 0x61 & 0xffffff)] = 0;
        }
      }
    }

    // Detect "Restart session" in game's own pause menu
    if (!this.inReplay && this.wasStarted && !started && timer < 0.5) this.reset();
    if (started) this.wasStarted = true;

    const raw = this._raw; let effStarted, logIdx = -1;
    if (this.inReplay) {
      const idx = Math.min(this.replayTick++, this.log.length - 1);
      if (idx >= 0) {
        const k = idx * 4, lf = this.log.f, lu = this.log.u, fl = lu[k];
        raw.steer = lf[k]; raw.throttle = lf[k + 1]; raw.brake = lf[k + 2]; raw.handbrake = lf[k + 3];
        raw.shiftUp = fl & 1; raw.shiftDown = (fl >>> 1) & 1; raw.rescue = (fl >>> 2) & 1; raw.started = (fl >>> 3) & 1; raw.device = (fl >>> 4) & 15;
        raw.lights = ini.bananas ? (((fl >>> 8) & 0xffff) / 120) : 0;
        raw.pitMask = lu[k + 1]; raw.finMask = lu[k + 2]; raw.holdMask = lu[k + 3];
      } else {
        raw.steer = raw.throttle = raw.brake = raw.handbrake = raw.shiftUp = raw.shiftDown = raw.rescue = raw.lights = raw.pitMask = raw.finMask = raw.holdMask = 0;
        raw.device = DEVICE.GAMEPAD; raw.started = 1;
      }
      effStarted = !!raw.started;
      const pe = this.pitEvents.get(idx);
      if (pe) for (const s of pe) sim.service(s.slot, s.fuelKg, s.cmp);
    } else {
      let pitMask = 0, finMask = 0;
      for (const m of meta) {
        if (e.r8(m.carPtr + 0x50) !== 0) pitMask |= 1 << m.slot;
        if (e.r8(m.carPtr + 0x15c) !== 0) finMask |= 1 << m.slot;
      }
      raw.steer = rawInput?.steer ?? 0; raw.throttle = rawInput?.throttle ?? 0; raw.brake = rawInput?.brake ?? 0;
      raw.handbrake = rawInput?.handbrake ?? 0; raw.shiftUp = rawInput?.shiftUp ? 1 : 0; raw.shiftDown = rawInput?.shiftDown ? 1 : 0;
      raw.rescue = rawInput?.rescue ? 1 : 0; raw.device = rawInput?.device ?? DEVICE.GAMEPAD; raw.started = started ? 1 : 0;
      let lightsTicks = 0;
      if (ini.bananas && !started) {
        const sl = e.r32(0x8c27a930);
        const act = ptr(sl) ? e.r8(sl + 0xe0) : 0;
        const stage = ptr(sl) ? e.r32(sl + 0xe8) : 0;
        const elap = ptr(sl) ? e.rf(sl + 0xe4) : 0;
        if (act !== 0 && stage >= 1 && stage <= 4) {
          if (stage !== this._slStage || Math.abs(elap - this._slElap) > 1e-4) {
            this._slStage = stage; this._slElap = elap; this._slSub = 0;
          } else {
            this._slSub = Math.min(3, this._slSub + 1);
          }
          const rem = (5 - stage) * (31 / 30) - Math.max(0, elap - 1 / 30) - this._slSub * DT;
          lightsTicks = Math.max(1, Math.min(65535, Math.round(rem * 120)));
        } else {
          this._slStage = 0; this._slElap = 0; this._slSub = 0;
          lightsTicks = 600;
        }
      } else {
        this._slStage = 0; this._slElap = 0; this._slSub = 0;
      }
      raw.lights = lightsTicks / 120;
      raw.pitMask = pitMask; raw.finMask = finMask; raw.holdMask = 0;
      logIdx = this.log.length++;
      if (logIdx * 4 >= this.log.f.length) {
        const nf = new Float64Array(this.log.f.length * 2), nu = new Uint32Array(this.log.u.length * 2);
        nf.set(this.log.f); nu.set(this.log.u); this.log.f = nf; this.log.u = nu;
      }
      const k = logIdx * 4;
      this.log.f[k] = raw.steer; this.log.f[k + 1] = raw.throttle; this.log.f[k + 2] = raw.brake; this.log.f[k + 3] = raw.handbrake;
      this.log.u[k] = raw.shiftUp | (raw.shiftDown << 1) | (raw.rescue << 2) | (raw.started << 3) | ((raw.device & 15) << 4) | ((lightsTicks & 0xffff) << 8);
      this.log.u[k + 1] = pitMask; this.log.u[k + 2] = finMask; this.log.u[k + 3] = 0;
      effStarted = started;
    }

    const aiSkill = [0.6, 0.8, 1.0][clamp((ini.difficulty || 2) - 1, 0, 2)];
    if (this.rain) this.rain.update(this.clock / 120); this.climate?.update(this.clock / 120, sim.weather);
    const pMeta = this.player, pCar = pMeta ? sim.cars[pMeta.slot] : null;
    const pFx = pCar ? 1 - 2 * (pCar.q[2] * pCar.q[2] + pCar.q[3] * pCar.q[3]) : 1;
    const pFy = pCar ? 2 * (pCar.q[1] * pCar.q[2] + pCar.q[0] * pCar.q[3]) : 0;

    for (const m of meta) {
      const inp = sim.inputs[m.slot], car = sim.cars[m.slot];
      const inPit = ((raw.pitMask >>> m.slot) & 1) !== 0;
      const finished = ((raw.finMask >>> m.slot) & 1) !== 0;
      if (ini.bananas) { inp.stick = inp.drift = 0; inp.lights = 0; } // (hands.step() sets them while the player drives)

      if (!effStarted) {
        const stageThr = car.rpm < 0.65 * (car.rpm_max || 7000) ? 0.75 : 0.22;
        inp.mode = 1; inp.throttle = m.isPlayer ? clamp(raw.throttle, 0, 1) : stageThr;
        inp.brake = 1; inp.handbrake = 1; inp.steer = 0; inp.gear = 0;
        inp.auto_gear = 0; inp.auto_clutch = 1; inp.speed_limit = 0;
        if (ini.bananas) inp.lights = raw.lights;
        continue;
      }

      // Car rescue: flipped/hanging/off-map (2 s), stuck against wall with full throttle (4 s), or manual rescue key
      const upZ = 1 - 2 * (car.q[1] * car.q[1] + car.q[2] * car.q[2]);
      if (upZ > 0.8 && car.off_road < 2) {
        m.goodX = car.pos[0]; m.goodY = car.pos[1]; m.goodZ = car.pos[2];
        m.goodH = Math.atan2(2 * (car.q[1] * car.q[2] + car.q[0] * car.q[3]), 1 - 2 * (car.q[2] * car.q[2] + car.q[3] * car.q[3]));
      }
      if (!finished) {
        if (m.rescueCooldown > 0) {
          m.rescueCooldown--; m.badTicks = 0; m.stuckTicks = 0;
        } else {
          // The steering stick is also the rescue button. A click mid-corner must not teleport a racing car.
          if (m.isPlayer && raw.rescue && (car.speed < 6 || upZ < 0.45 || m.badTicks >= 30)) {
            this.rescueCar(m);
          } else {
            const allAir = car.wheel[0].touching < 0.5 && car.wheel[1].touching < 0.5 && car.wheel[2].touching < 0.5 && car.wheel[3].touching < 0.5;
            const noGround = car.pos[2] < -40 || (allAir && !sim.ground(car.pos[0], car.pos[1], car.pos[2] + 0.5).found);
            const hanging = allAir && Math.abs(car.vel[2]) < 0.5 && car.speed < 2.0;
            let wrongWay = false;
            if (ini.bananas && !inPit && car.speed < 15) {
              const ln = sim.line(car.pos[0], car.pos[1], car.pos[2]);
              if (ln.found) {
                const ch = Math.atan2(2 * (car.q[1] * car.q[2] + car.q[0] * car.q[3]), 1 - 2 * (car.q[2] * car.q[2] + car.q[3] * car.q[3]));
                wrongWay = Math.cos(ch - ln.heading) < -0.2;
              }
            }
            if (upZ < 0.45 || noGround || hanging || wrongWay) m.badTicks++; else m.badTicks = 0;
            if (m.isPlayer) {
              if (!inPit && car.speed < (ini.bananas ? 2.5 : 2.0) && raw.throttle > (ini.bananas ? 0.5 : 0.85) && raw.brake < 0.1 && raw.handbrake < 0.1) m.stuckTicks++; else m.stuckTicks = 0;
            } else {
              if (!inPit && car.speed < (ini.bananas ? 2.0 : 1.5)) m.stuckTicks++; else m.stuckTicks = 0;
            }
            let inView = false;
            if (!m.isPlayer && pCar && !noGround) {
              const dx = car.pos[0] - pCar.pos[0], dy = car.pos[1] - pCar.pos[1], d = Math.hypot(dx, dy);
              inView = d < 55 && (dx * pFx + dy * pFy) > 0;
            }
            const badLim = ini.bananas ? 110 : (inView ? 480 : 240);
            const stuckLim = ini.bananas ? 120 : (inView ? 720 : 480);
            if (m.badTicks >= badLim || m.stuckTicks >= stuckLim) this.rescueCar(m);
          }
        }
      }

      // Pit stop: hold car while Dreamcast's own fn_8c0444c8 crew works (messages, sounds, fuel, tyres, downforce).
      // Works anywhere in pit lane (including wrong stall), supports drive-through without stopping, and recovers early exit / early merge cleanly.
      let pitHold = this.inReplay ? (((raw.holdMask >>> m.slot) & 1) !== 0) : false;
      if (!this.inReplay) {
        if (inPit && !finished) {
          if (!m.wasInPit) {
            m.wasInPit = true; m.pitEntryX = car.pos[0]; m.pitEntryY = car.pos[1];
            m.pitDist = 0; m.pitRoadTicks = 0; m.pitStopTicks = 0;
            m.pitCrewActive = false; m.pitCrewStarted = false; m.pitCrewSteps = 0; m.pitStepToggle = 0;
            m.pitMenuIdle = 0; m.pitMenuSig = -1; m.pitServiced = false; m.pitEarlyExit = false;
          }
          if (m.pitCrewActive) {
            // If the human hasn't confirmed the pit menu yet (crew hasn't started "CHANGING TIRES") and pushes throttle to abort, let them roll on
            if (m.isPlayer && !m.pitCrewStarted && raw.throttle > 0.65 && raw.brake < 0.1) {
              m.pitCrewActive = false; m.pitStopTicks = 0; m.pitMenuIdle = 0; pitHold = false;
            } else {
              pitHold = true;
            }
          } else {
            // Stopping anywhere inside the pit lane (before service) calls the pit crew
            if (!m.pitServiced && m.isPlayer && car.speed < 0.8 && raw.throttle < 0.25) {
              if (++m.pitStopTicks >= 30 && e.r32(m.carPtr) === VT_AI) {
                e.w32(m.carPtr + 0x23c, 32);
                e.w32(m.carPtr + 0x274, 0);
                e.w32(m.carPtr + 0x278, 9999);
                e.w32(m.carPtr + 0x29c, 0);
                e.u8[HEAP + (m.carPtr + 0x271 & 0xffffff)] = 0;
                m.pitCrewActive = true; m.pitCrewStarted = false; m.pitCrewSteps = 0; m.pitStepToggle = 0;
                m.pitMenuIdle = 0; m.pitMenuSig = -1;
                pitHold = true;
              }
            } else {
              m.pitStopTicks = 0;
            }
            // Early exit / merge safeguard (serviced OR drive-through): if car returns onto main racing line or reverses back out of pit entry, invoke fn_8c043f88 on next 30 Hz step
            if (!m.pitCrewActive) {
              m.pitDist += car.speed * DT;
              const fromEntry = Math.hypot(car.pos[0] - m.pitEntryX, car.pos[1] - m.pitEntryY);
              const ln = (m.pitDist > 35 || fromEntry > 20) ? sim.line(car.pos[0], car.pos[1], car.pos[2]) : null;
              if (ln?.found && Math.abs(ln.side) < 4.5) m.pitRoadTicks++; else m.pitRoadTicks = 0;
              if (m.pitRoadTicks >= 45 || m.pitDist > 800) m.pitEarlyExit = true;
            }
          }
        } else {
          m.wasInPit = false; m.pitDist = 0; m.pitRoadTicks = 0; m.pitStopTicks = 0;
          m.pitCrewActive = false; m.pitCrewStarted = false; m.pitCrewSteps = 0; m.pitStepToggle = 0;
          m.pitMenuIdle = 0; m.pitMenuSig = -1; m.pitServiced = false; m.pitEarlyExit = false;
        }
        if (pitHold) { raw.holdMask |= 1 << m.slot; if (logIdx >= 0) this.log.u[logIdx * 4 + 3] = raw.holdMask; }
      }

      m.holdTicks = pitHold ? (m.holdTicks | 0) + 1 : 0;
      if (pitHold) { // in first gear: braking to a standstill has already put the car in reverse. The gearbox listens only to a gear that changes, and not while it is shifting: ask until it is in
        if (m.isPlayer) { this.hands.reversing = false; this.hands.revHold = 0; this.hands.gear = 1; }
        inp.mode = 1; inp.throttle = 0; inp.brake = 1; inp.handbrake = 1; inp.steer = 0; inp.gear = car.gear === 1 ? 1 : (m.holdTicks >> 3) & 1;
        inp.auto_gear = 0; inp.auto_clutch = 1; inp.speed_limit = 0;
      } else if (finished) {
        inp.mode = 3; inp.skill = 0.45; inp.speed_limit = inPit ? 16.67 : 35; inp.auto_gear = 1; inp.auto_clutch = 1;
      } else if (m.isPlayer) {
        this.hands.step(raw, car, inp, { manual: ini.manual, aids: ini.aids, maxSteer: m.maxSteer, lock: m.lock, wet: sim.weather.wet, speedLimit: inPit ? 16.67 : 0, arcade: ini.arcade, bananas: ini.bananas });
      } else {
        inp.mode = 3; inp.skill = aiSkill; inp.speed_limit = inPit ? 16.67 : 0; inp.auto_gear = 1; inp.auto_clutch = 1;
      }
    }

    sim.step();
    this.tick++;
    if (this.touch && pCar) if (this.inReplay) this.touch.still(); else this.touch.step(pCar, sim.funs?.[pMeta.slot]);
    if (this.funSound) this.funSound.step(sim, meta, this.clock, false);

    // Collect collision events for rumble, damage & crash audio on next 30 Hz engine step
    const nEv = sim.eventCount();
    for (let k = 0; k < nEv; k++) {
      const ev = sim.events[k], slot = Math.round(ev.car);
      if (slot >= 0 && slot < meta.length) {
        const idx = this.pendingEvents.length;
        const rec = this._evPool[idx] ?? (this._evPool[idx] = { slot: 0, other: 0, speed: 0, push: 0, ax: 0, ay: 0, az: 0 });
        rec.slot = slot; rec.other = Math.round(ev.other); rec.speed = ev.speed; rec.push = ev.push;
        rec.ax = ev.at[0]; rec.ay = ev.at[1]; rec.az = ev.at[2];
        this.pendingEvents.push(rec);
      }
    }

    const slot = ++this.seq % SIM_SLOTS;
    this.lastSlot = slot;
    packSim(sim, meta.length, meta, this.ringF, this.ringU, slot * SIM_SLOT_WORDS, this.seq, this.clock, this.conesMeta);
    const o = this._stepOut; o.slot = slot; o.seq = this.seq; o.tick = this.tick; o.paused = false; return o;
  }

  // Apply latest simRing slot and accumulated events into Dreamcast RAM at 30 Hz js_step.
  applyToEngine(e, game) {
    if (!this.isLive(e, game)) return false;
    const { sim, meta, conesMeta, pendingEvents } = this;
    let repacked = this.syncCarPtrs(e);
    // Live weather wetness sync + detect Dreamcast pit-crew service (fn_8c02bb84) BEFORE overwriting carPhysics
    if (!this.rain) sim.weather.wet = readWetness(e);
    if (!this.inReplay) {
      for (const m of meta) {
        if (m.pitCrewActive) continue;
        const inPit = e.r8(m.carPtr + 0x50) !== 0;
        const curFuelLitres = e.rf(m.cp + 0x450), curWear = e.rf(m.cp + 0xec), curDcTyre = e.r32(m.cp + 0x48c) | 0;
        const fuelUp = curFuelLitres > m.lastFuelLitres + 0.5;
        const tyreChg = (m.lastDcWear > 0.002 && curWear < 1e-4) || (inPit && curDcTyre !== m.lastDcTyre);
        if (inPit && (fuelUp || tyreChg)) {
          const car = sim.cars[m.slot], tank = e.rf(m.pd + 0x3e0) || 100;
          const fuelKg = fuelUp ? clamp(curFuelLitres / tank, 0, 1) * (car.fuel_max || 75) : -1;
          const cmp = tyreChg ? dcTyreToSim(curDcTyre) : 0;
          sim.service(m.slot, fuelKg, cmp);
          let list = this.pitEvents.get(this.tick);
          if (!list) this.pitEvents.set(this.tick, list = []);
          list.push({ slot: m.slot, fuelKg, cmp });
          m.pitServiced = true;
          repacked = true;
        }
        m.lastDcTyre = curDcTyre;
      }
    }
    if (repacked) packSim(sim, meta.length, meta, this.ringF, this.ringU, this.lastSlot * SIM_SLOT_WORDS, this.seq, this.tick, conesMeta);

    // Preserve Dreamcast's smooth live refuel gauge while fn_8c0444c8 is actively servicing a car
    const savedFuels = this._savedFuels;
    let anySaved = false;
    for (let i = 0; i < meta.length; i++) {
      const m = meta[i];
      if (m.pitCrewActive && m.pitCrewStarted) { savedFuels[i] = e.rf(m.cp + 0x450); anySaved = true; }
      else savedFuels[i] = -1;
    }
    const ok = injectSim(e, this.ringF, this.ringU, this.lastSlot * SIM_SLOT_WORDS);
    if (!ok) return false;
    if (anySaved) for (let i = 0; i < meta.length; i++) {
      if (savedFuels[i] >= 0) e.f32[HEAP + (meta[i].cp + 0x450 & 0xffffff) >> 2] = savedFuels[i];
    }

    // Run Dreamcast's own pit crew state machine (fn_8c0444c8) & early pit-exit recovery (fn_8c043f88)
    if (!this.inReplay) {
      let needRepack = false;
      for (const m of meta) {
        if (m.pitEarlyExit) {
          m.pitEarlyExit = false;
          if (e.r8(m.carPtr + 0x50) !== 0) {
            stopPitRefuelSound(e);
            if (e.r32(m.carPtr) === VT_AI) {
              try { callDc(e, 0x8c043f88, m.carPtr); } catch {}
              this.syncCarPtrs(e);
            }
            if (e.r8(m.carPtr + 0x50) !== 0) {
              e.u8[HEAP + (m.carPtr + 0x50 & 0xffffff)] = 0;
              const trk = e.r32(m.carPtr + 0x2c); if (ptr(trk)) e.w32(trk + 0x20, 0);
              const hud = e.r32(m.carPtr + 0x74); if (ptr(hud)) try { callDc(e, 0x8c03ed5c, hud); } catch {}
            }
            m.wasInPit = false; m.pitDist = 0; m.pitRoadTicks = 0; m.pitServiced = false; m.pitCrewActive = false;
            needRepack = true;
          }
          continue;
        }
        if (!m.pitCrewActive) continue;
        if (e.r8(m.carPtr + 0x50) === 0 || e.r32(m.carPtr) !== VT_AI) {
          stopPitRefuelSound(e);
          m.pitCrewActive = false; m.pitCrewStarted = false;
          continue;
        }
        // If Pit Menu is still open, wait while the human adjusts options, then auto-confirm after 2.5 s of idle
        const hud = e.r32(m.carPtr + 0x74);
        if (ptr(hud) && e.r8(hud + 0x354) === 0) {
          const pm = hud + 852;
          const sig = ((e.r32(pm + 0x18) & 15) << 20) ^ ((e.r32(pm + 0x1c) & 15) << 16) ^ ((e.r32(pm + 0x20) & 15) << 12) ^ (Math.round(e.rf(pm + 0x24) * 100) & 0xfff);
          if (sig !== m.pitMenuSig) { m.pitMenuSig = sig; m.pitMenuIdle = 0; }
          else if (++m.pitMenuIdle >= 75) {
            try { callDc(e, 0x8c194848, pm); } catch {}
            e.u8[HEAP + (hud + 0x354 & 0xffffff)] = 1;
          }
        }
        // Step fn_8c0444c8 at 15 Hz (every 2nd 30 Hz step, matching F(car, 0x280) = 15.0)
        if ((m.pitStepToggle ^= 1) === 1) {
          e.f32[HEAP + (m.pp + 0x6c & 0xffffff) >> 2] = 0; // ensure speed <= 0.555 m/s while held
          // Safety release if traffic check (0x27e) holds too long after service timer elapsed
          if ((e.r32(m.carPtr + 0x274) | 0) > (e.r32(m.carPtr + 0x278) | 0) + 30) e.u8[HEAP + (m.carPtr + 0x27e & 0xffffff)] = 1;
          try { callDc(e, 0x8c0444c8, m.carPtr); } catch {}
          if ((e.r32(m.carPtr + 0x274) | 0) >= 2) m.pitCrewStarted = true;
        }
        if (!ptr(hud) || e.r8(hud + 0x354) !== 0) m.pitCrewSteps++; // (as long as the player is choosing in the pit menu, nothing runs out)
        if (e.r8(m.carPtr + 0x271) !== 0 || m.pitCrewSteps > 600) {
          if (e.r8(m.carPtr + 0x271) === 0) stopPitRefuelSound(e);
          const car = sim.cars[m.slot], tank = e.rf(m.pd + 0x3e0) || 100;
          const fuelKg = clamp(e.rf(m.cp + 0x450) / tank, 0, 1) * (car.fuel_max || 75);
          const dcTyre = e.r32(m.cp + 0x48c) | 0;
          const cmp = dcTyreToSim(dcTyre);
          sim.service(m.slot, fuelKg, cmp);
          let list = this.pitEvents.get(this.tick);
          if (!list) this.pitEvents.set(this.tick, list = []);
          list.push({ slot: m.slot, fuelKg, cmp });
          e.w32(m.carPtr + 0x1f4, 1); // repair bodywork damage in pit stop
          m.pitCrewActive = false; m.pitCrewStarted = false; m.pitServiced = true;
          m.pitStopTicks = 0; m.pitCrewSteps = 0; m.lastDcTyre = dcTyre;
          needRepack = true;
        }
      }
      if (needRepack) {
        packSim(sim, meta.length, meta, this.ringF, this.ringU, this.lastSlot * SIM_SLOT_WORDS, this.seq, this.tick, conesMeta);
        injectSim(e, this.ringF, this.ringU, this.lastSlot * SIM_SLOT_WORDS);
      }
    }

    for (const m of meta) {
      e.u8[HEAP + (m.cp + 0x420 & 0xffffff)] = 0;
      e.u8[HEAP + (m.cp + 0x421 & 0xffffff)] = 0;
      if (this.ini.bananas) { e.w32(m.carPtr + 0x1f4, 1); e.w32(m.carPtr + 0x2a0, 0); }
      m.lastFuelLitres = e.rf(m.cp + 0x450);
      m.lastDcWear = e.rf(m.cp + 0xec);
    }
    if (pendingEvents.length) {
      const pMeta = meta.find(o => o.isPlayer), pCar = pMeta ? sim.cars[pMeta.slot] : null;
      let bestSound = null;
      for (const ev of pendingEvents) {
        const m = meta[ev.slot]; if (!m) continue;
        if (!this.ini.bananas) e.u8[HEAP + (m.cp + (ev.other < 0 ? 0x420 : 0x421) & 0xffffff)] = 1;
        const prev = e.rf(m.cp + 0x424);
        if (ev.push > prev) e.f32[HEAP + (m.cp + 0x424 & 0xffffff) >> 2] = ev.push;
        // Directional bodywork damage bits at carPtr+0x1f4 (fn_8c052484: 2 front, 8 rear, 4 left, 16 right; skip cones other === -3 and bananas)
        if (!this.ini.bananas && ev.other !== -3 && (ev.speed > 4.0 || ev.push > 2000)) {
          const c = sim.cars[m.slot], dx = ev.ax - c.pos[0], dy = ev.ay - c.pos[1], dz = ev.az - c.pos[2];
          const qw = c.q[0], qx = c.q[1], qy = c.q[2], qz = c.q[3];
          const r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy + qw * qz), r02 = 2 * (qx * qz - qw * qy);
          const r10 = 2 * (qx * qy - qw * qz), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz + qw * qx);
          const lx = dx * r00 + dy * r01 + dz * r02, ly = dx * r10 + dy * r11 + dz * r12;
          let dmg = 0;
          if (lx > e.rf(m.pd + 0x3cc) * 0.75) dmg |= 2;
          else if (lx < e.rf(m.pd + 0x3c0) * 0.75) dmg |= 8;
          else if (ly > e.rf(m.pd + 0x3d0) * 0.75) dmg |= 4;
          else if (ly < e.rf(m.pd + 0x3c4) * 0.75) dmg |= 16;
          if (dmg) e.w32(m.carPtr + 0x1f4, e.r32(m.carPtr + 0x1f4) | dmg);
        }
        // Crash audio for player or any opponent within 70 m (fn_8c052400; bananas uses rubber bounce sound in funsound.js)
        if (!this.ini.bananas && ev.other !== -3 && ev.speed > 2.5) {
          const c = sim.cars[m.slot];
          const near = m.isPlayer || (pCar && Math.hypot(c.pos[0] - pCar.pos[0], c.pos[1] - pCar.pos[1]) < 70);
          if (near && (!bestSound || (m.isPlayer && !bestSound.isPlayer) || ev.speed > bestSound.speed)) {
            bestSound = { ...ev, isPlayer: m.isPlayer };
          }
        }
      }
      if (bestSound) {
        const m = meta[bestSound.slot], om = bestSound.other >= 0 ? meta[bestSound.other] : null;
        const push = this.ini.bananas ? Math.min(4500, (bestSound.push || bestSound.speed * 1000) * 0.25) : Math.min(20000, bestSound.push || bestSound.speed * 1000);
        callCrashSound(e, m.carPtr, om?.carPtr ?? 0, push, 0.5);
      }
      pendingEvents.length = 0;
    }
    return true;
  }

  // Latest 120 Hz motor data for web/motors.js (by lmCar pointer).
  motorState(carPtr) {
    const m = this.byPtr.get(carPtr >>> 0); if (!m) return null;
    const c = this.sim.cars[m.slot];
    return { rpm: c.rpm, rpmMax: c.rpm_max || 8000, throttle: c.throttle, gear: Math.round(c.gear), limiter: c.limiter > 0.5, shifting: c.shifting };
  }
}
