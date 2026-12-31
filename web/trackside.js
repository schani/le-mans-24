// Wire on the transparent panels. Measure coverage along each strand separately:
// at a grazing angle the diamonds disappear long before the tension cables do.
export const FENCE = `
float strand(float x, float width) {
  float w = max(fwidth(x), 0.0001), d = abs(fract(x + 0.5) - 0.5);
  float a = clamp((0.5 * (width + w) - d) / w, 0.0, min(width / w, 1.0));
  return mix(a, width, smoothstep(0.34, 0.82, w));
}
vec2 fence(vec2 uv, float post, bool ink) {
  vec2 p = vec2(uv.x - post, uv.y), q = p * (ink ? vec2(15, 12) : vec2(32, 26));
  float a = strand(q.x + q.y, 0.061), b = strand(q.x - q.y, 0.061);
  float y = (p.y - 0.025) * 5.0, cable = strand(y, 0.042), clampBand = strand(y, 0.14) * strand(p.x, 0.075);
  float frame = max(strand(p.x, 0.023), max(cable, clampBand));
  return vec2(1.0 - (1.0 - a) * (1.0 - b) * (1.0 - frame), max(clampBand, strand(y + 0.011, 0.012)));
}`;
