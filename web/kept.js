// The disc that the browser remembers: { name, extents, data }, see keep.js. Without storage (some private windows) nothing is remembered, and nothing else happens.
const DB = 'le-mans-disc', VER = 3, META_VER = 1; // META_VER: raise it when the tables of circuits and cars change (verify/stale.mjs notices)
export const extentsKey = e => e ? e.map(x => x.join(':')).join(',') : '';
const open = () => new Promise((yes, no) => { const q = indexedDB.open(DB, VER); q.onupgradeneeded = () => { const db = q.result; if (!db.objectStoreNames.contains('disc')) db.createObjectStore('disc'); if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks'); if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache'); }; q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error); });
const tx = (db, stores, how, f) => new Promise((yes, no) => { const t = db.transaction(stores, how), r = f(t); t.oncomplete = () => yes(r?.result); t.onerror = t.onabort = () => no(t.error ?? r?.error); });
const act = async (stores, how, f) => { const db = await open(); try { return await tx(db, stores, how, f); } finally { db.close(); } };
const quiet = async p => { try { return await p; } catch (e) { console.warn('The browser does not keep the disc: ' + e?.message); return null; } };
export const load = () => quiet((async () => {
  const db = await open();
  try {
    return await new Promise((yes, no) => {
      const t = db.transaction(['disc', 'chunks', 'cache'], 'readonly');
      const rd = t.objectStore('disc').get('disc'), rm = t.objectStore('cache').get('meta');
      let d, meta, parts = null;
      rd.onsuccess = () => { d = rd.result; if (d && !d.data && d.chunks > 0) { const rc = t.objectStore('chunks').getAll(); rc.onsuccess = () => { parts = rc.result; }; } };
      rm.onsuccess = () => { meta = rm.result; };
      t.oncomplete = () => {
        if (!d) return yes(null);
        const m = meta && meta.ver === META_VER && meta.key === extentsKey(d.extents) ? { tracks: meta.tracks, cars: meta.cars } : null;
        if (d.data) return yes({ name: d.name, extents: d.extents, data: d.data, ...(m ? { meta: m } : {}) });
        if (d.chunks > 0 && parts?.length === d.chunks) return yes({ name: d.name, extents: d.extents, data: new Blob(parts), ...(m ? { meta: m } : {}) });
        yes(null);
      };
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
})());
export const store = async d => await quiet(act(['disc', 'chunks', 'cache'], 'readwrite', t => { t.objectStore('chunks').clear(); t.objectStore('cache').clear(); return t.objectStore('disc').put({ name: d.name, extents: d.extents, data: d.data }, 'disc'); })) !== null;
export const forget = () => quiet(act(['disc', 'chunks', 'cache'], 'readwrite', t => { t.objectStore('chunks').clear(); t.objectStore('cache').clear(); return t.objectStore('disc').delete('disc'); }));
export const saveMeta = (extents, info) => quiet(act(['cache'], 'readwrite', t => t.objectStore('cache').put({ ver: META_VER, key: extentsKey(extents), tracks: info.tracks, cars: info.cars }, 'meta')));
// Versioned derived-asset cache (circuit outlines and prepared poster landscapes) stored alongside the disc.
export async function openCache() {
  const db = await quiet(open()); if (!db) return null;
  db.onversionchange = () => { try { db.close(); } catch {} };
  return {
    get(keys) {
      return new Promise(yes => {
        try {
          const t = db.transaction(['cache'], 'readonly'), s = t.objectStore('cache'), out = new Array(keys.length);
          keys.forEach((k, i) => { const r = s.get(k); r.onsuccess = () => { out[i] = r.result; }; });
          t.oncomplete = () => yes(out);
          t.onerror = t.onabort = () => yes(new Array(keys.length));
        } catch { yes(new Array(keys.length)); }
      });
    },
    put(entries) {
      try {
        const t = db.transaction(['cache'], 'readwrite'), s = t.objectStore('cache');
        t.onerror = t.onabort = () => {};
        for (const [k, v] of entries) s.put(v, k);
      } catch { /* quota or private window */ }
    },
    close() { try { db.close(); } catch {} }
  };
}
// Stream 1 MB chunks to IndexedDB in coalesced batches alongside unpacking so peak memory stays small and storing finishes with unpacking.
export async function writer() {
  const db = await quiet(open()); if (!db) return null;
  let ok = true, pending = Promise.resolve(), flushing = false; const fallback = [], queue = [];
  const run = fn => { pending = pending.then(async () => { if (!ok) return; try { await fn(); } catch (e) { ok = false; console.warn('The browser does not keep the disc: ' + e?.message); } }); };
  run(() => tx(db, ['disc', 'chunks', 'cache'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); t.objectStore('cache').clear(); }));
  const drain = () => {
    if (flushing || !queue.length) return;
    flushing = true;
    pending = pending.then(async () => {
      try {
        while (queue.length) {
          const batch = queue.splice(0, 8);
          if (!ok) { fallback.push(...batch); continue; }
          try { await tx(db, ['chunks'], 'readwrite', t => { const s = t.objectStore('chunks'); for (const [i, b] of batch) s.put(b, i); }); }
          catch (e) { ok = false; fallback.push(...batch); console.warn('The browser does not keep the disc: ' + e?.message); }
        }
      } finally { flushing = false; }
    });
  };
  return {
    put(i, blob) { if (!ok) { fallback.push([i, blob]); return; } queue.push([i, blob]); drain(); },
    async finish(meta) {
      drain();
      run(() => tx(db, ['disc'], 'readwrite', t => t.objectStore('disc').put(meta, 'disc')));
      await pending;
      try {
        const stored = await tx(db, ['chunks'], 'readonly', t => t.objectStore('chunks').getAll());
        if (ok && stored.length === meta.chunks) return { data: new Blob(stored), kept: true };
        const all = stored.concat(fallback.map(([, b]) => b));
        await quiet(tx(db, ['disc', 'chunks', 'cache'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); t.objectStore('cache').clear(); }));
        return { data: new Blob(all), kept: false };
      } catch { return { data: new Blob(fallback.map(([, b]) => b)), kept: false }; }
      finally { db.close(); }
    },
    abort() { ok = false; queue.length = 0; pending.finally(() => { tx(db, ['disc', 'chunks', 'cache'], 'readwrite', t => { t.objectStore('disc').delete('disc'); t.objectStore('chunks').clear(); t.objectStore('cache').clear(); }).catch(() => {}).finally(() => db.close()); }); }
  };
}
