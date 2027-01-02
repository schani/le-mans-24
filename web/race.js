// The third poster of the choice before a race (stage.js): the race. The chosen car stands on the grid, opponents roll up behind it, and what can be set stands on a list beside them. The page keeps the settings; this one only shows and turns them.
import { sunOf, usual } from './daytime.js'; import { KINDS } from './weather.js';
import { fields, turn } from './settings.js'; import { look, box } from './parade.js'; import { words, long, slab, lean, clean, css, reads, Scroll } from './sign.js'; import { unit } from './view.js'; import { name, order } from './showroom.js';
const MOST = 6, SLOT = 5.6, LANE = -3.1, ROW = 39, STEP = 43, WIDE = 640; // opponents in the picture; metres from one place on the grid to the next, from one row of them to the other; height of a line on the list, from line to line, its width
export class Race {
  constructor(stage) { this.s = stage; this.cars = []; this.at = -1; this.first = 0; this.scroll = new Scroll(); }
  get parade() { return this.s.screens.car.parade; }
  get keys() { return [[['up', 'down'], 'CHOOSE'], [['left', 'right'], 'CHANGE'], [['a'], this.at < 0 ? 'START' : this.field?.id === 'settings' ? 'OPEN' : 'NEXT'], [['b'], 'BACK'], ...this.at < 0 ? [] : [[['start'], 'START']]]; }
  resized() {}
  get fields() { return this.s.fields ?? []; }
  get field() { return this.fields[this.at]; } // none: the large button
  // how many opponents there are to be seen
  get many() { const f = id => this.fields.find(f => f.id === id); return f('mode')?.value === '1' ? 0 : Math.min(MOST, +(f('ai')?.value ?? 0)); }
  async enter() { const { s } = this, key = s.car, there = () => s.car === key && s.screen === 'race', garage = s.screens.car, c = await garage.fetch(garage.at); if (!there()) return; await s.covered(); if (!there()) return; this.leave(); this.group ??= { shade: this.parade.deepMap(1024), cars: [] }; const m = this.own = this.parade.load(c); this.parade.number(m, garage.info.CarNumber); Object.assign(m, { x: 0, z: 0, slot: 0, born: s.now - 9 }); this.cars = [m]; this.since = s.now; this._ownShaded = false; this._grpKey = ''; s.present(this); await this.rivals(there); }
  // cars of the same class first, each model once
  async rivals(there) { const { s } = this, all = s.tables.cars, own = all[s.car], seen = new Set([own.CloneCarModel]), l = order(all).map(i => all[i]).filter(c => c.BonusCar === own.BonusCar || own.BonusCar === 'true'), near = [...l.filter(c => c.LeMansClass === own.LeMansClass), ...l.filter(c => c.LeMansClass !== own.LeMansClass)].filter(c => c.BonusCar !== 'true' && !seen.has(c.CloneCarModel) && seen.add(c.CloneCarModel)), n = near.length, from = (s.car * 7 + s.track * 3) % Math.max(1, Math.min(n, 9)); const reqs = Array.from({ length: MOST }, (_, i) => s.ask({ job: 'car', info: near[(from + i + 1) % n], whole: true })); for (let k = 1; k <= MOST; k++) { const c = await reqs[k - 1]; if (!there() || !this.own) return; this.cars.push(Object.assign(this.parade.load(c, false), { slot: k, off: true, x: -99, z: k & 1 ? LANE : 0 })); } }
  leave() { this.cars.forEach(m => m.free()); this.cars = []; this.own = null; if (this.group) { const { gl } = this.s; gl.deleteTexture(this.group.shade.t); gl.deleteFramebuffer(this.group.shade.f); this.group = null; } }
  say(changed = []) { const f = this.field, rows = [f, ...this.fields.filter(r => changed.includes(r.id))]; this.s.tell({ cmd: 'speak', text: f ? rows.map(r => r.label + ': ' + r.text).join('. ') : 'Start the race' }); }
  refresh(id, changed = []) {
    const s = this.s; s.fields = fields(s.saved); this.at = s.fields.findIndex(f => f.id === id);
    if (changed.length) {
      this.accent = changed; clearTimeout(this.endAccent);
      this.endAccent = setTimeout(() => { this.accent = null; if (s.here === this) s.lay(); }, 950);
    }
    s.lay();
  }
  move(to) { const n = this.fields.length; this.at = to < 0 || to >= n ? -1 : to; this.s.lay(); this.say(); }
  turn(d) { const f = this.field; if (f?.id === 'settings') return this.s.sheet(); if (!f || (d < 0 ? f.first : f.last)) return;
    const s = this.s, changed = turn(s.saved, f.id, d);
    s.inks = s.saved.graphics === 'poster' ? s.saved.inks : 'track';
    this.refresh(f.id, changed); s.tell({ cmd: 'adjust', id: f.id, d }); this.say(changed); }
  key(k) { const n = this.fields.length; if (k === 'up') this.move(this.at < 0 ? n - 1 : this.at - 1); else if (k === 'down') this.move(this.at < 0 ? 0 : this.at + 1); else if (k === 'left') this.turn(-1); else if (k === 'right') this.turn(1); else if (k === 'next') this.move(-1); else if (k === 'a' && this.field?.id === 'settings') this.turn(1); else if (k === 'a') this.at < 0 ? this.s.tell({ cmd: 'start' }) : this.move(this.at + 1); else if (k === 'b') this.s.go('car', -1); }
  hit(x, y) { for (const [i, a, b, c, d] of this.spots ?? []) if (x >= a && x <= b && y >= c && y <= d) { if (i === 'up' || i === 'down') this.move(i === 'up' ? this.first - 1 : this.first + this.seen); else if (i < 0) this.s.tell({ cmd: 'start' }); else { const f = this.at === i; this.at = i; this.s.lay(); if (this.field.id === 'settings') this.turn(1); else if (x > a + WIDE * 0.40) this.turn(x < a + WIDE * 0.70 ? -1 : 1); else if (!f) this.say(); } return true; } return false; }
  cards() { const { s } = this, { H } = s, [paper, ink, a, b, , hot] = s.letters, garage = s.screens.car, n = name(garage.info), t = s.screens.track.name, out = s.title(t.place, t.kind, `${n.maker} ${n.model} #${n.number}`, 92), top = s.below + 22, foot = H - 74, big = 92, room = Math.floor((foot - 26 - big - 6 - top) / STEP), l = this.fields, seen = Math.min(l.length, Math.max(3, room)); this.first = Math.max(0, Math.min(l.length - seen, this.at < 0 ? this.first : Math.max(this.at - seen + 1, Math.min(this.first, this.at)))); this.spots = []; this.seen = seen; const { scroll } = this; scroll.go(this.first, s.now);
    const lean_ = y => (foot - y) * 0.21; for (let i = 0; i < l.length; i++) { const f = l[i], on = i === this.at, accent = !on && this.accent?.includes(f.id), Y = top + (i - this.first) * STEP, X = 24 + lean_(Y) * 0.72, y = top + i * STEP, x = 24 + lean_(y) * 0.72 + (on ? 16 : 0); if (i >= this.first && i < this.first + seen) this.spots.push([i, X, X + WIDE + 16, Y, Y + ROW]); out.push({ name: 'line-' + f.id, key: [f.label, f.text, f.first, f.last, on, accent, s.set].join('|'), by: t => { const d = scroll.at(t) * STEP; return [d * 0.21 * 0.72, -d]; }, clip: [-1e4, top - 4, 1e4, top + seen * STEP], x, y, w: WIDE, h: ROW, edge: 14, from: [-900, 0], wait: 0.03 * Math.min(seen, Math.max(0, i - this.first)), paint: g => line(g, f, on, accent, s.letters) }); }
    for (const [id, there, d, y] of [['up', this.first > 0, -1, top - 20], ['down', this.first + seen < l.length, 1, top + seen * STEP + 2]]) if (there) { const x = 24 + lean_(y) * 0.72 + WIDE / 2; this.spots.push([id, x - 70, x + 70, y - 5, y + 20]); out.push({ name: 'more-' + id, key: s.set, x: x - 16, y, w: 32, h: 14, edge: 6, from: [-900, 0], paint: g => { g.fillStyle = css(a); g.strokeStyle = css(ink); g.lineWidth = 8; g.lineJoin = 'round'; g.beginPath(); g.moveTo(0, d > 0 ? 0 : 14); g.lineTo(32, d > 0 ? 0 : 14); g.lineTo(16, d > 0 ? 14 : 0); g.closePath(); g.stroke(); g.fill(); } }); }
    const y = foot - 26 - big, on = this.at < 0, x = 26 + (on ? 16 : 0), w = WIDE - 40; this.spots.push([-1, x, x + w, y, y + big]); out.push({ name: 'start', key: [on, s.set].join(), x, y, w, h: big, edge: 26, from: [-900, 0], wait: 0.22, paint: g => { g.fillStyle = css(ink); slab(g, 10, 10, w, big); if (on) { g.fillStyle = css(paper); slab(g, -6, -6, w + 12, big + 12); } g.fillStyle = css(on ? hot : ink); slab(g, 0, 0, w, big); g.fillStyle = css(paper); lean(g, big / 2, () => { const t = 'START THE RACE', h = 48; words(g, t, (w - long(t, h, 4)) / 2, (big - h) / 2, h, { apart: 4 }); }); } }); return out; }
  draw(t) { const { s, cars, parade } = this, { width, height, aspect, W, H } = s, dt = Math.min(0.1, t - (this.last ?? t)), age = t - this.since, many = this.many; this.last = t; t = s.drift ?? t;
    // opponents roll up to their places one after the other, and drop back when there are to be fewer
    let grpMoving = false;
    for (const m of cars) { if (m.slot) { const want = m.slot <= many, home = -SLOT * m.slot; if (want && m.off) { m.off = false; m.x = -SLOT * MOST - 22; } if (!want) m.off = true; const to = want ? home : -SLOT * MOST - 30, was = m.x; m.x += (to - m.x) * Math.min(1, dt * 2.6); m.roll += m.x - was; m.there = m.x > -SLOT * MOST - 14; if (m.there && Math.abs(m.x - was) > 1e-4) grpMoving = true; } else m.there = true; m.bounce = 0.0016 * Math.sin(t * 47 + m.slot * 2) * Math.sin(t * 11 + m.slot); m.steer = m.slot ? 0 : -0.22; }
    const near = Math.exp(-age * 1.6), turn = 0.40 + 0.03 * Math.sin(t * 0.23) + 0.25 * near, v = look(aspect, { turn, high: 1.30 + 0.05 * Math.sin(t * 0.19) + 0.5 * near, room: Math.min(0.39, 760 / W) * (1 - 0.12 * near), foot: 1 - 2 * (H - 74 - 192) / H, side: W > 1500 ? 0.17 : 0.13, lens: 2.6 }), light = unit([0.42, 0.78, -0.55]), f = { inks: s.screens.car.inks, cam: v.cam, ray: v.ray, horizon: v.horizon, time: t % 1000, width, height, go: 57, pace: 0, stands: true, light, disc: [aspect * 0.60, v.horizon + 0.20, 0.32], line: 0.0021 }, shown = cars.filter(m => m.there); if (!this.own) return; s.screens.car.board();
    const value = id => this.fields.find(r => r.id === id)?.value, time = +(value('time') ?? usual(s.info)), kind = value('weather') ?? 'dry', wx = KINDS[kind];
    const { sun, moon, night } = sunOf(s.info, time), dark = Math.max(night, wx.cloud * 0.46), low = Math.max(0, 1 - Math.abs(sun[1]) * 4), lunar = night > 0.45;
    const rise = lunar ? moon[1] : sun[1], arc = Math.sin((time / 3600 - (lunar ? 1 : 13)) * Math.PI / 12);
    f.disc = [aspect * (0.67 + arc * 0.18), Math.min(lunar ? 0.79 : 0.70, v.horizon + 0.105 + rise * 0.19), lunar ? 0.155 : 0.29];
    f.lit = Math.max(night, low, wx.cloud); f.wet = kind !== 'dry'; f.rain = kind === 'showers' ? 0.24 : wx.rain;
    f.cover = kind === 'storm' ? 2 : kind === 'rain' ? 1 : 0;
    f.flash = !s.panel && !s.reduced && kind === 'storm' ? 0.14 * Math.max(0, 1 - Math.abs(t % 5.6 - 2) * 4) : 0;
    f.dim = dark; f.moon = lunar;
    const srcInk = f.inks, ink = this._ink?.length === srcInk.length ? this._ink : (this._ink = new Float32Array(srcInk.length));
    ink.set(srcInk);
    const dusk0 = 1, dusk1 = 0.43, dusk2 = 0.18, moon0 = 1, moon1 = 0.97, moon2 = 0.84;
    for (let i = 0; i < 26; i++) {
      const k = i * 3, si = i < 3 ? (26 + i) * 3 : -1;
      for (let j = 0; j < 3; j++) {
        const base = srcInk[k + j], day = i === 0 ? base + low * ((j === 0 ? dusk0 : j === 1 ? dusk1 : dusk2) - base) : base;
        const shade = si >= 0 ? srcInk[si + j] : 0.44 * day + 0.56 * srcInk[87 + j];
        ink[k + j] = i === 3 && lunar ? (j === 0 ? moon0 : j === 1 ? moon1 : moon2) : day + dark * (shade - day);
      }
    }
    f.inks = ink;
    const rest = shown.slice(1), grpKey = rest.map(m => m.slot).join(','), needOwn = !this._ownShaded, needGrp = (grpMoving || grpKey !== this._grpKey) && rest.length > 0;
    if (needOwn || needGrp) { s.target(() => { const dirty = []; if (needOwn) dirty.push({ shade: this.own.shade, cars: [this.own], box: box(this.own) }); if (needGrp) dirty.push({ shade: this.group.shade, cars: rest, box: [[-SLOT * MOST - 4, 0, LANE - 1.4], [-2.4, 1.6, 1.4]] }); parade.shades(dirty, f); }); this._ownShaded = true; if (grpMoving || grpKey !== this._grpKey) this._grpKey = grpKey; }
    parade.draw(shown, f); }
}

// The grid and the settings use the same strips of paper.
export function line(g, f, on, accent, [paper, ink, a, b], w = WIDE, h = ROW) {
  if (on) { g.fillStyle = css(ink); slab(g, 6, 6, w, h); } g.fillStyle = css(on ? a : accent ? paper : ink); slab(g, 0, 0, w, h);
  lean(g, h / 2, () => { g.fillStyle = css(on ? reads(ink, paper, a) : accent ? ink : paper); const label = clean(f.label), sizeL = Math.min(Math.max(20, h * 0.49), 22 * (w * 0.43 - 36) / long(label, 22, 2)); words(g, label, 22, (h - sizeL) / 2, sizeL, { apart: 2 }); const t = clean(f.text), mid = w * 0.70, size = Math.min(Math.max(25, h * 0.53), 25 * (w * 0.50 - 70) / long(t, 25, 2)); g.fillStyle = css(on ? reads(ink, paper, a) : accent ? ink : b); words(g, t, mid - long(t, size, 2) / 2, (h - size) / 2, size, { apart: 2 }); });
  g.fillStyle = css(on ? reads(ink, paper, a) : ink.map((v, k) => v * 0.6 + paper[k] * 0.4)); for (const [px, d, none] of [[w * 0.70 - w * 0.25, -1, f.first], [w * 0.70 + w * 0.25, 1, f.last]]) if (!none) { g.beginPath(); g.moveTo(px + d * 9, h / 2); g.lineTo(px - d * 7, h / 2 - 11); g.lineTo(px - d * 7, h / 2 + 11); g.fill(); }
}
