import fs from 'node:fs'; import path from 'node:path';
export const root = path.resolve(import.meta.dirname, '../..');
export const BASE = 0x8c010000;
export const bin = fs.readFileSync(path.join(root, 'build/disc/LEMANS24.BIN'));
export const END = BASE + bin.length;
export const inImg = a => a >= BASE && a < END;
export const u16 = a => bin.readUInt16LE(a - BASE), u32 = a => bin.readUInt32LE(a - BASE), s16 = a => bin.readInt16LE(a - BASE), f32 = a => bin.readFloatLE(a - BASE), u8 = a => bin[a - BASE];
export const cstr = a => { let e = a - BASE; const s = e; while (bin[e]) e++; return bin.toString('latin1', s, e); };
export const hex = a => (a >>> 0).toString(16).padStart(8, '0');

// Code lives in two sections: the game + most libraries, and (after the initialised data) the platform libraries (Shinobi, Kamui, C runtime).
export const CODE1 = [BASE, 0x8c1ccc98], CODE2 = [0x8c216700, 0x8c23bc00];
export const isCodeA = a => (a >= CODE1[0] && a < CODE1[1]) || (a >= CODE2[0] && a < CODE2[1]);
