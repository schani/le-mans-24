// Equipment on the service side of a barrier. The recovery lorry and the
// team's workshop use the same cab and running gear.
const white = [243, 241, 229], red = [202, 32, 23], black = [29, 30, 33], glass = [35, 52, 63], grey = [140, 148, 150], amber = [254, 161, 12], yellow = [239, 176, 28], paint = 2, trim = 3;
function chassis(f, crane) {
  const body = crane ? yellow : white, dye = crane ? 0 : paint;
  f.box(-3.6, 3.6, 0.48, 1, -1.12, 1.12, black);
  for (const x of [-2.58, 1.55, 2.72]) for (const s of [-1, 1]) {
    f.tube([x, 0.46, s * 0.86], [x, 0.46, s * 1.2], 0.52, black, 0, { sides: 9, caps: true });
    f.tube([x, 0.46, s * 1.2], [x, 0.46, s * 1.24], 0.28, grey, 1, { caps: true });
  }
  f.box(-3.62, -1.48, 0.99, 2.09, -1.18, 1.18, body, dye);
  f.box(-3.55, -1.52, 2.08, 2.98, -1.15, 1.15, glass, 6);
  f.box(-3.59, -1.47, 2.96, 3.18, -1.18, 1.18, body, dye);
  f.box(-3.67, -3.6, 1.13, 1.84, -0.72, 0.72, black);
  f.box(-3.77, -3.6, 0.61, 0.94, -1.17, 1.17, grey);
  for (const s of [-1, 1]) {
    const z = s * 1.1;
    f.box(-2.12, -1.49, 2.05, 3, z - 0.07, z + 0.07, body, dye);
    f.box(-3.58, -3.47, 2.03, 3, z - 0.07, z + 0.07, body, dye);
    f.box(-3.73, -3.61, 1.04, 1.32, z * 0.83 - 0.15, z * 0.83 + 0.15, white);
    f.box(-2.85, -2.47, 3.17, 3.44, z * 0.7 - 0.12, z * 0.7 + 0.12, amber);
  }
}
function recovery(f) {
  chassis(f, true);
  f.box(-1.42, 3.62, 1, 1.35, -1.22, 1.22, yellow);
  f.box(-0.48, 2.04, 1.35, 2.69, -0.97, 0.96, yellow);
  f.box(-0.33, 0.96, 2.69, 3.43, 0.17, 0.96, glass, 6);
  f.box(-0.4, 1, 3.43, 3.54, 0.12, 1, black);
  const p = h => [0.78 + h * 0.47, 2.24 + h, -0.32];
  f.tube(p(0), p(8), 0.54, yellow, 0, { sides: 4, caps: true });
  f.tube(p(8), p(15), 0.36, amber, 0, { sides: 4, caps: true });
  f.tube(p(15), p(18), 0.23, grey, 1, { sides: 4 });
  f.tube([3.22, 1.31, -0.32], p(6), 0.17, black);
  const [x, y, z] = p(18);
  f.box(x - 0.42, x + 0.42, y - 0.35, y + 0.36, z - 0.4, z + 0.4, red);
  for (const s of [-0.15, 0.15]) f.tube([x + s, y, z], [x + s, y - 4, z], 0.035, black, 0, { sides: 3 });
  f.box(x - 0.25, x + 0.25, y - 4.5, y - 4, z - 0.16, z + 0.16, black);
  for (const a of [-1, 3.3]) for (const b of [-1.85, 1.85]) {
    f.tube([a, 1.1, 0], [a, 0.9, b], 0.14, yellow, 0, { sides: 4 });
    f.tube([a, -0.32, b], [a, 1.18, b], 0.12, black);
  }
}
function workshop(f) {
  chassis(f, false);
  f.box(-1.47, 3.7, 1, 3.95, -1.19, 1.19, white);
  f.box(-1.49, 3.71, 1.18, 1.96, -1.21, 1.21, white, paint);
  f.box(-1.49, 3.71, 2, 2.23, -1.21, 1.21, white, trim);
  f.box(-1.49, 3.71, 3.74, 3.97, -1.21, 1.21, white, paint);
  for (let i = 0; i < 3; i++) f.box(-1 + i * 1.5, i * 1.5, 2.65, 3.38, 1.18, 1.21, glass, 6);
}
// A service canopy, its tool chest, generator and a pair of bottles.
function shelter(f) {
  for (const x of [-2.48, 2.48]) for (const z of [-1.72, 1.72]) f.box(x - 0.04, x + 0.04, -0.55, 2.65, z - 0.04, z + 0.04, grey);
  for (const s of [-1, 1]) {
    f.quad([[-2.65, 2.66, s * 1.91], [2.65, 2.66, s * 1.91], [2.65, 3.68, 0], [-2.65, 3.68, 0]], white, paint);
    f.box(-2.65, 2.65, 2.33, 2.67, s * 1.91 - 0.04, s * 1.91 + 0.04, white);
    f.box(s * 2.64 - 0.04, s * 2.64 + 0.04, 2.33, 2.67, -1.91, 1.91, white);
  }
  f.box(-2.52, 2.52, 0, 2.63, -1.8, -1.74, white, paint);
  f.box(-2.3, -0.4, -0.15, 1.04, -1.4, -0.55, red);
  for (let i = 1; i <= 4; i++) f.box(-2.26, -0.44, i * 0.21, i * 0.21 + 0.04, -0.57, -0.53, grey);
  f.box(0.6, 2.06, -0.12, 0.93, -1.43, -0.47, amber);
  f.box(0.75, 1.91, 0.15, 0.81, -0.5, -0.44, black);
  for (const x of [1.89, 2.21]) f.tube([x, -0.09, 1], [x, 0.86, 1], 0.14, red, 0, { caps: true });
}
export const PADDOCK = { recovery, workshop, shelter };
