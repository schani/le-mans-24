// Local web server for the game: node web/serve.mjs [folder with the disc image] [port]
// Sends the headers that shared memory needs, and offers a .cue/.gdi image found in the folder (default: the one above web/) to the page.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { pipeline } from 'node:stream';
const web = import.meta.dirname, disc = path.resolve(process.argv[2] ?? path.join(web, '..')), port = +(process.argv[3] ?? 8024);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
const images = () => { try { const l = fs.readdirSync(disc); return l.some(f => /\.(cue|gdi)$/i.test(f)) ? l.filter(f => /\.(cue|gdi|bin|raw)$/i.test(f) && fs.statSync(path.join(disc, f)).isFile()).map(name => ({ name, size: fs.statSync(path.join(disc, name)).size })) : []; } catch { return []; } };
export const server = http.createServer((q, s) => {
  const head = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store' }; let p; try { p = decodeURIComponent(new URL(q.url, 'http://x').pathname); } catch { s.writeHead(400); return s.end(); }
  if (p === '/disc/') { s.writeHead(200, { ...head, 'Content-Type': 'application/json' }); return s.end(JSON.stringify(images())); }
  let f; if (p.startsWith('/disc/')) { const n = p.slice(6); if (!images().some(i => i.name === n)) { s.writeHead(404, head); return s.end(); } f = path.join(disc, n); } else { f = path.join(web, p.endsWith('/') ? p + 'index.html' : p); if (!f.startsWith(web + path.sep) || path.basename(f) === 'serve.mjs' || !fs.existsSync(f) || !fs.statSync(f).isFile()) { s.writeHead(404, head); return s.end('Not found'); } }
  const size = fs.statSync(f).size, type = TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream', m = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range ?? '');
  if (m) { const a = +m[1], b = Math.min(+m[2], size - 1); if (a > b) { s.writeHead(416, head); return s.end(); } s.writeHead(206, { ...head, 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 }); return pipeline(fs.createReadStream(f, { start: a, end: b }), s, () => {}); }
  s.writeHead(200, { ...head, 'Content-Type': type, 'Content-Length': size }); pipeline(fs.createReadStream(f), s, () => {}); });
server.keepAliveTimeout = 600000; // (a connection closed while the browser is about to use it would look like a disc error)
if (process.argv[1] === import.meta.filename) server.listen(port, '127.0.0.1', () => { const i = images(); console.log(`Open http://localhost:${port}/\n` + (i.length ? `Disc image: ${i.find(f => /\.(cue|gdi)$/i.test(f.name)).name}` : `No disc image in ${disc}: choose the files in the page.`)); });
