// Weather in the same 44100 Hz stereo ring as the console. One channel per
// side of the car, with a common low rumble and independent drops and spray.
const ear = () => ({ roof: 0, drop: 0, hiss: 0, tyre: 0, deep: 0, rush: 0, hit: 0, bass: 0 });
const clip = v => Math.max(-32768, Math.min(32767, v));
export class Showers {
  constructor({ sky }) {
    this.seed = sky.seed | 1;
    // A later, nearer stroke may be heard first.
    this.bolts = sky.strikes.map(s => ({ at: s.t + s.far / 340, near: 800 / (s.far + 400), phase: s.seed * 6, pan: Math.sin(s.turn) })).sort((a, b) => a.at - b.at);
    this.next = this.time = this.low = this.roll = this.air = 0;
    this.ears = [ear(), ear()];
  }
  mix(ring, from, end, bridge, e) {
    const { sim, rain, clock, meta } = bridge;
    let slot = null; for (let i = 0; i < meta.length; i++) if (meta[i].isPlayer) { slot = meta[i].slot; break; }
    if (slot == null || from >= end) return;
    const car = sim.cars[slot], t = clock / 120, v = Math.min(1.3, car.speed / 60);
    // Distance from the current eye to the player's car (view is row-major).
    const a = (e.x.sceneExtra() >> 2) + 4, V = e.f32, pos = car.pos;
    const d0 = pos[0] + V[a] * V[a + 12] + V[a + 1] * V[a + 13] + V[a + 2] * V[a + 14];
    const d1 = pos[1] + V[a + 4] * V[a + 12] + V[a + 5] * V[a + 13] + V[a + 6] * V[a + 14];
    const d2 = pos[2] + V[a + 8] * V[a + 12] + V[a + 9] * V[a + 13] + V[a + 10] * V[a + 14];
    const inside = d0 * d0 + d1 * d1 + d2 * d2 < 9;
    if (t < this.time) this.next = 0;
    this.time = t;
    const bolts = this.bolts;
    while (this.next < bolts.length && bolts[this.next].at < t - 10) this.next++;
    const fall = rain.now.rain, pThr = 1 - 0.003 * fall * (1 + v);
    let rumble = 0, crack = 0, bias = 0;
    for (let i = this.next; i < bolts.length && bolts[i].at <= t; i++) {
      const { at, near, phase, pan } = bolts[i], age = t - at;
      const wave = (0.45 + near) * Math.exp(-age / (2.5 - near * 1.6)) * (1 + 0.39 * Math.sin(age * 8 + phase) + 0.22 * Math.sin(age * 17));
      rumble += wave; bias += wave * pan; crack += near * near * Math.exp(-age * 21);
    }
    const e0 = this.ears[0], e1 = this.ears[1];
    for (let side = 0; side < 2; side++) {
      const b = side ? e1 : e0, mm = Math.max(sim.e.sim_water(slot, side, 0), sim.e.sim_water(slot, side + 2, 0));
      const deep = Math.min(1, Math.max(0, mm - 1) / 5) * v;
      b.hit += Math.max(0, deep - b.deep); b.deep = deep;
      b.tyre = Math.min(1, mm) * v;
    }
    const roofK = inside ? 0.18 : 0.42, fallK = fall * (inside ? 920 : 1280), dropK = inside ? 3100 : 1650, hissK = inside ? 740 : 1260;
    const rumL = rumble - 0.18 * bias, rumR = rumble + 0.18 * bias, crackK = 11000 * crack, len = ring.length;
    let seed = this.seed, low = this.low, roll = this.roll, air = this.air;
    let r0 = e0.roof, d0f = e0.drop, h0 = e0.hiss, rs0 = e0.rush, ht0 = e0.hit, b0 = e0.bass;
    const ty0 = e0.tyre, dp0 = e0.deep;
    let r1 = e1.roof, d1f = e1.drop, h1 = e1.hiss, rs1 = e1.rush, ht1 = e1.hit, b1 = e1.bass;
    const ty1 = e1.tyre, dp1 = e1.deep;
    let k = (from * 2) % len;
    for (let f = from; f < end; f++) {
      const n = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648;
      low += 0.023 * (n - low); roll += 0.016 * (low - roll); air += 0.003 * (roll - air);
      const thunder = (roll - air) * 32000, cr = n * crackK;
      const n0 = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648;
      r0 += roofK * (n0 - r0); d0f = n0 > pThr ? 1 : d0f * 0.986;
      h0 += 0.002 * (ty0 - h0); rs0 += (dp0 > rs0 ? 0.003 : 0.00016) * (dp0 - rs0);
      ht0 *= 0.99942; b0 += 0.029 * (n0 - b0);
      ring[k] = clip(ring[k] + r0 * (fallK + d0f * dropK) + (r0 - b0) * (h0 * hissK + rs0 * 4100) + b0 * ht0 * 18000 + thunder * rumL + cr);
      const n1 = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648;
      r1 += roofK * (n1 - r1); d1f = n1 > pThr ? 1 : d1f * 0.986;
      h1 += 0.002 * (ty1 - h1); rs1 += (dp1 > rs1 ? 0.003 : 0.00016) * (dp1 - rs1);
      ht1 *= 0.99942; b1 += 0.029 * (n1 - b1);
      ring[k + 1] = clip(ring[k + 1] + r1 * (fallK + d1f * dropK) + (r1 - b1) * (h1 * hissK + rs1 * 4100) + b1 * ht1 * 18000 + thunder * rumR + cr);
      k += 2; if (k >= len) k -= len;
    }
    this.seed = seed; this.low = low; this.roll = roll; this.air = air;
    e0.roof = r0; e0.drop = d0f; e0.hiss = h0; e0.rush = rs0; e0.hit = ht0; e0.bass = b0;
    e1.roof = r1; e1.drop = d1f; e1.hiss = h1; e1.rush = rs1; e1.hit = ht1; e1.bass = b1;
  }
}
