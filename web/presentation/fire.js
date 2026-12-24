// An emissive gas volume in emitter-local coordinates. Rendering never
// consumes fuel or advances the simulation.
import * as THREE from 'three';
import {createPlume} from './fire-plume.js';
// Shader indices are independent of the order of the chemistry catalog.
const kinds=['wood','charcoal','ethanol','methane','propane','wax'];
const nominalW=[16000,9000,2680,3000,4635,60];

// Pack four periodic noise fields in one trilinear lookup.
function turbulence(){
  const n=64, data=new Uint8Array(4*n*n*n);
  let seed=127;
  for(let ch=0;ch<4;ch++){
    const m=[6,6,12,30][ch];
    const grid=Float32Array.from({length:m**3},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>24));
    const lerp=(a,b,t)=>a+(b-a)*t;
    const axis=Array.from({length:n},(_,i)=>{
      const x=i*m/n, a=Math.floor(x), t=x-a;
      return [a,(a+1)%m,t*t*(3-2*t)];
    });
    let k=ch;
    for(const [z,z1,w] of axis)for(const [y,y1,v] of axis){
      const a=m*(y+m*z), b=m*(y1+m*z), c=m*(y+m*z1), d=m*(y1+m*z1);
      for(const [x,x1,u] of axis){
        const row=i=>lerp(grid[i+x],grid[i+x1],u);
        data[k]=lerp(lerp(row(a),row(b),v),lerp(row(c),row(d),v),w);
        k+=4;
      }
    }
  }
  const map=new THREE.Data3DTexture(data,n,n,n);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.wrapS=map.wrapT=map.wrapR=THREE.RepeatWrapping;
  map.needsUpdate=true;
  return map;
}

const vertex=`
varying vec3 surface;
varying vec3 eye;
void main(){
  surface=position;
  eye=(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;

const fragment=`
precision highp sampler3D;
uniform sampler3D field;
uniform sampler3D plume;
#ifdef DEPTH_COMPOSITE
  uniform highp sampler2D sceneDepth;
  uniform mat4 projectionMatrix;
  uniform mat4 modelViewMatrix;
#endif
uniform float time;
uniform float heat;
uniform int kind;
varying vec3 surface;
varying vec3 eye;

void emitLight(vec3 rgb,float opacity){
  #ifdef DEPTH_COMPOSITE
    gl_FragColor=vec4(rgb,opacity);
  #else
    gl_FragColor=vec4(1.-exp(-rgb),1.);
    #include <colorspace_fragment>
  #endif
}

// Bend the advected gas with finer turbulent scales below the grid spacing.
// The bright reaction zone wraps the boundary of each fuel-rich pocket.
vec3 wood(vec3 p){
  float y=p.y;
  vec3 flow=vec3(.43*p.x,.155*y-.37*time,.43*p.z);
  vec4 a=texture(field,flow+vec3(.12*time,0.,.064*time))-.5;
  vec4 b=texture(field,2.1*flow+.21*a.xyz)-.5;
  vec4 c=texture(field,4.85*flow+.26*b.xyz+.32*a.yzx)-.5;
  p+=(a.xyz+.43*b.zxy+.147*c.yzx)*(.155+.214*y);
  vec4 parcel=texture(plume,(p+vec3(1.32,0.,1.32))/vec3(2.64,3.04,2.64));
  float shear=dot(parcel.gb-vec2(128./255.),b.xy);
  float mixing=.115*a.w+.154*b.z+.077*c.x+.059*c.w+.32*shear;
  float fuel=parcel.r*(1.+mixing)-(.474-.107*y+.11*dot(p.xz,p.xz)*y);
  float ember=smoothstep(.01,.20,y);
  float shell=exp(-fuel*fuel*282.)*smoothstep(.12,.22,parcel.r);
  float core=smoothstep(-.012,.15,fuel);
  float smoke=max(parcel.a-parcel.r,0.)*(.76+mixing);
  return vec3(shell*ember,core*ember,smoke);
}

float flame(vec3 p){
  float t=time;
  float y=p.y;
  if(kind>=3){
    vec4 a=texture(field,p*vec3(.39,.21,.39)-vec3(.037,t*.42,.056*t))-.5;
    vec4 b=texture(field,p*vec3(.78,.38,.78)+vec3(.1*t,-.83*t,.0)+a.xyz*.23)-.5;
    vec2 warp=a.xy*.76+vec2(a.z,b.x)*.24+b.yz*.15;
    float n=a.z*.7+b.y*.35+a.w*.15+b.w*.07;
    if(kind==5){
      vec2 v=p.xz+warp*(.022+y*.052)+vec2(.035*y*y*sin(t*4.),0.);
      float width=.215*pow(max(0.,1.-y/1.26),.82)*smoothstep(-.06,.22,y);
      return (width-length(v))*4.8 + n*.06 - max(0.,y-1.22)*2.;
    }
    // Gas flames start at each port and lean outwards.
    vec2 v=p.xz+warp*(.011+.153*y);
    float r=length(v);
    float sector=(fract(atan(v.y,v.x)*3.819718634+.5)-.5)*.261799388;
    float d=length(vec2(r-(.65+y*.09),sector*.65));
    float cone=.040+.013*smoothstep(0.,.13,y)-.060*y;
    float core=(cone-d)*11.+y*(n*.71-.05);
    return core-max(0.,y-.83)*.7;
  }
  // Advect three separate fuel-rich sheets upwards. Noise bends the surfaces
  // before measuring distance to them so they can break up and fold back.
  float q=y/(kind==1?.59:1.86);
  vec3 flow=vec3(p.x*.33,(y-.105*y*y)*.155-t*.365,p.z*.36);
  vec4 c=texture(field,flow+vec3(.08*t,0.,.04*t))-.5;
  vec4 e=texture(field,flow*2.15+.28*c.xyz)-.5;
  vec4 g=texture(field,flow*5.7+.17*e.xyz+.35*c.yzx)-.5;
  vec2 curl=c.xz*.7+e.xy*.34+g.xy*.14;
  vec2 v=p.xz+(curl+vec2(.09*sin(3.*q-t*2.),.03))*(.25+q*.87);
  v*=mat2(.97,.24,-.24,.97);
  float nearWood=abs(v.y+.05*sin(6.*v.x+t*2.)+.085*(c.x+e.y));
  float d=abs(nearWood-.27*(1.-q))-.082;
  d=min(d,abs(v.y+.33*c.y)-.10);
  float shape=max(d+.13*q,abs(v.x)-.73*(1.-q));
  float edge=min(shape,length(v*vec2(.62,1.))-.25*(1.-q));
  float mixRatio=-edge+.20*c.y+.091*e.z+.045*g.z+.015*g.w-.043*q;
  return min(mixRatio,.48-q*.5+.14*c.y+.072*e.x);
}

void main(){
  vec3 ray=normalize(surface-eye);
  vec3 lo=vec3(-1.32,0.,-1.32), hi=vec3(1.32,3.04,1.32);
  vec3 endPoint=mix(lo,hi,step(vec3(0.),ray));
  vec3 d=(endPoint-surface)/(ray+vec3(1.e-7));
  float span=min(d.x,min(d.y,d.z));
  #ifdef DEPTH_COMPOSITE
    // Solve (start.z + t * dir.z) / (start.w + t * dir.w) = opaque NDC
    // depth in local ray units, also valid under nonuniform object scale.
    float z=texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r*2.-1.;
    vec4 start=projectionMatrix*modelViewMatrix*vec4(surface,1.);
    if(z*start.w<=start.z)discard;
    vec4 dir=projectionMatrix*modelViewMatrix*vec4(ray,0.);
    span=min(span,(z*start.w-start.z)/(dir.z-z*dir.w));
  #endif
  float height=(.22+.78*heat);
  // Clip to the active cylinder before marching. Narrow burners also skip
  // the empty middle of the ring, concentrating samples on the blue cones.
  bool ring=kind==3||kind==4;
  float radius=ring?1.:kind==5?.43:1.25;
  float top=height*(kind==5?1.4:ring?1.42:kind==1?1.25:3.04);
  float a=max(dot(ray.xz,ray.xz),1.e-8);
  float b=dot(surface.xz,ray.xz);
  float radial=dot(surface.xz,surface.xz);
  float disc=b*b-a*(radial-radius*radius);
  if(disc<=0.)discard;
  float entry=max(0.,(-b-sqrt(disc))/a);
  span=min(span,(-b+sqrt(disc))/a);
  if(ray.y<0.)entry=max(entry,(top-surface.y)/ray.y);
  else if(ray.y>0.)span=min(span,(top-surface.y)/ray.y);
  if(span<=entry)discard;
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  if(ring){
    float hole=sqrt(max(0.,b*b-a*(radial-.51*.51)));
    float startHole=clamp((-b-hole)/a,entry,span);
    float skip=clamp((-b+hole)/a,entry,span)-startHole;
    float ds=(span-entry-skip)/float(MARCH_STEPS);
    if(ds<=0.)discard;
    float cone=0.,veil=0.;
    for(int i=0;i<MARCH_STEPS;i++){
      float t=entry+ds*(float(i)+.4+.2*jitter);
      vec3 p=surface+ray*(t+(t>startHole?skip:0.));
      p.y/=height;
      float f=flame(p);
      float base=smoothstep(.0,.045,p.y);
      float inner=f-.042-.72*p.y;
      cone+=ds*exp(-inner*inner*72.)*base*(1.-smoothstep(.19,.57,p.y));
      veil+=ds*smoothstep(-.26,.2,f)*base*(1.-smoothstep(.26,1.12,p.y));
    }
    vec3 tint=kind==3?vec3(.058,.215,1.):vec3(.105,.18,1.);
    emitLight(heat*(vec3(.018,.73,1.36)*cone*16.+tint*veil*6.4),0.);
    return;
  }
  float ds=(span-entry)/float(MARCH_STEPS);
  vec3 p=surface+ray*(entry+ds*(.2+.60*jitter));
  if(kind==0){
    vec3 sum=vec3(0.);
    for(int i=0;i<MARCH_STEPS;i++){
      float y=p.y/height;
      if(y>0. && y<3.04 && dot(p.xz,p.xz)<1.55)
        sum+=wood(vec3(p.x,y,p.z))*(1.-smoothstep(2.68,3.04,max(p.y,y)));
      p+=ray*ds;
    }
    sum*=ds*min(heat,1.);
    float e=4.1*sum.x+.97*sum.y;
    vec3 light=vec3(5.45*e*e,1.52*e*e*e,.115*e*e*e*e);
    float opacity=1.-exp(-.63*sum.z);
    emitLight(light+opacity*vec3(.115,.101,.099),opacity);
    return;
  }
  if(kind==1){
    // Accumulate the luminous boundary layers. Cooler transparent gases
    // fill their interiors and a broad, low intensity halo surrounds them.
    float layers=0.,body=0.,haze=0.;
    for(int i=0;i<MARCH_STEPS;i++){
      float y=p.y/height;
      float radius=length(p.xz);
      if(y>.0 && y<3.04&&radius<1.17){
        float f=flame(vec3(p.x,y,p.z));
        float a=smoothstep(.018,.28,p.y)*(1.-smoothstep(2.42,3.04,y));
        float m=smoothstep(-.032,.065,f)*a;
        layers+=ds*exp(-abs(f-.022)*43.)*a;
        body+=ds*m;
        haze+=ds*exp(-abs(f)*9.)*a;
      }
      p+=ray*ds;
    }
    float e=(body*1.24+layers*3.14)*min(heat,1.)*.14;
    vec3 rgb=vec3(3.35*e*e,.68*pow(e,3.),.055*pow(e,4.));
    rgb+=vec3(.17,.012,.002)*haze*haze*heat;
    emitLight(rgb,0.);
    return;
  }
  float light=0.,shell=0.,blue=0.;
  for(int i=0;i<MARCH_STEPS;i++){
    float y=p.y/height;
    if(y>=0. && y<3.04){
      float f=flame(vec3(p.x,y,p.z));
      float taper=(1.-smoothstep(2.35,3.04,y))*smoothstep(-.01,.06,y);
      float body=smoothstep(-.015,.24,f)*taper;
      float edge=(1.-smoothstep(.0,.082,abs(f-.02)))*taper;
      float base=1.-smoothstep(.05,.4,y);
      light+=ds*body;
      shell+=ds*edge;
      blue+=ds*(edge+body)*base;
    }
    p+=ray*ds;
  }
  float strength=smoothstep(0.,.34,heat)*(.63+.37*heat);
  float energy=strength*(light*1.95+shell*.60);
  vec3 rgb;
  if(kind==2){
    rgb=(vec3(.17,.35,1.)*energy+vec3(.69,.24,.05)*energy*energy)*.75;
  }else{
    energy*=2.45;
    rgb=vec3(3.2*energy,.91*energy*energy,.126*energy*energy*energy);
    rgb+=blue*vec3(.035,.07,.29)*strength;
  }
  emitLight(rgb,0.);
}`;

function flecks(uniforms,defines){
  const geometry=new THREE.BufferGeometry();
  const data=new Float32Array(3*38);
  for(let i=0;i<data.length;i++)data[i]=((i+1)*.61803398875*(i%7+1))%1;
  geometry.setAttribute('position',new THREE.BufferAttribute(data,3));
  const material=new THREE.ShaderMaterial({uniforms,transparent:true,depthWrite:false,
    defines,blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,blendDst:THREE.OneFactor,
    blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor,toneMapped:false,
    vertexShader:`
      uniform float time;
      uniform float heat;
      varying float glow;
      void main(){
        float t=fract(position.x+time*(.34+.42*position.z));
        float angle=position.y*32.+.39*sin(t*7.+position.z*21.)+.18*sin(12.*t-position.x*25.);
        float r=.09+.68*position.z+.51*t;
        vec3 p=vec3(cos(angle)*r,.1+t*(.9+position.y*2.35)*heat,sin(angle)*r);
        glow=heat*smoothstep(0.,.14,t)*(1.-smoothstep(.3,.96,t))*smoothstep(-.1,.48,position.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=2.+5.*position.x*glow;
      }`,
    fragmentShader:`
      varying float glow;
      #ifdef DEPTH_COMPOSITE
        uniform highp sampler2D sceneDepth;
      #endif
      void main(){
        #ifdef DEPTH_COMPOSITE
          if(gl_FragCoord.z>=texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r)discard;
        #endif
        vec2 uv=gl_PointCoord-.5;
        float d=length(vec2(2.5*uv.x+.46*uv.y,uv.y));
        gl_FragColor=vec4(2.9,.61*glow,.075*glow,glow*(1.-smoothstep(.04,.49,d)));
      }`});
  const points=new THREE.Points(geometry,material);
  points.frustumCulled=false;
  return points;
}

// A sparse first moment of the hot gas drives the studio's shadow caster.
// Ignore the nearly stationary source layer and the faint upper smoke.
function centreOfLight({data,nx,ny,nz},position){
  let sx=0,sy=0,sz=0,total=0;
  for(let z=1;z<nz;z+=2)for(let y=5;y<ny;y+=2)for(let x=1;x<nx;x+=2){
    const h=data[4*(x+nx*(y+ny*z))];
    const weight=h*h*h;
    total+=weight;sx+=weight*x;sy+=weight*y;sz+=weight*z;
  }
  if(!total)return position.set(0,.8,0);
  position.set(2.64*((sx/total+.5)/nx-.5),3.04*(sy/total+.5)/ny,2.64*((sz/total+.5)/nz-.5));
}

export function createFireView({steps=40,depthTexture=null}={}){
  if(!Number.isInteger(steps)||steps<12||steps>96)throw new RangeError('Expected 12 to 96 samples per ray');
  const field=turbulence();
  const plume=createPlume();
  const lightPosition=new THREE.Vector3();
  const centre=new THREE.Vector3();
  const gas=new THREE.Data3DTexture(plume.data,plume.nx,plume.ny,plume.nz);
  gas.minFilter=gas.magFilter=THREE.LinearFilter;
  const defines=depthTexture?{DEPTH_COMPOSITE:1}:{};
  const uniforms={field:{value:field},plume:{value:gas},sceneDepth:{value:depthTexture},
    time:{value:0},kind:{value:0},heat:{value:0}};
  const material=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,
    defines:{MARCH_STEPS:steps,...defines},uniforms,transparent:true,
    blending:depthTexture?THREE.NoBlending:THREE.AdditiveBlending,
    depthWrite:false,toneMapped:false});
  const volume=new THREE.Mesh(new THREE.BoxGeometry(2.64,3.04,2.64).translate(0,1.52,0),material);
  const object=new THREE.Group(), sparks=flecks(uniforms,defines);
  sparks.renderOrder=1;
  object.add(volume,sparks);
  object.visible=false;
  let disposed=false;
  return {
    object,lightPosition,
    update({fuel,time,powerW}){
      if(disposed)throw new Error('Fire view disposed');
      const kind=kinds.indexOf(fuel);
      if(kind<0||!Number.isFinite(time)||time<0||!Number.isFinite(powerW)||powerW<0)throw new RangeError('Invalid fire view state');
      // Artistic response curve, not a length or temperature calibration.
      const ratio=powerW/nominalW[kind];
      const heat=ratio<=1?Math.cbrt(ratio):1+.25*(1-1/ratio);
      if(kind===0&&powerW>0){
        if(plume.advance(time%4096)){
          gas.needsUpdate=true;
          centreOfLight(plume,centre);
        }
        lightPosition.copy(centre);
        lightPosition.y*=.22+.78*heat;
      }else{
        lightPosition.set(0,kind===5?.42:kind===1?.36:.75,0);
      }
      uniforms.kind.value=kind;
      uniforms.time.value=time%4096;
      uniforms.heat.value=heat;
      object.visible=powerW>0;
      sparks.visible=fuel==='wood'||fuel==='charcoal';
      return heat;
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      object.removeFromParent();
      volume.geometry.dispose();material.dispose();field.dispose();gas.dispose();
      sparks.geometry.dispose();sparks.material.dispose();
    },
  };
}
