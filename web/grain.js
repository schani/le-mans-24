// Grain as in a photograph on film. Crystals of many sizes lie in the film at random, and each one that has caught enough light turns into a speck; what looks like an even tone is nothing but specks that lie more or less close together and over each other.
// So grain is not noise added to a picture: in the dark there are single bright specks, in the middle tones they clump, and in bright places single dark gaps are left; black and white have none. (The model: Newson, Delon, Galerne, "A stochastic film grain model for resolution-independent rendering", 2017; the code is our own)
export const TONES = [0.2, 0.4, 0.6, 0.8]; // four exposures of one and the same piece of film, in r, g, b and a
const SIZE = 512, FINE = 2; // width of the piece, and into how many parts each of its texels is divided when the specks are laid down
// size: middle radius of the crystals in texels; spread: how much they differ; soft: blur of the enlarger's lens, in texels
export function film(size = 1.05, spread = 0.42, soft = 0.55) {
  const n = SIZE, m = n * FINE, turn = m - 1, /* (m is a power of two: x & turn goes around the edge) */ first = new Float32Array(m * m).fill(9); let seed = 11; const rnd = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, bell = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  // the light at which each point is covered first. A tone u needs specks with an area of -ln(1 - u) for each unit of area
  const most = -Math.log(1 - TONES.at(-1)) * 1.02, r0 = size * FINE, area = Math.PI * r0 * r0 * Math.exp(2 * spread * spread); for (let k = Math.round(most * m * m / area); k > 0; k--) {
    const x = rnd() * m, y = rnd() * m, light = rnd() * most, r = Math.min(r0 * Math.exp(spread * bell()), r0 * 4), rr = r * r; for (let j = Math.ceil(y - r); j <= y + r; j++) { const row = (j & turn) * m, w = Math.sqrt(rr - (j - y) * (j - y)); for (let i = Math.ceil(x - w); i <= x + w; i++) { const p = row + (i & turn); if (light < first[p]) first[p] = light; } } }
  const out = new Uint8Array(n * n * 4), f = new Float32Array(n * n), g = new Float32Array(n * n), w = [0, 1, 2].map(i => Math.exp(-i * i / (2 * soft * soft))), all = w[0] + 2 * w[1] + 2 * w[2];
  TONES.forEach((u, c) => { const light = -Math.log(1 - u); let sum = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let j = 0; j < FINE; j++) for (let i = 0, p = (y * FINE + j) * m + x * FINE; i < FINE; i++) if (first[p + i] < light) s++; f[y * n + x] = s / (FINE * FINE); sum += s; } sum /= m * m;
    for (const [from, to] of [[f, g], [g, f]]) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = y * n, e = n - 1; to[x * n + y] = (w[0] * from[r + x] + w[1] * (from[r + (x + 1 & e)] + from[r + (x - 1 & e)]) + w[2] * (from[r + (x + 2 & e)] + from[r + (x - 2 & e)])) / all; } // (along the rows, and turned over; twice)
    for (let i = 0; i < n * n; i++) out[i * 4 + c] = Math.max(0, Math.min(255, Math.round((f[i] - sum + u) * 255))); }); // (on the whole exactly as bright as it should be)
  return { size: n, data: out }; }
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
