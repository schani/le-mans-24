// Reads blocks of the disc files for the game worker, which sleeps on shared memory until a block has arrived.
let files, remote, C, B, port; // C: [state, length] (state 1 = asked, 2 = here, 3 = failed), B: the block or the reason
const KEEP = 40, kept = new Map(); // blocks kept across races (up to 20 MB); dropped after 30 s idle on posters
const ahead = new Map(); // read-ahead of the next sequential blocks while the worker unpacks the current one
const drop = p => p.then(d => d?.buffer.transfer?.(0)).catch(() => {}), free = d => { d.buffer.transfer?.(0); }; // gives the memory back at once
const clearAhead = () => { for (const p of ahead.values()) drop(p); ahead.clear(); }, clearKept = () => { for (const d of kept.values()) free(d); kept.clear(); };
const remember = (key, d) => { if (kept.size >= KEEP) { const old = kept.keys().next().value; free(kept.get(old)); kept.delete(old); } kept.set(key, d); };
const fetchBlock = async (file, a, b) => { const f = files[file], r = remote ? await fetch('/disc/' + encodeURIComponent(f.name), { headers: { Range: `bytes=${a}-${b - 1}` } }) : null; if (r && r.status !== 206) throw new Error('answer ' + r.status); return new Uint8Array(await (r ?? f.slice(a, b)).arrayBuffer()); };
const prefetch = (file, a, step) => { const size = files[file].size; for (let k = 0; k < 2; k++) { const x = a + k * step; if (x >= size) break; const y = Math.min(size, x + step), key = `${file}:${x}:${y}`; if (kept.has(key) || ahead.has(key)) continue; if (ahead.size >= 3) { const old = ahead.keys().next().value; drop(ahead.get(old)); ahead.delete(old); } const p = fetchBlock(file, x, y).catch(() => { ahead.delete(key); return null; }); ahead.set(key, p); } };
async function handle(m) {
  if (m.clear) { clearAhead(); clearKept(); return; }
  const key = `${m.file}:${m.a}:${m.b}`; let ok = 3, why;
  if (kept.has(key)) { const d = kept.get(key); kept.delete(key); kept.set(key, d); B.set(d); C[1] = d.length; ok = 2; }
  else {
    if (ahead.has(key)) { const p = ahead.get(key); ahead.delete(key); const d = await p; if (d) { remember(key, d); B.set(d); C[1] = d.length; ok = 2; } }
    for (const pause of [0, 50, 200, 500, 1000, 2000, 4000]) { if (ok !== 3) break; if (pause) await new Promise(r => setTimeout(r, pause)); try { const d = await fetchBlock(m.file, m.a, m.b); remember(key, d); B.set(d); C[1] = d.length; ok = 2; } catch (e) { why = e; } } // try again: a browser drops its connections for a moment when the network changes, also shortly after it was started
  }
  if (ok === 3) { const t = new TextEncoder().encode(String(why)); B.set(t); C[1] = t.length; }
  Atomics.store(C, 0, ok); Atomics.notify(C, 0);
  if (ok === 2 && m.b > m.a) prefetch(m.file, m.b, m.b - m.a);
}
onmessage = ({ data: m }) => {
  if (m.files) { ({ files, remote } = m); C = new Int32Array(m.ctl); B = new Uint8Array(m.buffer); clearAhead(); clearKept(); return postMessage(0); }
  if (m.port) { port?.close(); port = m.port; port.onmessage = e => handle(e.data); clearAhead(); return postMessage(0); }
  handle(m);
};
