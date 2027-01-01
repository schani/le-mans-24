// Body coordinates in metres. The outer edge of the removable engine cover sweeps
// out around each rear tyre, then turns in at the bulkhead. Keep clear of the wing and roof.
export const PANELS = `
// The removable tail follows the haunches. Where it meets the door, the joint
// bends down the flank to the sill. Keep the thin recess about a pixel wide.
vec2 shut(vec3 p, float up, float side, float px) {
  if (px >= 0.026) return vec2(0.0);
  float x = p.x - uShape[1].y, z = abs(p.z), w = uShape[1].z, h = p.y;
  float deck = smoothstep(0.36, 0.78, up) * (1.0 - smoothstep(0.71, 0.81, h));
  float joint = z-w + 0.185 + 0.105*x*x;
  float tail = (1.0 - smoothstep(0.44,0.54,x)) * smoothstep(-0.72,-0.54,x) * deck;
  float shoulder = w-z, along = x - 0.51 - 0.34*max(0.0,shoulder) - 0.33*max(0.0,0.54-h);
  float nose = uShape[1].x-p.x-0.46 - 0.19*max(0.0,0.5-h) + 0.18*max(0.0,shoulder);
  float flank = smoothstep(w-0.39,w-0.24,z) * (1.0-smoothstep(0.72,0.84,h));
  float door = min(along,nose);
  float d = max(-door,0.172-h), turn = length(max(vec2(0.07-door,0.242-h),vec2(0.0))) - 0.07;
  if (door < 0.07 && h < 0.242) d = turn;
  float show = (1.0-smoothstep(0.009,0.026,px)), b = max(0.0035,0.69*px);
  float a = clamp((b-abs(joint))/px+0.5,0.0,1.0)*tail;
  float c = clamp((b-abs(d))/px+0.5,0.0,1.0)*flank*max(side,deck)*float(uShape[1].w < 0.5);
  return vec2(max(a,c),max(clamp((b-abs(joint-2.0*b))/px+0.5,0.0,1.0)*tail,clamp((b-abs(d-2.0*b))/px+0.5,0.0,1.0)*flank*max(side,deck)*float(uShape[1].w < 0.5)))*show;
}
// The low-pressure wake carries dirt over the outer shoulders, curving
// towards the centre behind the wheel. The nose collects rubber at the lip.
float grime(vec3 p, float up, float side) {
  float back = uShape[1].y-p.x, z = abs(p.z), w = uShape[1].z;
  float crown = smoothstep(w-0.19,w+0.145,z+0.14*back) * smoothstep(-0.52,0.31,back) * (1.0-smoothstep(0.70,0.79,p.y));
  float outflow = smoothstep(-0.16,0.14,back) * (1.0-smoothstep(0.48,0.79,back)) * (1.0-smoothstep(0.065,0.20,abs(z-w+0.04*back)));
  float flank = side * (1.0-smoothstep(0.19,0.56,p.y)) * smoothstep(uShape[1].y-0.45,uShape[1].y+0.32,p.x);
  return max(max(crown,outflow*0.75)*max(0.0,up),max(flank,0.8*smoothstep(uShape[0].y-0.5,uShape[0].y,p.x)));
}

// Five pressed louvres above the rear tyre. The mouth narrows at the ends,
// the rolled lip catches the sky, and the inside falls into shadow.
vec3 vent(vec3 p, float up, float px) {
  if (px >= 0.018 || up < 0.55 || p.y < 0.46) return vec3(0.0);
  vec2 q = vec2(p.x - uShape[1].y + 0.035, abs(p.z) - uShape[1].z);
  if (abs(q.x) > 0.16 || abs(q.y) > 0.13) return vec3(0.0);
  float end = smoothstep(0.078, 0.119, abs(q.y)), x = fract((q.x + end * 0.006) / 0.060 + 0.5) - 0.5;
  float show = (1.0 - smoothstep(0.006, 0.018, px)) * smoothstep(0.55, 0.82, up)
    * (1.0 - smoothstep(0.77, 0.86, p.y)) * (1.0 - end) * (1.0 - smoothstep(0.141, 0.153, abs(q.x)));
  float slot = clamp((0.012 - abs(x + 0.18) * 0.060) / px + 0.5, 0.0, 1.0);
  float lip = clamp((0.004 - abs(x - 0.085) * 0.060) / px + 0.5, 0.0, 1.0);
  return vec3(slot, lip, smoothstep(0.0, 0.12, x) * (1.0 - smoothstep(0.12, 0.49, x))) * show;
}
vec3 panel(vec3 p, float up, float px) {
  if (px >= 0.018 || up < 0.34 || p.y > 0.755) return vec3(0.0);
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
  if (vUv.x < -34.5) {
    float metal = lum(k.rgb);
    c = mix(NAVY, CREAM, metal > 0.62 ? 0.72 : metal > 0.32 ? 0.29 : 0.0);
    if (k.r > 1.5*k.g) c = ORANGE;
  } else if (uKind < 2 && uShape[0].z > 0.0) {
    vec3 p = vec3(dot(uCar[0], vec4(vP, 1.0)), dot(uCar[1], vec4(vP, 1.0)), dot(uCar[2], vec4(vP, 1.0)));
    float up = dot(uCar[1].xyz, g), px = 0.5 * (length(dFdx(vP)) + length(dFdy(vP)));
    float side = abs(dot(uCar[2].xyz, g));
    vec2 seam = shut(p, up, side, px);
    float rubber = grime(p, up, side);
    if (rubber > 0.28) {
      float trail = abs(p.z)-uShape[1].z-0.14*(p.x-uShape[1].y), width = max(px,0.002);
      float streak = max(0.021-abs(trail-0.043),max(0.012-abs(trail+0.024),0.038-abs(trail-0.14)));
      c = mix(c, over(c), 0.45 * clamp((streak-0.038*(1.0-rubber))/width+0.5,0.0,1.0)*smoothstep(0.28,0.68,rubber));
    }
    c = mix(mix(c, NAVY, seam.x), CREAM, seam.y*0.24);
    vec3 fin = vent(p, up, px);
    c = mix(mix(c, NAVY, fin.x), CREAM, fin.y * 0.55);
    vec3 joint = panel(p, up, px);
    c = mix(mix(c, NAVY, joint.x), CREAM, joint.y);
    if (uMode.x == 1) {
      float glass = lens(p, dot(uCar[0].xyz, g), t.rgb);
      if (glass > 0.0) {
        vec3 bulb = tail(p,v,px);
        lamp = max(lamp, glass * max(uWhole[1].w, uWhole[3].w - 1.0));
        vec3 redInk = mix(RED,ORANGE,cut(t.r-0.72));
        vec3 ruby = mix(mix(NAVY,RED,0.45),RED,smoothstep(0.10,0.22,bulb.x));
        ruby = mix(ruby,ORANGE,smoothstep(0.69,0.82,bulb.x));
        c = mix(c,mix(redInk,mix(ruby,CREAM,0.62*bulb.y),bulb.z),glass);
      }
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
      vec3 bulb = tail(L,v,px);
      ruby = mix(ruby,0.05+0.56*bulb.x+0.08*flutes,bulb.z);
      rearLight = (vec3(0.23,0.005,0.001)*bulb.x*(0.33+uWhole[1].w)+vec3(0.115,0.038,0.025)*bulb.y)*bulb.z*glass;
      // The w of the last column is one on a rounded body, plus braking.
      float stop = max(0.0, uWhole[3].w - 1.0);
      rearLight += vec3(1.0,0.013,0.003) * glass * (0.38 * uWhole[1].w + 2.8 * stop) * (0.55 + 0.45 * bulb.x);
      alb = mix(alb, vec3(ruby, 0.004, 0.002), glass);
      level = mix(level, 0.1, glass); rough = mix(rough, 0.19, glass); f0 = mix(f0, vec3(0.055), glass);
      bent += uCar[1].xyz * (glass * flutes * 0.18);
    }
    // Only where a red central lens is painted on the tail, below the wing.
    if ((uRain.x > 0.1 || uWind.w > 0.48) && G.x < -0.4 && L.x < -1.45 && across < 0.14 && L.y > 0.15 && L.y < 0.56) {
      rearLight += vec3(6.0,0.055,0.006) * smoothstep(0.1,0.38,t.r - 1.8 * max(t.g,t.b)) * cover(L.z,0.079,px);
    }
    // Light on the white number panel between the wheels.
    if (uHaze.w > 0.0 && abs(G.z) > 0.6) {
      vec2 q = (L.xy - vec2(-0.12,0.49)) / vec2(0.54,0.34);
      rearLight += uHaze.w * vec3(0.46,0.42,0.32) * smoothstep(0.26,0.72,min(alb.r,min(alb.g,alb.b))) * (1.0 - smoothstep(0.45,1.0,dot(q,q)));
    }
`;

export const WEATHER = `
    // Long smears and the shorter marks around them share the body's coordinates.
    vec2 seam = shut(L, G.y, abs(G.z), px);
    float rubber = grime(L, G.y, abs(G.z)), trail = across - 0.14*L.x - 0.51*L.y;
    vec2 sUv = vec2(L.x * 0.62 + 0.15*L.z, trail*3.9), sDx = dFdx(sUv), sDy = dFdy(sUv);
    vec2 pUv = vec2(L.x*1.8 + L.z, trail*2.4), pDx = dFdx(pUv), pDy = dFdy(pUv);
    if (rubber > 0.0) {
      vec4 streak = textureGrad(uDetail, vec3(sUv, 4), sDx, sDy);
      float film = clamp(rubber*(0.27 + 0.95*(0.5-streak.b) + 0.74*(0.5-fine.b) + 0.3*(0.5-spots.b)), 0.0, 0.78);
      float pepper = smoothstep(0.62, 0.81, textureGrad(uDetail, vec3(pUv, 0), pDx, pDy).b) * rubber;
      film = max(film, 0.85*pepper);
      alb = mix(alb, vec3(0.038,0.031,0.026), film);
      f *= 1.0 - film; rough = mix(rough, 0.8, film); level += 3.6*film;
    }
    alb = mix(alb, vec3(0.006), seam.x) + seam.y * vec3(0.08);
    f *= 1.0-seam.x; f0 *= 1.0-seam.x;
`;
