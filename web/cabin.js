// Glass is separate in the race stream. Measure it before the rounder interpolates
// the corners. Negative texture coordinates mark untextured fittings for place().
export function cabin(parts, V, I) {
  const black = 0xff14181d, silver = 0xff9da4a7, red = 0xffdf4022;
  let pivot = null;
  function vertex(p, n, col) {
    const uv = pivot && p[0]>pivot[0]-0.10 ? [-24+p[1]-pivot[1],p[2]-pivot[2]] : [-23,0];
    V.push(...p,...n,...uv,col); return V.length/9-1;
  }
  const join = (a,b) => { for (let k=1;k<a.length;k++) I.push(a[k-1],b[k-1],a[k],a[k],b[k-1],b[k]); };
  function rod(a,b,r,col,m=6) {
    const d=b.map((x,k)=>x-a[k]), l=Math.hypot(...d); if(l<0.0001)return;
    const [x,y,z]=d.map(t=>t/l), e=Math.abs(y)>0.9?[y,-x,0]:[z,0,-x], u=e.map(t=>t/Math.hypot(...e)), v=[y*u[2]-z*u[1],z*u[0]-x*u[2],x*u[1]-y*u[0]];
    const ring=p=>Array.from({length:m+1},(_,j)=>{const t=j*2*Math.PI/m,n=u.map((q,k)=>q*Math.cos(t)+v[k]*Math.sin(t));return vertex(p.map((q,k)=>q+r*n[k]),n,col);});
    join(ring(a),ring(b));
  }
  function oval(p,r,col,m=10,h=6) {
    let old;
    for(let j=0;j<=h;j++){const t=Math.PI*j/h, row=[];
      for(let k=0;k<=m;k++){const a=k*2*Math.PI/m,n=[Math.cos(a)*Math.sin(t),Math.cos(t),Math.sin(a)*Math.sin(t)];
        row.push(vertex(p.map((q,i)=>q+r[i]*n[i]),n,col));}
      if(old)join(old,row);old=row;
    }
  }
  let glass;
  for(const {v,n,t,tcw} of parts) {
    if(t!==2 || tcw===undefined || n<12)continue;
    const pts=Array.from({length:n},(_,i)=>[v[i*11],v[i*11+1],v[i*11+2]]), hi=k=>Math.max(...pts.map(p=>p[k])),lo=k=>Math.min(...pts.map(p=>p[k]));
    const front=hi(0), top=hi(1), bottom=lo(1), w=(hi(2)-lo(2))/2;
    if(top<0.82 || bottom<0.48 || w<0.37 || front>1.75 || n<48)continue;
    // Border and cage follow the edges that do not have another pane next to them.
    const edges=new Map(), key=p=>p.map(x=>Math.round(x*1000)).join();
    for(let i=0;i<n;i++){
      const a=pts[i], b=pts[i%3===2?i-2:i+1], k=[key(a),key(b)].sort().join('|');
      if(edges.has(k))edges.delete(k);else edges.set(k,[a,b]);
      v[i*11+6]=-12;v[i*11+7]=0;
    }
    const x=(lo(0)+front)/2;
    for(const [a,b] of edges.values()) {
      rod(a,b,0.014,black,4);
      if(Math.abs(a[2])>w*0.58 && Math.abs(b[2])>w*0.58 && Math.max(a[1],b[1])>bottom+0.065) {
        const inside=p=>[p[0]+(x-p[0])*0.05,p[1]-0.027,p[2]*0.88];
        rod(inside(a),inside(b),0.023,silver,5);
      }
    }
    // A blade resting on the measured windscreen. Only span a continuous run.
    let last;
    for(let j=0;j<=12;j++){
      const q=w*(j/10-0.64), h=bottom+0.051+j*0.004;let px=-Infinity;
      for(let i=0;i<n;i+=3){const [a,b,c]=pts.slice(i,i+3), u=b[1]-a[1],s=b[2]-a[2],r=c[1]-a[1],t=c[2]-a[2],det=u*t-s*r;
        if(Math.abs(det)<1e-7)continue;
        const k=((h-a[1])*t-(q-a[2])*r)/det,l=((q-a[2])*u-(h-a[1])*s)/det;
        if(k>=0&&l>=0&&k+l<=1)px=Math.max(px,a[0]+k*(b[0]-a[0])+l*(c[0]-a[0]));
      }
      const p=px>front-0.55?[px+0.008,h+0.006,q]:null;
      if(last&&p&&Math.abs(last[0]-px)<0.15)rod(last,p,0.012,black,5);last=p;
    }
    glass={front,bottom,w};break;
  }
  if(parts[0].head) {
    const [x,y,z]=parts[0].head.at;
    const at=(u,h,s)=>[x+u,y+h,z+s];
    oval(at(-0.15,-0.14,0),[0.069,0.285,0.19],black);
    oval(at(0,-0.235,0),[0.13,0.19,0.196],0xff2b3749);
    oval(at(0,0,0),[0.158,0.15,0.145],0xfff8db71,14,10);
    oval(at(0.053,0.003,0),[0.118,0.064,0.144],0xff101927,14);
    pivot=at(0.26,-0.19,0);
    for(const side of [-1,1]){
      rod(at(-0.07,-0.091,side*0.121),at(0.133,-0.26,side*0.07),0.026,red);
      rod(at(0,-0.19,side*0.154),at(0.235,-0.21,side*0.124),0.047,0xff30384a);
    }
    pivot=null;
    if(glass){
      const {front,bottom,w}=glass;
      rod([front-0.14,bottom-0.071,-w*0.78],[front-0.14,bottom-0.071,w*0.78],0.073,black,8);
    } else {
      // Join the low screen to the existing transparent draw, in front of the wheel.
      const pane=parts.find(p=>p.t===2 && p.tcw!==undefined);
      if(pane){
        const strip=[];
        let last;
        for(let i=-6;i<=6;i++){
          const u=i/6, dx=0.52-0.23*u*u;
          const a=at(dx,-0.26,u*0.29), b=at(dx-0.084,-0.043-0.08*u*u,u*0.29);
          if(last){
            for(const p of [last[0],last[1],a,a,last[1],b])strip.push(...p,0.79,0.41,(p[2]-z)*2,-12,0,0xff759aaa,0,0);
            rod(last[1],b,0.006,black,4);
          }
          last=[a,b];
        }
        const v=new Float64Array(pane.v.length+strip.length);
        v.set(pane.v);v.set(strip,pane.v.length);pane.v=v;pane.n=v.length/11;
      }
      const hoop=[[-0.18,-0.17],[-0.18,0.09],[-0.15,0.17],[-0.09,0.20],[0.09,0.20],[0.15,0.17],[0.18,0.09],[0.18,-0.17]];
      for(let i=1;i<hoop.length;i++)rod(at(-0.204,hoop[i-1][1],hoop[i-1][0]),at(-0.204,hoop[i][1],hoop[i][0]),0.021,black);
    }
    pivot=at(0.26,-0.19,0);
    const rim=a=>at(0.26,-0.19+0.135*Math.cos(a),0.135*Math.sin(a));
    for(let j=0;j<16;j++)rod(rim(j*Math.PI/8),rim((j+1)*Math.PI/8),0.016,black,5);
    for(const a of [0.5,1,1.5])rod(pivot,rim(a*Math.PI),0.015,silver,4);
    for(const s of [-1,1])oval(rim(s*Math.PI/2),[0.047,0.051,0.041],0xffe1dbcb,7,4);
    pivot=null;
  }
}
