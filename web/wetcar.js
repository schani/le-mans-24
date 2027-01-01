// What the road sees from underneath. Use the real bodies and the wheel contact
// plane of each car. The spare row of each copied matrix carries floor height,
// lamp switch, lamp mould and deceleration. The image stores exposed radiance.
import { F } from './shaders.js';
import { PLACE } from './glsl.js';
import { BOWL, TAIL } from './lamps.js';
import { LENS } from './bodywork.js';
const VS = F + PLACE + `
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUv;
layout(location=2) in vec4 aCol; layout(location=4) in vec4 aNormal;
uniform mat4 uWhole;
out vec2 vUv; out vec3 vN,vP,vLocal; out vec4 vCol;
void main() {
  vLocal = vec3(aPos.x,aPos.y-uWhole[0].w,aPos.z);
  vUv = aUv; vN = mat3(uWhole)*aNormal.xyz; vCol = aCol.bgra;
  vP = (uWhole*vec4(aPos,1.0)).xyz - 2.0*uWhole[1].xyz*(vLocal.y-0.012);
  gl_Position = clip(vP);
  // Leave space below the screen for lights just outside the chase view.
  gl_Position.y = 0.86*gl_Position.y + 0.14*gl_Position.w;
}`;
const FS = F + BOWL + LENS + `
uniform mat4 uWhole; uniform sampler2D uTex; uniform int uKind; uniform ivec4 uMode; uniform vec4 uBase;
in vec2 vUv; in vec3 vN,vP,vLocal; in vec4 vCol; out vec4 o;
#define uCar uWhole
` + TAIL + `
void main() {
  vec3 n = normalize(vN), v = reflect(-normalize(vP),uWhole[1].xyz);
  vec4 k = uBase.a > 0.0 ? uBase : vCol;
  if (uMode.x == 1) {
    vec4 t = texture(uTex,vUv);
    if (uMode.y == 0) k = t; else if (uMode.y == 2) k.rgb = mix(k.rgb,t.rgb,t.a); else k *= t;
  }
  float up = 0.22 + 0.78*smoothstep(-0.7,0.7,n.y);
  vec3 c = pow(k.rgb, vec3(2.2)) * (uSky.rgb*up + uSunCol.rgb/PI*max(0.0,dot(n,uSun.xyz))) * uMisc.x;
  if (uKind == 3) {
    c *= 0.28;
    if (abs(vUv.x+16.0)<0.85) {
      vec4 t = reflector(vUv, transpose(mat3(uWhole))*v, 0.0);
      c += vec3(1.0,0.9,0.67) * (0.08*t.x + uWhole[1].w*(8.0*t.y + 1.8*t.z));
    }
  } else if (vLocal.x < -1.46 && abs(vLocal.z)>0.34) {
    float glass = lens(vLocal,dot(n,uWhole[0].xyz),k.rgb);
    vec3 bulb = tail(vLocal,v,0.002);
    float lamp = glass * (0.48 + 0.52 * bulb.x * bulb.z);
    c += vec3(1.0,0.044,0.012) * lamp * (0.08 + 0.48*uWhole[1].w + 3.4*uWhole[3].w);
  }
  o = vec4(sqrt(max(c,0.0))*0.5,1.0) * (2.0*fract(uWhole[2].w)) * (1.0-smoothstep(10.0,17.0,length(vP)));
}`;

export class Inverted {
  constructor(s) {
    this.s = s; const { gl } = s;
    this.car = this.carHoles = s.program(VS, FS); this.tyres = s.wheels.reflected();
    this.fb = gl.createFramebuffer(); this.depth = null;
    this.planes = new Map(); this.moulds = new Map(); this.opacity = new Map(); this.list = [];
    this._dist = []; this._placePool = []; this._recPool = [];
  }
  idle() { const { gl } = this.s; if (this.image) { gl.deleteTexture(this.image); this.image = null; } if (this.depth) { gl.deleteRenderbuffer(this.depth); this.depth = null; } this.a = this.b = 0; this.planes.clear(); this.moulds.clear(); this.opacity.clear(); this.list.length = 0; }
  draw(s, a, b) {
    const { gl, wheels, lists3, pic } = s, { planes, list } = this;
    a = Math.ceil(a*0.63); b = Math.ceil(b*0.63);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    if (!this.image || this.a !== a || this.b !== b) {
      this.a = a; this.b = b;
      if (this.image) gl.deleteTexture(this.image);
      this.image = s.make(gl.TEXTURE_2D, gl.RGBA8, a, b);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.image, 0);
      this.depth ??= gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, a, b);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    s.plain(); gl.viewport(0,0,a,b); gl.clearColor(0,0,0,0); gl.clearDepth(s.farthest); gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(s.nearer);
    list.length = 0; planes.clear(); this.moulds.clear(); this.opacity.clear();
    // The stream is sorted by material. Select by distance before traversing
    // it so the player's own reflection survives a crowded starting grid.
    const distance = this._dist; distance.length = 0;
    for (let i = 0, L = lists3.solid.length; i < L; i++) {
      const r = lists3.solid[i];
      if (!r.body || r.skip) continue;
      const p = r.body.place;
      if (!planes.has(p)) {
        const d = Math.hypot(p[12], p[13], p[14]);
        this.moulds.set((r.own ?? pic.recs)[r.q + 11], p[11]);
        planes.set(p, d); distance.push(d);
      }
    }
    distance.sort((x, y) => x - y);
    const limit = Math.min(17, distance[2] ?? 17);
    // Fade towards the fourth car's distance before exchanging places.
    const edge = Math.min(19, distance[3] ?? 19);
    planes.clear();
    let pn = 0, rn = 0;
    for (let bi = 0; bi < 3; bi++) {
      const batch = bi === 0 ? lists3.solid : bi === 1 ? lists3.stickers : lists3.glass;
      for (let i = 0, L = batch.length; i < L; i++) {
        const r = batch[i], rb = r.body;
        if (!rb || r.skip || rb.k < 0) continue;
        const p = rb.place;
        let place = planes.get(p);
        if (!place) {
          const dist = Math.hypot(p[12], p[13], p[14]);
          if (dist > limit) continue;
          const id = (r.own ?? pic.recs)[r.q + 11], fr = wheels.frames?.get(id);
          if (!fr) continue;
          place = this._placePool[pn]; if (!place) this._placePool[pn] = place = new Float32Array(16); pn++;
          place.set(p);
          place[3] = -fr.m[7] - p[4] * p[12] - p[5] * p[13] - p[6] * p[14];
          // The integer is the lamp index, the fraction is half the opacity.
          const fade = Math.min(1, (edge - dist) / 2);
          this.opacity.set(id, fade); place[11] += 0.5 * fade;
          place[15] = p[15] - 1; planes.set(p, place);
        }
        let rec = this._recPool[rn];
        if (!rec) this._recPool[rn] = rec = { q: 0, c: 0, t: 0, skip: false, own: null, at: 0, body: { m: null, place: null, level: 2, k: 0 } };
        rn++; rec.q = r.q; rec.c = r.c; rec.t = r.t; rec.own = r.own; rec.at = r.at;
        const b = rec.body; b.m = rb.m; b.place = place; b.k = rb.k;
        list.push(rec);
      }
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,null); gl.frontFace(gl.CW); s.stream(list,0,this); gl.frontFace(gl.CCW);
    wheels.reflect(this.tyres, limit, this.opacity); gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]); s.plain();
  }
}
