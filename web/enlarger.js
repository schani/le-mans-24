// Worker that enlarges textures and packs them for the graphics card, with engine/enlarge/enlarge.cpp. Finished ones are kept in the browser (IndexedDB), so that the work is done only once.
import { decode } from './render.js';
let x, numbers, ready, httpStore, idb = null, idbReady = false, idbKeys = null; const DB = 'le-mans-textures', VERSION = 1;
const memory = () => new Uint8Array(x.memory.buffer);
const mipBytes = (W, H, bc1) => { let n = 0; for (let w = W, h = H;;) { n += (w + 3 >> 2) * (h + 3 >> 2) * (bc1 ? 8 : 16); if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); } return n; };
// open IndexedDB asynchronously without ever blocking worker startup or first-frame quick placeholders
function openIDB(keys) { if (keys) idbKeys = new Set(keys); if (typeof indexedDB === 'undefined') { idbReady = true; return; } const q = indexedDB.open(DB, 1); q.onupgradeneeded = () => q.result.createObjectStore('bc3'); q.onerror = () => { idbReady = true; }; q.onsuccess = () => { idb = q.result; if (idbKeys) { idbReady = true; return; } try { const t = idb.transaction('bc3', 'readonly'), r = t.objectStore('bc3').getAllKeys(); t.oncomplete = () => { idbKeys = new Set(r.result); idbReady = true; }; t.onerror = t.onabort = () => { idbReady = true; }; } catch { idbReady = true; } }; }
const idbGetMany = (keys, capMs = 0) => new Promise(res => { if (!idb || !keys.length) return res(new Map()); const out = new Map(); let done = false; const fin = () => { if (!done) { done = true; res(out); } }; const tm = capMs ? setTimeout(fin, capMs) : 0; try { const t = idb.transaction('bc3', 'readonly'), s = t.objectStore('bc3'); for (const k of keys) { if (idbKeys && !idbKeys.has(k)) continue; const r = s.get(k); r.onsuccess = () => { if (r.result) out.set(k, r.result); }; } t.oncomplete = t.onerror = t.onabort = () => { clearTimeout(tm); fin(); }; } catch { clearTimeout(tm); fin(); } });
const idbPut = (k, v) => { if (!idb) return; if (idbKeys) idbKeys.add(k); try { const t = idb.transaction('bc3', 'readwrite'); t.objectStore('bc3').put(v, k); } catch {} };
async function start(m) { if (m.wasm) x = (await WebAssembly.instantiate(m.wasm, {})).exports; else for (const n of ['enlarge', 'enlarge-plain']) try { x = (await WebAssembly.instantiate(await (await fetch(new URL(`data/${n}.wasm`, import.meta.url))).arrayBuffer(), {})).instance.exports; break; } catch { /* no relaxed SIMD: the other one */ }
  if (m.store) httpStore = { get: async k => { const r = await fetch(m.store + k); return r.ok ? r.arrayBuffer() : null; }, put: (k, v) => fetch(m.store + k, { method: 'PUT', body: v }) }; else openIDB(m.keys); }
const through = async (data, by) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(by)).arrayBuffer());
function network(bin) { if (numbers) return numbers; return numbers = (async () => { const f = new Uint8Array(bin ?? await (await fetch(new URL('data/enlarge.bin', import.meta.url))).arrayBuffer()), m = x.alloc(f.length + 16); memory().set(f, m); if (x.init(m, f.length / 2) !== 34) throw new Error('enlarge.bin does not fit'); })(); }
// convert cached opaque BC3 <-> BC1 losslessly inside WASM so the painter thread never runs toBC1
function adapt(data, W, H, bc1, holes) { const need1 = !!bc1 && !holes, b1 = mipBytes(W, H, true), b3 = mipBytes(W, H, false); if (need1 && data.length === b1 || !need1 && data.length === b3) return data; if (need1 && data.length === b3 && x.toBC1) { const m = x.mark(), s = x.alloc(b3), d = x.alloc(b1); memory().set(data, s); const n = x.toBC1(s, b3, d), out = memory().slice(d, d + n); x.release(m); return out; } if (!need1 && !holes && data.length === b1 && x.fromBC1) { const m = x.mark(), s = x.alloc(b1), d = x.alloc(b3); memory().set(data, s); const n = x.fromBC1(s, b1, d), out = memory().slice(d, d + n); x.release(m); return out; } return null; }
// decode raw VRAM (for car textures), bleed transparent fringes, and compute the exact cache key inside the worker
function prepare(m) {
  let px = m.px, w = m.w, h = m.h, holes = !!m.holes, bc1 = !!m.bc1, needBleed = !!m.needBleed, forceOpaque = !!m.forceOpaque;
  if (!px && m.raw) { const dec = decode(m.raw, m.tsp, m.tcw & ~0x1fffff, { palette: m.pal, palFormat: m.palFormat, textControl: m.textControl }); px = dec.out; w = dec.w; h = dec.h; holes = false; for (let i = 0; i < px.length; i++) if (px[i] >>> 24 < 255) { holes = true; break; } bc1 = !holes && !!m.allowBC1; needBleed = holes; forceOpaque = false; }
  const n = w * h, mk = x.mark(), a = x.alloc(n * 4);
  memory().set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), a);
  if (forceOpaque) { const u = new Uint32Array(x.memory.buffer, a, n); for (let i = 0; i < n; i++) u[i] |= 0xff000000; }
  else if (needBleed && x.bleed) x.bleed(a, w, h);
  let key = m.key;
  if (!key) { const ho = x.alloc(8); x.hashKey(a, n, ho); const hv = new Uint32Array(x.memory.buffer, ho, 2); key = [VERSION, w, h, m.W, m.H, m.mu, m.mv, holes ? 1 : 0, hv[0].toString(36), hv[1].toString(36)].join('-'); }
  return { mk, a, w, h, holes, bc1, key };
}
// px already loaded at WASM address `a` (w x h texels). Result: W x H texels and all smaller sizes, BC3 or BC1
function workFrom(a, { w, h, mu, mv, W, H }, sharp, holes, bc1) {
  const down2 = sharp && x.enlargeTo && W === w * 2 && H === h * 2, ow = down2 ? W : w * 4, oh = down2 ? H : h * 4;
  const b = x.alloc(ow * oh * 4);
  if (sharp) { if (x.enlargeTo) x.enlargeTo(a, b, w, h, W, H, mu, mv, holes ? 1 : 0); else x.enlarge(a, b, w, h, mu, mv, holes ? 1 : 0); }
  else x.quick(a, b, w, h, mu, mv);
  let c = b;
  if (ow !== W || oh !== H) { c = x.alloc(W * H * 4); x.resize(b, ow, oh, c, W, H); }
  const o = x.alloc(W * H * 2 + 1024), mode = sharp ? (bc1 && !holes ? 2 : holes ? 0 : 1) : (4 | (bc1 && !holes ? 2 : holes ? 0 : 1));
  const n = x.packMode ? x.packMode(c, W, H, o, mode) : x.pack(c, W, H, o);
  return memory().slice(o, o + n);
}
const queue = []; let busy = false, startReady, startDone;
startReady = new Promise(r => { startDone = r; });
async function run() {
  if (busy) return; busy = true;
  try {
    await startReady; await ready;
    while (queue.length) {
      // batch consecutive non-sharp (`first`) jobs so IDB reads use one transaction (capped so a slow store never holds up frame 1) and HTTP/inflate overlap
      if (!queue[0].sharp && (httpStore || idbReady && idb)) {
        const batch = []; while (queue.length && !queue[0].sharp) batch.push(queue.shift());
        const preps = [], hitKeys = [];
        for (const m of batch) {
          if (m.key && !m.needBleed && !m.forceOpaque) {
            preps.push({ m, w: m.w, h: m.h, holes: !!m.holes, bc1: !!m.bc1, key: m.key, buf: null });
            if (!httpStore && (!idbKeys || idbKeys.has(m.key))) hitKeys.push(m.key);
          } else {
            const p = prepare(m);
            const buf = memory().slice(p.a, p.a + p.w * p.h * 4); x.release(p.mk);
            preps.push({ m, ...p, buf });
            if (!httpStore && (!idbKeys || idbKeys.has(p.key))) hitKeys.push(p.key);
          }
        }
        const rawMap = !httpStore && hitKeys.length ? await idbGetMany(hitKeys, 40) : null;
        await Promise.all(preps.map(async p => {
          const { m, w, h, holes, bc1, key, buf } = p;
          try {
            let data = null, sharp = false;
            const z = httpStore ? await httpStore.get(key).catch(() => null) : rawMap?.get(key) ?? null;
            if (z) { const dec = await through(z, new DecompressionStream('deflate-raw')).catch(() => null); if (dec) { data = adapt(dec, m.W, m.H, bc1, holes); sharp = !!data; } }
            if (!data && !m.onlySharp) {
              if (buf) { const mk = x.mark(), a = x.alloc(buf.length); memory().set(buf, a); data = workFrom(a, { w, h, mu: m.mu, mv: m.mv, W: m.W, H: m.H }, false, holes, bc1); x.release(mk); }
              else { const pr = prepare(m); data = workFrom(pr.a, { w: pr.w, h: pr.h, mu: m.mu, mv: m.mv, W: m.W, H: m.H }, false, pr.holes, pr.bc1); x.release(pr.mk); }
            }
            postMessage({ id: m.id, data, sharp, bc1, holes, key }, data ? [data.buffer] : []);
          } catch (e) { postMessage({ id: m.id, error: e.message }); }
        }));
        continue;
      }
      const m = queue.shift();
      try {
        const p = prepare(m);
        let data = null, sharp = !!m.sharp;
        if (!sharp) {
          if (!m.onlySharp) data = workFrom(p.a, { w: p.w, h: p.h, mu: m.mu, mv: m.mv, W: m.W, H: m.H }, false, p.holes, p.bc1);
          x.release(p.mk);
        } else {
          // if IDB was still opening or timed out during the first pass, check it before running the neural network
          let z = null;
          if (!httpStore && idb && (!idbKeys || idbKeys.has(p.key))) z = (await idbGetMany([p.key])).get(p.key) ?? null;
          if (z) { const dec = await through(z, new DecompressionStream('deflate-raw')).catch(() => null); if (dec) data = adapt(dec, m.W, m.H, p.bc1, p.holes); }
          if (!data) {
            const buf = memory().slice(p.a, p.a + p.w * p.h * 4); x.release(p.mk);
            await network(m.bin);
            const mk = x.mark(), a = x.alloc(buf.length); memory().set(buf, a);
            data = workFrom(a, { w: p.w, h: p.h, mu: m.mu, mv: m.mv, W: m.W, H: m.H }, true, p.holes, p.bc1);
            x.release(mk);
            // store opaque textures as BC1 in IDB (half the bytes & half the deflate/inflate cost); keep full data for HTTP test store
            let toStore = data;
            if (!httpStore && !p.holes && !p.bc1 && x.toBC1) toStore = adapt(data, m.W, m.H, true, false) ?? data;
            through(toStore, new CompressionStream('deflate-raw')).then(c => httpStore ? httpStore.put(p.key, c) : idbPut(p.key, c)).catch(() => {});
          } else x.release(p.mk);
        }
        postMessage({ id: m.id, data, sharp, bc1: p.bc1, holes: p.holes, key: p.key }, data ? [data.buffer] : []);
      } catch (e) { postMessage({ id: m.id, error: e.message }); }
    }
  } finally { busy = false; if (queue.length) run(); }
}
onmessage = ({ data: m }) => { if (m.start) { ready = start(m); startDone(); return; } if (m.keys) { idbKeys = new Set(m.keys); if (idb) idbReady = true; return; } queue.push(m); run(); };
