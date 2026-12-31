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
  float y = (p.y - 0.025) * 5.0, cable = strand(y, 0.042), clampBand = strand(y, 0.105) * strand(p.x, 0.055);
  float frame = max(strand(p.x, 0.032), max(cable, clampBand));
  float glint = strand(p.x + 0.008, 0.009) * 0.65 + clampBand * (0.35 + 0.65 * strand(y + 0.028, 0.026));
  return vec2(1.0 - (1.0 - a) * (1.0 - b) * (1.0 - frame), max(glint, strand(y + 0.011, 0.012)));
}`;

// Cast sections. The longitudinal repeat of a wall is about six metres;
// wall faces share their UVs with the narrow cap, which gets no tie holes.
export const WALLS = `
vec3 formwork(vec2 uv, bool ink) {
  vec2 p = vec2(uv.x * 2.0, uv.y), w = max(fwidth(p), vec2(0.00001));
  float x = abs(fract(p.x + 0.5) - 0.5), y = abs(fract(p.y) - 0.5);
  vec2 tie = vec2(x - 0.085, (y - 0.26) * 0.52);
  float r = length(tie), px = max(w.x, w.y * 0.52), fade = 1.0 - smoothstep(0.012, 0.07, px);
  float hole = clamp(0.5 + (0.013 - r) / px, 0.0, 1.0) * fade;
  float gap = strand(p.x, ink ? 0.018 : 0.012), lip = strand(p.x - 0.011, 0.008);
  float edge = strand(p.y - 0.085, 0.021);
  return vec3(max(hole, gap), lip + hole * clamp(-tie.y * 110.0, 0.0, 1.0), edge);
}`;
