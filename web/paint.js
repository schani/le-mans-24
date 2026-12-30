// What is painted on the asphalt: lines, dashes, boxes, letters. A texture shows it together with the road, and its smaller sizes for the distance mix the two into one grey. So it is found once, in the texture at full size, and kept in the fourth channel, which asphalt does not need otherwise: 255 bare road, 0 paint. There it is averaged as what it is, the share of paint, and the colour stays that of the road alone (enlarge.cpp weights colours by that channel).
const light = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
// px: texels, changed in place. Result: mean colour of the paint, as light, or null when there is none
export function paint(px, w) { const n = px.length, L = new Float32Array(n), hist = new Uint32Array(1024); for (let i = 0; i < n; i++) { const p = px[i]; L[i] = 0.2126 * light[p & 255] + 0.7152 * light[p >> 8 & 255] + 0.0722 * light[p >> 16 & 255]; hist[Math.min(1023, L[i] * 1024 | 0)]++; }
  // the road: what a third of the texels are not brighter than. The brightest that is there in any number: paint, if it is much brighter; half-way to it lies the border, for there is pale dust beside many lines
  const upTo = share => { let k = 0, sum = 0; while (k < 1023 && (sum += hist[k]) < n * share) k++; return (k + 0.5) / 1024; }, road = Math.max(upTo(0.33), 0.02), top = upTo(0.99), white = top > 1.9 * road && top > 0.1, step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, c = [0, 0, 0], any = [], raw = new Float32Array(n), share = new Float32Array(n); let all = 0;
  for (let i = 0; i < n; i++) { const p = px[i], r = light[p & 255], g = light[p >> 8 & 255], b = light[p >> 16 & 255], hue = Math.max(r, g, b) - Math.min(r, g, b), k = raw[i] = Math.max(white ? step(0.35, 0.65, (L[i] - road) / (top - road)) : 0, step(0.12, 0.22, hue)); if (k > 0) any.push(i); }
  // single specks are pebbles: paint has paint around it
  for (const i of any) { const y = Math.floor(i / w), x = i - y * w, h = n / w; let sum = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) sum += raw[(y + b + h) % h * w + (x + a + w) % w]; const p = px[i], k = share[i] = raw[i] * step(0.16, 0.36, sum / 25); all += k; c[0] += light[p & 255] * k; c[1] += light[p >> 8 & 255] * k; c[2] += light[p >> 16 & 255] * k; }
  // paint has clear borders, and the brighter it is, the surer; dust and worn concrete change bit by bit
  let vague = 0; for (const k of share) if (k > 0.1 && k < 0.9) vague++;
  if (all < n * 0.002 || all > n * 0.6 || vague > 2 * (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])) return null; for (let i = 0; i < n; i++) px[i] = (px[i] & 0xffffff | Math.round(255 * (1 - share[i])) << 24) >>> 0; return c.map(x => x / all); }
// that colour as one whole number from 1 to 32767, for the table of the elements (scene.js), and back
export const coat = c => c ? Math.max(1, c.reduce((s, x, k) => s | Math.round(Math.sqrt(Math.min(1, x)) * 31) << 5 * k, 0)) : 0;
export const COAT = `vec3 coat(int k) { vec3 c = vec3(k & 31, k >> 5 & 31, k >> 10 & 31) / 31.0; return c * c; }
// share of paint, a little more of it where a point of the screen is much wider than a line, so that lines stay in sight
float painted(float a, float mip) { return min((1.0 - a) * (1.0 + 1.3 * smoothstep(2.0, 6.0, mip)), 1.0); }
`;
