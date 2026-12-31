// Sharper textures: hands them to workers (enlarger.js), which make them four times larger with a neural network. Each texture comes back quickly in a simple version, or in the final one if it was made before; otherwise the final one follows when it is done.
const VERSION = 1;
let wasmMod, binBuf;
const loadWasm = () => wasmMod ??= (async () => { for (const n of ['enlarge', 'enlarge-plain']) try { const b = await (await fetch(new URL(`data/${n}.wasm`, import.meta.url))).arrayBuffer(); const m = await WebAssembly.compile(b); await WebAssembly.instantiate(m, {}); return m; } catch { /* no relaxed SIMD: the other one */ } return null; })();
const loadBin = () => binBuf ??= fetch(new URL('data/enlarge.bin', import.meta.url)).then(r => r.arrayBuffer());
export class Enlarger {
  // threads: how many workers; store: address of a server that keeps finished textures (tests only)
  constructor({ threads = Math.max(1, Math.min(5, (navigator.hardwareConcurrency ?? 4) - 6)), store } = {}) { this.threads = threads; this.store = store; this.workers = []; this.first = []; this.later = []; this.jobs = new Map(); this.id = 0; this.left = 0; this.spawn(); }
  spawn() { if (this.workers.length >= this.threads) return; const modP = loadWasm(); while (this.workers.length < this.threads) { const w = new Worker(new URL('enlarger.js', import.meta.url), { type: 'module', name: 'enlarger' }); w.jobs = new Map(); w.onmessage = ({ data }) => this.back(w, data); w.onerror = () => { for (const id of [...w.jobs.keys()]) this.back(w, { id, error: 1 }); }; modP.then(wasm => { if (this.workers.includes(w)) w.postMessage({ start: 1, store: this.store, wasm }); }); this.workers.push(w); } }
  key({ px, w, h, mu, mv, W, H, holes }) { let a = 0x811c9dc5, b = 0x9e3779b9; for (let i = 0; i < px.length; i++) { a = Math.imul(a ^ px[i], 0x01000193); a ^= a >>> 15; b = Math.imul(b + px[i], 0x85ebca6b); b ^= b >>> 13; } return [VERSION, w, h, W, H, mu, mv, holes ? 1 : 0, (a >>> 0).toString(36), (b >>> 0).toString(36)].join('-'); }
  // job: { px, w, h, mu, mv (beyond the edge: 0 repeats, 1 stays, 2 turns round), holes, W, H (size of the result), rank (small: first) }. done(data, sharp) is called once or twice
  ask(job, done) { job.key = this.key(job); job.id = this.id++; job.done = done; job.rank ??= 0; this.left++; this.first.push(job); this.spawn(); this.go(); }
  // pipeline initial (`first`) jobs across workers so they stay busy even while the caller is in synchronous track setup; background (`later`) jobs stay one-at-a-time to preserve priority
  go() { while (this.first.length) { let w = this.workers[0]; for (let i = 1; i < this.workers.length; i++) if (this.workers[i].jobs.size < w.jobs.size) w = this.workers[i]; if (w.jobs.size >= 40) break; const job = this.first.shift(); w.jobs.set(job.id, job); const { done, ...m } = job; w.postMessage(m); }
    for (const w of this.workers) { if (w.jobs.size) continue; const job = this.next(); if (!job) break; w.jobs.set(job.id, job); const { done, ...m } = job; if (!w.hasBin) { w.hasBin = true; loadBin().then(bin => { if (this.workers.includes(w)) w.postMessage({ ...m, bin }); }, () => { if (this.workers.includes(w)) w.postMessage(m); }); } else w.postMessage(m); }
    clearTimeout(this.idle); if (this.workers.length && this.workers.every(w => !w.jobs.size)) this.idle = setTimeout(() => { for (const w of this.workers) w.terminate(); this.workers = []; }, 15000); }
  next() { let b = -1; this.later.forEach((j, k) => { if (b < 0 || j.rank < this.later[b].rank) b = k; }); return b < 0 ? null : this.later.splice(b, 1)[0]; }
  back(w, { id, data, sharp, error }) { const job = w.jobs.get(id); w.jobs.delete(id); if (job) { const last = sharp || error; if (data && !job.dropped) job.done(data, sharp); if (!last && !job.dropped) { job.sharp = true; this.later.push(job); } else { this.left--; job.px = null; } } this.go(); }
  // forget what has not been started
  drop() { for (const j of [...this.first, ...this.later, ...this.workers.flatMap(w => [...w.jobs.values()])]) j.dropped = true; this.left -= this.first.length + this.later.length; this.first = []; this.later = []; }
  // release worker threads right away when idle between races
  stop() { this.drop(); clearTimeout(this.idle); for (const w of this.workers.splice(0)) w.terminate(); this.left = 0; }
}
