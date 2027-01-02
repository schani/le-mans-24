// The bodies of the cars, rounded. The original's have 1200 to 1500 triangles, and one could count the corners on wings, wheel arches and roofs. In the car's own frame a body never changes, so every model is taken from the game's
// polygon stream once, rounded in a worker (rounder.js), and drawn from then on in the place of the original's triangles, with the pictures, colours and states that the game gives to its parts.
import { N } from './world.js'; import { WORDS, rounded, trim } from './rounder.js';
const FAR = 60, UPTO = [9, 28, 1e9], KEEP = 64, TWO = 2; // metres up to which cars are rounded; up to which distance each level of exactness (rounder.js) is used; most models; most of them at work at once
const KINDS = ['solid', 'stickers', 'glass'], LIKE = 0.45, sort = (R, q, t) => R[q + 3] * 32768 + R[q + 5] * 8 + t; // share of a cut car's parts that a model must have in just the same way; a part's picture, number of corners and kind as one number
// Geometry fingerprint independent of VRAM texture addresses (tcw/tsp) and Dreamcast per-frame lighting/env-UVs
function geomKey(parts) {
  let h1 = 2166136261, h2 = 0x9e3779b9;
  const mix = x => { h1 = Math.imul(h1 ^ x, 16777619); h2 = Math.imul(h2 + x, 0x85ebca6b) ^ (h2 >>> 13); };
  mix(parts.length);
  const head = parts[0]?.head;
  if (head) { mix(1); for (let j = 0; j < 3; j++) mix(Math.round(head.at[j] * 50)); } else mix(0);
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi], v = p.v, n = p.n, hasBase = p.hasBase, useUv = p.useUv;
    mix(n); mix(p.t | (p.plain ? 8 : 0) | (p.over ? 16 : 0) | (p.flat ? 32 : 0) | (hasBase ? 64 : 0));
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0, o = 0; i < n; i++, o += 11) {
      sx += v[o]; sy += v[o + 1]; sz += v[o + 2];
      if (useUv) { mix(Math.round(v[o + 6] * 512)); mix(Math.round(v[o + 7] * 512)); }
      if (!hasBase) mix(v[o + 8] | 0);
      else if (p.t === 2) mix(v[o + 8] >>> 24);
    }
    mix(Math.round(sx / n * 20)); mix(Math.round(sy / n * 20)); mix(Math.round(sz / n * 20));
  }
  return (h1 >>> 0) * 4294967296 + (h2 >>> 0);
}
export class Shape {
  constructor(s) { this.s = s; this._by = new Map(); this._replaced = new Set(); this._cut = new Set(); this._carPool = []; this._near = []; this._places = []; this._bodies = []; this._extras = []; this._wholeRecs = []; this.cache = new Map(); this.inflight = new Map(); this._use = 0; this._dropTimer = 0; this.clear(); }
  clear(drop = false) { const { gl } = this.s; clearTimeout(this.idle); this.idle = 0; this.worker?.terminate(); this.worker = null; this.models = new Map(); this.last = new Map(); this.waiting = new Map(); this.inflight = new Map(); this.count = 0;
    if (drop) { clearTimeout(this._dropTimer); this._dropTimer = 0; for (const g of this.cache.values()) { gl.deleteVertexArray(g.vao); g.buffers.forEach(b => gl.deleteBuffer(b)); } this.cache.clear(); }
    else { for (const g of this.cache.values()) g.refs = 0; clearTimeout(this._dropTimer); this._dropTimer = this.cache.size ? setTimeout(() => { this._dropTimer = 0; if (!this.models.size && !this.waiting.size) this.clear(true); }, 30000) : 0; } }
  attach(m, g) { if (m._g === g) return; if (m._g) m._g.refs--; m._g = g; g.refs++; g.used = ++this._use; m.vao = g.vao; m.buffers = g.buffers; m.levels = g.levels; m.extra = g.extra; m.lamps = g.lamps; m.size = g.size; m.wide = g.wide; }
  evictCache() { const { gl } = this.s; while (this.cache.size >= 48) { let old = null; for (const g of this.cache.values()) if (!g.refs && (!old || g.used < old.used)) old = g; if (!old) break; gl.deleteVertexArray(old.vao); old.buffers.forEach(b => gl.deleteBuffer(b)); this.cache.delete(old.gk); } }
  // hands a model to the worker (or serves it synchronously from the GPU geometry cache / for the player's own car)
  ask(m, parts) { if (this._dropTimer) { clearTimeout(this._dropTimer); this._dropTimer = 0; }
    const gk = m._gk = geomKey(parts), hit = this.cache.get(gk);
    if (hit) { this.attach(m, hit); const q = this.waiting; q.set(-1, null); queueMicrotask(() => q.delete(-1)); return; }
    if (parts.own) { try { const r = rounded(parts, { needEdges: false }); trim(); const g = this.upload(gk, r); this.attach(m, g); const w = this.inflight.get(gk); if (w) { this.inflight.delete(gk); for (const o of w) this.attach(o, g); } } catch (e) { console.warn('A car stays as it is: ' + e.message); } const q = this.waiting; q.set(-1, null); queueMicrotask(() => q.delete(-1)); return; }
    const existing = this.inflight.get(gk); if (existing) { existing.push(m); return; }
    this.inflight.set(gk, [m]); const id = this.id = (this.id ?? 0) + 1; this.waiting.set(id, gk); clearTimeout(this.idle);
    if (!this.worker) { const w = this.worker = new Worker(new URL('rounder.js', import.meta.url), { type: 'module', name: 'rounder' }); w.onmessage = ({ data }) => this.done(data); w.onerror = () => { this.broken = true; }; }
    this.worker.postMessage({ id, parts }, parts.map(p => p.v.buffer)); }
  done(r) { const gk = this.waiting.get(r.id); if (gk === undefined) return; this.waiting.delete(r.id); const waiters = this.inflight.get(gk); this.inflight.delete(gk);
    if (r.data && waiters) { const g = this.cache.get(gk) ?? this.upload(gk, r); for (const m of waiters) this.attach(m, g); }
    if (!this.waiting.size) { clearTimeout(this.idle); this.idle = setTimeout(() => { if (!this.waiting.size) { this.worker?.terminate(); this.worker = null; } }, 4000); } }
  // makes room: the model that has not been seen for the longest time goes
  forget() { let old = null; for (const [key, m] of this.models) if (m.vao && (!old || m.seen < old[1].seen)) old = [key, m]; if (!old || this.count - old[1].seen < 240) return false; const [key, m] = old; if (m._g) { m._g.refs--; m._g = null; } m.vao = null; this.models.delete(key); for (const [id, l] of this.last) if (l.delete(m) && !l.size) this.last.delete(id); return true; }
  // The helmet is a separate moving object. Measure its crown in car coordinates
  // once, using the same inverse projection as for the body.
  helmet(pic,c,list) {
    const R=pic.recs;
    for (const r of list) {
      if (r.c!==2 || R[r.q+5]!==96) continue;
      const v=this.take(pic,c,[r])?.[0].v; if (!v) continue;
      let x=0,z=0,lo=9,hi=-9;
      for(let i=0;i<v.length;i+=11){ x+=v[i]; z+=v[i+2]; lo=Math.min(lo,v[i+1]); hi=Math.max(hi,v[i+1]); }
      if (Math.abs(x/96)>1 || Math.abs(z/96)>0.48 || lo<0.59 || hi>1.34 || hi-lo<0.14 || hi-lo>0.21) continue;
      const bounds=[0,2].map(j=>{const a=Array.from({length:96},(_,i)=>v[i*11+j]);return [Math.min(...a),Math.max(...a)]});
      if (bounds.some(([a,b])=>b-a<0.24 || b-a>0.35)) continue;
      return {id:R[r.q+11],at:[(bounds[0][0]+bounds[0][1])/2,hi-0.146,(bounds[1][0]+bounds[1][1])/2]};
    }
  }
  // Last row of the placement matrix carries steering, light switch and lamp mould.
  // finds the bodies among the parts of the picture; those whose model is ready get `body`: what to draw in their place
  find(pic, lists, cars) {
    const { recs: R } = pic, by = this._by, replaced = this._replaced;
    by.clear(); replaced.clear(); this.shown = 0; this.count++;
    if (this.broken) return;
    let cn = 0;
    for (let i = 0, L = cars.length; i < L; i++) {
      const c = cars[i]; if (c.d >= FAR) continue;
      let e = this._carPool[cn]; if (!e) this._carPool[cn] = e = { c: null, parts: [] };
      e.c = c; e.parts.length = 0; by.set(c.id, e); cn++;
    }
    if (!cn) return;
    for (let ki = 0; ki < 3; ki++) {
      const k = KINDS[ki], list = lists[k];
      for (let i = 0, L = list.length; i < L; i++) {
        const r = list[i]; if (r.car && !r.skip) { r.list = k; const e = by.get(R[r.q + 11]); if (e) e.parts.push(r); }
      }
    }
    const near = this._near; near.length = 0;
    for (let i = 0; i < cn; i++) { const e = this._carPool[i]; if (e.parts.length) near.push(e); }
    near.sort((a, b) => a.c.d - b.c.d);
    let asked = 0, pn = 0, bn = 0, en = 0, wn = 0;
    const bodies = this._bodies, lights = this.s.lights;
    for (let ni = 0, nL = near.length; ni < nL; ni++) {
      const { c, parts } = near[ni];
      parts.sort((a, b) => a.q - b.q);
      let h = parts.length, h2 = 7;
      for (let i = 0, pL = parts.length; i < pL; i++) {
        const { q, t } = parts[i];
        h = Math.imul(h ^ R[q + 5] + t * 65536, 0x01000193) ^ R[q + 3];
        h2 = Math.imul(h2 + R[q + 5], 0x5bd1e995) ^ R[q + 2] >>> 3;
      }
      const key = (h >>> 0) * 2097152 + (h2 >>> 0) % 2097152;
      let m = this.models.get(key), whole = false;
      if (!m) { m = this.whole(R, c, parts); if (m) whole = true; else if (!asked && this.waiting.size < TWO && (this.models.size < KEEP || this.forget())) { const v = this.take(pic, c, parts); if (v) { const head = v[0].head = this.helmet(pic, c, lists.solid); m = { head, parts: parts.map(({ q, c, t, list }) => ({ c, t, list, own: R.slice(q, q + 12) })), has: new Set(parts.map(({ q, t }) => sort(R, q, t))) }; this.models.set(key, m); this.ask(m, v); asked = 1; } } }
      if (!m?.vao) continue;
      m.seen = this.count;
      const level = c.d < UPTO[0] ? 0 : c.d < UPTO[1] ? 1 : 2;
      let place = this._places[pn]; if (!place) this._places[pn] = place = new Float32Array(16); pn++;
      const b = c.jelly ?? c, ah = b.ahead, up = b.up, rt = b.right, at = b.at;
      place[0] = ah[0]; place[1] = ah[1]; place[2] = ah[2]; place[3] = c.steer ?? 0;
      place[4] = up[0]; place[5] = up[1]; place[6] = up[2]; place[7] = lights;
      place[8] = rt[0]; place[9] = rt[1]; place[10] = rt[2]; place[11] = m.lamps; if (m.lamps) this.s.moulds.set(c.id, m.lamps);
      place[12] = at[0]; place[13] = at[1]; place[14] = at[2]; place[15] = 1 + (c.braking ?? 0);
      if (whole) {
        const cut = this._cut; cut.clear();
        for (let i = 0, pL = parts.length; i < pL; i++) cut.add(parts[i]);
        for (let ki = 0; ki < 3; ki++) {
          const list = lists[KINDS[ki]]; let out = 0;
          for (let i = 0, L = list.length; i < L; i++) if (!cut.has(list[i])) list[out++] = list[i];
          list.length = out;
        }
        const mp = m.parts;
        for (let k = 0, mL = mp.length; k < mL; k++) {
          const p = mp[k];
          let wr = this._wholeRecs[wn]; if (!wr) this._wholeRecs[wn] = wr = { q: 0, c: 0, t: 0, car: true, skip: false, own: null, ownBuf: new Uint32Array(12), body: null };
          wn++;
          let own = p.own;
          if (own[11] !== c.id) { wr.ownBuf.set(own); wr.ownBuf[11] = c.id; own = wr.ownBuf; }
          let b = bodies[bn]; if (!b) bodies[bn] = b = { m: null, place: null, level: 0, k: 0 };
          bn++; b.m = m; b.place = place; b.level = level; b.k = k;
          wr.c = p.c; wr.t = p.t; wr.skip = false; wr.own = own; wr.body = b;
          lists[p.list].push(wr);
        }
      } else {
        this.keep(c.id, m);
        for (let k = 0, pL = parts.length; k < pL; k++) {
          let b = bodies[bn]; if (!b) bodies[bn] = b = { m: null, place: null, level: 0, k: 0 };
          bn++; b.m = m; b.place = place; b.level = level; b.k = k;
          parts[k].body = b;
        }
      }
      if (m.extra[1] && level < 2) {
        if (m.head) replaced.add(m.head.id);
        let ex = this._extras[en]; if (!ex) { const own = new Uint32Array(12); own[0] = 2; this._extras[en] = ex = { q: 0, c: 0, t: 0, own, body: null }; }
        en++; ex.own[5] = m.extra[1]; ex.own[11] = c.id;
        let b = bodies[bn]; if (!b) bodies[bn] = b = { m: null, place: null, level: 0, k: 0 };
        bn++; b.m = m; b.place = place; b.level = level; b.k = -1;
        ex.body = b;
        lists.solid.push(ex);
      }
      this.shown++;
    }
    if (replaced.size) for (let ki = 0; ki < 3; ki++) {
      const list = lists[KINDS[ki]];
      for (let i = 0, L = list.length; i < L; i++) { const r = list[i]; if (r.c === 2 && replaced.has(R[r.q + 11])) r.skip = true; }
    }
  }
  // remembers the models that a car was last drawn with: they differ in exactness, and in whether the lamps are lit
  keep(id, m) { let l = this.last.get(id); if (!l) this.last.set(id, l = new Set()); l.delete(m); l.add(m); if (l.size > 4) l.delete(l.values().next().value); }
  // a car that reaches into the camera is cut open by the game: parts are missing, others have lost corners. The graphics card does that by itself, so the whole car is drawn in its place: the model that has most of the uncut parts.
  // Without one that is like it (a coarser one, for the distance, is not) the game's own cut car is shown
  whole(R, c, parts) { if (c.d > 7) return null; let best = null, most = parts.length * LIKE; const pL = parts.length, last = this.last.get(c.id);
    if (last) for (const m of last) { if (!m.vao) continue; let n = 0; for (let i = 0; i < pL; i++) { const p = parts[i]; if (m.has.has(sort(R, p.q, p.t))) n++; } if (n >= most) { most = n; best = m; } }
    if (!best && this.count % 20 === 0) { for (const m of this.models.values()) { if (!m.vao) continue; let n = 0; for (let i = 0; i < pL; i++) { const p = parts[i]; if (m.has.has(sort(R, p.q, p.t))) n++; } if (n >= most) { most = n + 0.5; best = m; } } if (best) this.keep(c.id, best); } return best; }
  // the corners of a car in its own frame; none if the game has cut it
  take(pic, c, parts) { const { recs: R, idx: I, scene: s, sceneU: U } = pic, V = pic.corners, F = pic.cornersF ?? (this._takeF?.buffer === V.buffer && this._takeF.byteOffset === V.byteOffset && this._takeF.length >= V.length ? this._takeF : this._takeF = new Float32Array(V.buffer, V.byteOffset, V.length)), Q = s.subarray(N.SCENE + 16, N.SCENE + 32); let o = -1; for (let k = 0; k < U[N.CARS]; k++) if (U[N.CAR + k * 16] === c.id && !U[N.CAR + k * 16 + 1]) o = N.CAR + k * 16; if (o < 0) return null; const unit = i => (i << 22 >> 22) / 511, sx = Q[11] / Q[0], sy = Q[11] / Q[5], list = [];
    for (const r of parts) { const { q, t } = r, n = R[q + 5], v = new Float64Array(n * 11); for (let i = 0; i < n; i++) { const k = I[R[q + 4] + i] * 8, w = 1 / (Q[11] * F[k + 2]), x = (F[k] / 320 - 1) * w * sx - s[o + 13], y = (1 - F[k + 1] / 240) * w * sy - s[o + 14], z = w - s[o + 15], g = V[k + 7]; if (!(w >= 1.001)) return null; const a0 = unit(g), b0 = unit(g >>> 10), d0 = unit(g >>> 20), l = Math.hypot(a0, b0, d0) || 1, a = a0 / l, b = b0 / l, d = d0 / l, e = i * 11; for (let j = 0; j < 3; j++) { const m = o + 4 + j * 3; v[e + j] = x * s[m] + y * s[m + 1] + z * s[m + 2]; v[e + 3 + j] = g ? Math.round((a * s[m] + b * s[m + 1] + d * s[m + 2]) * 256) / 256 : 0; if (!(Math.abs(v[e + j]) <= 3.9)) return null; } v[e + 6] = F[k + 3]; v[e + 7] = F[k + 4]; v[e + 8] = V[k + 5]; }
      const col = R[q + 9], grey = (col & 255) < 35 && (col & 255) === (col >> 8 & 255) && (col & 255) === (col >> 16 & 255), geo = R[q + 10] >>> 24;
      list.push({ n, v, t, plain: !t && grey && (!col && !v[8] || r.c === 0) && !v[6] && !v[7], tcw: R[q + 3], over: t === 4, flat: !(R[q] >>> 1 & 1), hasBase: (geo === 1 || geo === 3 || geo === 4) && col !== 0, useUv: !(r.c === 0 && t === 0) }); } list.own = !!c.own; return list; }
  upload(gk, { data, index, levels, extra, lamps }) { this.evictCache(); const { gl } = this.s, B = WORDS * 4, vao = gl.createVertexArray(); gl.bindVertexArray(vao); const v = gl.createBuffer(), i = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, v); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, B, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, B, 12); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, B, 20); gl.vertexAttribPointer(4, 4, gl.INT_2_10_10_10_REV, true, B, 24); for (const k of [0, 1, 2, 4]) gl.enableVertexAttribArray(k); gl.bindVertexArray(null); const g = { gk, vao, buffers: [v, i], levels, extra, lamps, size: data.length, wide: index.BYTES_PER_ELEMENT, refs: 0, used: ++this._use }; this.cache.set(gk, g); return g; }
  load(m, r) { this.attach(m, this.upload(m._gk ?? Symbol(), r)); }
  // draws one part; `coarse`: for shadows
  draw({ m, level, k }, coarse = 0) { const { gl } = this.s, [first, count] = k < 0 ? m.extra : m.levels[Math.min(level + coarse, UPTO.length - 1)][k]; if (count) gl.drawElements(gl.TRIANGLES, count, m.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, first * m.wide); }
}
