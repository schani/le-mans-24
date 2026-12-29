// Sharper textures: hands them to workers (enlarger.js), which make them four times larger with a neural network. Each texture comes back quickly in a simple version, or in the final one if it was made before; otherwise the final one follows when it is done.
const VERSION = 1;
export class Enlarger {
  // threads: how many workers; store: address of a server that keeps finished textures (tests only)
  constructor({ threads = Math.max(1, Math.min(5, (navigator.hardwareConcurrency ?? 4) - 6)), store } = {}) { this.threads = threads; this.store = store; this.workers = []; this.first = []; this.later = []; this.jobs = new Map(); this.id = 0; this.left = 0; }
  key({ px, w, h, mu, mv, W, H, holes }) { let a = 0x811c9dc5, b = 0x9e3779b9; for (let i = 0; i < px.length; i++) { a = Math.imul(a ^ px[i], 0x01000193); a ^= a >>> 15; b = Math.imul(b + px[i], 0x85ebca6b); b ^= b >>> 13; } return [VERSION, w, h, W, H, mu, mv, holes ? 1 : 0, (a >>> 0).toString(36), (b >>> 0).toString(36)].join('-'); }
  // job: { px, w, h, mu, mv (beyond the edge: 0 repeats, 1 stays, 2 turns round), holes, W, H (size of the result), rank (small: first) }. done(data, sharp) is called once or twice
  ask(job, done) { job.key = this.key(job); job.id = this.id++; job.done = done; job.rank ??= 0; this.left++; this.first.push(job); while (this.workers.length < this.threads) { const w = new Worker(new URL('enlarger.js', import.meta.url), { type: 'module', name: 'enlarger' }); w.onmessage = ({ data }) => this.back(w, data); w.onerror = () => this.back(w, { error: 1 }); w.postMessage({ start: 1, store: this.store }); this.workers.push(w); } this.go(); }
  go() { for (const w of this.workers) { if (w.job) continue; const job = this.first.shift() ?? this.next(); if (!job) break; w.job = job; const { done, ...m } = job; w.postMessage(m); } clearTimeout(this.idle); if (this.workers.length && this.workers.every(w => !w.job)) this.idle = setTimeout(() => { for (const w of this.workers) w.terminate(); this.workers = []; }, 5000); }
  next() { let b = -1; this.later.forEach((j, k) => { if (b < 0 || j.rank < this.later[b].rank) b = k; }); return b < 0 ? null : this.later.splice(b, 1)[0]; }
  back(w, { data, sharp, error }) { const job = w.job; w.job = null; if (job) { const last = sharp || error; if (data && !job.dropped) job.done(data, sharp); if (!last && !job.dropped) { job.sharp = true; this.later.push(job); } else { this.left--; job.px = null; } } this.go(); }
  // forget what has not been started
  drop() { for (const j of [...this.first, ...this.later, ...this.workers.map(w => w.job).filter(Boolean)]) j.dropped = true; this.left -= this.first.length + this.later.length; this.first = []; this.later = []; }
}
