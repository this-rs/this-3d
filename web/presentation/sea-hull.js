import * as THREE from 'three';

// Half beam as a function of longitudinal position and height. Sample
// the actual triangles once when the launch is first requested. At the
// waterline these texels span 2.2 cm along the keel and 1.1 cm vertically.
const cols=257,rows=129;
const low=-.49,high=.92,halfLength=2.8,halfWidth=1.05;
export function hullSections(frames,skin){
  const data=new Uint16Array(cols*rows);
  const point=([,width,sheer,keel],[beam,t])=>[width*beam,keel+(sheer-keel)*t];
  const blend=(a,b,u)=>a.map((v,k)=>v+(b[k]-v)*u);
  let j=0;
  for(let i=0;i<cols;i++){
    const z=halfLength*(2*i/(cols-1)-1);
    while(j+2<frames.length&&frames[j+1][0]<z)j++;
    const a=frames[j],b=frames[j+1],u=(z-a[0])/(b[0]-a[0]);
    const line=[];
    for(let k=0;k<skin.length;k++){
      const end=point(b,skin[k]);
      // The strip diagonal links the lower vertex on station a to the
      // upper vertex on b. Skip zero-length pieces at the stations.
      if(k&&u>0&&u<1)line.push(blend(point(a,skin[k-1]),end,u));
      line.push(blend(point(a,skin[k]),end,u));
    }
    let m=1;
    for(let r=0;r<rows;r++){
      const y=low+(high-low)*r/(rows-1);
      while(m+1<line.length&&line[m][1]<y)m++;
      const [x0,y0]=line[m-1],[x1,y1]=line[m];
      // Continue the first chine below the keel with negative width so
      // filtering locates the zero crossing rather than extending a fin.
      const x=y>y1?y1-y:x0+(x1-x0)*(y-y0)/(y1-y0);
      data[r*cols+i]=THREE.DataUtils.toHalfFloat(x);
    }
  }
  const map=new THREE.DataTexture(data,cols,rows,THREE.RedFormat,THREE.HalfFloatType);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

export const immersedHull=/* glsl */`
  uniform sampler2D sections;
  uniform mat4 worldToHull;
  float hullGap(vec3 p){
    vec2 uv=(p.zy-vec2(-${halfLength},${low}))/vec2(${2*halfLength},${high-low});
    vec2 size=vec2(textureSize(sections,0));
    return abs(p.x)-textureLod(sections,(uv*(size-1.)+.5)/size,0.).r;
  }
  float traceHull(vec3 origin,vec3 ray){
    // For unit refracted rays, reject misses of the enclosing sphere
    // before applying the inverse of the launch's full rigid transform.
    vec3 offset=origin-vec3(vessel.x,waterline,vessel.y);
    vec3 nearest=offset-ray*min(0.,dot(offset,ray));
    if(dot(nearest,nearest)>10.)return -1.;
    vec3 p=(worldToHull*vec4(origin,1.)).xyz,d=mat3(worldToHull)*ray;
    vec3 inv=(2.*step(vec3(0.),d)-1.)/max(abs(d),vec3(1e-7));
    vec3 a=(vec3(-${halfWidth},${low},-${halfLength})-p)*inv;
    vec3 b=(vec3(${halfWidth},${high},${halfLength})-p)*inv;
    vec3 enter=min(a,b),leave=max(a,b);
    float t=max(max(enter.x,enter.y),max(0.,enter.z));
    float end=min(min(leave.x,leave.y),leave.z);
    if(end<t)return -1.;
    // Only the small silhouette of the bounding box reaches the atlas.
    float gap=hullGap(p+t*d);
    if(gap<=0.)return t;
    // At a chine a grazing ray can touch the skin and leave the hull
    // between regular samples. Shorten steps near its outer surface.
    float stride=(end-t)/6.;
    for(int i=0;i<16&&t<end;i++){
      float dt=min(min(stride,end-t),max(.022,1.5*gap));
      float next=hullGap(p+(t+dt)*d);
      if(next<=0.)return t+dt*gap/(gap-next);
      gap=next;
      t+=dt;
    }
    return -1.;
  }
`;
