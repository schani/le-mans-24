// Body coordinates in metres. The outer edge of the removable engine cover sweeps
// out around each rear tyre, then turns in at the bulkhead. Keep clear of the wing and roof.
export const PANELS = `
vec3 panel(vec3 p, vec3 g, float px) {
  float x = p.x - uShape[1].y, z = abs(p.z), w = uShape[1].z;
  float show = (1.0 - smoothstep(0.007, 0.018, px)) * smoothstep(0.34, 0.74, g.y)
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
    vec3 joint = panel(L, G, px);
    alb = mix(alb, vec3(0.006), joint.x); alb = mix(alb, vec3(0.21, 0.23, 0.25), joint.y);
    f *= 1.0 - joint.x; f0 = mix(f0, vec3(0.008), joint.x) + joint.y * 0.46;
    bent += uCar[2].xyz * (sign(L.z) * joint.z * 0.32);
`;
export const PANEL_INK = `
  if (uKind < 2 && uShape[0].z > 0.0) {
    vec3 p = vec3(dot(uCar[0], vec4(vP, 1.0)), dot(uCar[1], vec4(vP, 1.0)), dot(uCar[2], vec4(vP, 1.0)));
    vec3 joint = panel(p, vec3(0.0, dot(uCar[1].xyz, g), 0.0), 0.5 * (length(dFdx(vP)) + length(dFdy(vP))));
    c = mix(mix(c, NAVY, joint.x), CREAM, joint.y);
  }
`;
