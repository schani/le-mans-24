// Cards of paper with letters, slabs and signs on them, for the choice of circuit and car (stage.js): each is painted once, then only moved. Lengths are in units: a window is about 1080 of them high.
import { set, measure, trace, has } from './type.js';
export const SLANT = 0.21; // how far all letters and slabs lean over
const css = c => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
// how well one colour can be told from another (1: not at all, 21: black and white), and which of two inks can be read on a third: the first one, unless the other is clearly better
const light = c => { const r = c[0] <= 0.04045 ? c[0] / 12.92 : ((c[0] + 0.055) / 1.055) ** 2.4, g = c[1] <= 0.04045 ? c[1] / 12.92 : ((c[1] + 0.055) / 1.055) ** 2.4, b = c[2] <= 0.04045 ? c[2] / 12.92 : ((c[2] + 0.055) / 1.055) ** 2.4; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const apart = (c, d) => { const x = light(c), y = light(d); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }, reads = (first, other, on) => { const k = apart(first, on); return k >= 3 || k >= apart(other, on) ? first : other; };
// as our letters can write it: capitals, and without signs above letters that there are none for
export const clean = t => [...t.toUpperCase().replace(/№/g, '#').replace(/×/g, 'X').replace(/[−–]/g, '-')].map(c => has(c) || c === ' ' ? c : [...c.normalize('NFD')].find(has) ?? ' ').join('').replace(/ +/g, ' ').trim();
export const long = (text, high, apart = 0) => measure(text, false, apart) * high / 100;
// a line of letters; x, y: where its first capital begins above; high: height of a capital. Returns its width
export function words(g, text, x, y, high, { apart = 0, even = false, stroke = 0 } = {}) { const l = set(text, even, apart), k = high / 100; g.beginPath(); for (let i = 0, a = l.letters; i < a.length; i++) trace(g, a[i][0], k, x + a[i][1] * k, y); if (stroke) { g.lineJoin = 'round'; g.lineWidth = stroke; g.stroke(); } else g.fill(); return l.width * k; }
// everything painted by f leans over, around the height y
export function lean(g, y, f, by = SLANT) { g.save(); g.transform(1, 0, -by, 1, by * y, 0); f(); g.restore(); }
export function slab(g, x, y, w, h, by = SLANT) { const d = h * by / 2; g.beginPath(); g.moveTo(x + d, y); g.lineTo(x + w + d, y); g.lineTo(x + w - d, y + h); g.lineTo(x - d, y + h); g.closePath(); g.fill(); }
// the sign of a key or button in a circle or a rounded box; x: its left edge, y: its middle. Returns its width
const SIGNS = { '✕': g => { g.moveTo(-9, -9); g.lineTo(9, 9); g.moveTo(9, -9); g.lineTo(-9, 9); }, '○': g => g.arc(0, 0, 10, 0, 7), '□': g => g.rect(-9, -9, 18, 18), '△': g => { g.moveTo(0, -11); g.lineTo(11, 8); g.lineTo(-11, 8); g.closePath(); }, '←': g => { g.moveTo(10, 0); g.lineTo(-10, 0); g.moveTo(-3, -8); g.lineTo(-11, 0); g.lineTo(-3, 8); }, '→': g => { g.moveTo(-10, 0); g.lineTo(10, 0); g.moveTo(3, -8); g.lineTo(11, 0); g.lineTo(3, 8); }, '↑': g => { g.moveTo(0, 10); g.lineTo(0, -10); g.moveTo(-8, -3); g.lineTo(0, -11); g.lineTo(8, -3); }, '↓': g => { g.moveTo(0, -10); g.lineTo(0, 10); g.moveTo(-8, 3); g.lineTo(0, 11); g.lineTo(8, 3); } };
export function button(g, name, x, y, paper, ink, size = 46) { const sign = SIGNS[name], text = sign ? '' : clean(name), h = size * 0.46, w = Math.max(size, long(text, h) + size * 0.62); g.fillStyle = css(paper); g.beginPath(); g.roundRect(x, y - size / 2, w, size, w > size * 1.1 ? size * 0.3 : size / 2); g.fill(); g.fillStyle = g.strokeStyle = css(ink); if (sign) { g.save(); g.translate(x + w / 2, y); g.scale(size / 46, size / 46); g.lineWidth = 5; g.lineCap = g.lineJoin = 'round'; g.beginPath(); sign(g); g.stroke(); g.restore(); } else words(g, text, x + (w - long(text, h)) / 2, y - h / 2, h); return w; }
export { css };
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : 1 - (1 - x) ** 4, MOVE = 0.28; // seconds for a card, or a whole row of them, to get to another place
// How far a row is moved along, in cards: go(there, now), at(time)
export class Scroll { constructor() { this.to = null; this.was = 0; this.since = -9; } at(t) { const d = t - this.since; return d >= MOVE ? this.to : d <= 0 ? this.was : this.was + (this.to - this.was) * (1 - (1 - d / MOVE) ** 4); } go(to, t) { if (this.to === null) this.was = this.to = to; else if (to !== this.to) { this.was = this.at(t); this.to = to; this.since = t; } } }
// The cards on the table. put(list) says what should lie there now: { name, x, y, w, h, key (what is written on it: painted anew when that changes), paint(g, w, h), edge (space around it), from: [dx, dy] where it slides in from, wait: seconds until then, again: slides in again when it has been painted anew, picture, part: shows this part of a texture instead of being painted;
// for the cards of a row: by(t) -> [dx, dy]: how far the row is moved, clip: [left, top, right, bottom] of the space it is seen in, with: name of the card that they come and go with (one that is added later fades in at its place) }
export class Cards {
  constructor(stage) { this.stage = stage; this.cards = new Map(); this._order = []; this._dirty = false; this.scale = 1; this.canvas = new OffscreenCanvas(8, 8); this.g = this.canvas.getContext('2d', { willReadFrequently: true }); const { gl } = stage; this.none = gl.createVertexArray();
    this.show = stage.program(`#version 300 es
uniform vec4 uBox, uPart; out vec2 vAt; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1); vAt = mix(uPart.xy, uPart.zw, p); gl_Position = vec4(mix(uBox.xy, uBox.zw, p), 0.0, 1.0); }`, `#version 300 es
precision highp float; in vec2 vAt; layout(location = 0) out vec4 o; uniform sampler2D uCard; uniform float uThere; uniform vec4 uClip; void main() { vec2 p = gl_FragCoord.xy; p.x -= ${SLANT} * (p.y - 0.5 * (uClip.y + uClip.w)); vec4 e = clamp(vec4(p - uClip.xy, uClip.zw - p) + 0.5, 0.0, 1.0); o = texture(uCard, vAt) * (uThere * e.x * e.y * e.z * e.w); }`); }
  // (done when a card is seen for the first time after a change)
  paint(c) { c.old = false; if (c.picture) { c.px = [Math.round(c.w * this.scale), Math.round(c.h * this.scale)]; return; } const { gl } = this.stage, k = this.scale, e = c.edge ?? 0, w = Math.max(1, Math.ceil((c.w + 2 * e) * k)), h = Math.max(1, Math.ceil((c.h + 2 * e) * k)), { canvas, g } = this; if (canvas.width < w || canvas.height < h || canvas.width > 4 * w) { canvas.width = w; canvas.height = h; } g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.setTransform(k, 0, 0, k, e * k, e * k); c.paint(g, c.w, c.h);
    c.texture ??= gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, c.texture); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, g.getImageData(0, 0, w, h)); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); c.px = [w, h]; }
  // t: seconds. scale: pixels for one unit
  put(list, t, scale, width, height) { this.width = width; this.height = height; const all = scale !== this.scale; this.scale = scale; const names = new Set(); for (let i = 0; i < list.length; i++) names.add(list[i].name); for (const [name, c] of this.cards) if (!names.has(name) && !c.gone) c.gone = t; list.forEach((n, z) => { const c = this.cards.get(n.name); if (!c) { this.cards.set(n.name, { ...n, z, born: t + (n.wait ?? 0), at: [n.x, n.y], was: [n.x, n.y], moved: -9, old: true }); return; }
      if (c.gone) { c.gone = 0; c.born = t + (n.wait ?? 0); c.was = c.at = [n.x, n.y]; } const fresh = c.key !== n.key || c.w !== n.w || c.h !== n.h; if (n.x !== c.at[0] || n.y !== c.at[1]) { c.was = this.where(c, t); c.at = [n.x, n.y]; c.moved = t; } Object.assign(c, n, { z }); if (fresh || all) c.old = true; if (fresh && n.again) c.born = t + (n.wait ?? 0); }); this._dirty = true; }
  where(c, t) { const f = ease((t - c.moved) / MOVE); return [c.was[0] + (c.at[0] - c.was[0]) * f, c.was[1] + (c.at[1] - c.was[1]) * f]; }
  // computes visibility & placement into scalar scratch fields (zero allocation in draw())
  _spot(c, t) {
    const lead = c.with ? (this.cards.get(c.with) ?? c) : c, f = ease((t - lead.born) / 0.5);
    if (f <= 0) return false;
    const out = c.gone ? (t - c.gone) / 0.16 : 0, far = 1 - f + (lead.gone ? out * out : 0);
    const fr = lead.from, dx = fr ? fr[0] * far : 0, dy = fr ? fr[1] * far : 0;
    const mf = ease((t - c.moved) / MOVE), ax = c.was[0] + (c.at[0] - c.was[0]) * mf, ay = c.was[1] + (c.at[1] - c.was[1]) * mf;
    let bx = 0, by = 0;
    if (c.by) { const b = c.by(t); bx = b[0]; by = b[1]; }
    const e = c.edge ?? 0, x = ax + bx + dx - e, y = ay + by + dy - e;
    const cl = c.clip, c0 = (cl ? cl[0] : -1e4) + dx, c1 = (cl ? cl[1] : -1e4) + dy, c2 = (cl ? cl[2] : 1e4) + dx, c3 = (cl ? cl[3] : 1e4) + dy;
    const slant = (c3 - c1) * SLANT / 2, { scale, stage } = this, sw = stage.width / scale, sh = stage.height / scale;
    if (x > (sw < c2 + slant ? sw : c2 + slant) || y > (sh < c3 ? sh : c3) || x + c.w + 2 * e < (0 > c0 - slant ? 0 : c0 - slant) || y + c.h + 2 * e < (0 > c1 ? 0 : c1)) return false;
    this._sx = x; this._sy = y; this._c0 = c0; this._c1 = c1; this._c2 = c2; this._c3 = c3;
    this._there = lead !== c ? Math.min(1, Math.max(0, (t - c.born) / 0.2)) * (lead.gone ? 1 : 1 - out) : c.from ? 1 : f * (1 - out);
    return true;
  }
  // where a card is seen just now, with the space around it, and how much of it is there (0 to 1); nothing: it is not to be seen
  spot(c, t) { return this._spot(c, t) ? { x: this._sx, y: this._sy, clip: [this._c0, this._c1, this._c2, this._c3], there: this._there } : null; }
  draw(t) { const { gl } = this.stage, { p, u } = this.show; gl.useProgram(p); gl.uniform1i(u.uCard, 0); gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(this.none); const px = this.stage;
    if (this._dirty) { this._order = [...this.cards.values()].sort((a, b) => a.z - b.z); this._dirty = false; }
    const k = this.scale, invW = 2 / px.width, invH = 2 / px.height, ord = this._order; let removed = false;
    for (let i = 0, n = ord.length; i < n; i++) {
      const c = ord[i], out = c.gone ? (t - c.gone) / 0.16 : 0;
      if (out >= 1) { if (c.texture) gl.deleteTexture(c.texture); this.cards.delete(c.name); removed = true; continue; }
      if (!this._spot(c, t)) continue;
      if (c.old) this.paint(c);
      const X = Math.round(this._sx * k), Y = Math.round(this._sy * k), pt = c.part;
      gl.uniform4f(u.uBox, X * invW - 1, 1 - Y * invH, (X + c.px[0]) * invW - 1, 1 - (Y + c.px[1]) * invH);
      gl.uniform1f(u.uThere, this._there);
      gl.uniform4f(u.uClip, this._c0 * k, px.height - this._c3 * k, this._c2 * k, px.height - this._c1 * k);
      if (pt) gl.uniform4f(u.uPart, pt[0], pt[1], pt[2], pt[3]); else gl.uniform4f(u.uPart, 0, 0, 1, 1);
      gl.bindTexture(gl.TEXTURE_2D, c.picture ?? c.texture); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (removed) this._dirty = true;
    gl.disable(gl.BLEND); }
}
