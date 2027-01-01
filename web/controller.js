// Game controllers (Gamepad API): which button or axis stands for which part of a Dreamcast controller, presses for moving around in the page's own menus,
// assigning buttons, and vibration.

// The parts of a Dreamcast controller, and two buttons for the page. [name, label, bit in the controller's button word]
export const PARTS = [
  ['rt', 'Accelerate'], ['lt', 'Brake, reverse'], ['left', 'Steer left'], ['right', 'Steer right'],
  ['b', 'Handbrake', 1], ['next', 'Shift up (manual gears)'], ['prev', 'Shift down (manual gears)'], ['x', 'Look back', 10], ['y', 'Change camera', 9],
  ['start', 'Pause menu of the game', 3], ['a', 'Confirm', 2], ['up', 'Menu up', 4], ['down', 'Menu down', 5],
  ['menu', 'Pause menu of this page'], ['dl', '', 6], ['dr', '', 7], ['su', ''], ['sd', ''],
];
export const ASSIGNABLE = PARTS.filter(p => p[1]);

// A source is { b: button } or { a: axis, s: direction, r: value at rest (0 for a stick, -1 or 1 for a pedal) }.
const STICK = { left: { a: 0, s: -1, r: 0 }, right: { a: 0, s: 1, r: 0 }, su: { a: 1, s: -1, r: 0 }, sd: { a: 1, s: 1, r: 0 } };
const buttons = o => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, { b }]));
const STANDARD = { ...STICK, ...buttons({ a: 0, b: 1, x: 2, y: 3, prev: 4, next: 5, lt: 6, rt: 7, menu: 8, start: 9, up: 12, down: 13, dl: 14, dr: 15 }) };
// Controllers the browser has no layout for: the order in which Linux lists the parts of an Xbox-like or PlayStation-like controller. A guess; the buttons can be assigned.
const HAT = { dl: { a: 6, s: -1, r: 0 }, dr: { a: 6, s: 1, r: 0 }, up: { a: 7, s: -1, r: 0 }, down: { a: 7, s: 1, r: 0 } }, AXIS_TRIGGERS = { lt: { a: 2, s: 1, r: -1 }, rt: { a: 5, s: 1, r: -1 } };
function guess(g) {
  if (g.axes.length < 6) return STANDARD;
  return { ...STICK, ...HAT, ...AXIS_TRIGGERS, ...buttons(g.buttons.length >= 13 ? { a: 0, b: 1, y: 2, x: 3, prev: 4, next: 5, menu: 8, start: 9 } : { a: 0, b: 1, x: 2, y: 3, prev: 4, next: 5, menu: 6, start: 7 }) };
}

const maker = g => /054c|sony|dualshock|dualsense|playstation/i.test(g.id) ? 'sony' : /057e|nintendo|joy-con/i.test(g.id) ? 'nintendo' : 'xbox';
const NAMES = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS'], sony: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3'],
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'LS', 'RS'],
};
export function sourceName(g, q) {
  if (!q) return '–';
  if (g.mapping !== 'standard') return q.b != null ? `Button ${q.b + 1}` : `Axis ${q.a + 1} ${q.s > 0 ? '+' : '−'}`;
  if (q.b != null) return NAMES[maker(g)][q.b] ?? { 12: 'D-pad ↑', 13: 'D-pad ↓', 14: 'D-pad ←', 15: 'D-pad →', 16: 'Home' }[q.b] ?? `Button ${q.b + 1}`;
  return `${q.a < 2 ? 'Left' : 'Right'} stick ${q.a % 2 ? q.s > 0 ? '↓' : '↑' : q.s > 0 ? '→' : '←'}`;
}
const same = (p, q) => p && q && (p.b != null ? p.b === q.b : p.a === q.a && p.s === q.s);
const sign = v => v > 0.5 ? 1 : v < -0.5 ? -1 : 0;

const DEAD = 0.08, REPEAT_AFTER = 400, REPEAT = 85;
export class Controllers {
  constructor(assigned = {}) { this.assigned = assigned; this.used = new Set(); this.rested = new Set(); this.down = new Map(); this.blocked = new Set(); this.last = null; this.values = {}; this.assigning = null; }

  // connected controllers. One without a known layout counts only after one of its buttons was pressed or it was assigned: some mice and keyboards pretend to be controllers
  pads() { return [...navigator.getGamepads?.() ?? []].filter(g => g?.connected); }
  active(g) { return g.mapping === 'standard' || this.assigned[g.id] || this.used.has(g.index); }
  isWheel(g = this.current()) { return !!g && (/wheel|g25|g27|g29|g920|g923|t150|t300|t500|tx |ts-pc|ts-xw|fanatec|csl |dd |moza|simagic|simucube|thrustmaster|driving force/i.test(g.id) || (g.mapping !== 'standard' && (this.assigned[g.id]?.left?.a != null || this.assigned[g.id]?.right?.a != null))); }
  layout(g) { return { ...g.mapping === 'standard' ? STANDARD : guess(g), ...this.assigned[g.id] }; }
  current() { const l = this.pads(); return l.find(g => g.index === this.last) ?? l.find(g => this.active(g)); }

  // position of one source, 0 to 1
  value(g, q) {
    if (!q) return 0; if (q.b != null) { const b = g.buttons[q.b]; return b ? Math.min(1, b.value || (b.pressed ? 1 : 0)) : 0; }
    const v = g.axes[q.a] ?? 0; if (Math.abs(v) > 1.01) return 0;
    const dead = this.isWheel(g) ? 0.005 : DEAD;
    if (!q.r) return Math.max(0, Math.min(1, (q.s * v - dead) / (1 - dead - 0.02))); // stick: nothing at the centre, full a little before the stop
    const k = g.index + ' ' + q.a; if (Math.abs(v - q.r) < 0.4) this.rested.add(k); if (!this.rested.has(k)) return 0; // a pedal reads 0, half pressed, until it has moved for the first time
    return Math.max(0, Math.min(1, ((v - q.r) / (-2 * q.r) - 0.03) / 0.95));
  }

  // reads everything; to be called once per screen refresh. Returns the parts newly pressed (with repetition for the four directions), for the page's menus
  poll(now) {
    const v = {}; for (const g of this.pads()) { if (g.buttons.some(b => b.pressed)) { this.used.add(g.index); this.last = g.index; } if (!this.active(g)) continue; const l = this.layout(g); for (const [p] of PARTS) v[p] = Math.max(v[p] ?? 0, this.value(g, l[p])); }
    this.values = v; const hit = new Set(); if (this.assigning) {
      // Back cancels just the capture. Consume the press until it is released.
      if (this.assigning.phase !== 'release' && v.b > 0.5) { this.down.set('b', now); this.cancel(); }
      else this.assignStep(now);
      return hit;
    }
    const on = p => (v[p] ?? 0) > 0.5; const state = { up: on('up') || on('su'), down: on('down') || on('sd'), left: on('left') || on('dl'), right: on('right') || on('dr') }; for (const p of ['a', 'b', 'x', 'y', 'start', 'menu', 'prev', 'next']) state[p] = on(p);
    for (const p in state) { const t = this.down.get(p); if (!state[p]) this.down.delete(p); else if (t === undefined) { hit.add(p); this.down.set(p, now + REPEAT_AFTER); } else if (now >= t && 'up down left right'.includes(p)) { hit.add(p); this.down.set(p, now + REPEAT); } }
    for (const p of this.blocked) if (!on(p)) this.blocked.delete(p); return hit;
  }

  // buttons that are down now do not count in the game until they are released (the press that started the race)
  hold() { for (const [p, , bit] of PARTS) if (bit && (this.values[p] ?? 0) > 0.5) this.blocked.add(p); }
  // the state as a Dreamcast controller: { buttons, rt, lt, x, y }, triggers 0 to 1, stick -1 to 1. manual: the original shifts with A and B; the shoulder buttons do so as well
  dreamcast(manual) { const v = this.values, on = p => (v[p] ?? 0) > 0.5 && !this.blocked.has(p); let b = 0; for (const [p, , bit] of PARTS) if (bit && on(p)) b |= 1 << bit; if (manual) b |= on('next') << 2 | on('prev') << 1; return { buttons: b, rt: v.rt ?? 0, lt: v.lt ?? 0, x: (v.right ?? 0) - (v.left ?? 0), y: (v.sd ?? 0) - (v.su ?? 0) }; }

  // ---- assigning: waits until everything is released, then for a button or an axis, and for an axis until it is back at rest: that shows where rest is. `done` gets the source, or null when given up
  assign(part, done, now) { this.assigning = { part, done, since: now, phase: 'release' }; }
  cancel() { const a = this.assigning; this.assigning = null; a?.done(null); }
  assignStep(now) {
    const s = this.assigning, l = this.pads(), pressed = g => g.buttons.findIndex(b => b.value > 0.5 || b.pressed && !b.value); if (now - s.since > 8000) return this.cancel();
    if (s.phase === 'release') { if (l.every(g => pressed(g) < 0)) { s.phase = 'wait'; s.base = new Map(l.map(g => [g.index, [...g.axes]])); } return; }
    if (s.phase === 'wait') { for (const g of l) { const base = s.base.get(g.index); if (!base) { s.base.set(g.index, [...g.axes]); continue; }
      const a = g.axes.findIndex((v, i) => Math.abs(v) <= 1.01 && Math.abs(v - base[i]) > 0.6), b = pressed(g); // an analog trigger may report both: the axis tells more
      if (a >= 0) { const v = g.axes[a]; Object.assign(s, { phase: 'back', pad: g.index, a, rest: base[a], first: v, lo: v, hi: v, v, t: now }); return; } if (b >= 0) return this.take(g, { b }); } return; }
    const g = l.find(g => g.index === s.pad); if (!g) return this.cancel(); const v = g.axes[s.a]; s.lo = Math.min(s.lo, v); s.hi = Math.max(s.hi, v); if (Math.abs(v - s.v) > 0.05) { s.v = v; s.t = now; } const still = now - s.t; if (still < 200) return;
    // At rest again? A pedal that is held down stands still, too. So it has to be back where it was before, or, as browsers report 0 for an axis until it moves for the first time, back where it was first seen; or it stays for long somewhere else after a movement to and fro
    const way = Math.max(s.hi - v, v - s.lo), home = Math.abs(v - s.rest) < 0.25;
    if (home || way > 0.5 && (Math.abs(v - s.first) < 0.25 || still > 1500)) { const up = Math.max(s.hi, s.rest) - v, down = v - Math.min(s.lo, s.rest); if (Math.max(up, down) > 0.5) this.take(g, { a: s.a, s: up > down ? 1 : -1, r: sign(v) }); else if (home) { s.phase = 'wait'; s.base.set(g.index, [...g.axes]); } }
    else if (way < 0.1 && still > 600) { s.phase = 'wait'; s.base.set(g.index, [...g.axes]); } // it only jumped to its true place
  }
  // if the source belonged to something else, the two change places
  take(g, q) { const { part, done } = this.assigning, l = this.layout(g), own = this.assigned[g.id] ??= {}; for (const [p] of PARTS) if (p !== part && same(l[p], q)) own[p] = l[part] ?? null; own[part] = q; this.assigning = null; this.used.add(g.index); this.last = g.index; for (const p of ['a', 'b', 'start', 'menu', 'up', 'down', 'left', 'right', 'prev', 'next', 'x', 'y']) this.down.set(p, performance.now() + 700); done(q); }
  reset(g) { delete this.assigned[g.id]; }

  // ---- vibration, as the game asks its vibration pack for it. Word: unit and 'continuous', power (0 to 7, two directions), frequency (n + 1) / 2 Hz, change. `stop`: the pack's own time limit, in quarter seconds
  rumble(word, stop) {
    const power = Math.max(word >> 12 & 7, word >> 8 & 7) / 7, f = Math.max(0, Math.min(1, ((word >> 16 & 255) - 15) / 44)), g = this.current(), m = g?.vibrationActuator; if (!power) return this.still();
    const ms = Math.min(5000, (stop + 1) * 250), o = { startDelay: 0, duration: ms, strongMagnitude: power * (1 - f / 2), weakMagnitude: power * (0.35 + 0.65 * f) }; this.shaking = true; // the heavy motor is the slow one
    if (m?.playEffect) m.playEffect('dual-rumble', o).catch(() => {}); else g?.hapticActuators?.[0]?.pulse?.(power, ms);
  }
  // both motors by themselves, 0 to 1, for the next moment (touch.js sends the next order before this one ends)
  feel(strong, weak) { const g = this.current(), m = g?.vibrationActuator; if (!strong && !weak) return this.still(); this.shaking = true; if (m?.playEffect) m.playEffect('dual-rumble', { startDelay: 0, duration: 160, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {}); else g?.hapticActuators?.[0]?.pulse?.(Math.max(strong, weak), 160); }
  still() { if (!this.shaking) return; this.shaking = false; for (const g of this.pads()) { const m = g.vibrationActuator; if (m?.reset) m.reset().catch?.(() => {}); else m?.playEffect?.('dual-rumble', { duration: 1, strongMagnitude: 0, weakMagnitude: 0 }).catch(() => {}); } }
}
