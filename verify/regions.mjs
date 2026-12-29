// regions.mjs: memory that is not state of the race: free memory, work areas of the console's system software (which my hardware layer replaces), time measurements, and sound that depends on when the
// sound chip finishes. Everything not listed here has to be identical.
const h = x => (x >>> 0).toString(16);
const FIXED = [ // [from, to (exclusive), what]
  [0x8c20bb30, 0x8c20d440, 'sound library: streaming state (depends on the time since loading)'],
  [0x8c220154, 0x8c220158, 'system: timer'],
  [0x8c2343a0, 0x8c234bc8, 'graphics library: buffers in flight'],
  [0x8c23d418, 0x8c23d434, 'system: disc'], [0x8c23d890, 0x8c23d894, 'system: disc'],
  [0x8c2404a0, 0x8c25a000, 'system: controller port and disc'],
  [0x8c29b5e8, 0x8c29b60c, 'renderer: picture counters, interrupt handle'], [0x8c29b658, 0x8c29b674, 'renderer: time measurement'], [0x8c29b6a8, 0x8c29b6ac, 'renderer: pictures drawn since power-on (the loading bar redraws by elapsed time)'], [0x8c29b6c8, 0x8c29b6cc, 'renderer: pictures drawn since power-on'], [0x8c29b6f4, 0x8c29b6f8, 'renderer: time measurement'],
  [0x8c2ab288, 0x8c2ab28c, 'disc: the request being served'], [0x8c2ab270, 0x8c2ab274, 'interrupt handle'], [0x8c2ab318, 0x8c2ab338, 'time measurement'],
  [0x8c2b5284, 0x8c2b5314, 'sound library: ring of reports of the sound chip'], [0x8c2b5314, 0x8c2b5414, 'sound library: command blocks not yet confirmed by the sound chip'], [0x8c2b6620, 0x8c2b6a60, 'sound library: voices'],
  [0x8c2bab28, 0x8c2bab84, 'system: kind of the last reply of everything on the controller bus except the first controller itself; depends on when a reply arrives, never read by the game'],
  [0x8c2b8790, 0x8c2b9984, 'system: controller port'], [0x8c2ba504, 0x8c2ba600, 'system'], [0x8c2bae60, 0x8c2c0294, 'system: tasks, interrupts, sound chip access'],
  [0x8c2c6e50, 0x8c2c9f80, 'graphics library'], [0x8c2ca0d0, 0x8c2ca23c, 'graphics library: picture areas'],
];
const ptr = (R, a) => R[(a & 0xffffff) >> 2] >>> 0;
export function regions(R) { // -> function: address -> what it belongs to, or null = has to be identical
  const L = FIXED.map(([f, t, w]) => [f, t, w]); const add = (a, n, w) => { if (a >= 0x8c2d0000 && a < 0x8d000000) L.push([a, a + n, w]); };
  // heap: [previous header][size, negative = in use] data...
  const size = a => -(R[(a - 4 & 0xffffff) >> 2] | 0), real = new Set(); const block = (a, w) => { if (real.has(a)) add(a, size(a), w); }; // only real blocks: pointers can also lead into the middle of one
  const used = []; let a = 0x8c2d1ac8, n = 0; for (;;) { const z = R[(a + 4 & 0xffffff) >> 2] | 0; if (z === 0x7fffffff) break; if (z > 0) L.push([a + 8, a + 8 + z, 'free memory']); else { used.push(a + 8); real.add(a + 8); } const b = a + 8 + Math.abs(z); if (++n > 1e6 || b >= 0x8d000000 || ptr(R, b) !== a) throw new Error('heap damaged at ' + h(a)); a = b; }
  block(ptr(R, 0x8c26c350), 'profiler: time measurement');
  block(ptr(R, 0x8c29b638), 'renderer: state blocks (inherit the colour of whatever was drawn last while loading)');
  for (const p of [0x8c23f488, 0x8c29b578, 0x8c29b598, 0x8c29b5b8, 0x8c29b5d8, 0x8c2ab308]) block(ptr(R, p), 'profiler: time measurement');
  const dev = ptr(R, 0x8c23ddc0); if (dev) { block(dev, 'renderer: settings of the last drawing'); add(ptr(R, dev + 8) + 0x198, 4, 'renderer: texture of the last drawing'); }
  const mgr = ptr(R, 0x8c2b7580), node = n => { block(n, 'collision sounds (depend on when the sound chip has finished the previous one)'); block(ptr(R, n + 0x5c), 'collision sounds'); };
  block(mgr, 'collision sounds'); for (let o = 8; o < 0x74; o += 4) { const n = ptr(R, mgr + o); if (n > 0x8c2d0000 && ptr(R, n) === 0x8c1f1400) node(n); } for (let o = 0x74; o < size(mgr); o += 4) { const n = ptr(R, mgr + o); if (n > 0x8c2d0000 && n < 0x8d000000) block(n, 'collision sounds'); }
  for (const b of used) { const v = ptr(R, b); if (v === 0x8c1effb0) { add(b + 0xc4, 4, 'sound device: number of playing voices'); } else if (v === 0x8c1effbc) add(b + 0x3e0, 4, 'music stream position'); else if (v === 0x8c1e8684) block(b, 'frame rate display: time measurement'); else if (v === 0x8c1e8728) { add(b + 0x64, 4, 'frame rate display: time measurement'); add(b + 0x6c, 4, 'frame rate display: time measurement'); } else if (v === 0x8c1ea684) { add(b + 0x44, 4, 'renderer: fog table (worked out when a picture is drawn)'); add(b + 0x94, 0x1b8, 'renderer: fog table (worked out when a picture is drawn)'); } else if (v === 0x8c1ec45c) add(b + 0x5e8, 8, 'time of creation'); else if (v === 0x8c1ed104) { const w = 'disc: how far DATA.ZIP has been read ahead when the last file was complete (depends on the speed of the drive)'; add(b + 4, 4, 'file handle'); add(b + 0xc, 4, w); add(b + 0x14, 4, w); block(ptr(R, b + 0x2c), w); } else if (size(b) === 0xb10 && (ptr(R, b) & 0xffff0000) !== 0x8c1e0000 && ptr(R, b + 4) === 0x40) block(b, 'system: folder table'); }
  L.sort((x, y) => x[0] - y[0]); const m = []; for (const r of L) m.push(r);
  // polygon headers for the graphics chip (32 bytes, type 4): the red, green and blue values of the base colour come from the state blocks above; without a base colour (colour type 0, 1 or 3) the second half is not used at all
  const face = x => { const o = x >>> 2 & 7; if (o < 4) return false; const b = (x & 0xffffe0) >> 2, p = R[b]; if (p >>> 29 === 4) return (p >> 4 & 3) !== 2 || o > 4;
    if (p >>> 29 !== 7 || o < 5) return false; // corner of a polygon: with 16-bit texture coordinates and four separate colour values, words 5-7 are unused and keep what the work area held before (an inherited colour)
    for (let q = b - 8; q > b - 8 * 400 && q >= 0; q -= 8) { const h = R[q]; if (h >>> 29 === 4) return (h >> 4 & 3) === 1 && (h & 9) === 9 && (b - q >> 3) % 2 === 1; } return false; };
  let i = 0; return x => { if (i && x < m[i - 1][0]) i = 0; while (i < m.length && x >= m[i][1]) i++; return i < m.length && x >= m[i][0] ? m[i][2] : x >= 0x8cef0000 && face(x) ? 'renderer: polygon colour inherited while loading' : null; };
}
