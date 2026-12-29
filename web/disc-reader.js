// Reads blocks of the disc files for the game worker, which sleeps on shared memory until a block has arrived.
let files, remote, C, B; // C: [state, length] (state 1 = asked, 2 = here, 3 = failed), B: the block or the reason
onmessage = async ({ data: m }) => { if (m.files) { ({ files, remote } = m); C = new Int32Array(m.ctl); B = new Uint8Array(m.buffer); return postMessage(0); }
  let ok = 3, why; for (const pause of [0, 50, 200, 500, 1000, 2000, 4000]) { if (ok !== 3) break; if (pause) await new Promise(r => setTimeout(r, pause)); try { const f = files[m.file]; const r = remote ? await fetch('/disc/' + encodeURIComponent(f.name), { headers: { Range: `bytes=${m.a}-${m.b - 1}` } }) : null; if (r && r.status !== 206) throw new Error('answer ' + r.status); const d = new Uint8Array(await (r ?? f.slice(m.a, m.b)).arrayBuffer()); B.set(d); C[1] = d.length; ok = 2; } catch (e) { why = e; } } // try again: a browser drops its connections for a moment when the network changes, also shortly after it was started
  if (ok === 3) { const t = new TextEncoder().encode(String(why)); B.set(t); C[1] = t.length; }
  Atomics.store(C, 0, ok); Atomics.notify(C, 0); };
