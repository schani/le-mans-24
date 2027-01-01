// web/weather.js, in picture coordinates (game x, -y). The worker copies the
// ranked tile once, so even the tie-breaking in the sort is the same.
#include "sim.h"

static unsigned char tile[256 * 256];
OUTSIDE(unsigned char *, sim_hollows)() { return tile; }
static f64 taken(f64 u, f64 v) {
  f64 x = (u - floor(u)) * 256 - 0.5, y = (v - floor(v)) * 256 - 0.5;
  int i = (int)floor(x), j = (int)floor(y);
  f64 s = x - i, t = y - j;
  auto at = [](int a, int b) { return tile[(b & 255) * 256 + (a & 255)]; };
  return ((at(i,j) * (1-s) + at(i+1,j) * s) * (1-t) + (at(i,j+1) * (1-s) + at(i+1,j+1) * s) * t) / 255;
}
OUTSIDE(f64, sim_depth)(f64 x, f64 z, f64 off) {
  const auto &w = *sim_weathers();
  f64 low = 0.62 * taken(x/64, z/64) + 0.38 * taken((0.8*x + 0.6*z)/23, (0.8*z - 0.6*x)/23);
  f64 lane = 1 - smooth(1.2, 3.2, abs(off)), film = w.film * (1 - w.line * (0.35 + 0.65 * lane)), edge = 1 - 0.36 * w.pools;
  return 0.9 * film + 9 * max(0, low - edge) / 0.36 * (1 - 0.5 * lane * w.line);
}
