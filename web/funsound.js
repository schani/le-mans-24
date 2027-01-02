// Bananas sound effects and gamepad feel: computed at 44100 Hz without audio files, and dual-rumble haptics.
// Loaded lazily only when # feel bananas is chosen. Zero per-block allocations in step() and mix().

const SR = 44100, INV_SR = 1 / SR, TWO_PI = Math.PI * 2, DT = 1 / 120;
const CARS = 24, MAX_VOICES = 14, NEAR_MAX = 3, NEAR_DIST = 45;
const V_NONE = 0, V_HOP = 1, V_LAND = 2, V_CHIME = 3, V_PUNCH = 4, V_SLING = 5, V_BOUNCE = 6, V_ROCKET = 7, V_SPUT = 8;
const CHIME_HZ = [0, 1046.5, 1318.5, 1568]; // C6, E6, G6 (level 3 adds a C7 sparkle): above the roar of the engines, which drowns anything lower
const ROUGH = [0, 0, 1, 0, 0, 0.9, 1, 1, 1, 0.9]; // enum AIR..DIRT in sim.h

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lpCoeff = hz => { const c = TWO_PI * hz * INV_SR; return c / (1 + c); }; // 1-pole stable RC lowpass alpha
const softClip16 = v => {
  const a = v < 0 ? -v : v;
  if (a <= 25000) return v | 0;
  const s = 25000 + 7767 * Math.tanh((a - 25000) / 7767);
  return (v < 0 ? -s : s) | 0;
};

// ---- Gamepad motors for bananas: short kicks, light level tingle, crisp level ticks, hop/land bumps, scaled bounces.
// Uses the same Bluetooth-safe rate limit as touch.js (<= ~20 orders/s, quiet when rolling smoothly).
export class FunTouch {
  constructor() {
    this.sent = [0, 0];
    this.was = new Float32Array(4);
    this.still();
  }
  still() {
    this.sent[0] = 0; this.sent[1] = 0;
    this.strong = 0; this.weak = 0; this.peakS = 0; this.peakW = 0;
    this.road = 0; this.boostKick = 0; this.boostWeak = 0;
    this.lvlTickS = 0; this.lvlTickW = 0;
    this.hopBumpS = 0; this.hopBumpW = 0;
    this.bounceS = 0; this.bounceW = 0;
    this.prevHop = 0; this.peakHop = 0;
    this.prevLevel = 0; this.prevBoost = 0; this.prevBoostOf = 0;
    this.ticks = 0; this.due = 0; this.was.fill(0);
  }
  step(car, fun) {
    const v = car.speed, go = clamp((v - 2) / 10, 0, 1);
    let road = 0;
    for (let i = 0; i < 4; i++) {
      const w = car.wheel[i];
      const jolt = Math.abs(w.travel_speed - this.was[i]);
      this.was[i] = w.travel_speed;
      const s = Math.round(w.surface);
      const r = w.touching ? (ROUGH[s] ?? 1) * (0.28 + 0.55 * clamp(Math.abs(w.travel_speed) / 0.5, 0, 1)) : 0;
      const jb = clamp((jolt - 0.12) * 2.2, 0, 0.5);
      if (r > road) road = r;
      if (jb > road) road = jb;
    }
    const rTgt = road * go * (0.25 + 0.5 * clamp(v / 55, 0, 1));
    this.road = rTgt > this.road ? rTgt : this.road + (rTgt - this.road) * 0.12;

    let tingle = 0, sputS = 0;
    if (fun) {
      const hop = fun.hop, drift = fun.drift, lvl = Math.round(fun.level);
      const boost = fun.boost, bOf = Math.round(fun.boost_of), tow = fun.tow, start = fun.start, bounce = fun.bounce;

      // Hop takeoff & landing bumps
      if (hop > 0.015 && this.prevHop <= 0.015) {
        this.hopBumpS = Math.max(this.hopBumpS, 0.28);
        this.hopBumpW = Math.max(this.hopBumpW, 0.10);
        this.peakHop = hop;
      } else if (hop > 0.015) {
        if (hop > this.peakHop) this.peakHop = hop;
      } else if (this.prevHop > 0.015 && this.peakHop >= 0.04) {
        const lk = clamp(this.peakHop / 0.13, 0.65, 1.15);
        this.hopBumpS = Math.max(this.hopBumpS, 0.36 * lk);
        this.hopBumpW = Math.max(this.hopBumpW, 0.14 * lk);
        this.peakHop = 0;
      }
      this.prevHop = hop;

      // Very light tingling during drift charge that grows with level
      if (drift !== 0 && v > 8) {
        if (lvl >= 3) tingle = 0.26;
        else if (lvl === 2) tingle = 0.18;
        else if (lvl === 1) tingle = 0.11;
        else if (fun.charge > 0.22) tingle = 0.06;
        if (lvl > this.prevLevel && lvl >= 1 && lvl <= 3) {
          this.lvlTickS = Math.max(this.lvlTickS, 0.16 + 0.06 * lvl);
          this.lvlTickW = Math.max(this.lvlTickW, 0.28 + 0.08 * lvl);
        }
        this.prevLevel = lvl;
      } else {
        this.prevLevel = 0;
      }

      // Slipstream gentle pre-sling flutter near full tow
      if (tow > 0.45 && drift === 0) {
        const tw = ((tow - 0.45) / 0.55) * 0.15;
        if (tw > tingle) tingle = tw;
      }

      // Short punchy kick when boost begins or upgrades (decays quickly, never buzzes continuously)
      if (boost > 0.02 && (this.prevBoost <= 0.02 || (bOf !== this.prevBoostOf && bOf > 0) || boost > this.prevBoost + 0.18)) {
        let sk = 0.46, wk = 0.24;
        if (bOf === 2) { sk = 0.60; wk = 0.34; }
        else if (bOf === 3) { sk = 0.76; wk = 0.44; }
        else if (bOf === 5) { sk = 0.68; wk = 0.38; }
        else if (bOf === 4) { const q = 0.65 + 0.35 * clamp(start, 0, 1); sk = 0.86 * q; wk = 0.50 * q; }
        this.boostKick = Math.max(this.boostKick, sk);
        this.boostWeak = Math.max(this.boostWeak, wk);
      }
      this.prevBoost = boost;
      this.prevBoostOf = boost > 0.02 ? bOf : 0;

      // Too-early start sputter pulses
      if (start < -0.5) {
        sputS = (this.ticks % 12) < 5 ? 0.30 : 0.04;
      }

      // Bounce scaled smoothly with strength
      if (bounce > 0.8) {
        const bs = clamp((bounce - 0.8) / 14.0, 0, 1);
        const s = 0.20 + 0.75 * Math.pow(bs, 0.75);
        this.bounceS = Math.max(this.bounceS, s);
        this.bounceW = Math.max(this.bounceW, s * 0.52);
      }
    }

    // Fast exponential decays so impulses feel crisp and never linger
    this.boostKick *= 0.925; if (this.boostKick < 0.005) this.boostKick = 0;
    this.boostWeak *= 0.915; if (this.boostWeak < 0.005) this.boostWeak = 0;
    this.lvlTickS *= 0.82; if (this.lvlTickS < 0.005) this.lvlTickS = 0;
    this.lvlTickW *= 0.82; if (this.lvlTickW < 0.005) this.lvlTickW = 0;
    this.hopBumpS *= 0.85; if (this.hopBumpS < 0.005) this.hopBumpS = 0;
    this.hopBumpW *= 0.84; if (this.hopBumpW < 0.005) this.hopBumpW = 0;
    this.bounceS *= 0.90; if (this.bounceS < 0.005) this.bounceS = 0;
    this.bounceW *= 0.88; if (this.bounceW < 0.005) this.bounceW = 0;

    this.strong = clamp(Math.hypot(0.50 * this.road, this.boostKick, this.lvlTickS, this.hopBumpS, this.bounceS, sputS), 0, 1);
    this.weak = clamp(Math.hypot(0.22 * this.road, this.boostWeak, this.lvlTickW, this.hopBumpW, this.bounceW, tingle), 0, 1);
    // Latch peaks between 48 ms order intervals so brief ticks/bounces are never skipped
    if (this.strong > this.peakS) this.peakS = this.strong;
    if (this.weak > this.peakW) this.peakW = this.weak;
    this.ticks++;
  }
  order(now) {
    const rawA = Math.max(this.strong, this.peakS), rawB = Math.max(this.weak, this.peakW);
    const a = rawA < 0.05 ? 0 : rawA, b = rawB < 0.05 ? 0 : rawB;
    const p = this.sent[0], q = this.sent[1];
    if (now < this.due || !(a || b || p || q) || (Math.abs(a - p) < 0.05 && Math.abs(b - q) < 0.05 && now < this.due + 55)) return null;
    this.due = now + 48;
    this.peakS = 0; this.peakW = 0;
    this.sent[0] = a; this.sent[1] = b;
    return this.sent;
  }
}

// ---- Computed audio synthesizer for bananas.
export class FunSound {
  constructor() {
    this.seed = 0x13579bdf;
    // Per-car tracked SimFun state (all 24 slots, flat typed arrays)
    this.prevHop = new Float32Array(CARS);
    this.peakHop = new Float32Array(CARS);
    this.prevLevel = new Int8Array(CARS);
    this.prevBoost = new Float32Array(CARS);
    this.prevBoostOf = new Int8Array(CARS);
    this.prevTow = new Float32Array(CARS);
    this.prevStart = new Float32Array(CARS);
    this.hopCool = new Float32Array(CARS);
    this.bounceCool = new Float32Array(CARS);
    this.boostCool = new Float32Array(CARS);
    this.sputCool = new Float32Array(CARS);

    // Preallocated nearest-opponent scratch
    this.nearSlot = new Int8Array(NEAR_MAX);
    this.nearDist2 = new Float32Array(NEAR_MAX);

    // One-shot voice pool (flat SoA, zero per-voice objects)
    this.vKind = new Int8Array(MAX_VOICES);
    this.vOwn = new Int8Array(MAX_VOICES);
    this.vAge = new Float32Array(MAX_VOICES);
    this.vDur = new Float32Array(MAX_VOICES);
    this.vGainL = new Float32Array(MAX_VOICES);
    this.vGainR = new Float32Array(MAX_VOICES);
    this.vP0 = new Float32Array(MAX_VOICES);
    this.vP1 = new Float32Array(MAX_VOICES);
    this.vP2 = new Float32Array(MAX_VOICES);
    this.vPh0 = new Float32Array(MAX_VOICES);
    this.vPh1 = new Float32Array(MAX_VOICES);
    this.vF0 = new Float32Array(MAX_VOICES);
    this.vF1 = new Float32Array(MAX_VOICES);

    this.reset();
  }

  reset() {
    this.prevHop.fill(0); this.peakHop.fill(0); this.prevLevel.fill(0);
    this.prevBoost.fill(0); this.prevBoostOf.fill(0); this.prevTow.fill(0); this.prevStart.fill(0);
    this.hopCool.fill(0); this.bounceCool.fill(0); this.boostCool.fill(0); this.sputCool.fill(0);
    this.vKind.fill(0);
    this.clock = -1;
    this.masterTarget = 1; this.masterGain = 0;
    this.paused = false;
    // Continuous bed targets & smoothed values
    this.tDriftGain = 0; this.tDriftPan = 0; this.tDriftLp = lpCoeff(1600); this.tDriftHp = lpCoeff(700); this.tCrackleProb = 0;
    this.driftGain = 0; this.driftPan = 0; this.driftLp = this.tDriftLp; this.driftHp = this.tDriftHp;
    this.drLp = 0; this.drLp2 = 0; this.drHp = 0; this.crEnv = 0; this.crPh = 0; this.crHz = 2100;
    this.tBoostGain = 0; this.tBoostCut = lpCoeff(1100);
    this.boostGain = 0; this.boostCut = this.tBoostCut;
    this.boLo1 = 0; this.boLo2 = 0; this.boLo3 = 0; this.boHi1 = 0; this.boHi2 = 0; this.boHi3 = 0;
    this.tTowGain = 0; this.tTowCut = lpCoeff(450); this.tTowHz = 340;
    this.towGain = 0; this.towCut = this.tTowCut; this.towHz = 340;
    this.twLp = 0; this.twLp2 = 0; this.twHp = 0; this.twPh = 0;
    this.tSputter = 0; this.sputterEnv = 0; this.sputTime = 0;
    this.spPh = 0; this.spSlidePh = 0; this.spLp = 0; this.spLp2 = 0; this.spHp = 0;
    // Camera orientation cache for opponent stereo panning (world right vector in sim XY)
    this.camRx = 0; this.camRy = -1;
    this.pX = 0; this.pY = 0; this.pZ = 0;
  }

  pause(on = true) {
    this.paused = !!on;
    if (on) {
      this.tDriftGain = 0; this.tCrackleProb = 0;
      this.tBoostGain = 0; this.tTowGain = 0; this.tSputter = 0;
    }
  }

  _allocVoice(own) {
    const k = this.vKind, age = this.vAge, vo = this.vOwn;
    for (let i = 0; i < MAX_VOICES; i++) if (k[i] === V_NONE) return i;
    // Steal oldest non-player voice first, else oldest voice
    let best = 0, bestScore = -1;
    for (let i = 0; i < MAX_VOICES; i++) {
      const sc = age[i] + (vo[i] ? 0 : 10);
      if (sc > bestScore) { bestScore = sc; best = i; }
    }
    return best;
  }

  _spawn(kind, own, dur, gain, pan, p0, p1, p2) {
    const i = this._allocVoice(own);
    const p = clamp(pan, -0.85, 0.85);
    const a = (p + 1) * 0.7853981633974483; // equal-power pan [0..pi/2]
    this.vKind[i] = kind;
    this.vOwn[i] = own ? 1 : 0;
    this.vAge[i] = 0;
    this.vDur[i] = dur;
    this.vGainL[i] = gain * Math.cos(a) * 1.41421356;
    this.vGainR[i] = gain * Math.sin(a) * 1.41421356;
    this.vP0[i] = p0; this.vP1[i] = p1; this.vP2[i] = p2;
    this.vPh0[i] = 0; this.vPh1[i] = 0;
    this.vF0[i] = 0; this.vF1[i] = 0;
  }

  // Feed one 120 Hz step for a single car (used both by live bridge.step120 and offline test stories).
  stepCar(slot, car, fun, isPlayer, att, pan, bright) {
    const hop = fun.hop, drift = fun.drift, lvl = Math.round(fun.level);
    const boost = fun.boost, bOf = Math.round(fun.boost_of), push = fun.push;
    const tow = fun.tow, start = fun.start, bounce = fun.bounce;
    const speed = car.speed;

    if (this.hopCool[slot] > 0) this.hopCool[slot] = Math.max(0, this.hopCool[slot] - DT);
    if (this.bounceCool[slot] > 0) this.bounceCool[slot] = Math.max(0, this.bounceCool[slot] - DT);
    if (this.boostCool[slot] > 0) this.boostCool[slot] = Math.max(0, this.boostCool[slot] - DT);
    if (this.sputCool[slot] > 0) this.sputCool[slot] = Math.max(0, this.sputCool[slot] - DT);

    // 1. Hop boing & landing thump
    const pHop = this.prevHop[slot];
    if (hop > 0.015 && pHop <= 0.015) {
      if (this.hopCool[slot] <= 0 && att > 0.03) {
        this._spawn(V_HOP, isPlayer, 0.16, 0.44 * att, pan, 330, 760, bright);
        this.hopCool[slot] = 0.12;
      }
      this.peakHop[slot] = hop;
    } else if (hop > 0.015) {
      if (hop > this.peakHop[slot]) this.peakHop[slot] = hop;
    } else if (pHop > 0.015 && this.peakHop[slot] >= 0.04) {
      if (att > 0.04) {
        const str = clamp(this.peakHop[slot] / 0.13, 0.65, 1.15);
        this._spawn(V_LAND, isPlayer, 0.12, 0.44 * str * att, pan, 150, 62, bright);
      }
      this.peakHop[slot] = 0;
    }
    this.prevHop[slot] = hop;

    // 2. Drift crackling hiss (player) & level-up chimes (player)
    if (isPlayer) {
      if (drift !== 0 && speed > 8) {
        const spdF = clamp((speed - 8) / 30, 0.15, 1);
        const lv = clamp(lvl, 0, 3);
        const lvGain = lv === 0 ? 0.14 : lv === 1 ? 0.18 : lv === 2 ? 0.21 : 0.24;
        this.tDriftGain = lvGain * spdF;
        this.tDriftPan = drift > 0 ? -0.18 : 0.18;
        const hiHz = 1900 + lv * 420 + Math.min(fun.charge, 2.5) * 70;
        const loHz = 900 + lv * 180;
        this.tDriftLp = lpCoeff(Math.min(3300, hiHz));
        this.tDriftHp = lpCoeff(loHz);
        this.tCrackleProb = (lv === 0 ? 18 : lv === 1 ? 48 : lv === 2 ? 90 : 145) * INV_SR * spdF;
        if (lv > this.prevLevel[slot] && lv >= 1 && lv <= 3) {
          const g = lv === 1 ? 0.36 : lv === 2 ? 0.32 : 0.28;
          const dur = lv === 3 ? 0.30 : 0.21;
          this._spawn(V_CHIME, true, dur, g, 0, CHIME_HZ[lv], lv === 3 ? 2093 : 0, 1);
        }
        this.prevLevel[slot] = lv;
      } else {
        this.tDriftGain = 0;
        this.tCrackleProb = 0;
        this.prevLevel[slot] = 0;
      }
    }

    // 3. Boost punch, sling whip & sustained whoosh
    const pBoost = this.prevBoost[slot], pOf = this.prevBoostOf[slot];
    const startedBoost = boost > 0.02 && (pBoost <= 0.02 || (bOf > 0 && bOf !== pOf) || boost > pBoost + 0.18);
    if (startedBoost && this.boostCool[slot] <= 0 && att > 0.03) {
      let sc = 0.64;
      if (bOf === 2) sc = 0.82;
      else if (bOf === 3) sc = 1.00;
      else if (bOf === 5) sc = 0.92;
      else if (bOf === 4) sc = 1.18 * (0.72 + 0.28 * clamp(start, 0, 1));
      this._spawn(V_PUNCH, isPlayer, 0.20 + 0.06 * sc, 0.26 * sc * att, pan, sc, bOf, bright);
      if (isPlayer && bOf === 4) {
        this._spawn(V_ROCKET, true, 0.30, 0.24 * (0.75 + 0.25 * clamp(start, 0, 1)), 0, 784, 1046.5, 1318.5);
      }
      if (bOf === 5) {
        this._spawn(V_SLING, isPlayer, 0.23, 0.26 * att, pan, 880, 1480, bright);
      }
      this.boostCool[slot] = 0.10;
    }
    this.prevBoost[slot] = boost;
    this.prevBoostOf[slot] = boost > 0.02 ? bOf : 0;

    if (isPlayer) {
      if (boost > 0.005) {
        let sc = 0.65;
        if (bOf === 2) sc = 0.82;
        else if (bOf === 3) sc = 1.00;
        else if (bOf === 5) sc = 0.92;
        else if (bOf === 4) sc = 1.16 * (0.75 + 0.25 * clamp(start, 0, 1));
        const endFade = boost < 0.24 ? boost / 0.24 : 1;
        const pEff = clamp(push, 0, 1) * endFade;
        this.tBoostGain = 0.24 * sc * pEff;
        this.tBoostCut = lpCoeff(700 + (1300 + 500 * sc) * pEff);
      } else {
        this.tBoostGain = 0;
      }
    }

    // 4. Slipstream wind (player)
    if (isPlayer) {
      if (tow > 0.02) {
        const w = Math.pow(clamp(tow, 0, 1), 1.35);
        this.tTowGain = 0.24 * w;
        this.tTowCut = lpCoeff(400 + 1300 * tow);
        this.tTowHz = 280 + 440 * tow;
      } else {
        this.tTowGain = 0;
      }
    }
    this.prevTow[slot] = tow;

    // 5. Too-early start sputter
    if (isPlayer) {
      const bad = start < -0.5;
      if (bad && this.prevStart[slot] >= -0.5) this.sputTime = 0;
      this.tSputter = bad ? 1 : 0;
    } else if (start < -0.5 && this.prevStart[slot] >= -0.5 && this.sputCool[slot] <= 0 && att > 0.05) {
      this._spawn(V_SPUT, false, 0.72, 0.11 * att, pan, 115, 65, bright);
      this.sputCool[slot] = 1.0;
    }
    this.prevStart[slot] = start;

    // 6. Rubber bounce "boing" (pitch & loudness with strength)
    if (bounce > 0.8 && this.bounceCool[slot] <= 0 && att > 0.03) {
      const s = clamp((bounce - 0.8) / 14.0, 0, 1);
      const gain = (0.24 + 0.17 * Math.pow(s, 0.72)) * att;
      const dur = 0.175 + 0.09 * s;
      const bPan = isPlayer ? clamp(-fun.bounce_y * 0.55, -0.65, 0.65) : pan;
      this._spawn(V_BOUNCE, isPlayer, dur, gain, bPan, s, bright, 0);
      this.bounceCool[slot] = 0.075;
    }
  }

  // Called at 120 Hz from bridge.step120() right after sim.step().
  step(sim, meta, clock, paused) {
    if (paused) { this.pause(true); return; }
    this.paused = false;
    if (clock < this.clock) this.reset();
    this.clock = clock;
    const funs = sim.funs, cars = sim.cars;
    if (!funs || !meta.length) return;

    let pSlot = -1;
    for (let i = 0, L = meta.length; i < L; i++) if (meta[i].isPlayer) { pSlot = meta[i].slot; break; }
    if (pSlot < 0) return;

    const pCar = cars[pSlot];
    const px = pCar.pos[0], py = pCar.pos[1], pz = pCar.pos[2];
    this.pX = px; this.pY = py; this.pZ = pz;
    // Car's right axis in sim world XY (car +y is left, so right = -m.y)
    const qw = pCar.q[0], qx = pCar.q[1], qy = pCar.q[2], qz = pCar.q[3];
    this.camRx = -(2 * (qx * qy - qw * qz));
    this.camRy = -(1 - 2 * (qx * qx + qz * qz));

    this.stepCar(pSlot, pCar, funs[pSlot], true, 1, 0, 1);

    // Pick up to NEAR_MAX nearest opponents within NEAR_DIST m (zero alloc insertion)
    const nSlot = this.nearSlot, nD2 = this.nearDist2, maxD2 = NEAR_DIST * NEAR_DIST;
    for (let k = 0; k < NEAR_MAX; k++) { nSlot[k] = -1; nD2[k] = maxD2; }
    for (let i = 0, L = meta.length; i < L; i++) {
      const sl = meta[i].slot;
      if (sl === pSlot) continue;
      const c = cars[sl], dx = c.pos[0] - px, dy = c.pos[1] - py, dz = c.pos[2] - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= nD2[NEAR_MAX - 1]) continue;
      let j = NEAR_MAX - 1;
      while (j > 0 && d2 < nD2[j - 1]) { nD2[j] = nD2[j - 1]; nSlot[j] = nSlot[j - 1]; j--; }
      nD2[j] = d2; nSlot[j] = sl;
    }
    for (let k = 0; k < NEAR_MAX; k++) {
      const sl = nSlot[k];
      if (sl < 0) break;
      const c = cars[sl], d = Math.sqrt(nD2[k]);
      const att = 0.44 / (1 + (d / 11) * (d / 11));
      const pan = clamp(((c.pos[0] - px) * this.camRx + (c.pos[1] - py) * this.camRy) / Math.max(d, 4), -0.8, 0.8);
      const bright = 0.55 / (1 + d / 35);
      this.stepCar(sl, c, funs[sl], false, att, pan, bright);
    }
  }

  // Synthesize n stereo samples into Float32Arrays outL/outR (additive if add=true, overwrite if false). Zero allocations.
  renderBlock(outL, outR, n, add = false) {
    let seed = this.seed;
    let mGain = this.masterGain;
    const mTgt = this.paused ? 0 : this.masterTarget;

    // Continuous beds state in locals for JIT speed
    let drG = this.driftGain, drPan = this.driftPan, drLpA = this.driftLp, drHpA = this.driftHp;
    const tDrG = this.paused ? 0 : this.tDriftGain, tDrPan = this.tDriftPan, tDrLp = this.tDriftLp, tDrHp = this.tDriftHp, crProb = this.paused ? 0 : this.tCrackleProb;
    let drLp = this.drLp, drLp2 = this.drLp2, drHp = this.drHp, crEnv = this.crEnv, crPh = this.crPh, crHz = this.crHz;

    let boG = this.boostGain, boCut = this.boostCut;
    const tBoG = this.paused ? 0 : this.tBoostGain, tBoCut = this.tBoostCut;
    let boLo1 = this.boLo1, boLo2 = this.boLo2, boLo3 = this.boLo3, boHi1 = this.boHi1, boHi2 = this.boHi2, boHi3 = this.boHi3;
    const boLowLpA = lpCoeff(380), boLowHpA = lpCoeff(120), boHiHpA = lpCoeff(420);

    let twG = this.towGain, twCut = this.towCut, twHz = this.towHz;
    const tTwG = this.paused ? 0 : this.tTowGain, tTwCut = this.tTowCut, tTwHz = this.tTowHz;
    let twLp = this.twLp, twLp2 = this.twLp2, twHp = this.twHp, twPh = this.twPh;
    const twHpA = lpCoeff(180);

    let spEnv = this.sputterEnv, spTime = this.sputTime;
    const tSp = this.paused ? 0 : this.tSputter;
    let spPh = this.spPh, spSlidePh = this.spSlidePh, spLp = this.spLp, spLp2 = this.spLp2, spHp = this.spHp;
    const spLpA = lpCoeff(540), spHpA = lpCoeff(150);

    const vKind = this.vKind, vAge = this.vAge, vDur = this.vDur;
    const vGL = this.vGainL, vGR = this.vGainR, vP0 = this.vP0, vP1 = this.vP1, vP2 = this.vP2;
    const vPh0 = this.vPh0, vPh1 = this.vPh1, vF0 = this.vF0, vF1 = this.vF1;

    // Quick check if anything at all is audible
    let anyVoice = 0;
    for (let v = 0; v < MAX_VOICES; v++) if (vKind[v] !== V_NONE) { anyVoice = 1; break; }
    const anyBed = (drG > 1e-5 || tDrG > 1e-5 || boG > 1e-5 || tBoG > 1e-5 || twG > 1e-5 || tTwG > 1e-5 || spEnv > 1e-5 || tSp > 0) ? 1 : 0;
    if (!anyVoice && !anyBed) {
      if (!add) for (let i = 0; i < n; i++) { outL[i] = 0; outR[i] = 0; }
      this.masterGain = mGain + (mTgt - mGain) * Math.min(1, n * 0.0045);
      return;
    }

    for (let i = 0; i < n; i++) {
      mGain += (mTgt - mGain) * 0.0045; // ~5 ms smooth ramp
      let sL = 0, sR = 0;

      // White noise sample [-1, 1]
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const wn = seed * 4.656612873077393e-10;

      // ---- 1. Drift crackling hiss (2-pole LP - HP bandpass: warm, never shrill)
      drG += (tDrG - drG) * (tDrG > drG ? 0.0012 : 0.00075);
      if (drG > 1e-5) {
        drPan += (tDrPan - drPan) * 0.001;
        drLpA += (tDrLp - drLpA) * 0.001;
        drHpA += (tDrHp - drHpA) * 0.001;
        drLp += drLpA * (wn - drLp);
        drLp2 += drLpA * (drLp - drLp2);
        drHp += drHpA * (drLp2 - drHp);
        const hiss = (drLp2 - drHp) * 3.2;
        // Micro spark crackle bursts (starts at phase 0 so zero click, warm 1.3-2.6 kHz ping)
        if (crProb > 0 && crEnv < 0.06) {
          seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
          const u = (seed >>> 0) * 2.3283064365386963e-10;
          if (u < crProb) {
            crEnv = 0.50 + 0.45 * ((seed >>> 8 & 255) / 255);
            crHz = 1350 + 1250 * ((seed >>> 16 & 255) / 255);
            crPh = 0;
          }
        }
        let cr = 0;
        if (crEnv > 1e-4) {
          crPh += TWO_PI * crHz * INV_SR;
          if (crPh > TWO_PI) crPh -= TWO_PI;
          cr = Math.sin(crPh) * crEnv * 0.65;
          crEnv *= 0.978; // ~1.0 ms warm spark pop
        }
        const sig = (hiss + cr) * drG;
        sL += sig * (1 - drPan);
        sR += sig * (1 + drPan);
      }

      // ---- 2. Boost sustained whoosh (2-pole warm dual band)
      boG += (tBoG - boG) * (tBoG > boG ? 0.0025 : 0.0009);
      if (boG > 1e-5) {
        boCut += (tBoCut - boCut) * 0.0015;
        boLo1 += boLowLpA * (wn - boLo1);
        boLo2 += boLowLpA * (boLo1 - boLo2);
        boLo3 += boLowHpA * (boLo2 - boLo3);
        boHi1 += boCut * (wn - boHi1);
        boHi2 += boCut * (boHi1 - boHi2);
        boHi3 += boHiHpA * (boHi2 - boHi3);
        const whoosh = ((boLo2 - boLo3) * 2.6 + (boHi2 - boHi3) * 1.9) * boG;
        sL += whoosh; sR += whoosh;
      }

      // ---- 3. Slipstream swelling wind (2-pole LP - HP)
      twG += (tTwG - twG) * (tTwG > twG ? 0.0012 : 0.0009);
      if (twG > 1e-5) {
        twCut += (tTwCut - twCut) * 0.0012;
        twHz += (tTwHz - twHz) * 0.0012;
        twLp += twCut * (wn - twLp);
        twLp2 += twCut * (twLp - twLp2);
        twHp += twHpA * (twLp2 - twHp);
        twPh += TWO_PI * twHz * INV_SR;
        if (twPh > TWO_PI) twPh -= TWO_PI;
        const wind = ((twLp2 - twHp) * 3.1 + Math.sin(twPh) * 0.14) * twG;
        sL += wind; sR += wind;
      }

      // ---- 4. Too-early start sputter (2-pole LP exhaust puffs)
      spEnv += (tSp - spEnv) * (tSp > spEnv ? 0.005 : 0.0014);
      if (spEnv > 1e-5) {
        spTime += INV_SR;
        const rate = Math.max(8.5, 13.0 - spTime * 4.5);
        const cyc = (spTime * rate) % 1;
        const puff = cyc < 0.45 ? Math.sin(Math.PI * cyc / 0.45) : 0;
        const puff2 = puff * puff;
        const fChug = Math.max(58, 112 - spTime * 52 + 18 * puff);
        spPh += TWO_PI * fChug * INV_SR;
        if (spPh > TWO_PI) spPh -= TWO_PI;
        spLp += spLpA * (wn - spLp);
        spLp2 += spLpA * (spLp - spLp2);
        spHp += spHpA * (spLp2 - spHp);
        const chug = (Math.sin(spPh) * 0.65 + Math.sin(2 * spPh) * 0.20 + (spLp2 - spHp) * 2.2) * puff2;
        let sad = 0;
        if (spTime < 0.40) {
          const fSad = 290 - 130 * (spTime / 0.40);
          spSlidePh += TWO_PI * fSad * INV_SR;
          if (spSlidePh > TWO_PI) spSlidePh -= TWO_PI;
          const se = Math.min(1, spTime / 0.015) * Math.exp(-spTime * 5.5);
          sad = Math.sin(spSlidePh) * se * 0.24;
        }
        const spOut = (chug * 0.15 + sad * 0.11) * spEnv;
        sL += spOut; sR += spOut;
      }

      // ---- 5. One-shot voices
      if (anyVoice) {
        for (let v = 0; v < MAX_VOICES; v++) {
          const k = vKind[v];
          if (k === V_NONE) continue;
          const t = vAge[v], dur = vDur[v];
          const nt = t + INV_SR;
          if (nt >= dur) { vKind[v] = V_NONE; continue; }
          vAge[v] = nt;
          // Smooth end fade over last 14 ms so no voice ever clicks on release
          const tail = dur - t < 0.014 ? (dur - t) / 0.014 : 1;
          let y = 0;

          if (k === V_HOP) {
            // Springy upward "boing"
            const atk = t < 0.004 ? t * 250 : 1;
            const env = atk * Math.exp(-t * 24) * tail;
            const wobble = 1 + 0.045 * Math.sin(TWO_PI * 26 * t) * Math.exp(-t * 16);
            const f = (vP0[v] + (vP1[v] - vP0[v]) * (1 - Math.exp(-t * 26))) * wobble;
            let ph = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph > TWO_PI) ph -= TWO_PI;
            vPh0[v] = ph;
            y = (Math.sin(ph) + 0.22 * vP2[v] * Math.exp(-t * 34) * Math.sin(2 * ph)) * env;
          } else if (k === V_LAND) {
            // Soft warm suspension thump (2-pole LP puff)
            const atk = t < 0.003 ? t * 333.33 : 1;
            const env = atk * Math.exp(-t * 32) * tail;
            const f = vP1[v] + (vP0[v] - vP1[v]) * Math.exp(-t * 42);
            let ph = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph > TWO_PI) ph -= TWO_PI;
            vPh0[v] = ph;
            const lp1 = vF0[v] + 0.055 * (wn - vF0[v]);
            const lp2 = vF1[v] + 0.055 * (lp1 - vF1[v]);
            vF0[v] = lp1; vF1[v] = lp2;
            y = (0.86 * Math.sin(ph) + 0.85 * vP2[v] * lp2 * Math.exp(-t * 50)) * env;
          } else if (k === V_CHIME) {
            // Clear warm bell/marimba chime; level 3 adds a bright octave sparkle 55 ms later
            const atk = t < 0.003 ? t * 333.33 : 1;
            const env = atk * Math.exp(-t * 14.5) * tail;
            let ph0 = vPh0[v] + TWO_PI * vP0[v] * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            y = (0.78 * Math.sin(ph0) + 0.20 * Math.exp(-t * 24) * Math.sin(2 * ph0) + 0.05 * Math.exp(-t * 45) * Math.sin(3 * ph0)) * env;
            const f2 = vP1[v];
            if (f2 > 0 && t > 0.055) {
              const t2 = t - 0.055;
              const a2 = t2 < 0.003 ? t2 * 333.33 : 1;
              const e2 = a2 * Math.exp(-t2 * 13.5) * tail;
              let ph1 = vPh1[v] + TWO_PI * f2 * INV_SR;
              if (ph1 > TWO_PI) ph1 -= TWO_PI;
              vPh1[v] = ph1;
              y += (0.72 * Math.sin(ph1) + 0.16 * Math.exp(-t2 * 28) * Math.sin(2 * ph1)) * e2;
            }
          } else if (k === V_PUNCH) {
            // Boost onset punch: warm low thoomp + 2-pole warm air burst + gentle rising shimmer
            const sc = vP0[v], br = vP2[v];
            const atk = t < 0.004 ? t * 250 : 1;
            const fLow = 56 + 98 * Math.exp(-t * 32);
            let ph0 = vPh0[v] + TWO_PI * fLow * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            const fSw = (230 + 65 * sc) * (1 + 0.65 * (1 - Math.exp(-t * 14)));
            let ph1 = vPh1[v] + TWO_PI * fSw * INV_SR;
            if (ph1 > TWO_PI) ph1 -= TWO_PI;
            vPh1[v] = ph1;
            const ca = 0.065 + 0.06 * br;
            const lp1 = vF0[v] + ca * (wn - vF0[v]);
            const lp2 = vF1[v] + ca * (lp1 - vF1[v]);
            vF0[v] = lp1; vF1[v] = lp2;
            const lowPart = Math.sin(ph0) * Math.exp(-t * 18) * 0.76;
            const airPart = lp2 * Math.exp(-t * 14) * 2.4;
            const shimPart = Math.sin(ph1) * Math.exp(-t * 17) * 0.20 * br;
            y = (lowPart + airPart + shimPart) * atk * tail;
          } else if (k === V_SLING) {
            // Slipstream sling: 2-pole rising whip-whoosh + warm harmonic glide
            const atk = t < 0.005 ? t * 200 : 1;
            const u = Math.min(1, t / 0.14);
            const f = vP0[v] + (vP1[v] - vP0[v]) * (1 - Math.exp(-t * 22));
            let ph0 = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            const cutA = lpCoeff((380 + 980 * u) * vP2[v]);
            const lp1 = vF0[v] + cutA * (wn - vF0[v]);
            const lp2 = vF1[v] + cutA * (lp1 - vF1[v]);
            vF0[v] = lp1; vF1[v] = lp2;
            y = (lp2 * 2.6 * Math.exp(-t * 11) + Math.sin(ph0) * 0.50 * Math.exp(-t * 15)) * atk * tail;
          } else if (k === V_BOUNCE) {
            // Rubber "boing": pitch & loudness scale with strength, cushioned sub thump, no metal crash
            const s = vP0[v], br = vP1[v];
            const atk = t < 0.003 ? t * 333.33 : 1;
            const fStart = 150 + 60 * s, fPeak = 300 + 260 * s;
            const wob = 1 + (0.08 + 0.08 * s) * Math.sin(TWO_PI * (20 + 10 * s) * t) * Math.exp(-t * 11);
            const f = (fStart + (fPeak - fStart) * (1 - Math.exp(-t * 22))) * wob;
            let ph0 = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            const fSub = 46 + 48 * Math.exp(-t * 36);
            let ph1 = vPh1[v] + TWO_PI * fSub * INV_SR;
            if (ph1 > TWO_PI) ph1 -= TWO_PI;
            vPh1[v] = ph1;
            const env = atk * Math.exp(-t * (14 - 4 * s)) * tail;
            const body = (0.76 * Math.sin(ph0) + 0.22 * br * Math.exp(-t * 24) * Math.sin(2 * ph0)) * env;
            const thump = 0.38 * s * Math.sin(ph1) * atk * Math.exp(-t * 24) * tail;
            y = body + thump;
          } else if (k === V_ROCKET) {
            // Quick celebratory 3-note fanfare chirp (G4 -> C5 -> E5) layered into rocket start
            const step = t < 0.038 ? 0 : t < 0.076 ? 1 : 2;
            const lt = t - step * 0.038;
            const f = step === 0 ? vP0[v] : step === 1 ? vP1[v] : vP2[v];
            let ph0 = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            const a = lt < 0.003 ? lt * 333.33 : 1;
            const e = a * Math.exp(-lt * (step === 2 ? 12 : 22)) * tail;
            y = (0.80 * Math.sin(ph0) + 0.20 * Math.exp(-lt * 26) * Math.sin(2 * ph0)) * e;
          } else if (k === V_SPUT) {
            // Distant opponent too-early sputter
            const rate = Math.max(8.5, 12.5 - t * 4.5);
            const cyc = (t * rate) % 1;
            const puff = cyc < 0.45 ? Math.sin(Math.PI * cyc / 0.45) : 0;
            const f = Math.max(58, vP0[v] - t * 50);
            let ph0 = vPh0[v] + TWO_PI * f * INV_SR;
            if (ph0 > TWO_PI) ph0 -= TWO_PI;
            vPh0[v] = ph0;
            y = Math.sin(ph0) * puff * puff * Math.min(1, t / 0.01) * tail;
          }

          sL += y * vGL[v];
          sR += y * vGR[v];
        }
      }

      if (add) {
        outL[i] += sL * mGain;
        outR[i] += sR * mGain;
      } else {
        outL[i] = sL * mGain;
        outR[i] = sR * mGain;
      }
    }

    this.seed = seed; this.masterGain = mGain;
    this.driftGain = drG; this.driftPan = drPan; this.driftLp = drLpA; this.driftHp = drHpA;
    this.drLp = drLp; this.drLp2 = drLp2; this.drHp = drHp; this.crEnv = crEnv; this.crPh = crPh; this.crHz = crHz;
    this.boostGain = boG; this.boostCut = boCut;
    this.boLo1 = boLo1; this.boLo2 = boLo2; this.boLo3 = boLo3; this.boHi1 = boHi1; this.boHi2 = boHi2; this.boHi3 = boHi3;
    this.towGain = twG; this.towCut = twCut; this.towHz = twHz;
    this.twLp = twLp; this.twLp2 = twLp2; this.twHp = twHp; this.twPh = twPh;
    this.sputterEnv = spEnv; this.sputTime = spTime;
    this.spPh = spPh; this.spSlidePh = spSlidePh; this.spLp = spLp; this.spLp2 = spLp2; this.spHp = spHp;
  }

  // Mix directly into the game worker's 44100 Hz stereo Int16 ring buffer (same pattern as showers.js).
  mix(ring, from, end, bridge, e) {
    const n = end - from;
    if (n <= 0) return;
    // Honour Dreamcast's own SFX master volume & pause mute when running inside the engine (zero alloc)
    if (e && e.u32 && e.f32) {
      const heap = e.ptr ? e.ptr(0) : 0x1000000, u32 = e.u32, f32 = e.f32;
      const p1 = u32[(heap + 0x23dbf8) >> 2], p2 = u32[(heap + 0x2ab460) >> 2];
      if ((p1 >>> 24) === 0x8c && (p2 >>> 24) === 0x8c) {
        const mv = f32[(heap + ((p1 + 0x16c) & 0xffffff)) >> 2] * f32[(heap + ((p2 + 0x1c) & 0xffffff)) >> 2] / 0.6;
        if (Number.isFinite(mv)) this.masterTarget = clamp(mv, 0, 1.2);
      }
    }
    if (!this._tmpL || this._tmpL.length < n) {
      const cap = Math.max(2048, n);
      this._tmpL = new Float32Array(cap);
      this._tmpR = new Float32Array(cap);
    }
    const oL = this._tmpL, oR = this._tmpR;
    this.renderBlock(oL, oR, n, false);
    const len = ring.length;
    let k = (from * 2) % len;
    if (k < 0) k += len;
    for (let i = 0; i < n; i++) {
      ring[k] = softClip16(ring[k] + oL[i] * 32768);
      ring[k + 1] = softClip16(ring[k + 1] + oR[i] * 32768);
      k += 2;
      if (k >= len) k -= len;
    }
  }
}
