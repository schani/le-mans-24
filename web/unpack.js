// Unpacks the archive with the disc image in the background: { file } from the page, or { url, size, name } from the local server. Answers { part } while at work, then { extents, data, kept } or { error }.
import { openArchive } from './archive.js'; import { keepDisc } from './keep.js'; import { writer } from './kept.js';
const answer = async (u, how) => { const r = await fetch(u, how); if (!r.ok) throw new Error(`${u} could not be loaded (${r.status}).`); return r; };
onmessage = async ({ data: { file, url, size, name } }) => { let wP = null, w = null; try {
  const read = async (o, n) => { if (url) return new Uint8Array(await (await answer(url, { headers: { Range: `bytes=${o}-${o + n - 1}` } })).arrayBuffer()); try { return new Uint8Array(await file.slice(o, o + n).arrayBuffer()); } catch (e) { throw new Error(`The file could not be read: ${e.message}`); } };
  let mod; const lzma = () => mod ??= answer(new URL('data/lzma.wasm', import.meta.url)).then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)); let told = 0;
  const fallback = []; let q = Promise.resolve();
  const onChunk = (i, b) => { wP ??= writer().then(x => { w = x; return x; }); q = q.then(() => wP).then(x => x ? x.put(i, b) : fallback.push(b)); };
  const { extents, parts } = await keepDisc(await openArchive({ size: file?.size ?? size, read }, lzma), part => { const t = performance.now(); if (t - told > 80) { told = t; postMessage({ part }); } }, { blob: true, onChunk });
  await q;
  if (w) { const res = await w.finish({ name: file?.name ?? name, extents, chunks: parts.length }); w = null; parts.length = 0; postMessage({ extents, data: res.data, kept: res.kept }); }
  else { const data = new Blob(fallback.length ? fallback : parts); fallback.length = parts.length = 0; postMessage({ extents, data, kept: false }); }
} catch (e) { (w ? Promise.resolve(w) : wP)?.then(x => x?.abort()); console.error(e); postMessage({ error: e.message }); } };
