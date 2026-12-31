// Ground heightmap, road smoothing, kerbs, ISO 8608 roughness, racing line and wall rays.
// Initial compiling stub behind sim.h; full .COLLISIONSCENE/.PT2 implementation follows next.
#include "sim.h"

static SimGround g_ask_ground;
static SimLine g_ask_line;

OUTSIDE(int, sim_track)(const char *collision, int length, const char *line, int line_length) {
  (void)collision; (void)length; (void)line; (void)line_length;
  return 1;
}

bool sim_ground(f64 x, f64 y, f64 z, int &area, bool fine, SimGround &out) {
  (void)x; (void)y; (void)fine;
  area = 0;
  if (z < -2.0) { out = {}; return false; }
  out = {1.0, 0.0, {0, 0, 1}, 1.0, 0.0, (f64)ROAD};
  return true;
}

f64 sim_wall(V3 from, f64 dx, f64 dy, f64 far, V3 *normal) {
  (void)from; (void)dx; (void)dy; (void)normal;
  return far;
}

bool sim_line(f64 x, f64 y, f64 z, int &segment, SimLine &out) {
  (void)x; (void)y; (void)z;
  segment = -1;
  out = {};
  return false;
}

OUTSIDE(SimGround *, sim_ask_ground)(f64 x, f64 y, f64 z) {
  int a = -1; sim_ground(x, y, z, a, true, g_ask_ground); return &g_ask_ground;
}

OUTSIDE(SimLine *, sim_ask_line)(f64 x, f64 y, f64 z) {
  int s = -1; sim_line(x, y, z, s, g_ask_line); return &g_ask_line;
}

OUTSIDE(f64, sim_ask_wall)(f64 x, f64 y, f64 z, f64 dx, f64 dy, f64 far) {
  return sim_wall({x, y, z}, dx, dy, far, nullptr);
}
