// Blades of grass around the camera. Patches of blades are drawn many times over; each blade looks up in a small map of the ground (height, colour, kind of surface, drawn from the track itself) whether and how it grows there.
import { HEAD, FRAME, COMMON, PLACE, SKYMAP, HAZE, SHADOW, LIGHT } from './glsl.js'; import { VOLUME, CELLS } from './surround.js';
const MAP = 1024, WIDE = 110, BLADES = 220; // texels and metres of the map; blades in a patch
const RINGS = [[0.8, 0, 13, 2, 0.8], [1.6, 0, 20, 0, 1], [1.6, 20, 27, 0, 0.92], [1.6, 27, 36, 0, 0.66], [4.2, 26, 52, 1, 1], [4.2, 52, 66, 1, 0.97], [4.2, 66, 80, 1, 0.62]];
const VS = HEAD + FRAME + COMMON + PLACE + SKYMAP + HAZE + SHADOW.replace('soft(c, float(k))', 'texture(uShadowMap, vec4(c.xy, float(k), c.z))') + LIGHT + VOLUME + ` // (one look at the shadow map is enough for a blade)
layout(location = 0) in vec4 aBlade; layout(location = 1) in vec3 aShape; layout(location = 2) in vec4 aPatch; uniform sampler2D uGroundY, uGroundC; uniform vec4 uNearArea, uYRange; out vec3 vC;
// aBlade: place in the patch, direction, size; aShape: side, height along the blade, number; aPatch: place, size, kind
void main() { vec2 x = aPatch.xy + aBlade.xy * aPatch.z, uv = (x - uNearArea.xy) * uNearArea.z; if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; }
  vec4 g = textureLod(uGroundC, uv, 0.0); float kind = floor(g.a * 16.0); float grow = kind == 2.0 ? smoothstep(-0.05, 0.015, g.g - max(g.r * 0.93, g.b * 1.15)) : kind == 4.0 || kind == 3.0 ? smoothstep(0.012, 0.05, g.g - max(g.r * 1.01, g.b * 1.15)) * 0.8 : 0.0; grow *= smoothstep(0.84, 0.68, g.b / max(g.g, 1e-3)); /* (none on white paint) */
  if (grow < 0.048 || aBlade.w > grow + 0.35) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; }
  float y = uYRange.x + textureLod(uGroundY, uv, 0.0).r * uYRange.z; vec3 root = vec3(x.x, y, x.y) - uEye.xyz; float d = length(root), far = aPatch.w > 1.5 ? smoothstep(13.0, 5.0, d) : aPatch.w > 0.5 ? smoothstep(26.0, 34.0, d) * smoothstep(80.0, 66.0, d) : smoothstep(36.0, 27.0, d);
  // (the far ones are one triangle where the near ones are three: a quarter wider at the foot, so that they cover as much)
  // the farther away, the fewer blades, but wider ones; each gets narrower and narrower before it goes, and never shorter: nothing grows in front of the car. melt: those far away are more and more like the ground they stand on, so that no line shows where they end
  float keep = aPatch.w > 1.5 ? 1.0 : aPatch.w > 0.5 ? 1.0 - 0.45 * smoothstep(44.0, 66.0, d) : 1.0 - 0.45 * smoothstep(14.0, 30.0, d), number = aShape.z / ${BLADES}.0; far *= keep > 0.999 ? 1.0 : smoothstep(keep, keep * 0.84, number); if (far < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; }
  float bare = hash12(floor(x * 1.7)) * 0.35 + hash12(floor(x * 0.31) + 7.0) * 0.45; float tuft = smoothstep(0.62, 0.95, hash12(floor(x * 0.9) + 3.0)) * smoothstep(0.4, 0.8, hash12(floor(x * 0.11) + 11.0)), h = (0.05 + 0.10 * aBlade.w) * (0.55 + bare + 1.1 * tuft) * grow * (aPatch.w > 1.5 ? 0.85 : 1.0); if (h < 0.018) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; }
  float melt = smoothstep(40.0, 74.0, d), t = aShape.y, a = aBlade.z, w = (aPatch.w > 1.5 ? 0.0042 : aPatch.w > 0.5 ? 0.0199 : 0.0065) * (1.0 + d * 0.025) * inversesqrt(keep) * (1.0 - t * t) * far; vec2 dir = vec2(cos(a), sin(a)), side = normalize(vec2(-root.z, root.x) + dir * 0.6 * d + 1e-4); float wind = sin(uEye.w * 2.1 + x.x * 0.35 + x.y * 0.22) * 0.5 + sin(uEye.w * 5.3 + x.x * 1.9 + a) * 0.25; vec2 lean = dir * (0.35 + 0.3 * aBlade.w) + vec2(0.8, 0.35) * wind * 0.35; vec3 p = root + vec3(side.x * aShape.x * w + lean.x * h * t * t, h * t * (1.0 - 0.15 * t), side.y * aShape.x * w + lean.y * h * t * t);
  vec3 n = normalize(vec3(lean.x * 0.5, 1.0, lean.y * 0.5)); float s = sunlight(p, vec3(0, 1, 0)), open = skyShare(textureLod(uVolumeMap, vec3((p.xz + uEye.xz - uVolume.xy) * uVolume.z, (log2(1.0 + max(p.y - root.y, 0.0) / 1.3) * 0.885 + 0.5) / 6.0), 0.0), n); vec3 v = -normalize(p); float b0 = clamp(dot(-v, uSun.xyz), 0.0, 1.0), back = b0 * b0 * b0;
#ifdef WET
  g.rgb *= mix(vec3(1), vec3(0.45, 0.61, 0.49), uRain.y);
#endif
  g.rgb *= turf(g.rgb); vec3 c = g.rgb * (0.78 + 0.5 * aBlade.w) * mix(vec3(1.0), vec3(1.14, 1.12, 0.88), t * 0.55) * mix(vec3(1.0), mix(vec3(0.84, 1.0, 0.88), vec3(1.18, 1.07, 0.84), hash12(aBlade.xy * 91.0)), 0.45); float ao = mix(0.45, 1.25, t); c = c * (uSunCol.rgb / PI * s * (clamp(dot(n, uSun.xyz), 0.0, 1.0) + back * 0.9 * t) + ambient(n) * open) * ao; if (melt > 0.0) { vec3 earth = g.rgb * (uSunCol.rgb / PI * s * max(uSun.y, 0.0) + ambient(vec3(0, 1, 0)) * open); c = mix(c, earth, melt); }
#ifdef WET
  c += uSky.rgb * t * t * open * 0.027 * uRain.y * (1.0 - melt);
#endif
  vC = squeeze(hazed(c, p) * uMisc.x); gl_Position = clip(p); }`;
const FS = HEAD + `in vec3 vC; layout(location = 0) out vec4 o; void main() { o = vec4(vC, 1.0); }`;
const MAP_VS = HEAD + `layout(location = 0) in vec3 aPos; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; layout(location = 6) in vec2 aLine; uniform sampler2D uElements; uniform vec4 uArea, uYRange; out vec2 vUv; out float vTurf; flat out vec4 vE;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 4, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vUv = aUv; vTurf = aLine.x - aLine.y; vec3 q = vec3((aPos.xz - uArea.xy) * uArea.z, (aPos.y - uYRange.x) * uYRange.y); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
const MAP_FS = HEAD + `in vec2 vUv; in float vTurf; flat in vec4 vE; layout(location = 0) out vec4 oC; uniform sampler2DArray uTex0, uTex1, uTex2, uTex3; vec4 layer(float id, vec2 uv) { int k = int(id) >> 9; vec3 c = vec3(uv, float(int(id) & 511)); if (k == 0) return texture(uTex0, c); if (k == 1) return texture(uTex1, c); if (k == 3) return texture(uTex3, c); return texture(uTex2, c); }
void main() { vec3 c = layer(vE.x, vUv).rgb; if (vE.z == 2.0 && vTurf < -0.025) c = vec3(0.16, 0.09, 0.05); oC = vec4(c, (vE.z + 0.5) / 16.0); }`;
let GRASS_MESH = null;
function grassMesh() {
  if (GRASS_MESH) return GRASS_MESH;
  let seed = 1; const rnd = () => (seed = Math.imul(seed, 48271) & 0x7fffffff) / 0x7fffffff;
  const shape = [[-1, 0], [1, 0], [-1, 0.45], [1, 0.45], [0, 1]], V = new Float32Array(BLADES * 5 * 7), I = new Uint16Array(BLADES * 12);
  let vo = 0, i0 = 0, i1 = BLADES * 9;
  for (let b = 0; b < BLADES; b++) {
    const r0 = rnd(), r1 = rnd(), r2 = rnd() * 6.283, r3 = rnd(), at = b * 5;
    for (let s = 0; s < 5; s++) { V[vo++] = r0; V[vo++] = r1; V[vo++] = r2; V[vo++] = r3; V[vo++] = shape[s][0]; V[vo++] = shape[s][1]; V[vo++] = b; }
    I[i0++] = at; I[i0++] = at + 1; I[i0++] = at + 2; I[i0++] = at + 1; I[i0++] = at + 3; I[i0++] = at + 2; I[i0++] = at + 2; I[i0++] = at + 3; I[i0++] = at + 4;
    I[i1++] = at; I[i1++] = at + 1; I[i1++] = at + 4;
  }
  return GRASS_MESH = { V, I, n: BLADES * 9 };
}
export class Grass {
  dry() { return this.s.program(VS, FS); }
  wet() { return this.s.program(VS.replace('void main()', '\n#define WET\nvoid main()'), FS); }
  constructor(s) { this.s = s; const { gl } = s; if (!s.wetStart) this.p = this.dry(); this.mapP = s.program(MAP_VS, MAP_FS); if (!s.options?.prewarm) this.ensure();
    const { V, I, n } = grassMesh(); this.n = n;
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); this.patches = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.patches); this.list = new Float32Array(4 * 4096); this.runs = new Int32Array(RINGS.length * 4); this.counts = RINGS.map(r => Math.round(BLADES * r[4]) * (r[3] === 1 ? 3 : 9)); this.offsets = RINGS.map(r => r[3] === 1 ? this.n * 2 : 0); gl.bufferData(gl.ARRAY_BUFFER, this.list.byteLength, gl.DYNAMIC_DRAW); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(2, 1); for (let k = 0; k < 3; k++) gl.enableVertexAttribArray(k); gl.bindVertexArray(null); this.yRange = [0, 1 / 100, 100, 0]; }
  // the depth texture itself carries the ground height over [y0, y1], saving both the R32F color target and the separate depth renderbuffer (-4 MB)
  ensure() { if (this.y) return; const { s } = this, { gl } = s, T = gl.TEXTURE_2D; this.y = s.make(T, gl.DEPTH_COMPONENT16, MAP, MAP, { filter: gl.NEAREST }); this.c = s.make(T, gl.RGBA8, MAP, MAP, { filter: gl.NEAREST }); this.f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, this.c, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, T, this.y, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0]); gl.bindFramebuffer(gl.FRAMEBUFFER, null); s.bind('uGroundY', T, this.y); s.bind('uGroundC', T, this.c); }
  idle() { const { gl } = this.s; if (!this.y) return; gl.deleteTexture(this.y); gl.deleteTexture(this.c); gl.deleteFramebuffer(this.f); this.y = this.c = this.f = this.at = null; }
  // which squares of the track hold grass at all; from the map of the whole track (1-bit packed)
  track(T) { const { s } = this, v = s.surround.cells, m = this.where = new Uint32Array(CELLS * CELLS >> 5); for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) { const c = v[y * CELLS + x]; if (c >= 2 && c <= 4) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < CELLS && b < CELLS) { const idx = b * CELLS + a; m[idx >>> 5] |= 1 << (idx & 31); } } } s.surround.cells = null; this.ground = T.E.map((_, k) => k).filter(k => T.flat[k] && T.classOf[k] >= 1 && T.classOf[k] <= 4); let y0 = 1e9, y1 = -1e9; const H = s.surround.h; for (let i = 0, L = H.length; i < L; i++) { const y = H[i]; if (y > -9000) { if (y < y0) y0 = y; if (y > y1) y1 = y; } } if (y0 > y1) { y0 = -10; y1 = 10; } y0 -= 2; const span = Math.max(1, y1 + 2 - y0); this.yRange = [y0, 1 / span, span, 0]; this.at = null; }
  // the map around the camera, drawn anew when the camera has moved on
  map(eye, ahead) { this.ensure(); const { s } = this, { gl, track: T } = s, c = [eye[0] + ahead[0] * 38, eye[2] + ahead[2] * 38]; if (this.at && Math.hypot(c[0] - this.at[0], c[1] - this.at[1]) < 7) return; const step = WIDE / MAP, x = Math.round((c[0] - WIDE / 2) / step) * step, z = Math.round((c[1] - WIDE / 2) / step) * step; this.at = c; this.area = [x, z, 1 / WIDE, 0]; const p = this.mapP; gl.bindFramebuffer(gl.FRAMEBUFFER, this.f); s.plain(); gl.viewport(0, 0, MAP, MAP); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.clearDepth(1); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(p.p); gl.uniform4fv(p.u.uArea, this.area); gl.uniform4fv(p.u.uYRange, this.yRange); gl.bindVertexArray(T.vao); s.elements(this.ground, (a, _, b, r) => Math.abs(a - x - WIDE / 2) < WIDE / 2 + r && Math.abs(b - z - WIDE / 2) < WIDE / 2 + r); }
  draw(eye, ahead, seen) { const { s, where, runs, counts } = this, { gl, surround } = s, L = this.list, area = surround.area, ax = area[0], az = area[1], kc = area[2] * CELLS, H = surround.h, ex = eye[0], ey = eye[1], ez = eye[2], ahx = ahead[0], ahz = ahead[2];
    const vf = seen.k === 1, ox = seen.ox, oy = seen.oy, oz = seen.oz, rx = seen.rx, ry = seen.ry, rz = seen.rz, ux = seen.ux, uy = seen.uy, uz = seen.uz, fx = seen.fx, fy = seen.fy, fz = seen.fz, tx = seen.tx, ty = seen.ty, sx = seen.sx, sy = seen.sy, fd = seen.d;
    let n = 0, nr = 0;
    // rings of patches: size, from, to, kind, share of the blades that is still seen there (`keep` in the shader; they are in random order)
    for (let rk = 0; rk < RINGS.length; rk++) {
      const ring = RINGS[rk], size = ring[0], r0 = ring[1], r1 = ring[2], kind = ring[3], r02 = r0 * r0, r12 = r1 * r1, half = size * 0.5, rad = size + 1.5, rsx = rad * sx, rsy = rad * sy;
      const first = n, c = Math.ceil(r1 / size), bx = Math.floor(ex / size), bz = Math.floor(ez / size);
      for (let j = -c; j <= c; j++) {
        const z = (bz + j) * size, cz = z + half, dz = cz - ez, dz2 = dz * dz;
        if (dz2 >= r12) continue;
        const cj = Math.floor((cz - az) * kc);
        if (cj < 0 || cj >= CELLS) continue;
        const row = cj * CELLS, dzAh = dz * ahz, ozOff = cz - oz;
        for (let i = -c; i <= c; i++) {
          const x = (bx + i) * size, cx = x + half, dx = cx - ex, d2 = dx * dx + dz2;
          if (d2 >= r12 || d2 < r02 || dx * ahx + dzAh < -size) continue;
          const ci = Math.floor((cx - ax) * kc);
          if (ci < 0 || ci >= CELLS) continue;
          const idx = row + ci;
          if (!(where[idx >>> 5] & (1 << (idx & 31)))) continue;
          const y = H[idx];
          if (vf) {
            const px = cx - ox, py = y - oy, pz = ozOff, a = fx * px + fy * py + fz * pz;
            if (a < -rad || a > fd + rad) continue;
            const axv = rx * px + ry * py + rz * pz; if ((axv < 0 ? -axv : axv) - a * tx > rsx) continue;
            const ayv = ux * px + uy * py + uz * pz; if ((ayv < 0 ? -ayv : ayv) - a * ty > rsy) continue;
          } else if (!seen(cx, y, cz, rad)) continue;
          if (n >= 4096) continue;
          const o = n++ * 4; L[o] = x; L[o + 1] = z; L[o + 2] = size; L[o + 3] = kind;
        }
      }
      if (n > first) { runs[nr++] = first; runs[nr++] = n - first; runs[nr++] = counts[rk]; runs[nr++] = this.offsets[rk]; }
    }
    if (!n) return; gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.patches); gl.bufferSubData(gl.ARRAY_BUFFER, 0, L, 0, n * 4); gl.useProgram(this.p.p); gl.uniform4fv(this.p.u.uNearArea, this.area); gl.uniform4fv(this.p.u.uYRange, this.yRange); for (let i = 0; i < nr; i += 4) { gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, runs[i] * 16); gl.drawElementsInstanced(gl.TRIANGLES, runs[i + 2], gl.UNSIGNED_SHORT, runs[i + 3], runs[i + 1]); } this.count = n; }
}
