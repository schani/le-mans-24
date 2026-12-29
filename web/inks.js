// The inks of the poster look (poster.js): for every circuit its own set, so that each race looks like another poster of the same series. What things of the world are printed with which ink stands in NAMES;
// cars, people and advertisements keep their own colours and are only shaded with the track's ink.
export const NAMES = ['SKY0', 'SKY1', 'SKY2', 'SOL', 'CLOUD', 'ROAD', 'ROAD2', 'STROKE', 'ROADB', 'ROADC', 'FIELD', 'FIELD2', 'BLADE', 'FIELDB', 'FIELDC', 'LEAF', 'LEAFB', 'LEAFC', 'WALL', 'WALL2', 'WALLC', 'SOIL', 'SOILC', 'FAR', 'DARK', 'SHADE', 'NIGHT0', 'NIGHT1', 'NIGHT2', 'NIGHT3', 'NIGHT4', 'NIGHT5', 'GRAIN', 'EDGE'];
// sky from the horizon up (3), sun, clouds | road: lit, patches, strokes, half lit, in the shade | grass: lit, patches, blades, half lit, shade | trees: lit, half, shade | walls: lit, stains, shade | sand: lit, shade | far away, lines and darkest shade, what shade does to other colours (a factor)
// by night: sky from the horizon up (3) and what no lamp reaches, from dark to bright (3); red: how far the bands of the sky run into each other, in grains (ff: all the way); the line where the road ends (edge.js).
// The driver must see at a glance where the road ends: so the road is always dark, and grass and sand are always clearly brighter, each in the light, half lit and in the shade
const SETS = {
  pop: ['Popsicle', 'ffd6e4 ff8052 2f52f4 ffe552 fff0f4  20246f 2e3494 c9bd6c 1a1d5c 100f42  ff5690 e4367e ffc6dc c03c9c 8a2f94  00b094 0a7674 121c60  fff7ea ffcebe 5e38ac  ffdf9a d0583c  9e6ee4 14114a 8458b0 ff5690 5a2ab0 131048 15124e 4c36b8 ffb4d4  ff0000 fffdf4'],
  miami: ['Miami', 'ffe5c6 ffa3b8 9d90f4 ff7566 fff3f6  37338c 4a46a2 ffa3b8 2c2970 1d1a52  35c8bb 1fa8a4 b0f2e0 2a98a6 2e7694  ff80ac bb4c94 3c2c7c  fff6ea ffd4cc 6d58b4  ffe0b8 c47a94  ba9eec 261c60 7870b8 ff7eb0 5a4bc8 1c1658 1a1450 4b45b0 c4b8ff  ff0000 fffaf0'],
  cobalt: ['Cobalt on white', 'fbf8f0 f0eee8 d3daf6 2f49e4 ffffff  2b43cc 3a54da 9dadf6 2034a4 16226e  faf7ef dde1f6 a3b0f3 c3cbf2 929feb  5064e8 3045cc 18237f  fffef8 dfe2f2 6272dc  f3ecd8 a6b1ec  bec7f0 161f72 6c7ce0 5a6cf0 2a3ed0 141d78 18237f 4659e0 e8ebfb  a00000 ffffff'],
  gold: ['Black and gold', 'ffecb8 dca032 2e1d0c fff8e0 f2c870  1c150f 2c2118 a87a2c 140f0a 0c0906  c98d2a ab7522 f8d684 94641f 6e4917  ce8c2e 704616 160f08  fff3d4 dfba7e 4e351a  f4d48e 96662a  94692c 0e0a06 80684a e0a030 5a3a12 120c07 150f09 6a4a1c f0cc80  ff0000 fff6dc'],
  magma: ['Magma', 'ffe3a8 ff6f1e 8f1013 fff4d2 ffb070  1f0d12 32151a b04a1c 180a0e 0f0609  e84a1c c83816 ffb74e b02f16 861f13  ff6224 931d13 1f080c  ffebcd e3a676 501717  ffc57a a83a1a  ad361c 160608 94483c ff5a14 6a0f10 18060a 1c090c 7a2114 ffb27a  ff0000 fff0d6'],
  infrared: ['Infrared', 'def2ea 67bec8 21738f fff6e0 fbfffb  22394a 33505f ffb8cc 1b2e3d 12202d  f36090 dc4079 ffbcd0 c43d76 963066  e63c74 b42560 3e1240  fdf8f0 d6cfc8 4c5a72  f6d8cc b4667e  88a8b8 14222e 8c6a86 e04a84 4a2a6a 101a34 121e38 5a3a78 e8b4d0  c00000 ffffff'],
  classic: ['Red sun', 'eda32b e76a26 d43a22 eda32b f7e8c6  4a2360 623072 e76a26 381c4e 1c1a3c  eda32b e76a26 f3cf8c b8502a 8a3a50  eda32b bb4b28 1c1a3c  f7e8c6 c9ad8a 4c2459  f3cf8c a03a34  7b3560 1c1a3c 755480 7b3560 4c2459 1c1a3c 14133a 433f86 a59bcf  000000 fffbee'], // the first draft; no circuit has it
};
const parse = t => t.trim().split(/\s+/).flatMap(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)), INKS = Object.fromEntries(Object.entries(SETS).map(([n, [, t]]) => [n, new Float32Array(parse(t))]));
// for the menu: every set can also be printed on any other track
export const CHOICE = Object.entries(SETS).map(([value, [text]]) => ({ value, text }));
// the tracks, known by how many pieces they have: Le Mans, Bugatti, Brno; Donington long, short; Catalunya long, short; Suzuka long, short, medium
const TRACKS = { 6160: 'miami', 1849: 'cobalt', 1983: 'infrared', 1621: 'gold', 1614: 'gold', 2589: 'magma', 2141: 'magma', 1561: 'pop', 936: 'pop', 1000: 'pop' };
export const inksFor = (pieces, name) => INKS[name] ?? INKS[TRACKS[pieces]] ?? INKS.classic;
