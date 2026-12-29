// The inks of the poster look (poster.js): for every track its own set, so that each race looks like another poster of the same series; at Le Mans the set changes with the time of day. What things of the world are printed with which ink stands in NAMES;
// cars, people and advertisements keep their own colours and are only shaded with the track's ink.
export const NAMES = ['SKY0', 'SKY1', 'SKY2', 'SOL', 'CLOUD', 'ROAD', 'ROAD2', 'STROKE', 'ROADB', 'ROADC', 'FIELD', 'FIELD2', 'BLADE', 'FIELDB', 'FIELDC', 'LEAF', 'LEAFB', 'LEAFC', 'WALL', 'WALL2', 'WALLC', 'SOIL', 'SOILC', 'FAR', 'DARK', 'SHADE', 'NIGHT0', 'NIGHT1', 'NIGHT2', 'NIGHT3', 'NIGHT4', 'NIGHT5'];
// sky from the horizon up (3), sun, clouds | road: lit, patches, strokes, half lit, in the shade | grass: lit, patches, blades, half lit, shade | trees: lit, half, shade | walls: lit, stains, shade | sand: lit, shade | far away, lines and darkest shade, what shade does to other colours (a factor)
// and by night: sky from the horizon up (3) and what no lamp reaches, from dark to bright (3)
const VIOLET = '7b3560 4c2459 1c1a3c 14133a 433f86 a59bcf', INK = '5a3f74 2c3566 121b3c 0e1838 31508a 9cb6d8', WINE = '9a3a44 5c2148 25163c 1b1036 5a3576 c79ab8', PINE = '4f6a5c 24485a 10243a 0c1c30 24586a 9cc4b4';
const SETS = {
  classic: 'eda32b e76a26 d43a22 eda32b f7e8c6  5a2a69 7b3560 e76a26 4c2459 1c1a3c  eda32b e76a26 f3cf8c 7b3560 4c2459  eda32b bb4b28 1c1a3c  f7e8c6 c9ad8a 4c2459  f3cf8c 8a2430  7b3560 1c1a3c 755480 ' + VIOLET,
  rising: 'f3c98f f7dfb4 f7e8c6 d6341f eeb48f  332b5c 4d3f78 d6341f 2a2350 17163a  d9512c bb3826 f6c783 7f2438 4b1b42  dc4527 8a2236 1a183c  fbf0d6 d9b594 4b2a58  f3cf8c 8a2430  a8607c 17163a 75527a ' + VIOLET,
  blossom: 'fce7cf f7c9b6 ee9fa2 fff3dc fff6e8  4d4a7c 6c649a f6bcae 454072 2c2a58  a9bf8e 86a98c e3e6b8 5d8389 3d5678  f294a6 bb5a80 3a2c5c  fdf1dc dcbdac 5d4d80  f6dcb4 9c5a6e  b98fb0 2a2454 8074a0 ' + VIOLET,
  gulf: 'fce9bd aad5d6 69b2c6 f2862a fdf4de  34477a 4f679a f2862a 2f3f70 1a2a52  e6c264 cda148 fcebb4 7d8b5c 3e5b66  5f957c 2f636c 16304e  fdf4de d9c8a4 465a86  f4dca4 8a5a3c  7eabba 14254a 6a749c ' + INK,
  dawn: 'ffdca2 f8ae8c c97aa2 fff2cc ffe8d2  4b417e 6d5798 f8ae8c 423872 261f4c  c9b26a b08a5c f8e0a4 7a5a7a 473c6c  7f8f74 4f5a78 241f4a  ffecd6 dcb4a4 5a4884  f6d2a4 8c4c5c  b0799e 241f4a 78689a ' + INK,
  bleu: 'f9e2ac 8fc2e2 2b66ae f6c63f f9efd6  212e60 384a86 f6c63f 1c2752 121a40  f3b838 e2902b fce192 8a4c56 482b5e  4189bd 26528e 131f4c  f9efd6 cfc2aa 38427c  f8dfa2 9a5236  5b88bc 131a44 68689a ' + INK,
  racing: 'f8e9ba f1d28a e4ac50 d8502a fcf3da  2f3d49 4c5e64 e4ac50 28343f 16262e  63964c 467a40 b0c670 2d5c42 1c4038  337049 1f4e3e 10302f  fcf3da d4c098 485752  ecd296 7c5a34  98a678 0f272c 647468 ' + PINE,
  autumn: 'f9e6bc 93c9bc 3c9094 ea6028 f9efd4  40344a 5f4a5a ea6028 382c42 1f1b30  dc8c33 c46326 f5ca7e 8c402f 562936  ea6028 a93826 271e32  f9efd4 d1b28e 574052  f5d090 8c402f  5b9c9c 1c1a30 785c70 ' + PINE,
  miro: 'fce9a4 74c8ba 169da6 e3382b fff5d8  4c2b64 6e3e84 fcc437 432459 221846  e4703a c94e2c fbc46e 8f3247 57235a  7e9e3b 4a6c3d 1b2e48  fff5d8 e2bb90 5d346c  fad092 a03c30  4f9ca4 1c1646 785484 ' + VIOLET,
  siesta: 'fbe69e f9cc3e f3a81c d6311c fff4cc  601f33 86303c f9cc3e 521a30 2b1030  da432a b82d27 fbb45c 7c1d38 48153a  437660 285450 14243c  fff4cc ebc088 6b2a48  fbd488 9a2c2c  d67c38 23102e 803f58 ' + WINE,
  forest: 'f6efcc cddcac 8bb79e f06c4a fdf8e2  3b4c66 57698a f06c4a 334258 1a2c44  ccc468 a9ab4e f1e8a4 69815c 375a5c  417e6c 255c5e 102b42  fdf8e2 d1cca4 475c76  f2e2aa 7a6a40  8bb1a4 0f2040 647c8c ' + PINE,
};
const parse = t => t.trim().split(/\s+/).flatMap(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)), INKS = Object.fromEntries(Object.entries(SETS).map(([n, t]) => [n, new Float32Array(parse(t))]));
// the tracks, known by how many pieces they have
const TRACKS = { 1561: 'classic', 936: 'rising', 1000: 'blossom', 1849: 'bleu', 1621: 'racing', 1614: 'autumn', 2589: 'miro', 2141: 'siesta', 1983: 'forest' }, LEMANS = 6160;
export const SETNAMES = Object.keys(SETS);
// the set for a track with `pieces` pieces at `hour` (0 to 24): at Le Mans dawn, day and dusk, each fading into the next within half an hour
export function inksFor(pieces, hour, name) { if (name && INKS[name]) return INKS[name]; if (pieces !== LEMANS) return INKS[TRACKS[pieces]] ?? INKS.classic; const step = at => { const t = Math.max(0, Math.min(1, (hour - at) * 2 + 0.5)); return t * t * (3 - 2 * t); }, day = step(9.5), dusk = step(17.5), a = INKS.dawn, b = INKS.gulf, c = INKS.classic; return a.map((x, i) => (x + (b[i] - x) * day) * (1 - dusk) + c[i] * dusk); }
