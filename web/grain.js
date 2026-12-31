// Grain as in a photograph on film. Crystals of many sizes lie in the film at random, and each one that has caught enough light turns into a speck; what looks like an even tone is nothing but specks that lie more or less close together and over each other.
// So grain is not noise added to a picture: in the dark there are single bright specks, in the middle tones they clump, and in bright places single dark gaps are left; black and white have none. (The model: Newson, Delon, Galerne, "A stochastic film grain model for resolution-independent rendering", 2017; the code is our own)
export const TONES = [0.2, 0.4, 0.6, 0.8]; // four exposures of one and the same piece of film, in r, g, b and a
const SIZE = 512, FINE = 2; // width of the piece, and into how many parts each of its texels is divided when the specks are laid down
// size: middle radius of the crystals in texels; spread: how much they differ; soft: blur of the enlarger's lens, in texels
const KEPT = new Map();
export function film(size = 1.05, spread = 0.42, soft = 0.55) {
  const key = `${size},${spread},${soft}`; if (KEPT.has(key)) return KEPT.get(key);
  const n = SIZE, m = n * FINE, turn = m - 1, /* (m is a power of two: x & turn goes around the edge) */ first = new Float32Array(m * m).fill(9); let seed = 11; const rnd = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, bell = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  // the light at which each point is covered first. A tone u needs specks with an area of -ln(1 - u) for each unit of area
  const most = -Math.log(1 - TONES.at(-1)) * 1.02, r0 = size * FINE, area = Math.PI * r0 * r0 * Math.exp(2 * spread * spread), rmax = r0 * 4; for (let k = Math.round(most * m * m / area); k > 0; k--) {
    const x = rnd() * m, y = rnd() * m, light = rnd() * most, r = Math.min(r0 * Math.exp(spread * bell()), rmax), rr = r * r; for (let j = Math.ceil(y - r), je = Math.floor(y + r); j <= je; j++) { const row = (j & turn) * m, w = Math.sqrt(rr - (j - y) * (j - y)), i0 = Math.ceil(x - w), i1 = Math.floor(x + w); if (i0 >= 0 && i1 < m) { for (let p = row + i0, pe = row + i1; p <= pe; p++) if (light < first[p]) first[p] = light; } else { for (let i = i0; i <= i1; i++) { const p = row + (i & turn); if (light < first[p]) first[p] = light; } } } }
  const out = new Uint8Array(n * n * 4), f = new Float32Array(n * n), g = new Float32Array(n * n), w0 = 1, w1 = Math.exp(-1 / (2 * soft * soft)), w2 = Math.exp(-4 / (2 * soft * soft)), inv = 1 / (w0 + 2 * w1 + 2 * w2), cw0 = w0 * inv, cw1 = w1 * inv, cw2 = w2 * inv, e = n - 1;
  const lights = TONES.map(u => -Math.log(1 - u)), cnt = new Uint8Array(n * n * 4), sums = new Int32Array(4);
  for (let y = 0; y < n; y++) { const r0 = y * 2 * m, r1 = r0 + m, ro = y * n; for (let x = 0; x < n; x++) { const p0 = r0 + x * 2, p1 = r1 + x * 2, a = first[p0], b = first[p0 + 1], c = first[p1], d = first[p1 + 1], q = (ro + x) * 4; for (let t = 0; t < 4; t++) { const L = lights[t], s = (a < L) + (b < L) + (c < L) + (d < L); cnt[q + t] = s; sums[t] += s; } } }
  const blur = (from, to) => { for (let y = 0; y < n; y++) { const r = y * n; for (let x = 0; x < 2; x++) to[x * n + y] = cw0 * from[r + x] + cw1 * (from[r + (x + 1 & e)] + from[r + (x - 1 & e)]) + cw2 * (from[r + (x + 2 & e)] + from[r + (x - 2 & e)]); for (let x = 2; x < n - 2; x++) to[x * n + y] = cw0 * from[r + x] + cw1 * (from[r + x + 1] + from[r + x - 1]) + cw2 * (from[r + x + 2] + from[r + x - 2]); for (let x = n - 2; x < n; x++) to[x * n + y] = cw0 * from[r + x] + cw1 * (from[r + (x + 1 & e)] + from[r + (x - 1 & e)]) + cw2 * (from[r + (x + 2 & e)] + from[r + (x - 2 & e)]); } };
  for (let c = 0; c < 4; c++) { const off = TONES[c] - sums[c] / (m * m); for (let i = 0; i < n * n; i++) f[i] = cnt[i * 4 + c] * 0.25; blur(f, g); blur(g, f); for (let i = 0; i < n * n; i++) { const v = Math.round((f[i] + off) * 255); out[i * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v; } }
  const res = { size: n, data: out }; KEPT.set(key, res); return res; }
// uReel: where on the film this picture lies (a new place for every picture of the film, some of them turned over); uStock: pieces of film per height of the picture, strength of the grain, share of it that has a colour, how much sharper than usual it is read
export const GRAIN = `
uniform sampler2D uFilm; uniform vec4 uReel, uStock;
// how far the specks are from the even tone u
float specks(float u, vec4 film) { return dot(max(1.0 - abs(clamp(u, 0.0, 1.0) * 5.0 - vec4(1.0, 2.0, 3.0, 4.0)), 0.0), film - vec4(${TONES.map(x => x.toFixed(1)).join(', ')})); }
// (at a slant, so that its texels and those of the screen make no pattern together)
vec2 reel() { return mat2(0.8829, 0.4695, -0.4695, 0.8829) * (gl_FragCoord.xy / uCanvas.y * uReel.zw) * uStock.x + uReel.xy; }
// colour film has three layers, one for each colour, each with crystals of its own
vec3 grain(vec3 c) { vec2 p = reel(); vec3 d = vec3(specks(c.r, texture(uFilm, p, uStock.w)), specks(c.g, texture(uFilm, vec2(p.y, -p.x) + vec2(0.37, 0.71), uStock.w)), specks(c.b, texture(uFilm, vec2(-p.y, p.x) + vec2(0.59, 0.23), uStock.w))); return c + uStock.y * mix(vec3(dot(d, vec3(0.34, 0.42, 0.24)) * 1.5), d, uStock.z); }
`;
// 24 pictures a second, as in the cinema: a value for uReel
export const reel = seconds => { const k = Math.floor(seconds * 24 + 1e-6), r = s => { const x = Math.sin(k * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); }; return [r(1), r(2), r(3) < 0.5 ? -1 : 1, r(4) < 0.5 ? -1 : 1]; };
