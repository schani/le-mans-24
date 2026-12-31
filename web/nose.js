// Measure each clear front cover separately. Use its width and height in metres,
// allowing for a cover that lies nearly flat over the lamps.
export function lenses(parts) {
  for(const {v,n,t,tcw} of parts) {
    if (t!==2 || tcw===undefined || n<12) continue;
    for(const side of [-1,1]){
      const points=[];
      // Clear strips across the bumper and fog lights can share this draw.
      let mixed=false;
      for(let i=0;i<v.length;i+=11)if(Math.abs(v[i+2])<0.28)mixed=true;
      for(let i=0;i<v.length;i+=33){
        if([i,i+11,i+22].every(j=>v[j+2]*side>0.28 && (!mixed || v[j+1]>0.34)))points.push(i,i+11,i+22);
      }
      if(!points.length || points.some(i=>v[i]<1.43 || v[i+1]>0.71))continue;
      const range=f=>{const a=points.map(f),lo=Math.min(...a),hi=Math.max(...a);return [(lo+hi)/2,hi-lo];};
      const z=i=>side*v[i+2], y=i=>0.82*v[i+1]-0.38*v[i];
      const [middle,w]=range(z),[centre,h]=range(y);
      if(w<0.095||h<0.075||w>0.58)continue;
      const pair=w>0.27 || h>0.255, vertical=h>w, radius=0.46*Math.min(w/(pair&&!vertical?2:1),h/(pair&&vertical?2:1));
      for(const i of points){
        const a=(z(i)-middle)/radius,b=(y(i)-centre)/radius;
        v[i+6]=-16+(pair?(vertical?b:a):a)*0.1;
        v[i+7]=(pair&&vertical?a:b)+(pair?10:0);
      }
    }
  }
}
export const BOWL = `
vec3 reflector(vec2 uv,vec3 eye) {
  vec2 p=vec2((uv.x+16.0)*10.0,uv.y);
  if(p.y>5.0){p.y-=10.0;p.x=abs(p.x)-1.04;}
  float r=length(p), aa=max(0.012,fwidth(r));
  vec2 q=p+eye.xy*0.13;
  float rim=1.0-smoothstep(0.032,0.032+aa,abs(r-0.93));
  float core=1.0-smoothstep(0.18,0.21+aa,length(q));
  float silver=clamp(0.37-0.52*q.y+0.24*cos(6.0*q.x+3.0*q.y)*(1.0-smoothstep(0.06,0.25,aa)),0.03,1.0);
  return vec3(max(rim,silver*(1.0-smoothstep(0.77,0.84+aa,r))),core,1.0-smoothstep(0.58,0.85+aa,r));
}
`;
export const CLEAR = `
    if(abs(vUv.x+16.0)<0.85){
      vec3 bulb=reflector(vUv,v);
      float lit=smoothstep(0.2,0.65,uHaze.w);
      vec3 bowl=vec3(0.018,0.022,0.03)+bulb.x*(amb*0.48+sun*nl*0.23)+vec3(1.0,0.86,0.56)*(bulb.y*(0.96+lit*19.0)+lit*bulb.z*3.5);
      c=mix(c,bowl+e*(f+0.07),0.92);a=0.95;
    }
`;
export const PRINT = `
    if(abs(vUv.x+16.0)<0.85){
      vec3 bulb=reflector(vUv,v);
      c=mix(NAVY,TEAL,cut(bulb.x-0.28));c=mix(c,CREAM,cut(max(bulb.y,bulb.x*0.78)-0.57));
      c=mix(c,SAND,cut(uHaze.w-0.45)*cut(bulb.z-0.22));
      o=vec4(c,0.96);return;
    }
`;
// The lowest part of the nose at each station carries a carbon splitter.
export function splitter(T,V,I,hit) {
  const row=[];
  for(let j=-11;j<=11;j++){
    const z=j*0.077;let x=1.32,y=0;
    for(let i=0;i<T.length;i+=3) {
      const k=i%9===6?i-6:i+3;
      if(T[i]<1.25||T[k]<1.25||T[i+2]===T[k+2])continue;
      const t=(z-T[i+2])/(T[k+2]-T[i+2]);if(t<0||t>1)continue;
      const a=T[i]+t*(T[k]-T[i]),b=T[i+1]+t*(T[k+1]-T[i+1]);
      if(b>=0.025&&b<0.17&&a>x){x=a;y=b;}
    }
    if(!y)continue;
    row.push([x,y,z]);
  }
  if(row.length<16 || row.some(([x,y,z],i)=>i&&(Math.abs(x-row[i-1][0])>0.19||Math.abs(y-row[i-1][1])>0.068||z-row[i-1][2]>0.08)))return;
  let prev;
  for(const [x,y,z] of row){
    const rim=[[ -0.06,0.004],[0.066,0],[0.071,-0.012],[0.066,-0.024],[-0.06,-0.018]];
    const ring=rim.map(([a,b],i)=>{const col=[0xff20242b,0xff4f5662,0xff161a1d,0xff0f1217,0xff13191b][i];return [[a,b],rim[(i+1)%5]].map(([u,v])=>(V.push(x+u,y+v,z,0,0,0,-32+u,v,col),V.length/9-1));});
    if(prev)ring.forEach(([a,b],i)=>{const [c,d]=prev[i];I.push(a,b,c,c,b,d);});prev=ring;
    if(Math.abs(Math.abs(z)-0.462)>0.005)continue;
    const high=y+0.149, mount=hit([0,high,z],0,-1,0.24);if(mount===null||Math.abs(mount-x)>0.17)continue;
    for(let j=0;j<7;j++)for(const k of [j,j+1]){
      const a=k*Math.PI*2/7, u=0.006*Math.cos(a),s=z+0.006*Math.sin(a),i=V.length/9;
      V.push(x+0.05+u,y,s,Math.cos(a),0,Math.sin(a),-23,0,0xffbbbcc0,mount-0.012+u,high,s,Math.cos(a),0,Math.sin(a),-23,0,0xffbbbcc0);
      if(k>j)I.push(i-2,i-1,i,i,i-1,i+1);
    }
  }
}
