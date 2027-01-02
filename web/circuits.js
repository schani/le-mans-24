// The first poster of the choice before a race (stage.js): the circuit. Its landscape (circuit.js, scenery.js), its name, and all circuits as small maps in a row.
import { Scenery } from './scenery.js'; import { words, long, slab, clean, css, Scroll } from './sign.js'; import { stand, unit, HIGH } from './view.js'; import { inksOf } from './inks.js';
const LAP = 26; // seconds for the car on the ribbon
export const name = t => { const [, place, kind = ''] = /^(LE MANS|\S+)\s*(.*)$/.exec(clean(t.TrackName ?? t.TrackLabel)) ?? [, clean(t.TrackLabel)]; return { place, kind, country: clean(t.TrackLocation), km: (t.TrackLength / 1000).toFixed(1) + ' KM' }; };
export class Circuits {
  constructor(stage) { this.s = stage; this.scenery = new Scenery(stage); this.kept = new Map(); this.scroll = new Scroll(); this._dir = 1; }
  get keys() { return [[['left', 'right'], 'CHOOSE'], [['a'], 'NEXT'], [['b'], 'SETTINGS'], [['start'], 'QUICK START']]; }
  resized() { this.kept.clear(); }
  get name() { return name(this.s.info); }
  // the free part of the picture between title, strip and edges, for the camera
  room() { const { W, H } = this.s, y = u => 1 - 2 * u / H, sky = Math.max(320, H * 0.30); return [[-0.88, y(H - 206 - 46), 0.92, y(sky + 34)], [-0.1, y(430)], y(sky)]; }
  fetch(i, low = false) { const { s, kept } = this, t = s.tables.tracks[i], key = t.TrackPath + s.aspect; if (!kept.has(key)) { const p = s.ask({ job: 'track', path: t.TrackPath, model: t.TrackModel, aspect: s.aspect, room: this.room(), low }); kept.set(key, p); if (!low) this._reading = p.catch(() => {}); while (kept.size > 3) kept.delete(kept.keys().next().value); } else { const v = kept.get(key); kept.delete(key); kept.set(key, v); } return kept.get(key); }
  async show(i, dir = 1) { const { s } = this, n = s.tables.tracks.length; this._dir = dir || 1; s.track = (i + n) % n; s.cover(dir); s.lay(); this.say(); await this.enter(); }
  // puts the chosen circuit there and takes the ink off the picture; skips circuits passed over while holding a key
  async enter() { const { s, kept } = this, now = () => s.info.TrackPath + s.inks + s.aspect + s.screen, key = now(), n = s.tables.tracks.length, k0 = s.info.TrackPath + s.aspect;
    if (!kept.has(k0) && this._reading) { await this._reading; if (key !== now()) return; }
    const c = await this.fetch(s.track); if (key !== now()) return; await s.covered(); if (key !== now()) return;
    if (this.land) this.scenery.drop(this.land); const m = this.land = this.scenery.load(c); m.pose = c.pose; m.set = s.set; this.since = null; s.present(this);
    clearTimeout(this._pre); const d = this._dir || 1, cur = s.track;
    this._pre = setTimeout(async () => { if (key !== now()) return; await this.fetch((cur + d + n) % n, true).catch(() => {}); if (key === now()) this.fetch((cur - d + n) % n, true); }, 150); }
  leave() { clearTimeout(this._pre); if (this.land) this.scenery.drop(this.land); this.land = null; this.kept.clear(); }
  say() { const { s } = this, n = name(s.info); s.tell({ cmd: 'speak', text: `${(n.place + " " + n.kind).trim()}, ${n.country}, ${n.km}. Circuit ${s.track + 1} of ${s.tables.tracks.length}` }); }
  key(k) { if (k === 'left') this.show(this.s.track - 1, -1); else if (k === 'right') this.show(this.s.track + 1, 1); else if (k === 'a') this.s.go('car', 1); else if (k === 'b') this.s.sheet(); }
  // a click or a finger: what lies there. x, y: in units
  hit(x, y) { const c = this.cells; if (y < c.y || y > c.y + c.h) return false; const i = Math.floor((x - c.left) / c.cell); if (i >= 0 && i < c.seen) { if (c.first + i !== this.s.track) this.show(c.first + i, Math.sign(c.first + i - this.s.track)); } else this.key(x < c.left ? 'left' : 'right'); return true; }
  cards() { const n = name(this.s.info); return [...this.s.title(n.place, n.kind, `${n.country} - ${n.km}`), ...this.strip()]; }
  strip() { const { s } = this, [paper, ink, a] = s.letters, { W, H } = s, n = s.tables.tracks.length, y = H - 206, h = 132, side = 74, cell = Math.max(132, (W - 2 * side) / n), seen = Math.min(n, Math.floor((W - 2 * side) / cell)), first = Math.max(0, Math.min(n - seen, s.track - (seen >> 1))), left = (W - cell * seen) / 2, { scroll } = this; this.cells = { y, h, left, cell, first, seen }; scroll.go(first, s.now);
    const map = (g, i, colour, thick) => { const m = s.maps[i], w = Math.min(cell - 44, (h - 40) * m.wide), k = w / 2; g.strokeStyle = css(colour); g.lineWidth = thick; g.lineJoin = 'round'; g.beginPath(); m.points.forEach(([u, v], j) => g[j ? 'lineTo' : 'moveTo'](cell / 2 + u * k, h / 2 + v * k)); g.closePath(); g.stroke(); };
    return [{ name: 'strip', key: [W, s.set].join(), x: 0, y, w: W, h, from: [0, 240], paint: g => { g.fillStyle = css(paper); g.fillRect(0, 0, W, h); g.fillStyle = css(ink); g.fillRect(0, 0, W, 5); g.fillStyle = css(a); for (const [x, d] of [[side / 2, -1], [W - side / 2, 1]]) { g.beginPath(); g.moveTo(x + d * 14, h / 2); g.lineTo(x - d * 12, h / 2 - 24); g.lineTo(x - d * 12, h / 2 + 24); g.fill(); } } },
      { name: 'chosen', key: [s.set, cell].join(), by: t => [-scroll.at(t) * cell, 0], x: left + s.track * cell, y: y - 10, w: cell, h: h + 10, edge: 24, from: [0, 240], wait: 0.05, paint: g => { g.fillStyle = css(ink); slab(g, 9, 6, cell - 4, h + 4); g.fillStyle = css(a); slab(g, 2, 0, cell - 4, h + 4); } },
      ...s.tables.tracks.map((_, i) => { const on = i === s.track; return { name: 'map' + i, key: [on, s.set, cell].join(), with: 'strip', by: t => [-scroll.at(t) * cell, 0], clip: [left, y - 10, left + seen * cell, H], x: left + i * cell, y: y - (on ? 4 : 0), w: cell, h, paint: g => { if (on) { map(g, i, ink, 13); map(g, i, paper, 7); } else map(g, i, ink, 5); } }; })]; }
  draw(t) { const { s, land: m } = this, { width, height, aspect } = s, w = s.wipe; if (!m) return; t = s.drift ?? t; this.since ??= t; const age = t - this.since, soft = Math.exp(-age * 2.6), v = stand(m.pose, aspect, 0.035 * Math.sin(age * 0.16) - 0.20 * soft * w.dir, 0.10 * soft), horizon = v.skyline() * 0.5 + 0.5, f = [Math.sin(v.turn), 0, Math.cos(v.turn)], r = v.cam.right, light = unit([r[0] * 0.55 + f[0] * 0.55, 0.62, r[2] * 0.55 + f[2] * 0.55]), drawn = Math.min(1.01, 1 - (1 - Math.min(1, age / 1.5)) ** 2 + 0.01);
      this.scenery.draw(m, { inks: inksOf(m.set), view: v.cam.m, eye: v.cam.eye, right: r, up: v.cam.up, bend: v.bend, time: t, width, height, high: HIGH, horizon, sun: [aspect * 0.66 - 0.35 * (v.turn - m.pose.turn), horizon + 0.05, 0.16], light, lap: drawn < 1 ? drawn : (age - 1.5) / LAP % 1, drawn: drawn < 1 ? drawn : 2 }); }
}
