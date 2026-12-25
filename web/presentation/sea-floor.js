import * as THREE from 'three';
import {immersedHull} from './sea-hull.js';
import {noise} from './sea-noise.js';

// The central twelve metres get one sample per 2.34 cm. Outside this box,
// use reciprocal spacing, retaining a continuous derivative at the seams.
// The last sample is 3,072 m away, well into the deep basin.
const size=1024;
function coordinate(i){
  const u=(i+.5)/size-.5;
  return Math.abs(u)<=.25?24*u:Math.sign(u)*1.5/(.5-Math.abs(u));
}
function index(x){
  const u=Math.abs(x)<=6?x/24:Math.sign(x)*(.5-1.5/Math.abs(x));
  return Math.floor((u+.5)*size);
}

function smooth(a,b,x){
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

// Coherent wavelengths need fewer samples than the height atlas.
function field(n,bands,seed){
  const values=noise(n,2,bands,seed);
  return (x,z)=>{
    const u=x*n/size,v=z*n/size;
    const i=Math.floor(u),j=Math.floor(v),fx=u-i,fz=v-j;
    const a=i+j*n,b=(i+1)%n+j*n,c=i+(j+1)%n*n,d=(i+1)%n+(j+1)%n*n;
    return (values[a]*(1-fx)+values[b]*fx)*(1-fz)+(values[c]*(1-fx)+values[d]*fx)*fz;
  };
}

export function shelfMap(){
  const n=size;
  const axis=Float32Array.from({length:n},(_,i)=>coordinate(i));
  const strata=field(128,[11,22,44,86],873);
  const banks=field(128,[7,15,32,63],3223);
  const debris=field(256,[32,65,123,246],17284);
  const grit=field(512,[136,251,512],821);
  const depth=new Float32Array(n*n);
  const albedo=new Float32Array(n*n);
  const data=new Uint16Array(n*n*4);
  const half=THREE.DataUtils.toHalfFloat;
  let seed=3187;
  const random=()=>(seed=(1664525*seed+1013904223)>>>0)/4294967296;
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const i=x+n*z;
    const px=axis[x],pz=axis[z];
    const radius=Math.sqrt(px*px+pz*pz),mottle=random()-.5;
    if(radius>=64){depth[i]=80;continue;}
    const bank=banks(x,z),chip=debris(x,z),grain=grit(x,z);
    // Sample the large formations in metres, not atlas coordinates. The
    // tilted strata extend offshore as spurs separated by scoured channels.
    const ridge=strata(512+4*px-2*pz,512+3.4*px+6.8*pz);
    const relief=ridge+.31*bank+.08*chip;
    const spur=smooth(.02,.44,relief),channel=1-smooth(-.59,-.13,relief);
    const outer=1-smooth(36,53,radius);
    const run=Math.max(0,radius-6+outer*(1.6*bank+smooth(3,24,radius)*(7*channel-12*spur)));
    const rock=spur*smooth(4,17,radius)*outer;
    // Sand ripples die out on bare rock and below the atlas sampling limit.
    const range=Math.max(Math.abs(px),Math.abs(pz));
    let ripples=0;
    if(range<14&&rock<1){
      const a=Math.sin(26*pz+9*px+9*bank+1.12*chip+6*ridge);
      const b=Math.sin(17*pz+13*px+4*bank+9*ridge);
      ripples=(.009*a+.0065*b+.0027*(1-2*a*a))*(1-rock)*(1-smooth(9,14,range));
    }
    const sand=3.14+.68*bank+.096*chip+.01*grain+ripples;
    const reef=rock*(.65+.54*chip+.21*grain);
    depth[i]=Math.min(80,3.14+(sand-3.14)*outer-reef+.016*run*run+.045*Math.max(0,radius-32)**2);
    // Coarse carbonate sand grades into finer, darker sediment in channels.
    const sediment=.71+.13*grain+.12*chip+.18*bank+.047*mottle-.13*channel;
    const stone=.34+.19*chip+.09*grain;
    albedo[i]=sediment+(stone-sediment)*rock;
  }

  // Deposit clusters of broken slabs, cobbles and pebbles into the sand.
  // Intersect overlapping stones by keeping the uppermost surface.
  function stone(cx,cz,r,angle){
    const c=Math.cos(angle),s=Math.sin(angle);
    const aspect=.31+.64*random(),height=(.39+.48*random())*r;
    const shade=.16+.28*random(),tilt=.34*(random()-.5);
    const x0=index(cx-r),x1=index(cx+r),z0=index(cz-r),z1=index(cz+r);
    const base=depth[index(cx)+n*index(cz)];
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const i=x+n*z;
      const dx=(axis[x]-cx)/r,dz=(axis[z]-cz)/r;
      const u=c*dx+s*dz,v=(c*dz-s*dx)/aspect;
      const chip=debris(x,z),grain=grit(x,z);
      const q=u*u+v*v+.28*chip+.093*grain;
      if(q>1)continue;
      const joint=Math.max(0,1-15*Math.abs(chip+.22*grain));
      // On steep ground let the slab meet the downhill slope instead of
      // extruding its rim into a vertical wall.
      const crown=height*(Math.sqrt(1-q)-.14+tilt*u-.15*joint+.14*grain);
      const d=Math.max(1.25,base-crown,depth[i]-1.4*height*(1-q));
      if(d<depth[i]){
        depth[i]=d;
        albedo[i]=Math.max(.065,shade+.12*grain-.09*joint+.12*chip);
      }
    }
  }
  for(let j=0;j<320;j++){
    const cx=(random()-.5)*36,cz=(random()-.5)*36;
    const a=random()*6.28,r=.24+random()*.97;
    stone(cx,cz,r,a);
    for(let k=0;k<23;k++){
      const b=random()*6.28,d=r*(.6+1.65*random());
      stone(cx+Math.cos(b)*d,cz+Math.sin(b)*d,.044+r*random()**3*.49,a+b*.29);
    }
  }
  for(let j=0;j<1700;j++)stone((random()-.5)*21,(random()-.5)*21,.026+random()**3*.09,random()*6.28);
  for(let j=0;j<390;j++){
    const a=6.28*random(),dist=13+24*random();
    const x=Math.sin(a)*dist,z=-Math.cos(a)*dist;
    // Talus gathers at the foot of the exposed rock rather than uniformly
    // lining the shelf. Keep the deeper channels open.
    if(depth[index(x)+n*index(z)]<9)stone(x,z,.24+random()*.86,a+.43);
  }

  // The atlas stores signed normal XZ, albedo (dark for rock) and
  // true depth in metres. Half floats keep precision on the shelf while
  // representing the entire slope down to the deep basin.
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const i=x+n*z;
    if(depth[i]===80){
      data[4*i+2]=half(.23);
      data[4*i+3]=half(80);
      continue;
    }
    const dx=(depth[i+1]-depth[i-1])/(axis[x+1]-axis[x-1]);
    const dz=(depth[i+n]-depth[i-n])/(axis[z+1]-axis[z-1]);
    const k=1/Math.sqrt(1+dx*dx+dz*dz);
    // Scale concavity by distance. Three texels span 7 cm at the origin
    // but more than a metre across the outer shelf.
    const cx=(2*depth[i]-depth[i+3]-depth[i-3])/(axis[x+3]-axis[x-3]);
    const cz=(2*depth[i]-depth[i+3*n]-depth[i-3*n])/(axis[z+3]-axis[z-3]);
    const occlusion=1/(1+Math.max(0,cx+cz)*.21);
    data[4*i]=half(k*dx);
    data[4*i+1]=half(k*dz);
    data[4*i+2]=half(Math.min(1,albedo[i]*occlusion));
    data[4*i+3]=half(depth[i]);
  }
  const map=new THREE.DataTexture(data,n,n,THREE.RGBAFormat,THREE.HalfFloatType);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

export const shelfDepth=/* glsl */`
  uniform sampler2D shelf;
  uniform vec2 bedOffset;
  vec2 shelfUV(vec2 p){
    p+=bedOffset;
    vec2 d=abs(p);
    vec2 u=mix(.5-1.5/max(d,vec2(6.)),d/24.,lessThanEqual(d,vec2(6.)));
    return .5+sign(p)*u;
  }
  float floorDepth(vec2 p){
    return textureLod(shelf,shelfUV(p),0.).a;
  }`;

export const exposedShelf=shelfDepth+/* glsl */`

  // Linear filtering makes terrain slope discontinuous at texel centres.
  // Close to a rock, visit those boundaries instead of striding over a
  // narrow peak. Invert shelfUV so steps follow the nonuniform grid.
  float nextBoundary(vec2 uv,vec2 pos,vec2 direction,vec2 inverseRay){
    vec2 resolution=vec2(textureSize(shelf,0));
    vec2 cell=direction*(uv*resolution-.5);
    vec2 edge=((floor(cell+.0002)+1.)*direction+.5)/resolution-.5;
    vec2 d=abs(edge);
    vec2 point=sign(edge)*mix(1.5/max(.5-d,vec2(1e-6)),24.*d,lessThanEqual(d,vec2(.25)));
    vec2 delta=(point-pos)*inverseRay;
    return max(.0001,min(delta.x,delta.y));
  }

  // Bracket the first detected crossing, then use a secant on the final
  // short interval. Shallow inspection rays need more steps than refraction.
  float traceShelf(vec3 origin,vec3 ray,int steps,bool inspect,float limit){
    if(ray.y>=0.)return -1.;
    vec2 direction=2.*step(vec2(0.),ray.xz)-1.;
    vec2 inverseRay=direction/max(abs(ray.xz),vec2(1e-6));
    float lateral=length(ray.xz);
    float t=max(0.,(origin.y+1.25)/-ray.y);
    float previous=t,previousGap=0.;
    for(int i=0;i<steps;i++){
      if(t>limit)return -1.;
      vec3 p=origin+t*ray;
      vec2 uv=shelfUV(p.xz);
      vec4 bed=textureLod(shelf,uv,0.);
      float depth=bed.a;
      if(depth==80.&&dot(p.xz+bedOffset,ray.xz)>=0.){
        float basin=(origin.y+80.)/-ray.y;
        return basin<=limit?basin:-1.;
      }
      float clearance=p.y+depth;
      if(clearance<=0.){
        if(previousGap==0.)return t;
        for(int j=0;j<BED_STEPS;j++){
          if(t-previous<=.012)break;
          float mid=.5*(previous+t);
          vec3 q=origin+mid*ray;
          float gap=q.y+floorDepth(q.xz);
          if(gap>0.){previous=mid;previousGap=gap;}
          else{t=mid;clearance=gap;}
        }
        return mix(previous,t,previousGap/(previousGap-clearance));
      }
      previous=t;
      previousGap=clearance;
      // Clearance is vertical. Estimate its rate of change along this ray
      // from the local bed normal so a rising face shortens the next step.
      float up=sqrt(max(.01,1.-dot(bed.xy,bed.xy)));
      float approach=-ray.y-dot(bed.xy,ray.xz)/up;
      // Allow for another metre of relief per lateral metre travelled,
      // since the interpolated slope can turn before we get there.
      float ds=min(clearance/max(1.,approach+lateral),inspect?2.:6.);
      if(clearance<.125){
        float boundary=nextBoundary(uv,p.xz+bedOffset,direction,inverseRay);
        // A grazing ray can intersect twice within a bilinear cell.
        ds=min(boundary,clearance<.015?.024:.18);
      }
      if(t>=limit)return -1.;
      t=min(t+ds,limit);
    }
    return -1.;
  }

  float traceShelf(vec3 origin,vec3 ray,int steps,bool inspect){
    return traceShelf(origin,ray,steps,inspect,1.e10);
  }

  vec3 substrate(vec3 p,vec4 bed,vec3 towardSun,vec3 beam,vec3 ambient,int taps){
    p.y=-bed.a;
    vec3 n=vec3(bed.x,sqrt(max(.0,1.-dot(bed.xy,bed.xy))),bed.y);
    float sand=smoothstep(.33,.69,bed.b);
    vec3 tint=mix(vec3(.66,.65,.59),vec3(.96,.81,.62),sand);
    // Mineral strata and fissures on exposed rock faces. Sample the
    // unanimated noise atlas in world coordinates including elevation.
    if(bed.a<80.){
      vec2 uv=(p.xz+bedOffset)*vec2(.41,.37)+p.y*vec2(.26,1.3);
      vec2 veins=textureLod(ripples,uv,0.).ba-.5;
      float rock=1.-sand;
      tint*=1.+(.2+.78*rock)*veins.y+rock*(.41*veins.x-.23*exp(-abs(veins.x)*31.));
      // Darker biofilm gathers on the upward faces between fissures.
      float film=rock*n.y*smoothstep(-.25,.25,veins.x);
      tint*=1.-film*vec3(.26,.09,.32);
    }
    float direct=max(0.,dot(n,towardSun));
    // Intersect the light path with nearby outcrops.
    float ds=.055;
    for(int i=0;i<taps;i++){
      vec3 q=p+towardSun*ds;
      direct*=smoothstep(-.012,.013,q.y+floorDepth(q.xz));
      ds*=2.;
    }
    return tint*bed.b*(ambient*(.5+.5*n.y)+sunlight*direct*beam);
  }

  vec3 inspectBed(vec3 viewDir){
    float t=traceShelf(cameraPosition,-viewDir,192,true);
    if(t<0.)return skySample(-viewDir,0.).rgb;
    vec3 p=cameraPosition-t*viewDir;
    return substrate(p,textureLod(shelf,shelfUV(p.xz),0.),sun,vec3(1.),vec3(.21,.24,.29),7);
  }

`;

export const bedShader=exposedShelf+immersedHull+/* glsl */`
  uniform sampler2D caustics;
  uniform float clarity;
  uniform bool focused;

  vec3 throughWater(vec3 body,vec3 v,vec3 n,float sunView){
    // A back-facing patch cannot transmit a ray from the air above it.
    if(dot(n,v)<=0.)return body;
    vec3 ray=refract(-v,n,1./1.333);
    vec3 source=-refract(-sun,vec3(0.,1.,0.),1./1.333);
    if(boatActive&&length(world.xz-vessel.xy)<14.){
      // A surface shadow on transparent water would look painted on.
      // Integrate light reaching three points on the refracted view ray.
      vec3 stepRay=ray-source*(ray.y/source.y);
      float shade=.42*hullShadow(world+.14*stepRay)
                 +.33*hullShadow(world+.53*stepRay)
                 +.25*hullShadow(world+1.23*stepRay);
      body*=1.-.36*shade;
    }
    float silt=1.-clarity;
    vec3 extinction=vec3(.245,.062,.071)+vec3(.81,1.,1.16)*silt*silt*1.9;
    // A refracted viewing ray can meet the submerged flank before the bed.
    if(boatActive){
      float distanceToHull=traceHull(world,ray);
      if(distanceToHull>=0.)return mix(body,vec3(.003,.011,.018),exp(-extinction*distanceToHull));
    }
    // Stop only once every channel of the return path transmits below 1e-4.
    // No floor probe beyond this range can influence the visible result.
    float limit=9.21034/min(extinction.r,min(extinction.g,extinction.b));
    float travel=traceShelf(world,ray,59+BED_STEPS,false,limit);
    if(travel<0.)return body;
    vec3 p=world+travel*ray;
    vec4 bed=textureLod(shelf,shelfUV(p.xz),0.);
    // The return ray ends at the displaced water surface. Direct light
    // arrives from the mean waterline along the refracted solar direction.
    // Diffuse sky illumination uses the cosine-weighted mean secant of
    // Snell's cone, 2 / (1 + sqrt(1 - 1 / ior²)).
    vec3 toEye=exp(-extinction*travel);
    vec3 fromSun=exp(-extinction*(bed.a/source.y));
    vec3 fromSky=exp(-extinction*(bed.a*1.204));
    if(all(lessThan(toEye*max(fromSun,fromSky),vec3(.0001))))return body*(1.-toEye);
    float intensity=1.;
    if(focused){
      float support=clamp(16.-max(abs(p.x),abs(p.z)),0.,1.);
      float focus=textureLod(caustics,p.xz/32.+.5,0.).r*8.;
      intensity=mix(1.,clamp(focus,.12,4.),support);
    }
    float ci=max(0.,sun.y),ct=source.y;
    vec2 a=vec2(ci,1.333*ci),b=vec2(1.333*ct,ct);
    vec2 f=(a-b)/(a+b);
    // Refraction compresses the opening angle. Preserve flux through a
    // horizontal patch (cosine in air / cosine in water).
    float beam=intensity*mix(.5,1.,sunView)*(ci/ct)*(1.-.5*dot(f,f));
    if(boatActive)beam*=1.-hullShadow(p+source*(bed.a/source.y));
    vec3 bounced=substrate(p,bed,source,fromSun*beam,fromSky*(zenith*.33+haze*.126),4);
    // Only the water between the bed and the eye contributes path radiance.
    return mix(body,bounced,toEye);
  }`;
