// Draw columns only where there is water. The mirror pass leaves its coverage,
// grain and ripples in destination alpha, including the gaps in the white paint.
import { F } from './shaders.js';
import { lampsOf, rear } from './lamps.js';

const VS = F + `
layout(location=0) in vec4 aLight; // position, height above the tyre plane
layout(location=1) in vec4 aAxis;  // plane normal, half width
layout(location=2) in vec4 aTint;  // exposed radiance, radius of direct glare
uniform sampler2D uNear;
uniform bool uDirect;
out vec2 v; flat out vec3 tint; flat out float top;
void main() {
  v = vec2(gl_VertexID&1,gl_VertexID>>1)*2.0-1.0;
  vec3 lamp = mat3(uView)*aLight.xyz;
  vec3 image = mat3(uView)*(aLight.xyz-2.0*aAxis.xyz*aLight.w);
  float z = max(lamp.z,0.1);
  vec2 uv = 0.5+0.5*uProj.xy*lamp.xy/z;
  float depth = uProj.z/max(1.e-6,NEAR(textureLod(uNear,uv,0.0)).r);
  float visibility = smoothstep(-1.5,-0.15,depth-lamp.z);
  if (any(lessThan(uv,vec2(0))) || any(greaterThan(uv,vec2(1)))) visibility = 1.0;
  tint = aTint.rgb * visibility;
  vec3 p = uDirect ? lamp : image;
  float width = aAxis.w + 0.008*z;
  vec2 size = uDirect ? vec2(aTint.w+0.009*z) : vec2(width,1.3+0.075*z+1.25*aLight.w);
  // Do not drag a streak behind the car, past the point below its lamps.
  top = max(1.0,size.y/(1.25*aLight.w+0.019*z));
  gl_Position = vec4((p.xy+v*size)*uProj.xy,0,p.z);
}`;
const FS = F + `
in vec2 v; flat in vec3 tint; flat in float top; uniform bool uDirect; out vec4 o;
void main() {
  float r = dot(v,v), f;
  if (uDirect) f = 5.0*exp(-r*95.0)+0.39*exp(-r*6.5);
  else {
    float y = min(1.0,max(-v.y,v.y*top));
    float x = v.x/(0.66+0.52*y);
    f = (0.33*exp(-x*x*4.5)+0.67*exp(-x*x*18.0)) * (1.0-y)*(1.0-y);
  }
  o = vec4(f*tint,0);
}`;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export class Columns {
  constructor(s) {
    const { gl } = s;
    this.p = s.program(VS,FS);
    this.data = new Float32Array(12*256);
    this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.STREAM_DRAW);
    for (let k=0;k<3;k++) {
      gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k,1);
      gl.vertexAttribPointer(k,4,gl.FLOAT,false,48,k*16);
    }
    gl.bindVertexArray(null);
  }
  draw(s,cars,cam) {
    const { gl, lights, night, moulds } = s, { data, p } = this;
    if (!lights || !s.wx.film) return;
    let n = 0;
    const camAhead = cam.ahead, camRight = cam.right, camEye = cam.eye, frames = s.wheels.frames;
    // Front lenses first, so the direct glow is one contiguous draw.
    for (let hi = 0; hi < 2; hi++) {
      const head = hi === 0;
      for (let ci = 0, cl = cars.length; ci < cl; ci++) {
        const c = cars[ci];
        if (c.d>155 || c.d<1 || dot(c.at,camAhead)<1) continue;
        const facing = dot(c.ahead,c.at)/c.d*(head?-1:1);
        if (facing<0.22) continue;
        const fr = frames?.get(c.id), index = (moulds.get(c.id)??0)-1;
        const jb = c.jelly, at = jb ? jb.at : c.at, ah = jb ? jb.ahead : c.ahead, up = jb ? jb.up : c.up, rt = jb ? jb.right : c.right, rup = c.up;
        const floor = fr ? (fr.floor ?? (-fr.m[7]-dot(c.at,rup))) : 0;
        const power = lights*Math.min(1,(155-c.d)/30,(facing-0.22)*2.4) * (head ? 0.62+night*1.45 : 0.08+night*0.24+1.4*(c.braking??0));
        const hw = head ? 0.69 : 0.54, pg = power*(head?0.9:0.036), pb = power*(head?0.67:0.008);
        // every reflector of the front has its own light, where its glass is
        const list = head ? lampsOf(index+1) : null, count = head ? list.length : 1, share = count > 1 ? 0.62 : 1;
        for (let j = 0; j < count; j++) {
          const l = head ? list[j] : rear[index];
          const x = head ? l[0]*0.001 : (fr?.shape[0]??-2.13)+0.055;
          const y = l ? l[1]*0.001 : 0.55, yf = y + floor;
          const z = head ? l[2]*0.001 : l ? (l[0]+l[2]*0.65)*0.001 : 0.72;
          const bx = at[0] + x*ah[0] + yf*up[0], by = at[1] + x*ah[1] + yf*up[1], bz = at[2] + x*ah[2] + yf*up[2];
          for (let sign = -1; sign <= 1 && n < 256; sign += 2) {
            const o = 12 * n++;
            data[o] = bx + sign*z*rt[0]; data[o+1] = by + sign*z*rt[1]; data[o+2] = bz + sign*z*rt[2]; data[o+3] = y;
            data[o+4] = rup[0]; data[o+5] = rup[1]; data[o+6] = rup[2]; data[o+7] = hw;
            data[o+8] = power*share; data[o+9] = pg*share; data[o+10] = pb*share; data[o+11] = 0.54;
          }
        }
      }
      if (head) this.front = n;
    }
    if (night>0) {
      const lamps = s.track.lamps, ex = camEye[0], ey = camEye[1], ez = camEye[2];
      for (let li = 0, ll = lamps.length; li < ll; li++) {
        if (n>=256) break;
        const l = lamps[li], x = l.at[0]-ex, y = l.at[1]-ey, z = l.at[2]-ez;
        if (x*x+z*z>190*190 || y<0.4) continue;
        const d = x*camAhead[0] + y*camAhead[1] + z*camAhead[2];
        if (d<3 || Math.abs(x*camRight[0] + y*camRight[1] + z*camRight[2])>d*1.45) continue;
        const k = night*Math.min(1,(190-Math.hypot(x,z))/35)*2.4, o = 12 * n++, col = l.colour;
        data[o] = x; data[o+1] = y; data[o+2] = z; data[o+3] = y+1.5;
        data[o+4] = 0; data[o+5] = 1; data[o+6] = 0; data[o+7] = 1.4;
        data[o+8] = k*col[0]; data[o+9] = k*col[1]; data[o+10] = k*col[2]; data[o+11] = 0;
      }
    }
    if (!n) return;
    s.plain(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,12*n);
    gl.useProgram(p.p); gl.enable(gl.BLEND); gl.blendFunc(gl.DST_ALPHA,gl.ONE);
    gl.uniform1i(p.u.uDirect,0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,n);
    if (this.front) {
      gl.blendFunc(gl.ONE,gl.ONE); gl.uniform1i(p.u.uDirect,1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.front);
    }
    s.plain();
  }
}
