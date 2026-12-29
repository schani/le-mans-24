// plays the ring buffer that the game worker fills, and on top of it those of the simulated motors (motor.js): done[k] says up to where ring k is ready
class Output extends AudioWorkletProcessor {
  constructor(o) { super(); const p = o.processorOptions; this.c = new Int32Array(p.ctl); this.r = new Int16Array(p.ring); this.n = this.r.length >> 1; this.on = false; this.last = [0, 0]; this.m = p.motors && new Int32Array(p.motors); this.k = (p.rings ?? []).map(b => ({ r: new Float32Array(b), g: 0, l: 0, m: 0 })); }
  process(_, [out]) { const [l, r] = out, c = this.c, n = l.length; let p = c[5]; const have = Atomics.load(c, 4) - p; if (!this.on && have > 2400) this.on = true; if (have < n && this.on) { this.on = false; Atomics.add(c, 7, 1); } // start only with some sound in store
    if (this.on) { this.motors(l, r, p, n); for (let i = 0; i < n; i++, p++) { const k = p % this.n * 2; l[i] += this.r[k] / 32768; r[i] += this.r[k + 1] / 32768; } if (this.k.some(k => k.g)) for (const c of out) for (let i = 0; i < n; i++) { const a = Math.abs(c[i]); if (a > 0.7) c[i] = Math.sign(c[i]) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3)); } this.last = [l[n - 1], r[n - 1]]; Atomics.store(c, 5, p); } else for (let i = 0; i < n; i++) { const f = Math.max(0, 1 - i / 64); l[i] = this.last[0] * f; r[i] = this.last[1] * f; if (i === n - 1) this.last = [0, 0]; }
    return true; }
  // (together they can be louder than the original's 16 bits allow: loud peaks are rounded off)
  // a ring that is not ready in time fades out from its last value, and comes back softly
  motors(l, r, p, n) { this.k.forEach((k, i) => { const ready = this.m[0] && Atomics.load(this.m, 8 + i) - p >= n; if (!ready && !k.g) return; if (!ready && k.g === 1) Atomics.add(this.m, 20, 1); for (let j = 0; j < n; j++) { if (ready) { const q = (p + j) % this.n * 2; k.g = Math.min(1, k.g + 1 / 256); k.l = k.r[q]; k.m = k.r[q + 1]; } else k.g = Math.max(0, k.g - 1 / 64); l[j] += k.l * k.g; r[j] += k.m * k.g; } }); }
}
registerProcessor('game-sound', Output);
