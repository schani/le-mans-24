// codediff.mjs: which words of the program's code were modified while running (self-modifying code)? env as live.mjs
import { live, Stop } from './live.mjs'; import * as I from '../tools/sh4/image.mjs'; import { hex } from '../web/engine.js'; import fs from 'node:fs'; import { padAt } from './live.mjs';
const env = process.env, v = await live({ frames: +(env.FRAMES ?? 900), checks: 0, engine: env.INI ? { overrides: { '/LEMANS.INI': new Uint8Array(fs.readFileSync(env.INI)) } } : {} }); try { v.e.run(); } catch (e) { if (!(e instanceof Stop)) throw e; }
for (const [a, b] of [[0x8c010000, 0x8c1ccc98], [0x8c216700, 0x8c23bc00]]) for (let p = a; p < b; p += 4) if (v.e.r32(p) !== I.u32(p)) console.log(hex(p), 'image', hex(I.u32(p)), 'now', hex(v.e.r32(p)));
