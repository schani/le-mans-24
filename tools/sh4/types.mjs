// Type / name database (build-time knowledge recovered by hand). Parsed from re/types.txt and re/names.txt
import fs from 'node:fs'; import * as I from './image.mjs'; import { db } from './ir.mjs';
export const types = new Map(); // name -> {name,size,base,fields:[{off,name,ty,count}]}
export const fns = new Map(); // addr -> {name, cls, args:[{ty,name}], ret, frame}
export const globals = new Map(); // addr -> {name, ty}
const rd = f => { try { return fs.readFileSync(I.root + '/re/' + f, 'utf8'); } catch { return ''; } };
let cur = null;
for (let l of rd('types.txt').split('\n')) { l = l.replace(/\/\/.*$/, '').trim(); if (!l) continue; let m;
  if ((m = l.match(/^struct (\w+)\s+(0x[0-9a-f]+|\d+)(?:\s*:\s*(\w+))?\s*\{?$/i))) { cur = { name: m[1], size: Number(m[2]), base: m[3], fields: [] }; types.set(m[1], cur); }
  else if (l === '}') cur = null;
  else if (cur && (m = l.match(/^(0x[0-9a-f]+|\d+)\s+(\w+)\s+([\w*]+)(?:\[(\w+)\])?$/i))) cur.fields.push({ off: Number(m[1]), name: m[2], ty: m[3], count: m[4] ? Number(m[4]) : 0 });
  else throw new Error('types.txt: ' + l); }
for (let l of rd('names.txt').split('\n')) { l = l.replace(/\/\/.*$/, '').trim(); if (!l) continue; let m;
  if ((m = l.match(/^fn ([0-9a-f]{8}) ([\w:~]+)(?:\((.*?)\))?(?:\s*->\s*([\w*]+))?(?:\s+frame=(\S+))?$/))) fns.set(parseInt(m[1], 16), { name: m[2], args: m[3] !== undefined ? m[3].split(',').map(x => x.trim()).filter(Boolean).map(a => { const q = a.match(/^([\w*]+)\s*(\w+)?$/); return { ty: q[1], name: q[2] }; }) : null, ret: m[4], frame: m[5]?.split(';').map(x => x.split(':')).map(([o, s, t]) => [Number(o), Number(s), t]) });
  else if ((m = l.match(/^var ([0-9a-f]{8}) (\w+)(?:\s*:\s*([\w*]+)(?:\[(\w+)\])?)?$/))) globals.set(parseInt(m[1], 16), { name: m[2], ty: m[3] ?? 'i32', count: m[4] ? Number(m[4]) : 0 });
  else throw new Error('names.txt: ' + l); }
export const fnInfo = a => fns.get(a) ?? null;
// vtable membership for automatic names
export const vtOf = new Map(); for (const [va, v] of Object.entries(db.vtables)) v.fns.forEach((f, i) => { if (!vtOf.has(f)) vtOf.set(f, []); vtOf.get(f).push([v.name, i, +va]); });
export function fnName(a) { const f = fns.get(a); if (f) return f.name.replace(/::/g, '__').replace('~', 'dtor_'); return 'fn_' + I.hex(a); }
export function fnDesc(a) { const v = vtOf.get(a); return v ? v.slice(0, 4).map(([c, i]) => `${c}::v${i}`).join(', ') + (v.length > 4 ? ` +${v.length - 4}` : '') : ''; }
const SC = { f32: 4, i32: 4, u32: 4, s16: 2, u16: 2, s8: 1, u8: 1, bool: 1, char: 1 };
export const sizeOf = t => t.endsWith('*') ? 4 : SC[t] ?? types.get(t)?.size ?? 4;
// resolve offset inside struct -> { path, ty, rest }
export function fieldAt(tn, off, want) { const t = types.get(tn); if (!t) return null; let best = null;
  for (let s = t; s; s = types.get(s.base)) for (const f of s.fields) { const sz = sizeOf(f.ty) * (f.count || 1); if (off >= f.off && off < f.off + sz) { best = { f, s }; break; } }
  if (!best) return null; const { f } = best; let o = off - f.off, path = f.name; const es = sizeOf(f.ty); if (f.count) { path += `[${Math.floor(o / es)}]`; o %= es; }
  if (types.has(f.ty) && (o > 0 || (want && want !== f.ty))) { const r = fieldAt(f.ty, o, want); if (r) return { path: path + '.' + r.path, ty: r.ty, rest: r.rest }; return { path, ty: f.ty, rest: o }; }
  return { path, ty: f.ty, rest: o }; }
export const tyOf = () => null;
