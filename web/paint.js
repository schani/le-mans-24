// What is painted on the asphalt: lines, dashes, boxes, letters. A texture shows it together with the road, and its smaller sizes for the distance mix the two into one grey. So it is found once, in the texture at full size, and kept in the fourth channel, which asphalt does not need otherwise: 255 bare road, 0 paint. There it is averaged as what it is, the share of paint, and the colour stays that of the road alone (enlarge.cpp weights colours by that channel).
const light = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
const hist = new Uint32Array(1024);
let sL = new Float32Array(0), sRaw = new Float32Array(0), sShare = new Float32Array(0), sAny = new Int32Array(0);
// px: texels, changed in place. Result: mean colour of the paint, as light, or null when there is none
export function paint(px, w) {
  const n = px.length, h = n / w;
  if (n > sL.length) { sL = new Float32Array(n); sRaw = new Float32Array(n); sShare = new Float32Array(n); sAny = new Int32Array(n); }
  const L = sL, raw = sRaw, share = sShare, any = sAny;
  hist.fill(0);
  for (let i = 0; i < n; i++) {
    const p = px[i], l = L[i] = 0.2126 * light[p & 255] + 0.7152 * light[p >> 8 & 255] + 0.0722 * light[p >> 16 & 255];
    const b = l * 1024 | 0;
    hist[b < 1023 ? b : 1023]++;
  }
  // the road: what a third of the texels are not brighter than. The brightest that is there in any number: paint, if it is much brighter; half-way to it lies the border, for there is pale dust beside many lines
  const upTo = sh => { let k = 0, sum = 0, lim = n * sh; while (k < 1023 && (sum += hist[k]) < lim) k++; return (k + 0.5) / 1024; };
  const r0 = upTo(0.33), road = r0 > 0.02 ? r0 : 0.02, top = upTo(0.99), white = top > 1.9 * road && top > 0.1;
  const span = top - road, dW = 0.65 - 0.35, dH = 0.22 - 0.12, dS = 0.36 - 0.16;
  let anyN = 0;
  for (let i = 0; i < n; i++) {
    const p = px[i], r = light[p & 255], g = light[p >> 8 & 255], b = light[p >> 16 & 255];
    const hi = r > g ? (r > b ? r : b) : (g > b ? g : b), lo = r < g ? (r < b ? r : b) : (g < b ? g : b), hue = hi - lo;
    let kw = 0;
    if (white) { const t = ((L[i] - road) / span - 0.35) / dW; kw = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }
    const th = (hue - 0.12) / dH;
    const kh = th <= 0 ? 0 : th >= 1 ? 1 : th * th * (3 - 2 * th);
    const k = raw[i] = kw > kh ? kw : kh;
    if (k > 0) any[anyN++] = i;
  }
  // single specks are pebbles: paint has paint around it
  let all = 0, c0 = 0, c1 = 0, c2 = 0, vague = 0;
  for (let idx = 0; idx < anyN; idx++) {
    const i = any[idx], y = (i / w) | 0, x = i - y * w;
    let sum = 0;
    if (x >= 2 && x < w - 2 && y >= 2 && y < h - 2) {
      let row = i - 2 * w - 2;
      for (let b = 0; b < 5; b++, row += w) sum += raw[row] + raw[row + 1] + raw[row + 2] + raw[row + 3] + raw[row + 4];
    } else {
      for (let b = -2; b <= 2; b++) {
        const yy = (y + b + h) % h * w;
        for (let a = -2; a <= 2; a++) sum += raw[yy + (x + a + w) % w];
      }
    }
    const ts = (sum / 25 - 0.16) / dS;
    const st = ts <= 0 ? 0 : ts >= 1 ? 1 : ts * ts * (3 - 2 * ts);
    const p = px[i], k = share[i] = raw[i] * st;
    all += k; c0 += light[p & 255] * k; c1 += light[p >> 8 & 255] * k; c2 += light[p >> 16 & 255] * k;
    if (k > 0.1 && k < 0.9) vague++;
  }
  // paint has clear borders, and the brighter it is, the surer; dust and worn concrete change bit by bit
  if (all < n * 0.002 || all > n * 0.6 || vague > 2 * (0.2126 * c0 + 0.7152 * c1 + 0.0722 * c2)) return null;
  for (let i = 0; i < n; i++) px[i] = (px[i] | 0xff000000) >>> 0;
  for (let idx = 0; idx < anyN; idx++) { const i = any[idx]; px[i] = (px[i] & 0xffffff | Math.round(255 * (1 - share[i])) << 24) >>> 0; }
  return [c0 / all, c1 / all, c2 / all];
}
// that colour as one whole number from 1 to 32767, for the table of the elements (scene.js), and back
export const coat = c => c ? Math.max(1, c.reduce((s, x, k) => s | Math.round(Math.sqrt(Math.min(1, x)) * 31) << 5 * k, 0)) : 0;
export const COAT = `vec3 coat(int k) { vec3 c = vec3(k & 31, k >> 5 & 31, k >> 10 & 31) / 31.0; return c * c; }
// share of paint, a little more of it where a point of the screen is much wider than a line, so that lines stay in sight
float painted(float a, float mip) { return min((1.0 - a) * (1.0 + 1.3 * smoothstep(2.0, 6.0, mip)), 1.0); }
`;
