// Node harness for the native engine: opens the disc image synchronously. usage: node engine/node.mjs [frames]
import fs from 'node:fs'; import path from 'node:path'; import { openDisc } from '../web/disc.js'; import { Engine } from '../web/engine.js'; import { sinTable } from '../verify/fsca.mjs';
export const root = path.resolve(import.meta.dirname, '..');
export const nodeDisc = (dir = process.env.DISC ?? root) => openDisc(fs.readdirSync(dir).filter(f => /\.(cue|bin)$/.test(f)).map(name => { const fd = fs.openSync(path.join(dir, name)); return { name, size: fs.fstatSync(fd).size, read(o, n) { const b = new Uint8Array(n); const k = fs.readSync(fd, b, 0, n, o); return b.subarray(0, k); } }; }));
export async function boot(opts = {}) { return new Engine({ wasm: fs.readFileSync(root + '/build/engine.wasm'), disc: await nodeDisc(), sinTable: sinTable(), ...opts }).init(); }
if (process.argv[1] === import.meta.filename) { const e = await boot({ trace: true }); try { e.run(); } catch (x) { console.log(String(x.stack).split('\n').slice(0, 30).join('\n').slice(0, 3500)); } }
