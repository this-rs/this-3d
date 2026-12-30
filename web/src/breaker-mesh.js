import {BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,ShaderMaterial} from 'three';
import {skinSamples} from './breakers.js';
import {daylightAirGLSL,dayToneGLSL} from './daylight.js';
import {waterOpticsGLSL,seaLightingGLSL} from './water-optics.js';
import {seaNoiseGLSL,waveFilterGLSL,windOptics,oceanDetailGLSL} from './wind-waves.js';
import {whitewaterGLSL} from './whitewater.js';

// A single indexed draw, sharing each section with its neighbours.
// A current-driven packet decides where a tongue detaches. Its own
// normals, including the ones pointing down, determine the lighting.
const vertex=/* glsl */`
attribute vec3 air;
attribute vec4 ridge;
varying vec3 world,up,mixAir;
varying vec4 arc;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  up=mat3(modelMatrix)*normal;
  arc=vec4(mat3(modelMatrix)*ridge.xyz,ridge.w);
  mixAir=air;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const fragment=/* glsl */`
uniform highp sampler2D field;
uniform float seconds;
uniform vec4 oceanChart,oceanParams;
varying vec3 world,up,mixAir;
varying vec4 arc;
mat2 swellAxes(){
  vec2 w=oceanChart.xy;
  return mat2(w.y,w.x,-w.x,w.y);
}
${waveFilterGLSL}
${windOptics}
${seaNoiseGLSL}
${whitewaterGLSL}
${oceanDetailGLSL}
#ifdef NADIR_DAY
  ${daylightAirGLSL}
  ${waterOpticsGLSL}
  ${seaLightingGLSL}
  uniform float moonTransmission;
#else
  uniform vec3 uWaterDirection;
  uniform vec4 uWaterLight;
#endif
#ifdef EXPLORER
  ${dayToneGLSL}
  uniform float dayExposure;
#endif
void main(){
  vec3 ray=normalize(world-cameraPosition);
  // Unroll the skin before evaluating Nadir's material chart. Projecting
  // it onto XZ would duplicate the film on both sides of the curl and
  // stretch one line of texture all the way up a vertical face.
  vec2 p=world.xz+oceanChart.xy*arc.w;
  mat2 dp=mat2(dFdx(p),dFdy(p));
  float span=max(length(dp[0]),length(dp[1]));
  vec3 N=normalize(up),U=normalize(arc.xyz),V=normalize(cross(N,U));
  float plunge=smoothstep(.22,.96,mixAir.y);
  float aeration=clamp(.19*mixAir.x+.46*plunge+.43*smoothstep(.54,1.,mixAir.z),0.,1.);
  float pressure=.042+.138*aeration;
  vec2 bubbles; float broken;
  vec2 small=oceanDetail(p,dp,span,vec4(0.,0.,0.,pressure),vec3(.95,.75,.49)*pressure,
    vec2(0.),smoothstep(.78,1.68,oceanParams.w),vec4(0.),vec2(0.),.37*aeration,bubbles,broken);
  vec2 tilt=swellAxes()*small;
  vec3 n=normalize(N+.85*(V*tilt.x+U*tilt.y));
  if(dot(n,ray)>0.)n=-n;
  float nv=max(0.,-dot(n,ray));
  float foam=clamp(bubbles.x*(.52+.58*aeration),0.,.92);
  float fresnel=.0204+.9796*pow(1.-min(1.,nv),5.);
  vec3 reflection=reflect(ray,n);
  #ifdef NADIR_DAY
    vec3 fill=dayFill(sun.y);
    vec3 beam=dayBeam;
    vec3 moon=moonlight*dayLunarTint()*moonTransmission;
    float light=smoothstep(-.65,.45,N.y);
    vec3 sky=mix(seaAbyss*fill,dayHorizon(reflection)+.14*fill*max(0.,reflection.y),
      smoothstep(-.26,.12,reflection.y));
    vec3 white=vec3(.69,.78,.79)*crestLight(n,vec3(1.,1.,0.))*mix(.32,.68,light);
    vec3 body=seaAbyss*fill;
    body+=vec3(.029,.151,.146)*fill*bubbles.y;
    body+=vec3(.003,.067,.058)*beam*(.17+.83*max(0.,dot(ray,sun)))*aeration;
    vec3 c=mix(body,sky,fresnel)+beam*solarGlint(n,ray,reflection,sun,nv,.8,foam)
       +moon*waterGlint(n,ray,moonDirection,nv,.045+.12*foam);
  #else
    vec3 fill=vec3(.18,.26,.33)*max(.0,uWaterLight.w);
    vec3 c=fill*vec3(.04,.31,.32)+.28*fresnel*fill;
    vec3 white=fill+.06*uWaterLight.rgb*max(0.,dot(n,uWaterDirection));
  #endif
  c=mix(c,white,foam)*(.55+.45*smoothstep(-.49,.41,N.y));
  #ifdef EXPLORER
    gl_FragColor=sRGBTransferOETF(vec4(dayTone(c,dayExposure),1.));
  #else
    gl_FragColor=vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  #endif
}`;

export function breakerMesh(breakers,uniforms,explorer=false){
  if(!breakers)return null;
  const N=skinSamples,max=640;
  const geometry=new BufferGeometry();
  function buffer(name,attribute,size=3){
    const target=new BufferAttribute(attribute,size).setUsage(DynamicDrawUsage);
    geometry.setAttribute(name,target);
    return attribute;
  }
  const position=buffer('position',new Float32Array(max*N*3));
  const normal=buffer('normal',new Float32Array(position.length));
  const air=buffer('air',new Float32Array(position.length));
  const ridge=buffer('ridge',new Float32Array(max*N*4),4);
  const triangles=new Uint16Array(max*(N-1)*6);
  geometry.setIndex(new BufferAttribute(triangles,1).setUsage(DynamicDrawUsage));
  geometry.setDrawRange(0,0);
  const material=new ShaderMaterial({uniforms:{...uniforms,field:uniforms.surfWind??uniforms.field},
    defines:explorer?{EXPLORER:1,NADIR_DAY:1,NADIR_ROLLER:1}:{NADIR_ROLLER:1},
    side:DoubleSide,vertexShader:vertex,fragmentShader:fragment});
  const mesh=new Mesh(geometry,material);
  mesh.name='Nadir · déferlantes';
  mesh.visible=mesh.frustumCulled=false;
  mesh.raycast=()=>{};
  const {axis:[x,z],reach}=breakers;
  const offsets=new Map();
  let vertices,count,eyeX,eyeZ,fade,last;
  function section(r,line){
    let start=offsets.get(r);
    if(start!==undefined)return start;
    start=vertices;
    offsets.set(r,start);
    const px=x*r.u-z*r.v,pz=z*r.u+x*r.v;
    const distance=Math.hypot(px-eyeX,pz-eyeZ)/reach;
    const sink=2*r.scale*Math.max(fade,Math.max(0,(distance-.68)/.25));
    let distanceAlong=line[0];
    for(let i=0;i<N;i++){
      const n=vertices++*3,k=i*4,u=line[k];
      if(i)distanceAlong+=Math.hypot(u-line[k-4],line[k+1]-line[k-3]);
      position[n]=x*u-z*r.v;
      position[n+1]=line[k+1]-sink;
      position[n+2]=z*u+x*r.v;
      const j=Math.max(0,k-4),l=Math.min(line.length-4,k+4);
      const du=line[l]-line[j],dy=line[l+1]-line[j+1];
      const length=Math.max(1e-8,Math.hypot(du,dy));
      const m=(vertices-1)*4;
      ridge[m]=x*du/length;
      ridge[m+1]=dy/length;
      ridge[m+2]=z*du/length;
      ridge[m+3]=distanceAlong-u;
      normal[n]=normal[n+1]=normal[n+2]=0;
      air[n]=r.foam;
      air[n+1]=Math.min(1,(.37*line[k+2]+.93*Math.max(0,-line[k+3]))/Math.sqrt(9.81*r.scale));
      air[n+2]=(line[k+1]-sink-r.base)/r.scale;
    }
    return start;
  }
  // Accumulate both transverse tangents at an interior section. The
  // underside must keep its orientation even at a steep lateral edge.
  function face(i,dx,dy,dz){
    const m=i*4,n=i*3;
    normal[n]+=dy*ridge[m+2]-dz*ridge[m+1];
    normal[n+1]+=dz*ridge[m]-dx*ridge[m+2];
    normal[n+2]+=dx*ridge[m+1]-dy*ridge[m];
  }
  function strip(a,b,A,B){
    if(vertices>(max-2)*N)return;
    const p=section(a,A),q=section(b,B);
    for(let k=0;k<N;k++){
      const m=(p+k)*3,n=(q+k)*3;
      const dx=position[n]-position[m],dy=position[n+1]-position[m+1],dz=position[n+2]-position[m+2];
      face(p+k,dx,dy,dz);
      face(q+k,dx,dy,dz);
    }
    for(let k=0;k<N-1;k++){
      triangles[count++]=p+k;triangles[count++]=q+k;triangles[count++]=p+k+1;
      triangles[count++]=p+k+1;triangles[count++]=q+k;triangles[count++]=q+k+1;
    }
  }
  function update(time,px,y,pz){
    const altitude=Math.abs(y)/reach;
    if(altitude>=2||!Number.isFinite(px+y+pz)){mesh.visible=false;last=undefined;return;}
    const sink=Math.max(0,altitude-1);
    if(last===time&&eyeX===px&&eyeZ===pz&&fade===sink)return;
    last=time;eyeX=px;eyeZ=pz;fade=sink;
    offsets.clear();
    vertices=count=0;
    breakers.visit(px,pz,time,strip);
    geometry.setDrawRange(0,count);
    mesh.visible=count>0;
    if(!count)return;
    for(const a of [geometry.index,...Object.values(geometry.attributes)]){
      a.clearUpdateRanges();
      a.addUpdateRange(0,a===geometry.index?count:vertices*a.itemSize);
      a.needsUpdate=true;
    }
  }
  return {mesh,update,dispose(){
    mesh.removeFromParent();geometry.dispose();material.dispose();
  }};
}
