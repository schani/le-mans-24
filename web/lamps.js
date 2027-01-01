// The clear pieces survive in both the race stream and the menu model. Measure
// across and up their slope (z, y - 0.46*(x-2), mm). The envelope identifies
// the moulding even when a different team paints it. Then centre, radius and
// spacing between rows of each reflector. Negative radius for a projector.
export const units = [
  [[501,697,662,860], [599,763,92]], // 993
  [[395,810,572,823], [625,712,-72], [506,660,50]], // Viper
  [[610,940,246,631], [694,452,65,148], [827,452,-62,148]], // GT-One
  [[590,932,403,629], [694,509,86], [857,523,-57]], // R390
  [[424,823,339,771], [550,554,71,165], [704,554,-69,165]], // F1 GTR
  [[540,877,295,680], [771,547,90], [619,438,-69]], // Panoz GTR
  [[654,984,182,575], [783,470,80], [808,316,-63]], // R8C
  [[557,996,21,429], [782,288,98], [634,216,-65]], // R8R
  [[696,945,234,517], [821,337,80], [821,459,-43]], // Panoz LMP
  [[589,1002,150,418], [727,291,83], [893,291,-76]], // V12 LMR
  [[521,914,165,521], [648,390,88], [824,402,83]], // Joest
  [[607,950,236,614], [833,477,86], [707,392,-64]], // R391
  [[561,967,130,552], [670,354,78,172], [844,354,78,172]], // Courage
  [[476,916,-39,546], [752,235,66], [818,381,-47]], // Lola
  [[617,951,-45,338], [702,195,68], [837,196,-61]], // 333
  [[640,896,311,625], [768,480,109]], // Riley & Scott
  [[461,881,442,813], [541,650,81], [728,682,96]], // Storm
  [[471,788,274,590], [714,465,67], [513,354,41]], // CLK
  [[668,911,-70,250], [790,155,79]], // Pilot
  [[634,856,81,446], [745,352,84], [745,179,76]], // Nissan 13
  [[357,760,466,793], [448,617,76], [599,650,72]], // Marcos
  [[407,805,290,795], [547,471,68], [655,650,-80]], // Agusta
  [[537,945,21,500], [647,263,76], [804,307,82]], // XJR-9
  [[662,838,270,550], [750,366,73], [750,489,-43]], // 905
  [[598,860,237,528], [655,408,57], [780,411,62]], // C9
  [[537,741,258,515], [633,395,88]], // Lancia
];

// Where the middle of each reflector lies on the glass: ahead of the car's
// origin, above the road, to the side (mm). On a 911 the lamps sit far back on
// the wing; light that starts at the nose would hang in the air above them.
export const spots = [
  [[1631,593,599]], // porsche
  [[1746,595,625],[1817,576,506]], // viper
  [[2180,535,694],[2192,540,827]], // toyota
  [[1945,484,694],[1931,491,857]], // nissan
  [[1902,509,550],[1893,505,704]], // mclaren
  [[1884,494,771],[1970,424,619]], // panoz
  [[1988,464,783],[2083,354,808]], // audi
  [[2107,337,782],[2175,297,634]], // audi
  [[1969,323,821],[1908,417,821]], // panoz
  [[2103,338,727],[2088,332,893]], // bmw
  [[1761,280,648],[1762,292,824]], // joest
  [[1984,470,833],[2045,413,707]], // nissan
  [[2023,365,670],[2023,365,844]], // courage
  [[2060,262,752],[1985,374,818]], // lola
  [[2221,297,702],[2219,297,837]], // ferrari
  [[1759,369,768]], // rileyscott
  [[1693,509,541],[1685,537,728]], // lister
  [[2021,475,714],[2122,410,513]], // mercedes
  [[2191,243,790]], // pilot
  [[2031,366,745],[2095,223,745]], // nissan
  [[1843,545,448],[1797,556,599]], // marcos
  [[1962,453,547],[1804,560,655]], // agusta
  [[2176,344,647],[2123,363,804]], // jaguarxjr
  [[1949,342,750],[1876,432,750]], // peugeot
  [[1912,367,655],[1897,363,780]], // sauberc
  [[1786,296,633]], // lancia
];
// for a car that is too far away to tell which mould it has
const COMMON = [[1950,420,720]];
export const lampsOf = unit => spots[unit-1] ?? COMMON;

export function lenses(parts) {
  let unit = 0;
  for (const { v, t } of parts) if (t === 2) for (const side of [-1, 1]) {
    const points = [];
    let l = 2000, r = 0, b = 2000, h = -2000;
    for (let i = 0; i < v.length; i += 33) {
      if (v[i] < 1.43 || v[i+11] < 1.43 || v[i+22] < 1.43 ||
          side*v[i+2] < 0.35 || side*v[i+13] < 0.35 || side*v[i+24] < 0.35) continue;
      for (let j = i; j < i+33; j += 11) {
        const x = side*v[j+2]*1000, y = (v[j+1]-0.46*(v[j]-2))*1000;
        l = Math.min(l,x); r = Math.max(r,x); b = Math.min(b,y); h = Math.max(h,y);
        points.push(j);
      }
    }
    if (!points.length) continue;
    let best = 86, k = -1;
    for (let i = 0; i < units.length; i++) {
      const [a,c,d,e] = units[i][0], err = Math.abs(a-l)+Math.abs(c-r)+Math.abs(d-b)+Math.abs(e-h);
      if (err < best) { best = err; k = i; }
    }
    if (k < 0) continue;
    unit = k+1;
    // These pieces have no picture. Carry the side and mould number in its place.
    for (const j of points) {
      v[j+6] = -16 + v[j+2]*0.75;
      v[j+7] = 2*k + v[j+1]-0.46*(v[j]-2);
    }
  }
  return unit;
}

const list = units.flatMap(([box,a,b]) => [box,a,b ?? a]).map(([x,y,z,w=0]) => `vec4(${x},${y},${z},${w})`);
export const BOWL = `
const vec4 optics[${list.length}] = vec4[](${list.join(',')});
vec2 centre(vec2 p, vec4 lens) {
  vec2 q = p-lens.xy;
  if (lens.w > 0.0) q.y -= (q.y < 0.0 ? -0.5 : 0.5)*lens.w;
  return q / abs(lens.z);
}
// Sight line through the cover to the retaining ring, then down the
// curved mirror. The bulb stands proud of the silvering on a dark socket.
vec4 reflector(vec2 uv, vec3 eye, float sky) {
  int i = clamp(int(floor(uv.y*0.5+0.5)),0,${units.length-1});
  vec4 box = optics[3*i], A = optics[3*i+1], B = optics[3*i+2];
  vec2 p = vec2(abs(uv.x+16.0)/0.75,uv.y-2.0*float(i))*1000.0;
  vec2 pane = 2.0*(p-box.xz)/(box.yw-box.xz)-1.0;
  vec2 ray = vec2(sign(uv.x+16.0)*eye.z,eye.y-0.32*eye.x) / max(0.65,eye.x+0.46*eye.y);
  vec2 a = centre(p-ray*abs(A.z)*0.29,A), b = centre(p-ray*abs(B.z)*0.29,B);
  bool first = dot(a,a) <= dot(b,b);
  vec2 q = first ? a : b;
  float radius = first ? A.z : B.z, r = length(q);
  float aa = clamp(length(fwidth(p))*0.48/abs(radius),0.008,0.7), fine = 1.0-smoothstep(0.07,0.38,aa);
  float ring = 1.0-smoothstep(0.055-aa,0.055+aa,abs(r-0.92));
  float bowl = 1.0-smoothstep(0.79-aa,0.79+aa,r);
  // Intersect m = q - ray*t with the paraboloid t = 0.74*(0.79² - m²).
  float z = max(0.0,0.6241-r*r), k = 0.676-dot(ray,q);
  vec2 m = q-ray*z/max(0.24,k+sqrt(k*k+dot(ray,ray)*z));
  float y = m.y+0.19*ray.y+0.19*m.x;
  float chrome = 0.018+0.95*smoothstep(-0.04,0.12,-y)+0.68*smoothstep(0.37,0.65,y);
  float rib = cos(26.0*m.x+4.0*m.y);
  chrome *= 1.0+0.46*rib*(1.0-smoothstep(0.03,0.14,aa));
  float socket = length(q-ray*0.17);
  chrome += 1.2*(1.0-smoothstep(0.03,0.06+aa,abs(y-0.45+0.24*m.x*m.x)));
  chrome *= 1.0-0.88*smoothstep(0.57,0.82,r);
  float bulb = 1.0-smoothstep(0.115-aa,0.115+aa,socket);
  if (radius < 0.0) {
    float lens = 1.0-smoothstep(0.57-aa,0.57+aa,socket);
    chrome = mix(chrome,0.08+0.52*smoothstep(0.1,0.5,-y)+1.3*(1.0-smoothstep(0.10,0.16+aa,length(m-vec2(-0.16,0.22)))),lens);
  } else chrome *= smoothstep(0.25-aa,0.28+aa,socket);
  float silver = bowl*mix(0.51,chrome,fine)+ring*(max(0.04,0.56+0.60*q.y-0.24*q.x));
  // The near edge of the ferrule hides the far side of the recess.
  vec2 lip = q+0.23*ray;
  float outer = length(lip);
  float inside = 1.0-smoothstep(0.98-aa,0.98+aa,outer);
  float bevel = (1.0-smoothstep(1.09-aa,1.09+aa,outer))*max(0.02,0.24-0.32*lip.y);
  silver = mix(bevel,silver,inside);
  float edge = max(abs(pane.x),abs(pane.y));
  if (i == 0) edge = length(pane);
  float glint = sky+0.34*pane.y+0.13*pane.x;
  float glass = (1.0-smoothstep(0.022,0.041+aa*0.20,abs(glint-0.81)))*(1.0-smoothstep(0.86,0.96,edge));
  silver += 0.38*(1.0-smoothstep(0.012,0.025+aa*0.25,abs(edge-0.92)))*max(0.0,pane.y);
  float wall = length(pane-ray*0.28);
  if (i != 0) wall = max(abs(pane.x-ray.x*0.26),abs(pane.y-ray.y*0.26));
  silver += 0.13*smoothstep(0.90,1.03,wall)*(1.0-smoothstep(0.2,0.45,aa));
  return vec4(silver,bulb*inside,bowl*inside,glass*fine);
}
`;
export const INK = BOWL + `
vec3 lampInk(vec4 t,float lit) {
  vec3 c = mix(DARK,TEAL,smoothstep(0.10,0.18,t.x));
  c = mix(c,CREAM,smoothstep(0.57,0.67,t.x));
  c = mix(c,SAND,lit*t.z*smoothstep(0.03,0.28,t.x));
  return mix(c,CREAM,max(t.w,t.y));
}
`;
export const PRINT = `
    if (abs(vUv.x+16.0)<0.85) {
      vec4 t = reflector(vUv,transpose(mat3(uWhole))*v,r.y);
      float far = smoothstep(18.0,40.0,d);
      o = vec4(mix(lampInk(t,uWhole[1].w),dark(c,0.0),far),1.0-0.1*far); return;
    }
`;
export const CLEAR = `
    if (abs(vUv.x+16.0)<0.85) {
      vec4 t = reflector(vUv,transpose(mat3(uWhole))*v,r.y);
      float lit = uWhole[1].w;
      vec3 silver = (amb+sun*nl*0.24)*(0.006+t.x*0.63);
      float far = smoothstep(18.0,40.0,length(vP));
      vec3 lamp = silver + e*(f+0.025+t.w*0.85) + vec3(1.0,0.87,0.64)*(t.y*(1.2+lit*25.0)+lit*t.z*(0.36+3.7*t.x))/uMisc.x;
      c = mix(lamp,c,far); a = mix(1.0,a,far);
    }
`;

// Rear clusters in the same order. Centre of the innermost reflector, spacing,
// height of the strip. Keep the cutouts, indicators and lettering in the paint.
export const rear = [
  [382,536,104,58], [460,570,106,111], [869,259,63,64], [656,484,159,108],
  [607,622,148,112], [530,612,116,90], [673,353,77,94], [747,558,127,86],
  [785,534,79,78], [858,375,0,128], [625,397,84,34], [784,453,112,95],
  [663,415,91,40], [700,480,142,96], [720,464,70,80], [656,544,176,110],
  [561,450,213,110], [589,466,115,108], [667,343,83,43], [653,387,87,42],
  [601,430,133,107], [467,648,163,140], [758,550,52,57], null,
  [741,526,0,90], null
];
export const TAIL = `
const vec4 tailLights[${rear.length+1}] = vec4[](vec4(0),${rear.map(t=>t?'vec4('+t.join(',')+')':'vec4(0)').join(',')});
vec3 tail(vec3 p, vec3 v, float px) {
  vec4 unit = tailLights[int(uWhole[2].w)];
  vec2 q = vec2(abs(p.z),p.y)*1000.0-unit.xy;
  if (unit.w == 0.0 || abs(q.y)>unit.w || abs(q.x)>max(2.65*unit.z,unit.w)) return vec3(0);
  q.x -= clamp(floor(q.x/max(1.0,unit.z)+0.5),0.0,2.0)*unit.z;
  vec2 eye = vec2(sign(p.z)*dot(v,uCar[2].xyz),dot(v,uCar[1].xyz));
  float scale = 2.0/unit.w, aa = max(0.03,px*1000.0*scale);
  vec2 m = q*scale - eye*0.45;
  m.x *= clamp(unit.w/max(unit.z,1.0),0.48,1.0);
  float r = length(m), bowl = 1.0-smoothstep(0.78-aa,0.78+aa,r);
  float ruby = bowl*(0.18+0.78*smoothstep(-0.2,0.4,-m.y)) + 0.8*(1.0-smoothstep(0.18,0.24+aa,length(m+eye*0.24)));
  float gleam = 1.0-smoothstep(0.06,0.09+aa,abs(q.y*scale-0.54+0.13*m.x));
  return vec3(ruby,gleam,(1.0-smoothstep(0.15,0.67,aa))*(1.0-smoothstep(0.85,1.2,abs(q.y)*scale)));
}
`;
