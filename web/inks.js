// The inks of the poster look (poster.js): for every circuit its own set, so that each race looks like another poster of the same series. What things of the world are printed with which ink stands in NAMES;
// cars, people and advertisements keep their own colours and are only shaded with the track's ink.
export const NAMES = ['SKY0', 'SKY1', 'SKY2', 'SOL', 'CLOUD', 'ROAD', 'ROAD2', 'STROKE', 'ROADB', 'ROADC', 'FIELD', 'FIELD2', 'BLADE', 'FIELDB', 'FIELDC', 'LEAF', 'LEAFB', 'LEAFC', 'WALL', 'WALL2', 'WALLC', 'SOIL', 'SOILC', 'FAR', 'DARK', 'SHADE', 'NIGHT0', 'NIGHT1', 'NIGHT2', 'NIGHT3', 'NIGHT4', 'NIGHT5', 'GRAIN'];
// sky from the horizon up (3), sun, clouds | road: lit, patches, strokes, half lit, in the shade | grass: lit, patches, blades, half lit, shade | trees: lit, half, shade | walls: lit, stains, shade | sand: lit, shade | far away, lines and darkest shade, what shade does to other colours (a factor)
// by night: sky from the horizon up (3) and what no lamp reaches, from dark to bright (3); last, if given: red: how far the bands of the sky run into each other, in grains (ff: all the way)
const SETS = {
  pop: ['Popsicle', 'ffd6e4 ff8052 2f52f4 ffe552 fff0f4  20246f 353ba8 ffe552 1a1d5c 100f42  ff5690 e4367e ffc6dc 8f2ea4 402294  00b094 0a7674 121c60  fff7ea ffcebe 5e38ac  ffdf9a c0443c  9e6ee4 14114a 8458b0 ff5690 5a2ab0 131048 15124e 4c36b8 ffb4d4 ff0000'],
  miami: ['Miami', 'ffe5c6 ffa3b8 9d90f4 ff7566 fff3f6  423f96 5e5bbe ffa3b8 38357f 252262  35c8bb 1fa8a4 b0f2e0 2c74a2 30478c  ff80ac bb4c94 3c2c7c  fff6ea ffd4cc 6d58b4  ffe0b8 b05f86  ba9eec 261c60 7870b8 ff7eb0 5a4bc8 1c1658 1a1450 4b45b0 c4b8ff ff0000'],
  cobalt: ['Cobalt on white', 'fbf8f0 f0eee8 d3daf6 2f49e4 ffffff  e4e6f2 cbd1f0 2f49e4 b9c2ee 6777dd  faf7ef dde1f6 7386ec b0baee 6272dc  5064e8 3045cc 18237f  fffef8 dfe2f2 6272dc  f3ecd8 8f9be4  bec7f0 161f72 6c7ce0 5a6cf0 2a3ed0 141d78 18237f 4659e0 e8ebfb a00000'],
  gold: ['Black and gold', 'ffecb8 dca032 2e1d0c fff8e0 f2c870  211912 382a1d f4b942 1a130d 0e0a06  91601c 704715 f8d684 442c12 26190c  ce8c2e 704616 160f08  fff3d4 dfba7e 4e351a  f4d48e 6e4518  94692c 0e0a06 80684a e0a030 5a3a12 120c07 150f09 6a4a1c f0cc80 ff0000'],
  magma: ['Magma', 'ffe3a8 ff6f1e 8f1013 fff4d2 ffb070  2c1215 451a18 ff7d1e 220d10 13070a  bd2812 86160f ffb74e 560f14 300910  ff6224 931d13 1f080c  ffebcd e3a676 501717  ffc57a 7a1c10  ad361c 160608 94483c ff5a14 6a0f10 18060a 1c090c 7a2114 ffb27a ff0000'],
  infrared: ['Infrared', 'def2ea 67bec8 21738f fff6e0 fbfffb  324e60 4a7082 ffb8cc 2a4252 182c3a  f36090 dc4079 ffbcd0 922a62 521a48  e63c74 b42560 3e1240  fdf8f0 d6cfc8 4c5a72  f6d8cc 9a4a62  88a8b8 14222e 8c6a86 e04a84 4a2a6a 101a34 121e38 5a3a78 e8b4d0 c00000'],
  classic: ['Red sun', 'eda32b e76a26 d43a22 eda32b f7e8c6  5a2a69 7b3560 e76a26 4c2459 1c1a3c  eda32b e76a26 f3cf8c 7b3560 4c2459  eda32b bb4b28 1c1a3c  f7e8c6 c9ad8a 4c2459  f3cf8c 8a2430  7b3560 1c1a3c 755480 7b3560 4c2459 1c1a3c 14133a 433f86 a59bcf'], // the first draft; no circuit has it
};
const parse = t => [...t.trim().split(/\s+/), '000000'].slice(0, NAMES.length).flatMap(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)), INKS = Object.fromEntries(Object.entries(SETS).map(([n, [, t]]) => [n, new Float32Array(parse(t))]));
// for the menu: every set can also be printed on any other track
export const CHOICE = Object.entries(SETS).map(([value, [text]]) => ({ value, text }));
// the tracks, known by how many pieces they have: Le Mans, Bugatti, Brno; Donington long, short; Catalunya long, short; Suzuka long, short, medium
const TRACKS = { 6160: 'miami', 1849: 'cobalt', 1983: 'infrared', 1621: 'gold', 1614: 'gold', 2589: 'magma', 2141: 'magma', 1561: 'pop', 936: 'pop', 1000: 'pop' };
export const inksFor = (pieces, name) => INKS[name] ?? INKS[TRACKS[pieces]] ?? INKS.classic;
