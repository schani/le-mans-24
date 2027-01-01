// The air and the road of a race for the realistic simulation: how warm they are at this circuit, on this day, at this hour and under this sky, how thick the air is and how the wind blows. Arcade races keep the air they were tuned in.
// Everything is a pure function of the clock and the race's own number: a replay meets the same gust at the same place.
import { siteOf, sunOf } from './daytime.js';
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), TAU = 2 * Math.PI;
const dice = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// usual lowest and highest temperature of the air in the month of the race (long-term means of weather stations nearby, rounded), metres above the sea, usual wind at the height of a car in the afternoon, m/s. It blows roughly where the clouds of the picture go (WIND in clouds.js)
const PLACES = { lemans: [12, 24, 50, 2.6], bugatti: [12, 24, 50, 2.6], brno: [13, 25, 420, 2.4], catalunya: [12.5, 23, 120, 2.2], donnington: [11, 20.5, 90, 3.2], suzuka: [24.5, 32, 45, 2.4] };
export class Climate {
  constructor(track, seconds, seed = 1, sky = null) {
    const model = String(track).toLowerCase().split(' ')[0].split('/').pop(), [low, high, up, wind] = PLACES[model] ?? PLACES[model.replace(/_.*/, '')] ?? PLACES.lemans, r = dice(seed * 104729 + 7);
    Object.assign(this, { track, start: seconds, sky, low, high, up, lat: siteOf(track)[0], base: wind * (0.35 + 1.3 * r()), turn: -0.44 + 1.2 * (r() - 0.5), sway: [r() * 100, r() * 100], day: 2.4 * (r() - 0.5), then: -1, w: {} });
  }
  // how far the sun has warmed the road above the air, degrees: the sun of the last hours, each with what is left of it (the top layer of asphalt forgets in about two hours). On a clear day the hottest road is this much above the air by latitude: SHRP, Superpave binder selection (1994)
  rise(seconds, cloud) {
    let sum = 0, all = 0; for (let h = 0; h < 9; h += 0.5) { const k = Math.exp(-h / 2); sum += k * Math.max(0, sunOf(this.track, seconds - h * 3600).sun[1]); all += k; }
    const most = -0.00618 * this.lat ** 2 + 0.2289 * this.lat + 24.4; return 1 + 1.12 * most * (1 - 0.75 * cloud) * sum / all;
  }
  at(t) {
    const { w, sky } = this, s = this.start + t;
    if (Math.abs(t - this.then) > 20 || this.then < 0) { // (slow things, and the sun costs arithmetic)
      this.then = t - t % 20; const now = this.start + this.then, hour = now / 3600, cloud = sky ? sky.now.cloud : 0, high = sunOf(this.track, now).sun[1];
      w.air = (this.low + this.high) / 2 + this.day + (this.high - this.low) / 2 * Math.cos((hour - 15) / 24 * TAU) * (1 - 0.5 * cloud); w.road = w.air + this.rise(now, cloud); w.sun = clamp(high * 1.1) * (1 - 0.8 * cloud);
      w.density = 101325 * (1 - 2.25577e-5 * this.up) ** 5.2559 / (287.05 * (w.air + 273.15)); w.calm = 0.55 + 0.45 * Math.cos((hour - 15) / 24 * TAU);
    }
    // the wind turns and swells within minutes; gusts of seconds are the simulation's own (gust). In rain it is the one that carries the drops
    const [a, b] = this.sway, v = this.base * w.calm * (1 + 0.25 * Math.sin(t * 0.021 + a)), d = this.turn + 0.3 * Math.sin(t * 0.013 + b);
    w.x = sky ? sky.now.wind[0] * 0.6 : Math.cos(d) * v; w.y = sky ? -sky.now.wind[1] * 0.6 : Math.sin(d) * v; w.gust = clamp(0.3 + 0.35 * Math.sin(b) ** 2 + (sky ? 0.4 * sky.now.rain : 0)); return w;
  }
  // into the simulation. Rain keeps the temperatures of roadWeather(), its grip was measured with them
  update(t, weather) { const w = this.at(t); if (!this.sky) { weather.air = w.air; weather.road = w.road; } weather.density = w.density; weather.sun = w.sun; weather.gust = w.gust; weather.wind_x = w.x; weather.wind_y = w.y; }
}
