// An emissive gas volume in emitter-local coordinates. Rendering never
// consumes fuel or advances the simulation.
import * as THREE from 'three';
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
uniform float time;
uniform float heat;
uniform int kind;
varying vec3 surface;
varying vec3 eye;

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
    vec2 v=p.xz+warp*(.012+.085*y);
    float r=length(v);
    float sector=(fract(atan(v.y,v.x)*3.819718634+.5)-.5)*.261799388;
    float d=length(vec2(r-(.65+y*.09),sector*.65));
    float cone=.047+.019*smoothstep(0.,.20,y)-.065*y;
    float core=(cone-d)*9.+y*(n*.45-.05);
    return core-max(0.,y-.83)*.7;
  }
  // Advect three separate fuel-rich sheets upwards. Noise bends the surfaces
  // before measuring distance to them so they can break up and fold back.
  float q=y/(kind==1?.59:kind==2?1.86:2.65);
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
  float height=(.22+.78*heat);
  float ds=max(0.,span)/float(MARCH_STEPS);
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 p=surface+ray*ds*(.36+.28*jitter);
  if(kind==0||kind==1){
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
    float e=(body*1.24+layers*3.14)*min(heat,1.)*(kind==1?.14:1.);
    vec3 rgb=vec3(3.35*e*e,.68*pow(e,3.),.055*pow(e,4.));
    rgb+=vec3(.17,.012,.002)*haze*haze*heat;
    gl_FragColor=vec4(1.-exp(-rgb),1.);
    #include <colorspace_fragment>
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
  if(kind==2||kind==3||kind==4){
    vec3 tint=kind==2?vec3(.17,.35,1.):kind==3?vec3(.04,.44,1.):vec3(.12,.34,1.);
    float s=light*4.8+shell*2.6;
    rgb=(tint*s*s+vec3(.02,.85,1.)*blue*2.45)*strength;
    if(kind==2)rgb=(tint*energy+vec3(.69,.24,.05)*energy*energy)*.75;
  }else{
    energy*=2.45;
    rgb=vec3(3.2*energy,.91*energy*energy,.126*energy*energy*energy);
    rgb+=blue*vec3(.035,.07,.29)*strength;
  }
  gl_FragColor=vec4(1.-exp(-rgb),1.);
  #include <colorspace_fragment>
}`;

function flecks(uniforms){
  const geometry=new THREE.BufferGeometry();
  const data=new Float32Array(3*96);
  for(let i=0;i<data.length;i++)data[i]=((i+1)*.61803398875*(i%7+1))%1;
  geometry.setAttribute('position',new THREE.BufferAttribute(data,3));
  const material=new THREE.ShaderMaterial({uniforms,transparent:true,depthWrite:false,
    blending:THREE.AdditiveBlending,toneMapped:false,
    vertexShader:`
      uniform float time;
      uniform float heat;
      varying float glow;
      void main(){
        float t=fract(position.x+time*(.34+.42*position.z));
      float angle=position.y*32.+.39*sin(t*7.+position.z*21.)+.18*sin(12.*t-position.x*25.);
        float r=.15+.75*position.z+.34*t;
        vec3 p=vec3(cos(angle)*r,.1+t*(.9+position.y*2.35)*heat,sin(angle)*r);
        glow=heat*smoothstep(0.,.1,t)*(1.-smoothstep(.26,.97,t));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=2.+4.*position.x;
      }`,
    fragmentShader:`
      varying float glow;
      void main(){
        float d=length((gl_PointCoord-.5)*vec2(1.9,1.));
        gl_FragColor=vec4(1.,.51,.17,glow*(1.-smoothstep(.04,.48,d)));
      }`});
  const points=new THREE.Points(geometry,material);
  points.frustumCulled=false;
  return points;
}

export function createFireView({steps=40}={}){
  if(!Number.isInteger(steps)||steps<12||steps>96)throw new RangeError('Expected 12 to 96 samples per ray');
  const field=turbulence();
  const uniforms={field:{value:field},time:{value:0},kind:{value:0},heat:{value:0}};
  const material=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,
    defines:{MARCH_STEPS:steps},uniforms,blending:THREE.AdditiveBlending,transparent:true,
    depthWrite:false,toneMapped:false});
  const volume=new THREE.Mesh(new THREE.BoxGeometry(2.64,3.04,2.64).translate(0,1.52,0),material);
  const object=new THREE.Group(), sparks=flecks(uniforms);
  object.add(volume,sparks);
  object.visible=false;
  let disposed=false;
  return {
    object,
    update({fuel,time,powerW}){
      if(disposed)throw new Error('Fire view disposed');
      const kind=kinds.indexOf(fuel);
      if(kind<0||!Number.isFinite(time)||time<0||!Number.isFinite(powerW)||powerW<0)throw new RangeError('Invalid fire view state');
      // Artistic response curve, not a length or temperature calibration.
      const ratio=powerW/nominalW[kind];
      const heat=ratio<=1?Math.cbrt(ratio):1+.25*(1-1/ratio);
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
      volume.geometry.dispose();material.dispose();field.dispose();
      sparks.geometry.dispose();sparks.material.dispose();
    },
  };
}
