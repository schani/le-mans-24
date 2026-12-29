// Speed in the poster look (poster.js), as drawn films show it: pointed strokes along the edge of the picture. They lie in space, on a wide tunnel around the way, so they run to the vanishing point and shoot outwards.
// They are made in the last pass from the direction of flight alone. Around the line of flight every ray has an angle (which stroke) and a place along the line (where on the stroke): cot(angle to the line) x distance from it, plus the way so far, so that
// strokes stand still in the world and rush by exactly as fast as the car drives.
// How much of it there is at a speed in m/s: nothing up to 100 miles per hour, then more, longer and wider strokes up to 175
const MPH = 0.44704; export const rush = v => Math.max(0, Math.min(1, (v / MPH - 100) / 75)) ** 0.75;
export const SPEED = `
uniform vec4 uFlow; uniform float uFast; // direction of flight (x right, y up, z forward) and way so far in metres; strength 0..1
float rnd(vec2 p) { return hash12(p + 0.5); }
// hard edge at 0 for something that changes by w from pixel to pixel
float edge(float x, float w) { return clamp(x / max(w, 1e-4) + 0.5, 0.0, 1.0); }
struct Ray { vec3 q; float turn, cot, sine; }; // the ray; angle around the line of flight 0..1; cotangent and sine of the angle to it
Ray ray(vec2 u) { Ray r; r.q = normalize(vec3((u * 2.0 - 1.0) / uProj.xy, 1.0)); vec3 f = uFlow.xyz, a = normalize(cross(vec3(0.0, 1.0, 0.0), f)), b = cross(f, a); float z = dot(r.q, f); r.sine = max(sqrt(max(1.0 - z * z, 0.0)), 1e-4); r.cot = z / r.sine; r.turn = atan(dot(r.q, b), dot(r.q, a)) / (2.0 * PI) + 0.5; return r; }
// pointed strokes in space, far around the way. e: 0 at the vanishing point, 1 at the edge of the picture
vec3 lines(vec3 c, Ray r, vec2 u, float own) { float K = uFast; if (K <= 0.0) return c; vec2 v = uFlow.xy / max(uFlow.z, 0.1) * uProj.xy * 0.5 + 0.5, d = u - v, q = mix(v, 1.0 - v, step(0.0, d)) / max(abs(d), 1e-4); float e = 1.0 / min(q.x, q.y), dt = min(fwidth(r.turn), fwidth(fract(r.turn + 0.5))); if (own > 0.99 || e < mix(0.84, 0.57, K)) return c;
  for (int i = 0; i < 3; i++) { float s = float(i), n = 124.0 + 67.0 * s, x = r.turn * n + s * 0.37, k = floor(x), f = abs(x - k - 0.5), a = rnd(vec2(k, 31.0 + s)), rho = mix(9.0, 24.0, fract(a * 61.7)), L = rho * mix(1.6, 3.4, a), p = (rho * r.cot + uFlow.w) / L + a * 9.0, j = floor(p), h = rnd(vec2(k + 300.0 * s, j)), many = (0.95 - 0.65 * smoothstep(0.6, 0.95, -d.y / length(d * vec2(uSize.x / uSize.y, 1.0)))) * K; /* (fewer below, where the road is) */ if (h > many) continue;
    float len = mix(0.45, 0.95, K), t = 1.0 - (p - j) / len, from = mix(0.84, 0.57, K) + 0.16 * fract(h * 37.9); if (t <= 0.0) continue; // (the point is the far end)
    float w = pow(t, 0.7) * smoothstep(0.0, 0.05, p - j) * smoothstep(from, 1.12, e) * mix(0.35, 1.0, fract(h * 53.3)) * smoothstep(0.0, 0.2, many - h) * mix(0.55, 1.0, K); vec3 ink = fract(h * 91.7) < 0.24 ? mix(DARK, NIGHT3, uHaze.w) : mix(CLOUD, NIGHT5, uHaze.w * 0.6); c = mix(c, ink, edge(w * 0.7 - f, dt * n) * step(0.004, w) * (1.0 - own)); } return c; }
`;
