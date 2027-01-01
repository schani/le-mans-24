// Draw columns only where there is water. The mirror pass leaves its coverage,
// grain and ripples in destination alpha, including the gaps in the white paint.
import { F } from './shaders.js';
import { units, rear } from './lamps.js';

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
    this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer();
    this.data = new Float32Array(12*256);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,this.data.byteLength,gl.STREAM_DRAW);
    for (let k=0;k<3;k++) {
      gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k,1);
      gl.vertexAttribPointer(k,4,gl.FLOAT,false,48,k*16);
    }
    gl.bindVertexArray(null);
  }
  draw(s,cars,cam,moulds) {
    const { gl, lights, night } = s, { data, p } = this;
    if (!lights || !s.wx.film) return;
    let n = 0;
    // Front lenses first, so the direct glow is one contiguous draw.
    for (const head of [true,false]) {
      for (const c of cars) {
        if (c.d>155 || c.d<1 || dot(c.at,cam.ahead)<1) continue;
        const facing = dot(c.ahead,c.at)/c.d*(head?-1:1);
        if (facing<0.22) continue;
        const fr = s.wheels.frames?.get(c.id), index = moulds.get(c.id)-1;
        const l = head ? units[index]?.[1] : rear[index];
        const z = l ? (l[0]+(head?0:l[2]*0.65))*0.001 : 0.72;
        const y = l ? l[1]*0.001 : head ? 0.42 : 0.55;
        const x = head ? Math.min(2.05, (fr?.shape[1]??2.2)-0.12) : (fr?.shape[0]??-2.13)+0.055;
        const floor = fr ? -fr.m[7]-dot(c.at,c.up) : 0;
        const power = lights*Math.min(1,(155-c.d)/30,(facing-0.22)*2.4) * (head ? 0.62+night*1.45 : 0.08+night*0.24+1.4*(c.braking??0));
        for (const sign of [-1,1]) {
          const at = c.at.map((a,i)=>a+x*c.ahead[i]+(y+floor)*c.up[i]+sign*z*c.right[i]);
          data.set([...at,y,...c.up,head?0.69:0.54,power,power*(head?0.9:0.036),power*(head?0.67:0.008),0.54],12*n++);
        }
      }
      if (head) this.front = n;
    }
    if (night>0) for (const l of s.track.lamps) {
      if (n>=256) break;
      const x=l.at[0]-cam.eye[0], y=l.at[1]-cam.eye[1], z=l.at[2]-cam.eye[2];
      if (x*x+z*z>190*190 || y<0.4) continue;
      const at=[x,y,z], d=dot(at,cam.ahead);
      if (d<3 || Math.abs(dot(at,cam.right))>d*1.45) continue;
      const k=night*Math.min(1,(190-Math.hypot(x,z))/35)*2.4;
      data.set([x,y,z,y+1.5,0,1,0,1.4,k*l.colour[0],k*l.colour[1],k*l.colour[2],0],12*n++);
    }
    if (!n) return;
    s.plain(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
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
