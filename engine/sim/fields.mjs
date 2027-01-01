// The table of the fields of sim.h that JavaScript reads -> web/simfields.js: for every structure its size and, per field, [name, first number, how many numbers (0: a single one), structure]. All of them consist of f64 only.
import { existsSync, readFileSync, writeFileSync } from 'fs'; const here = new URL('.', import.meta.url).pathname;
let text = readFileSync(here + 'sim.h', 'utf8'); text = text.slice(text.indexOf('// ---- FOR THE OUTSIDE'), text.indexOf('// ---- END OF THE OUTSIDE')).replace(/\/\/.*$/gm, '');
const size = { f64: 1, V3: 3, Q: 4 }, count = n => /^\d+$/.test(n) ? +n : { WHEELS: 4, CARS: 24 }[n], all = {};
for (const [, name, body] of text.matchAll(/struct (\w+) \{([^}]*)\}/g)) { let at = 0; const list = [];
  for (const line of body.split(';')) { const m = /^\s*(\w+)\s+([\s\S]+)$/.exec(line); if (!m) continue; const [, type, names] = m; if (!size[type]) throw Error(`${name}: ${type}`);
    for (const one of names.split(',')) { const [, field, many] = /^\s*(\w+)\s*(?:\[(\w+)\])?/.exec(one), n = many ? count(many) : 1, whole = size[type] * n; list.push([field, at, type === 'f64' && !many ? 0 : type in all ? n : whole, ...type in all ? [type] : []]); at += whole; } }
  size[name] = at; all[name] = { size: at, fields: list }; }
const js = '// made by engine/sim/fields.mjs from engine/sim/sim.h: where the numbers of the new simulation lie\nexport const FIELDS = {\n' + Object.entries(all).map(([n, s]) => `  ${n}: { size: ${s.size}, fields: ${JSON.stringify(s.fields)} },`).join('\n') + '\n};\n';
const to = here + '../../web/simfields.js'; if (!existsSync(to) || readFileSync(to, 'utf8') !== js) writeFileSync(to, js); // (tests build too, while pages read it) export { all };
