// plays the ring buffer that the game worker fills
class Output extends AudioWorkletProcessor {
  constructor(o) { super(); this.c = new Int32Array(o.processorOptions.ctl); this.r = new Int16Array(o.processorOptions.ring); this.n = this.r.length >> 1; this.on = false; this.last = [0, 0]; }
  process(_, [out]) { const [l, r] = out, c = this.c, n = l.length; let p = c[5]; const have = Atomics.load(c, 4) - p; if (!this.on && have > 2400) this.on = true; if (have < n && this.on) { this.on = false; Atomics.add(c, 7, 1); } // start only with some sound in store
    if (this.on) { for (let i = 0; i < n; i++, p++) { const k = p % this.n * 2; l[i] = this.r[k] / 32768; r[i] = this.r[k + 1] / 32768; } this.last = [l[n - 1], r[n - 1]]; Atomics.store(c, 5, p); } else for (let i = 0; i < n; i++) { const f = Math.max(0, 1 - i / 64); l[i] = this.last[0] * f; r[i] = this.last[1] * f; if (i === n - 1) this.last = [0, 0]; }
    return true; } }
registerProcessor('game-sound', Output);
