// Body coordinates in metres. The outer edge of the removable engine cover sweeps
// out around each rear tyre, then turns in at the bulkhead. Keep clear of the wing and roof.
export const PANELS = `
// Five pressed louvres above the rear tyre. The mouth narrows at the ends,
// the rolled lip catches the sky, and the inside falls into shadow.
vec3 vent(vec3 p, float up, float px) {
  vec2 q = vec2(p.x - uShape[1].y + 0.035, abs(p.z) - uShape[1].z);
  if (abs(q.x) > 0.16 || abs(q.y) > 0.13 || up < 0.55 || p.y < 0.46) return vec3(0.0);
  float end = smoothstep(0.078, 0.119, abs(q.y)), x = fract((q.x + end * 0.006) / 0.060 + 0.5) - 0.5;
  float show = (1.0 - smoothstep(0.006, 0.018, px)) * smoothstep(0.55, 0.82, up)
    * (1.0 - smoothstep(0.77, 0.86, p.y)) * (1.0 - end) * (1.0 - smoothstep(0.141, 0.153, abs(q.x)));
  float slot = clamp((0.012 - abs(x + 0.18) * 0.060) / px + 0.5, 0.0, 1.0);
  float lip = clamp((0.004 - abs(x - 0.085) * 0.060) / px + 0.5, 0.0, 1.0);
  return vec3(slot, lip, smoothstep(0.0, 0.12, x) * (1.0 - smoothstep(0.12, 0.49, x))) * show;
}
vec3 panel(vec3 p, float up, float px) {
  float x = p.x - uShape[1].y, z = abs(p.z), w = uShape[1].z;
  float show = (1.0 - smoothstep(0.007, 0.018, px)) * smoothstep(0.34, 0.74, up)
    * (1.0 - smoothstep(0.69, 0.755, p.y)) * smoothstep(-0.48, -0.36, x) * (1.0 - smoothstep(0.38, 0.51, x));
  if (show <= 0.0 || z < w - 0.42) return vec3(0.0);
  float d = z - w + 0.185 + 0.105 * x * x;
  vec2 q = vec2(abs(x + 0.040) - 0.245, d - 0.057);
  float rim = length(vec2(max(abs(q.x) - 0.013, 0.0), q.y)), pin = length(q);
  float gap = clamp((0.0036 - abs(d)) / px + 0.5, 0.0, 1.0);
  float socket = clamp((0.027 - rim) / px + 0.5, 0.0, 1.0);
  float metal = clamp((0.020 - rim) / px + 0.5, 0.0, 1.0) - clamp((0.013 - pin) / px + 0.5, 0.0, 1.0)
    + clamp((0.009 - pin) / px + 0.5, 0.0, 1.0) * clamp((abs(q.x + q.y) - 0.003) / px + 0.5, 0.0, 1.0);
  return vec3(max(gap, socket), metal, clamp(d * 150.0, -1.0, 1.0) * clamp((0.010 - abs(d)) / px + 0.5, 0.0, 1.0)) * show;
}
`;
export const PANEL_PAINT = `
    vec3 fin = vent(L, G.y, px);
    alb = mix(alb, vec3(0.004, 0.005, 0.008), fin.x); f *= 1.0 - fin.x; f0 *= 1.0 - fin.x;
    bent += uCar[0].xyz * (fin.z * 0.54 - fin.y * 0.48);
    vec3 joint = panel(L, G.y, px);
    alb = mix(alb, vec3(0.006), joint.x); alb = mix(alb, vec3(0.21, 0.23, 0.25), joint.y);
    f *= 1.0 - joint.x; f0 = mix(f0, vec3(0.008), joint.x) + joint.y * 0.46;
    bent += uCar[2].xyz * (sign(L.z) * joint.z * 0.32);
`;
export const PANEL_INK = `
  if (uKind < 2 && uShape[0].z > 0.0) {
    vec3 p = vec3(dot(uCar[0], vec4(vP, 1.0)), dot(uCar[1], vec4(vP, 1.0)), dot(uCar[2], vec4(vP, 1.0)));
    float up = dot(uCar[1].xyz, g), px = 0.5 * (length(dFdx(vP)) + length(dFdy(vP)));
    vec3 fin = vent(p, up, px);
    c = mix(mix(c, NAVY, fin.x), CREAM, fin.y * 0.55);
    vec3 joint = panel(p, up, px);
    c = mix(mix(c, NAVY, joint.x), CREAM, joint.y);
    if (uMode.x == 1) {
      float glass = lens(p, dot(uCar[0].xyz, g), t.rgb);
      c = mix(c, mix(RED, ORANGE, cut(t.r - 0.72)), glass);
    }
  }
`;
// Follow the red in the original lens artwork (including the gaps between lamps).
// The flutes are in the cover, the reflector sits a few centimetres behind it.
export const LENS = `
float lens(vec3 p, float back, vec3 texel) {
  if (p.x > -1.46 || p.y < 0.24 || p.y > 0.74 || abs(p.z) < 0.34 || back > -0.28) return 0.0;
  return smoothstep(0.035, 0.19, texel.r - max(texel.g, texel.b) * 1.65) * smoothstep(0.28, 0.65, -back);
}
`;
export const LENS_PAINT = `
    float glass = uMode.x == 1 ? lens(L, G.x, t.rgb) : 0.0;
    if (glass > 0.0) {
      vec2 offset = vec2(dot(v, uCar[2].xyz), dot(v, uCar[1].xyz));
      vec2 cell = fract((L.zy - offset * 0.026) / vec2(0.072, 0.058)) - 0.5;
      float bowl = max(0.0, 1.0 - 4.0 * dot(cell, cell));
      float flutes = cos(L.y * 480.0) * (1.0 - smoothstep(0.002, 0.006, px));
      float ruby = 0.28 + 0.4 * (bowl - 0.38) * near + 0.12 * flutes;
      alb = mix(alb, vec3(ruby, 0.004, 0.002), glass);
      level = mix(level, 0.1, glass); rough = mix(rough, 0.19, glass); f0 = mix(f0, vec3(0.055), glass);
      bent += uCar[1].xyz * (glass * flutes * 0.18);
    }
`;
