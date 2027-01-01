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
    const { sim, rain, clock, meta } = bridge, slot = meta.find(m => m.isPlayer)?.slot;
    if (slot == null || from >= end) return;
    const car = sim.cars[slot], t = clock / 120, v = Math.min(1.3, car.speed / 60);
    // Distance from the current eye to the player's car (view is row-major).
    const a = (e.x.sceneExtra() >> 2) + 4, V = e.f32;
    const delta = k => car.pos[k] + V[a + 4*k] * V[a + 12] + V[a + 4*k + 1] * V[a + 13] + V[a + 4*k + 2] * V[a + 14];
    const inside = Math.hypot(delta(0), delta(1), delta(2)) < 3;
    if (t < this.time) this.next = 0;
    this.time = t;
    const bolts = this.bolts;
    while (this.next < bolts.length && bolts[this.next].at < t - 10) this.next++;
    const fall = rain.now.rain, patter = 0.003 * fall * (1 + v);
    let rumble = 0, crack = 0, bias = 0;
    for (let i = this.next; i < bolts.length && bolts[i].at <= t; i++) {
      const { at, near, phase, pan } = bolts[i], age = t - at;
      const wave = (0.45 + near) * Math.exp(-age / (2.5 - near * 1.6)) * (1 + 0.39 * Math.sin(age * 8 + phase) + 0.22 * Math.sin(age * 17));
      rumble += wave; bias += wave * pan; crack += near * near * Math.exp(-age * 21);
    }
    for (let side = 0; side < 2; side++) {
      const b = this.ears[side], mm = Math.max(sim.e.sim_water(slot, side, 0), sim.e.sim_water(slot, side + 2, 0));
      const deep = Math.min(1, Math.max(0, mm - 1) / 5) * v;
      b.hit += Math.max(0, deep - b.deep); b.deep = deep;
      b.tyre = Math.min(1, mm) * v;
    }
    let seed = this.seed;
    for (let f = from; f < end; f++) {
      const n = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648;
      this.low += 0.023 * (n - this.low); this.roll += 0.016 * (this.low - this.roll); this.air += 0.003 * (this.roll - this.air);
      const thunder = (this.roll - this.air) * 32000;
      for (let side = 0; side < 2; side++) {
        const b = this.ears[side], noise = (seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648;
        b.roof += (inside ? 0.18 : 0.42) * (noise - b.roof);
        b.drop = noise > 1 - patter ? 1 : b.drop * 0.986;
        b.hiss += 0.002 * (b.tyre - b.hiss);
        b.rush += (b.deep > b.rush ? 0.003 : 0.00016) * (b.deep - b.rush);
        b.hit *= 0.99942; b.bass += 0.029 * (noise - b.bass);
        const drops = fall * (inside ? 920 : 1280) + b.drop * (inside ? 3100 : 1650);
        const tyres = b.hiss * (inside ? 740 : 1260) + b.rush * 4100;
        const k = (f * 2 + side) % ring.length;
        ring[k] = clip(ring[k] + b.roof * drops + (b.roof - b.bass) * tyres + b.bass * b.hit * 18000 +
          thunder * (rumble + (side ? 0.18 : -0.18) * bias) + n * 11000 * crack);
      }
    }
    this.seed = seed;
  }
}
