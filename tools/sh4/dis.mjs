// dis.mjs <addr> [count] : raw disassembly
import { decode, text } from './decode.mjs'; import * as I from './image.mjs';
let a = parseInt(process.argv[2], 16), n = +(process.argv[3] ?? 40);
for (; n--; a += 2) { const op = I.u16(a); console.log(I.hex(a), op.toString(16).padStart(4, '0'), text(decode(op), a, (t, w) => w === 'l' ? '=0x' + I.hex(I.u32(t)) : '=' + I.s16(t))); }
