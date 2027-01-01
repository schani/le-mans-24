// Settings and the pages behind them. Keep the circuit or grid running underneath.
// All navigation happens here in the worker, including keys during a transition.
import { fields, turn } from './settings.js';
import { ASSIGNABLE } from './controller.js';
import { line } from './race.js';
import { words, long, slab, lean, clean, css, reads, button } from './sign.js';

const titles = { settings: 'SETTINGS', controls: 'KEYS AND BUTTONS', assign: 'ASSIGN BUTTONS', change: 'CHOOSE A DISC', remove: 'REMOVE DISC?' };
const keyboard = [
  [['↑','↓'], 'Accelerate, brake and reverse'], [['←','→'], 'Steer'], [['X'], 'Handbrake'],
  [['S','X'], 'Manual gears: up, down'], [['C'], 'Look back'], [['V'], 'Change camera'],
  [['R'], 'Rescue car (new simulation)'], [['ENTER'], 'Game menu, leave replay'],
  [['I','J','K','L','Z'], 'Move and confirm'], [['ESC'], 'Pause, restart, quit'],
  [['M'], 'Motor sound / menu music'], [['F2'], 'Speed display']
];
const action = (id, label, text = 'Open') => ({ id, label, text, first: true, last: true, action: true });
const back = action('back', 'Back', 'Return');
export class Sheet {
  constructor(s) { this.s = s; this.stack = []; this.page = 'settings'; this.at = 0; }
  get keys() {
    if (this.waiting) return [[['b'], 'CANCEL']];
    return [[['up','down'], 'CHOOSE'], ...this.page === 'settings' ? [[['left','right'], 'CHANGE']] : [], [['a'], 'SELECT'], [['b'], 'BACK']];
  }
  rows() {
    const { s } = this, pad = s.device.pad;
    switch (this.page) {
      case 'settings': return [...fields(s.saved, true), action('controls', 'Keys and buttons'), action('change','Choose another disc','Browse'), ...s.device.kept ? [action('remove','Remove from browser')] : [], back];
      case 'controls': return [...pad ? [action('assign','Assign buttons')] : [], back];
      case 'assign': return [...ASSIGNABLE.map(([id, label]) => action(id, label, this.waiting === id ? 'Press then release' : pad?.bindings[id] ?? 'Disconnected')), action('reset','Standard layout','Restore'), action('back','Done','Return')];
      case 'change': return [action('browse','Choose a disc image','Browse'), back];
      case 'remove': return [action('back','Keep disc','Cancel'), action('erase','Remove from browser','Remove')];
    }
  }
  say(note = '') {
    const f = this.list[this.at];
    this.s.tell({ cmd: 'speak', text: [titles[this.page], this.subtitle, f.label, f.text, note, this.page === 'controls' ? this.guide : ''].filter(Boolean).join('. ') });
  }
  open(page) { this.stack.push([this.page, this.at]); this.page = page; this.at = 0; this.s.lay(); this.say(); }
  back() {
    if (this.waiting) { this.waiting = null; this.s.tell({ cmd: 'action', id: 'cancel' }); }
    else if (this.stack.length) [this.page, this.at] = this.stack.pop();
    else { this.s.panel = null; this.s.tell({ cmd: 'panel', panel: null }); this.s.lay(); this.s.here.say(); return; }
    this.s.lay(); this.say();
  }
  key(k) {
    if (k === 'b') return this.back();
    if (this.waiting) return;
    const n = this.list.length;
    if (k === 'up' || k === 'down') { this.at = (this.at + (k === 'up' ? -1 : 1) + n) % n; this.s.lay(); this.say(); }
    else if (k === 'a' || k === 'start') this.choose();
    else if (k === 'left' || k === 'right') this.choose(k === 'left' ? -1 : 1);
  }
  choose(d) {
    const { s } = this, f = this.list[this.at], { id } = f;
    if (f.action) {
      if (d) return;
      if (id === 'back') return this.back();
      if (titles[id]) return this.open(id);
      if (this.page === 'assign' && id !== 'reset') {
        if (!s.device.pad) return;
        this.waiting = id; s.lay(); this.say();
      }
      s.tell({ cmd: 'action', id }); return;
    }
    d ??= f.last ? -1 : 1;
    if (d < 0 ? f.first : f.last) return;
    const changed = turn(s.saved, id, d), before = s.inks;
    s.tell({ cmd: 'adjust', id, d });
    s.inks = s.saved.graphics === 'poster' ? s.saved.inks : 'track';
    if (changed.includes('weather')) {
      this.note = 'Weather changed to Dry'; clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.note = ''; if (s.panel === this) s.lay(); }, 1800);
    }
    this.at = fields(s.saved, true).findIndex(r => r.id === id);
    if (s.screen === 'race') s.here.refresh(s.here.field?.id, changed);
    else { s.fields = fields(s.saved); s.lay(); if (before !== s.inks) s.here.enter(); }
    this.say();
  }
  hit(x, y) {
    if (this.waiting) return;
    const i = this.spots.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (i < 0) return;
    this.at = i; const r = this.spots[i]; this.s.lay();
    if (this.list[i].action) this.choose();
    else if (x > r.x + r.w * 0.4) this.choose(x < r.x + r.w * 0.70 ? -1 : 1);
    else this.say();
  }
  cards(view) {
    const { s, page } = this, { pad, missing } = s.device, { W, H } = view, [paper, ink, a, b] = s.letters;
    this.list = this.rows(); this.at = Math.min(this.at, this.list.length - 1);
    this.subtitle = {
      settings: this.note || (missing ? 'For menu music choose your disc image once more' : 'Picture - Sound - Controls'),
      controls: pad?.name || 'No controller found - connect one and press a button',
      assign: this.waiting ? 'Press a button or move a stick or pedal - then let go' : 'Choose a line to change a button or axis',
      change: 'Click or press Enter - archive or CUE with BIN files',
      remove: 'Deletes the browser copy - choose the disc again to play'
    }[page];
    const out = view.title(titles[page], '', clean(this.subtitle).slice(0, 64), page === 'assign' ? 85 : 127);
    const add = (name, x, y, w, h, key, paint, wait = 0) => out.push({ name: page + '-' + name, key: key + '|' + s.set, x, y, w, h, edge: name.startsWith('guide') ? 60 : 15, from: [-W, 0], wait, paint });
    let top = view.below + 44;
    if (page === 'controls') {
      const columns = [keyboard, pad?.rows ?? [
        [['RT','LT'],'Accelerate, brake and reverse'], [['Left stick'],'Steer'], [['B'],'Handbrake'],
        [['RB','LB'],'Manual gears: up, down'], [['X'],'Look back'], [['Y'],'Change camera'],
        [['START'],'Game menu, leave replay'], [['VIEW'],'Pause, restart, quit'],
        [['A','B'],'Next, back'], [['LB','RB'],'Change class'], [['START'],'Start race']
      ]];
      this.guide = columns.flat().map(([keys, label]) => keys.join(' ') + ' ' + label).join('. ');
      const stacked = W < 1220, width = stacked ? W - 145 : Math.min(600,(W - 150) / 2);
      const spacing = stacked ? Math.min(56, Math.floor((H - top - 425) / 24)) : 41;
      const column = spacing * 12 + 74;
      columns.forEach((rows, i) => {
        const x = 102 + (stacked ? 0 : i * (width + 20)), y = top + (stacked ? i * column : 0);
        add('guide' + i, x, y, width, 50 + spacing * rows.length, JSON.stringify(rows), g => {
          g.fillStyle = css(a); slab(g, 0, 0, width, 45); g.fillStyle = css(reads(ink, paper, a));
          lean(g, 22, () => words(g, i ? 'CONTROLLER' : 'KEYBOARD', 18, 10, 25, { apart: 3 }));
          rows.forEach(([keys, label], j) => {
            const by = 50 + spacing * j, bx = -j * 4;
            g.fillStyle = css(ink); slab(g, bx, by, width, spacing - 2);
            let u = bx + 15;
            for (const key of keys) u += button(g, key, u, by + spacing / 2, paper, ink, spacing - 9) + 5;
            const text = clean(label), size = Math.min(spacing * 0.52, (width - u + bx - 35) * 21 / long(text, 21, 2));
            g.fillStyle = css(paper); lean(g, by + spacing / 2, () => words(g, text, u + 12, by + (spacing - size) / 2, size, { apart: 2 }));
          });
        }, 0.08 * i);
      });
      top += stacked ? column * 2 : 560;
    }
    const step = W < 1220 ? Math.min(85, Math.floor((H - top - 155) / (page === 'assign' ? 16 : page === 'settings' ? 13 : 2))) : page === 'assign' ? 43 : page === 'settings' ? 50 : 56;
    const w = Math.min(810, W - 165);
    this.spots = this.list.map((f, i) => {
      const on = i === this.at, y = top + step * i, x = 40 + Math.max(0, 965 - y) * 0.15 + (on ? 16 : 0), h = step - 5;
      add(f.id, x, y, w, h, JSON.stringify([f,on]), g => {
        const cap = page === 'assign' && this.waiting !== f.id && !['reset','back'].includes(f.id);
        line(g, cap ? { ...f, text: '' } : f, on, false, s.letters, w, h);
        if (cap) {
          const value = f.text.replace(/←/g,'Left').replace(/→/g,'Right').replace(/↑/g,'Up').replace(/↓/g,'Down');
          const size = Math.min(45, h - 5), wide = Math.max(size, long(clean(value), size * 0.46) + size * 0.62);
          button(g, value, w * 0.70 - wide / 2, h / 2, on ? ink : paper, on ? paper : ink, size);
        }
      }, 0.024 * i);
      return { id: f.id, x, y, w, h };
    });
    if (pad && (page === 'assign' || page === 'controls')) {
      const y = W >= 1220 ? page === 'assign' ? top + 96 : top + 2 : H - 134;
      const meter = W < 1460 && W >= 1220 ? 0.74 : 1;
      add('sticks', W >= 1220 ? W - 448 * meter - 20 : 45, y, 448 * meter, 46, String(s.axes), g => {
        g.scale(meter,1);
        g.fillStyle = css(ink); slab(g, 0, 0, 448, 46);
        const [steer, gas, brake] = s.axes ?? [0,0,0];
        for (const [x, label, v] of [[12,'BRAKE',brake],[158,'STEER',steer],[304,'GAS',gas]]) {
          g.fillStyle = css(paper); words(g, label, x, 7, 14); g.fillRect(x, 28, 128, 3);
          g.fillStyle = css(b); g.fillRect(x + (x === 158 ? 60 * (1 + v) : 0), 24, x === 158 ? 8 : v * 128, 11);
        }
      });
    }
    const unit = view.unit;
    if (!s.meterOnly) s.tell({ cmd: 'panel', panel: { page, focus: this.list[this.at].id, text: this.guide, subtitle: this.subtitle, rows: this.list, spots: this.spots.map(({ id,x,y,w,h }) => ({ id, x:x*unit/s.width, y:y*unit/s.height, w:w*unit/s.width, h:h*unit/s.height })) } });
    return out;
  }
}
