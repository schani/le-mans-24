// Copies the page to dist/client/game, where `fling push` picks it up. Nothing but the files of web/: disc images stay where they are.
import fs from 'node:fs'; import path from 'node:path';
const web = path.resolve(import.meta.dirname, '../web'), out = path.resolve(import.meta.dirname, 'dist/client/game'), KINDS = new Set(['.html', '.css', '.js', '.wasm', '.gz', '.bin', '.jpg', '.LICENSE']);
fs.rmSync(path.dirname(out), { recursive: true, force: true }); let n = 0, size = 0;
for (const f of fs.readdirSync(web, { recursive: true, withFileTypes: true })) { if (!f.isFile() || !KINDS.has(path.extname(f.name))) continue; const from = path.join(f.parentPath, f.name), to = path.join(out, path.relative(web, from)); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); n++; size += fs.statSync(to).size; }
if (size > 20e6) throw new Error(`${(size / 1e6).toFixed(1)} MB: that is more than the page. Is there a disc image in web/?`); console.log(`${n} files, ${(size / 1e6).toFixed(1)} MB`);
