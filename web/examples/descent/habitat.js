import * as THREE from 'three';
import {daylightGLSL} from '../../src/daylight.js';
import {createPlacement,climate,grade,randomStream} from './placement.js';
import {worldFrame} from './world.js';
import {trailDistance,radius} from './site.js';
import {createBirds} from './habitat-birds.js';
import {instanceWrites} from './meadow.js';
import {plantCoverage} from './bracken.js';
import {niche} from './ecology.js';

const tau=2*Math.PI;
const clamp=x=>Math.max(0,Math.min(1,x));
const stride=16,reach=21;

// Plant and animal ranges are in metres on the planet. Recentring the
// search must not change the stream, slope or sun exposure of a colony.
function searchFrame(origin,x,z) {
  const pos=origin.location(x,radius-(x*x+z*z)/(4*radius),z);
  return createPlacement(worldFrame(pos.lat,pos.lon));
}

// Each instance is a bent, folded strip. The midrib, stem and all leaves
// attached to it share a wind phase and bend by their height above ground.
const vertexShader=/* glsl */`
attribute vec4 foot,stem,blade,paint;
uniform float seconds;
varying vec3 site,pigment;
varying float visibility;
void main(){
  float t=position.y;
  float arch=4.*t*(1.-t);
  float h=t*stem.y+arch*stem.w;
  vec3 p=foot.xyz+t*stem.xyz+vec3(0.,arch*stem.w,0.);
  vec3 tangent=stem.xyz+vec3(0.,4.*(1.-2.*t)*stem.w,0.);
  vec3 rib=normalize(cross(blade.xyz,tangent));
  float width=blade.w<.5?(1.-.94*t)*(.44+.56*arch):
              blade.w<1.5?.08+.92*arch:blade.w<2.5?1.-.26*t:.46+.54*arch;
  p+=width*(blade.xyz*position.x+rib*length(blade.xyz)*position.z);
  float lift=max(0.,foot.w+h);
  float gust=sin(1.81*seconds+dot(p.xz,vec2(.71,.34)))+.47*sin(3.83*seconds+paint.w);
  p.xz+=vec2(.059,.025)*gust*lift*lift;
  site=p;
  pigment=paint.rgb*(.78+.31*t+.57*position.z)*(.36+.64*smoothstep(.0,.26,lift));
  visibility=1.-smoothstep(13.,${reach}.,length(cameraPosition-p));
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;

const fragmentShader=daylightGLSL+/* glsl */`
varying vec3 site,pigment;
varying float visibility;
#ifndef AIRBORNE
${plantCoverage}
uniform sampler2D groveShadow,forestShadow;
#endif
void main(){
  vec3 n=normalize(cross(dFdx(site),dFdy(site)));
  vec3 vis=dayVisibility(site.xz);
  float beam=dot(n,sun);
  #ifndef AIRBORNE
    vec2 uv=(site.xz+vec2(32.,48.))/vec2(64.,80.);
    if(all(lessThan(abs(uv-.5),vec2(.5))))vis.r*=texture2D(groveShadow,uv).r;
    if(length(site.xz)<510.)vis.r*=texture2D(forestShadow,site.xz/1024.+.5).r;
    beam=max(beam,-.53*beam);
  #endif
  float alpha=visibility;
  #ifndef AIRBORNE
    alpha=plantCoverage(alpha);
  #endif
  if(alpha<.025)discard;
  vec3 colour=pigment*(dayAmbient(n,vis)+dayBeam*max(beam,0.)*vis.r);
  gl_FragColor=vec4(dayDisplay(colour),alpha);
}`;

function sprout(data,root,kind,scale,petal,rand){
  const {x,y,z,turn}=root,phase=tau*rand(),angle=turn+phase;
  const green=[.061+.076*rand(),.145+.11*rand(),.021+.042*rand()];
  // A common quadratic centreline lets pinnate leaves sprout from
  // the actual rachis rather than from an upright plane through it.
  function strip(a,dx,h,bow,width,profile,colour,u=0,v=0,w=0){
    const c=Math.cos(a),s=Math.sin(a);
    data.push(x+scale*u,y+scale*v,z+scale*w,scale*v,
      scale*dx*c,scale*h,scale*dx*s,scale*bow,
      -scale*width*s,0,scale*width*c,profile,colour[0],colour[1],colour[2],phase);
  }
  if(kind==='fern'){
    const fronds=2+Math.floor(3*rand());
    for(let i=0;i<fronds;i++){
      const a=angle+i*2.39+.51*rand(),span=.29+.21*rand(),rise=.13+.22*rand(),arc=.12+.09*rand();
      strip(a,span,rise,arc,.005,2,green);
      for(let j=1;j<=4;j++){
        const t=j/5,run=span*t,v=rise*t+4*t*(1-t)*arc;
        for(const side of [-1,1])strip(a+side*(1.34-.55*t),(.105+.044*rand())*(1-.63*t),.036-.076*t,
          .016,.019*(1-.47*t),1,green,run*Math.cos(a),v,run*Math.sin(a));
      }
      strip(a,.079,.014,-.02,.015,1,green,span*Math.cos(a),rise,span*Math.sin(a));
    }
    return;
  }
  const straw=[.32,.219,.066];
  if(kind==='rush'){
    // A clonal fan has basal leaves of different ages. Outer blades
    // splay and dry first. Only the mature shoots carry a seed spike.
    // Keep the same roots, per-shoot random stream and nine-strip cap.
    const mature=rand()<.48,height=(mature?.87:.42)+.47*rand();
    const azimuth=angle+.67*(rand()-.5),bend=.028+.17*rand();
    if(mature){
      const u=bend*Math.cos(azimuth),w=bend*Math.sin(azimuth);
      const spike=.113+.074*rand(),width=.011+.009*rand();
      strip(azimuth,bend,height,0,.0055,2,green);
      strip(azimuth,bend*spike/height,spike,0,width,3,[.131,.047,.016],u,height,w);
      strip(azimuth,bend*(spike+.044)/height,spike+.044,0,.002,2,straw,u,height,w);
    }
    const leaves=mature?6:8;
    for(let i=0;i<leaves;i++){
      const age=(i+rand())/leaves;
      const a=angle+(i%2)*Math.PI+(rand()-.5)*(1.73+.61*age);
      const reach=(.026+.33*age*age)*(.68+.8*rand());
      const tip=height*(.84+.23*rand()-.61*age*age);
      const tint=age>.71&&rand()<.57?straw:green;
      strip(a,reach,tip,.015+age*age*.27,.008+.01*rand(),0,tint);
    }
    return;
  }
  const dry=kind==='oat';
  const height=dry?.54+.33*rand():.34+.32*rand();
  const bend=.045+.14*rand(),u=bend*Math.cos(angle),w=bend*Math.sin(angle);
  strip(angle,bend,height,0,.0055,2,dry?straw:green);
  for(let i=0;i<6;i++){
    const t=.43*rand();
    strip(angle+i*2.4,.09+.21*rand(),dry?.19+.4*rand():.045+.09*rand(),dry?.1:.042,
      dry?.01+.012*rand():.026+.024*rand(),dry?0:1,dry&&i<3?straw:green,t*u,t*height,t*w);
  }
  if(dry){
    for(let j=0;j<7;j++){
      const t=1-j*.034;
      strip(angle+2.4*j,.027+j*.007,.061,.013,.008,1,straw,t*u,t*height,t*w);
    }
  }else{
    const petals=petal[3],cup=.026*rand()-.011;
    for(let j=0;j<petals;j++)strip(angle+j*tau/petals,.038+.015*rand(),cup+.014*Math.cos(j*tau/petals),
      .007,.102/petals,1,petal,u,height,w);
    strip(angle,.003,.022,0,.015,3,[.76,.36,.021],u,height,w);
  }
}

// Linear reflectance and number of rays around the central disc.
const petals=[[.88,.75,.49,9],[.68,.37,.025,7],[.24,.104,.38,5],[.55,.105,.15,6]];
export function plantPatches(origin,groundAt,x=0,z=0,previous=new Map()){
  const map=createPlacement(origin),patches=new Map();
  searchFrame(origin,x,z).visit(3.61,reach+10,475391,(point,rand,seed)=>{
    if(previous.has(seed)){patches.set(seed,previous.get(seed));return;}
    const local=climate(point),{y,grass,wet}=local;
    if(y<-.23||grass<=0)return;
    const {slope,down}=grade(point,y);
    if(slope>1.05)return;
    const sun=clamp((.36+slope*(.748*Math.cos(down)-.567*Math.sin(down)))/Math.hypot(1,slope));
    const habitat=niche(point,local,{slope,down});
    const damp=.54*wet+.46*habitat.damp+.23*(.34-sun),bank=y<1.13;
    if(rand()>grass*(bank?.77:.29+.37*damp)*(1-.53*slope))return;
    const fern=clamp(2.8*(damp-.42)+.24*habitat.cover)*clamp(1.33-1.6*sun);
    const kind=bank?'rush':rand()<fern?'fern':damp<.36||rand()<.22?'oat':'bloom';
    const petal=petals[y>510||habitat.warmth<.24?2:Math.floor(rand()*petals.length)];
    const {u,v,sign,k}=point,centre=map.project(u,v,sign);
    const data=[],a=down+Math.PI/2+.63*(rand()-.5);
    const size=(.82+.44*rand())*(.63+.37*grass)*(1-.32*slope);
    const count=kind==='fern'?2:3+Math.floor(6*rand());
    for(let i=0;i<count;i++){
      const r=1.6*(rand()-.5),s=.73*(rand()-.5);
      const root=map.project(u+(r*Math.cos(a)-s*Math.sin(a))/k,v+(r*Math.sin(a)+s*Math.cos(a))/k,sign);
      if(root.sign>0&&Math.abs(root.v)<34&&trailDistance(root.u,root.v)<.91)continue;
      root.y=groundAt(root.x,root.z)-.027;
      if(!(root.y>.015))continue;
      // Skipping one waterlogged root never changes its neighbours.
      const shape=randomStream(seed^Math.imul(i+1,73856093));
      sprout(data,root,kind,size*(.71+.52*shape()),petal,shape);
    }
    if(data.length)patches.set(seed,{kind,centre,data:new Float32Array(data)});
  });
  return patches;
}

function plants({origin,groundAt,uniforms}){
  const geometry=new THREE.InstancedBufferGeometry(),vertices=[],triangles=[];
  for(let i=0;i<=5;i++){
    const j=i*3;
    vertices.push(-1,i/5,0,0,i/5,.29,1,i/5,0);
    if(i)for(const k of [j,j+1])triangles.push(k-3,k,k-2,k-2,k,k+1);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setIndex(triangles);
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*8192),stride);
  const previous=[],writes=instanceWrites(buffer);
  buffer.setUsage(THREE.DynamicDrawUsage);
  ['foot','stem','blade','paint'].forEach((name,i)=>{
    geometry.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,4*i));
  });
  const material=new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader,
    side:THREE.DoubleSide,alphaToCoverage:true});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4(),bounds=new THREE.Sphere();
  let patches=new Map(),east=Infinity,south=Infinity;
  function update(camera){
    const {x,z}=camera.position;
    if(Math.hypot(x-east,z-south)>6){
      patches=plantPatches(origin,groundAt,x,z,patches);
      east=x;south=z;
    }
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    let offset=0,count=0;
    for(const patch of patches.values()){
      const {centre,data}=patch;
      bounds.center.set(centre.x,data[1]+.53,centre.z);
      bounds.radius=3.2;
      if(bounds.distanceToPoint(camera.position)>reach||!frustum.intersectsSphere(bounds)){
        patch.slot=-1;
        continue;
      }
      if(offset+data.length>buffer.array.length)break;
      if(previous[count]!==data||patch.slot!==offset){
        buffer.array.set(data,offset);
        writes.mark(offset,offset+data.length);
      }
      previous[count++]=data;
      patch.slot=offset;
      offset+=data.length;
    }
    previous.length=count;
    mesh.visible=offset>0;
    geometry.instanceCount=offset/stride;
    writes.publish();
  }
  return {mesh,update};
}

export function createHabitat({origin,groundAt,uniforms}){
  const group=new THREE.Group(),flora=plants({origin,groundAt,uniforms});
  const birds=createBirds({origin,uniforms,fragmentShader,searchFrame});
  group.add(flora.mesh,birds.mesh);
  return {group,update(clearance,camera,faunaTime){
    group.visible=clearance<320;
    if(!group.visible)return;
    if(clearance<36)flora.update(camera);
    else flora.mesh.visible=false;
    birds.update(camera,faunaTime);
  },dispose(){
    for(const child of group.children){
      child.geometry.dispose();
      child.material.dispose();
      child.dispose?.();
    }
  }};
}
