// The disc that the browser remembers: { name, extents, data }, see keep.js. Without storage (some private windows) nothing is remembered, and nothing else happens.
const DB = 'le-mans-disc', VER = 2;
const open = () => new Promise((yes, no) => { const q = indexedDB.open(DB, VER); q.onupgradeneeded = () => { const db = q.result; if (!db.objectStoreNames.contains('disc')) db.createObjectStore('disc'); if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks'); }; q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error); });
const tx = (db, stores, how, f) => new Promise((yes, no) => { const t = db.transaction(stores, how), r = f(t); t.oncomplete = () => yes(r?.result); t.onerror = t.onabort = () => no(t.error ?? r?.error); });
const act = async (stores, how, f) => { const db = await open(); try { return await tx(db, stores, how, f); } finally { db.close(); } };
const quiet = async p => { try { return await p; } catch (e) { console.warn('The browser does not keep the disc: ' + e?.message); return null; } };
export const load = () => quiet((async () => { const db = await open(); try { const d = await tx(db, ['disc'], 'readonly', t => t.objectStore('disc').get('disc')); if (!d) return null; if (d.data) return d; if (d.chunks > 0) { const parts = await tx(db, ['chunks'], 'readonly', t => t.objectStore('chunks').getAll()); return parts.length === d.chunks ? { name: d.name, extents: d.extents, data: new Blob(parts) } : null; } return null; } finally { db.close(); } })());
export const store = async d => await quiet(act(['disc', 'chunks'], 'readwrite', t => { t.objectStore('chunks').clear(); return t.objectStore('disc').put(d, 'disc'); })) !== null;
export const forget = () => quiet(act(['disc', 'chunks'], 'readwrite', t => { t.objectStore('chunks').clear(); return t.objectStore('disc').delete('disc'); }));
// Stream 1 MB chunks to IndexedDB alongside unpacking so peak memory stays small and storing finishes with unpacking.
export async function writer() {
  const db = await quiet(open()); if (!db) return null;
  let ok = true, pending = Promise.resolve(); const fallback = [];
  const run = fn => { pending = pending.then(async () => { if (!ok) return; try { await fn(); } catch (e) { ok = false; console.warn('The browser does not keep the disc: ' + e?.message); } }); };
  run(() => tx(db, ['disc', 'chunks'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); }));
  return {
    put(i, blob) { if (!ok) { fallback.push([i, blob]); return; } pending = pending.then(async () => { if (!ok) { fallback.push([i, blob]); return; } try { await tx(db, ['chunks'], 'readwrite', t => t.objectStore('chunks').put(blob, i)); } catch (e) { ok = false; fallback.push([i, blob]); console.warn('The browser does not keep the disc: ' + e?.message); } }); },
    async finish(meta) {
      run(() => tx(db, ['disc'], 'readwrite', t => t.objectStore('disc').put(meta, 'disc')));
      await pending;
      try {
        const stored = await tx(db, ['chunks'], 'readonly', t => t.objectStore('chunks').getAll());
        if (ok && stored.length === meta.chunks) return { data: new Blob(stored), kept: true };
        const all = stored.concat(fallback.map(([, b]) => b));
        await quiet(tx(db, ['disc', 'chunks'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); }));
        return { data: new Blob(all), kept: false };
      } catch { return { data: new Blob(fallback.map(([, b]) => b)), kept: false }; }
      finally { db.close(); }
    },
    abort() { ok = false; pending.finally(() => { tx(db, ['disc', 'chunks'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); }).catch(() => {}).finally(() => db.close()); }); }
  };
}
