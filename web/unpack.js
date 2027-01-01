// Unpacks the archive with the disc image in the background: { file } from the page, or { url, size } from the local server. Answers { part } while at work, then { extents, data } or { error }.
import { openArchive } from './archive.js'; import { keepDisc } from './keep.js';
const answer = async (u, how) => { const r = await fetch(u, how); if (!r.ok) throw new Error(`${u} could not be loaded (${r.status}).`); return r; };
onmessage = async ({ data: { file, url, size } }) => { try {
  const read = async (o, n) => { if (url) return new Uint8Array(await (await answer(url, { headers: { Range: `bytes=${o}-${o + n - 1}` } })).arrayBuffer()); try { return new Uint8Array(await file.slice(o, o + n).arrayBuffer()); } catch (e) { throw new Error(`The file could not be read: ${e.message}`); } };
  let mod; const lzma = () => mod ??= answer(new URL('data/lzma.wasm', import.meta.url)).then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)); let told = 0;
  const { extents, parts } = await keepDisc(await openArchive({ size: file?.size ?? size, read }, lzma), part => { const t = performance.now(); if (t - told > 80) { told = t; postMessage({ part }); } }, { blob: true }); const data = new Blob(parts); parts.length = 0; postMessage({ extents, data });
} catch (e) { console.error(e); postMessage({ error: e.message }); } };
