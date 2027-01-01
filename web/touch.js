// What the hands feel through a gamepad's two motors in the realistic simulation: the heavy, slow one for the road and for blows, the light, fast one for tyres that let go. Measured from the simulated car 120 times a second, so that a pad says what a steering wheel would: front tyres beyond their best, a wheel that locks, the brakes' control at work, kerbs, grass, gravel, a gear going in. A car that rolls quietly is quiet.
import { slide } from './bridge.js';
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ROUGH = [0, 0, 1, 0, 0, 0.9, 1, 1, 1, 0.9]; // enum AIR..DIRT of sim.h: how rough each ground feels
export class Touch {
  constructor() { this.still(); }
  still() { this.sent = [0, 0]; this.strong = this.weak = this.road = this.blow = this.front = this.rear = this.bite = this.knock = 0; this.ticks = 0; this.gear = null; this.was = [0, 0, 0, 0]; this.due = 0; }
  step(car) {
    const v = car.speed, go = clamp((v - 2) / 10); let road = 0, front = 0, rear = 0, bite = 0;
    car.wheel.forEach((w, i) => { // the springs carry what a wheel does over a kerb; on the road itself it stays below 0.15 m/s
      const jolt = Math.abs(w.travel_speed - this.was[i]); this.was[i] = w.travel_speed; const s = Math.round(w.surface); road = Math.max(road, w.touching ? (ROUGH[s] ?? 1) * (0.35 + 0.65 * clamp(Math.abs(w.travel_speed) / 0.5)) : 0, clamp((jolt - 0.06) * 3));
      if (w.load < 300) return; const far = clamp((slide(w) - 1.05) / 2.2); if (i < 2) front = Math.max(front, far); else rear = Math.max(rear, far); if (v > 6 && w.slip_ratio < -0.45) bite = Math.max(bite, 0.8); });
    if (car.abs > 0.05 && v > 3) bite = Math.max(bite, this.ticks % 10 < 5 ? 0.55 : 0.1); // (pulses, twelve a second)
    const rise = (k, to, down) => { this[k] = to > this[k] ? to : this[k] + (to - this[k]) * down; }; rise('road', road * go * (0.35 + 0.65 * clamp(v / 50)), 0.10); rise('front', front * go, 0.08); rise('rear', rear * go, 0.08); rise('bite', bite, 0.2);
    rise('blow', Math.max(clamp((car.hit - 0.4) / 7), car.scrape > 1 ? 0.3 : 0), 0.045); const g = Math.round(car.gear); if (this.gear !== null && g !== this.gear && g) this.knock = 0.35; this.gear = g; this.knock *= 0.86; this.ticks++;
    this.strong = clamp(Math.hypot(0.75 * this.road, this.blow, 0.45 * this.rear, this.knock)); this.weak = clamp(Math.hypot(0.30 * this.road, 0.5 * this.blow, 0.55 * this.front, 0.25 * this.rear, 0.6 * this.bite, car.limiter ? 0.12 : 0));
  }
  // what the pad should be told now, or nothing: an order holds for 0.16 s, and one that hardly differs is not worth sending (pads on Bluetooth choke on more than about 20 a second)
  order(now) { const a = this.strong < 0.05 ? 0 : this.strong, b = this.weak < 0.05 ? 0 : this.weak, [p, q] = this.sent; if (now < this.due || !(a || b || p || q) || Math.abs(a - p) < 0.05 && Math.abs(b - q) < 0.05 && now < this.due + 55) return null; this.due = now + 48; this.sent = [a, b]; return this.sent; }
}
