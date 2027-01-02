import {plantWindGLSL,leafTransmissionGLSL,plantLight,crownShadow} from './plant-light.js';
import {tonesGLSL,leafShadeGLSL} from './leaf-look.js';
import {sunMapGLSL} from './sun-map.js';
import * as THREE from 'three';
import {barkGLSL} from './bough.js';
import {shootModels} from './foliage.js';
import {hang} from './twigs.js';

// One set of geometry per growth habit, never a mesh per leaf. Limit
// the number of submitted branches independently of forest density.
const thicketBudget=137000;
// A needle is two triangles, and a twig of a spruce has ten thousand.
export const needleBudget=420000;
const stride=16;
// The CPU submits only shoots below the current budget cut. Leave some
// distance for both sides of the handover before a shoot leaves the lot.
const openAt=.80,flatAt=.98;
export const scoreGLSL=/* glsl */`
  uniform vec3 shootLook;
  uniform float detailLimit;
  float shootOpacity(vec3 delta,float span){
    if(detailLimit<=0.)return 1.;
    float d2=dot(delta,delta);
    #ifdef NEAR
      const float off=0.;
    #else
      float off=max(0.,.925-dot(delta,shootLook)*inversesqrt(max(d2,.00001)));
    #endif
    float score=d2*(1.+18.*off*off)/max(.15,span);
    #ifdef NEAR
      // Alpha-to-coverage can share samples between both surfaces.
      // Let the card fill in before the last needles disappear.
      float t=smoothstep(${openAt}*detailLimit,${flatAt}*detailLimit,score);
      return t*(2.-t);
    #else
      return min(1.,1.54*smoothstep(.72*detailLimit,detailLimit,score));
    #endif
  }
`;
const vertexShader=plantWindGLSL+/* glsl */`
  attribute vec4 organ,foot,axis,width,pigment;
  #ifdef GROWN
    attribute float node;
    uniform float kind;
    varying float family;
  #endif
  #ifdef BLADE
    attribute vec3 face;
    varying vec3 facing;
  #endif
  uniform vec3 light;
  uniform vec4 plantDay;
  varying vec4 part;
  varying vec3 ray,base;
  varying float weight,open;
  void main(){
    part=organ;
    #ifdef GROWN
      // A shoot takes the place of its picture as flat as that is, and
      // unfolds as the eye comes near.
      float unfold=foot.w;
      weight=unfold*(2.-unfold);
    #else
      weight=foot.w;
      const float unfold=1.;
    #endif
    #ifdef GROWN
      open=2.*fract(pigment.w);
      family=kind;
      const float twist=0.;
      // Only what stands on this stretch of the twig: metres from its end.
      if(-node>axis.w-.002*floor(pigment.w)||-node<=width.w){gl_Position=vec4(0.,0.,2.,1.);return;}
    #else
      open=pigment.w;
      float twist=width.w;
    #endif
    vec3 n=cross(width.xyz,axis.xyz);
    n*=inversesqrt(max(dot(n,n),1e-14));
    vec3 side=width.xyz+n*twist*(position.y-.5);
    #ifdef GROWN
      // The replacement card folds down on both sides of the rachis.
      // Meet that crease as the needles recede into its filtered drawing.
      float droop=kind<.5?${hang[0]}:kind<1.5?${hang[1]}:0.;
      float depth=mix(-abs(position.x)*droop,position.z,unfold);
      vec3 p=foot.xyz+axis.xyz*(position.y+axis.w)+side*position.x+n*length(axis.xyz)*depth;
    #else
      vec3 p=foot.xyz+axis.xyz*position.y+side*position.x+n*axis.w*position.z;
      p.xz+=.12*length(axis.xyz)*position.y*position.y*gustLoad(foot.xz);
    #endif
    #ifdef BLADE
      facing=width.xyz*inversesqrt(max(1e-14,dot(width.xyz,width.xyz)))*face.x*unfold
        +axis.xyz*inversesqrt(max(1e-14,dot(axis.xyz,axis.xyz)))*face.y*unfold+n*max(.02,mix(1.,face.z,unfold));
    #endif
    #ifdef GROWN
      base=pigment.rgb;
    #else
      base=pigment.rgb*(.81+.34*position.y);
    #endif
    ray=p-cameraPosition;
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;
const fragmentShader=/* glsl */`
  #ifdef BLADE
    uniform highp sampler2DArray leaf;
    varying vec3 facing;
  #endif
  #ifdef GROWN
    varying float family;
    ${sunMapGLSL}
    ${tonesGLSL}
    ${leafShadeGLSL}
  #endif
  ${barkGLSL}
  ${leafTransmissionGLSL}
  uniform vec3 light;
  uniform vec4 plantDay;
  varying vec4 part;
  varying vec3 ray,base;
  varying float weight,open;
  void main(){
    vec3 dx=dFdx(ray),dy=dFdy(ray);
    vec3 n=cross(dx,dy);
    n*=inversesqrt(max(dot(n,n),1e-26));
    vec3 eye=-ray*inversesqrt(max(1.e-7,dot(ray,ray)));
    float a=weight;
    float x=part.y,t=part.z;
    bool broad=part.x>.5;
    float tissue=part.w;
    float wax=1.,rib=0.;
    #ifdef BLADE
    if(broad){
      // As crates/flora has solved it: where the blade ends, its veins, and
      // how it bulges between them.
      vec4 field=texture(leaf,vec3(.5+.5*x,t,floor(part.x-.5)));
      a*=clamp((field.a-.5)/max(.02,fwidth(field.a))+.5,0.,1.);
      if(a<.055)discard;
      vec2 du=vec2(dFdx(x),dFdy(x)),dv=vec2(dFdx(t),dFdy(t)),tilt=field.xy*2.-1.;
      float turn=du.x*dv.y-du.y*dv.x<0.?-1.:1.;
      // The side of it that is seen, and not that of each bulge.
      vec3 up=normalize(facing)*(dot(facing,n)*dot(n,eye)<0.?-1.:1.),across=(dx*dv.y-dy*dv.x)*turn,along=(dy*du.x-dx*du.y)*turn;
      across*=inversesqrt(max(1e-20,dot(across,across)));along*=inversesqrt(max(1e-20,dot(along,along)));
      n=normalize(up*sqrt(max(.04,1.-dot(tilt,tilt)))+(across*tilt.x+along*tilt.y)*(dot(facing,up)<0.?-1.:1.));
      n=normalize(n+eye*max(0.,.04-dot(n,eye)));
      rib=field.b;
      tissue=max(.20,(tissue+.10*t)*(1.-.5*rib));
      wax=1.-.6*rib;
    }
    #else
    if(broad){
      // Fine teeth, lateral veins and the midrib live on the bent blade.
      // Widen a subpixel vein only by its actual projected footprint.
      float across=abs(x);
      float phase=(t-.089*across+.024*sign(x))*part.x;
      float fw=max(.001,fwidth(phase));
      float side=abs(fract(phase+.5)-.5);
      float teeth=abs(fract(phase*3.+.5)-.5);
      float margin=1.-(.15*side+.08*teeth)*(1.-smoothstep(.2,.8,fw));
      float rim=max(.003,fwidth(x));
      a*=1.-smoothstep(margin-rim*.45,margin+rim*.45,across);
      float vein=(1.-smoothstep(.018,.049+fw*.55,side))*(1.-smoothstep(.09,.63,fw))*(1.-.44*t);
      float mid=(1.-smoothstep(.012,.036+rim*.52,across))*(1.-smoothstep(.1,.7,rim));
      tissue*=1.-max(.27*vein,.57*mid);
      wax=1.-.62*vein;
      vec3 tangent=dx*dFdy(t)-dy*dFdx(t);
      tangent*=inversesqrt(max(1e-20,dot(tangent,tangent)));
      n=normalize(n+tangent*(.085*sin(6.283*phase)*wax*(1.-smoothstep(.19,.62,fw))));
    }
    #endif
    if(a<.055)discard;
    #ifdef GROWN
      #ifndef BLADE
        if(dot(n,eye)<0.)n=-n;
      #endif
      // The same leaf as on the card, with its own place under the sun.
      vec2 spots=throughTrees(ray+cameraPosition,.22,0.);
      vec3 seen=shown(leafShade(family,smoothstep(.40,.92,tissue),part.x<0.?1.:max(.42*rib,1.-smoothstep(.10,.18,tissue)),base,n,eye,light,plantDay.w,
        mix(.7*open,spots.x,.82*spots.y),vec2(.7*open,open),wax)*(part.x==0.?needleDepth(family,tissue,0.):1.));
      gl_FragColor=vec4(plantDay.rgb*seen,a);
      return;
    #endif
    float dotL=dot(n,light)*plantDay.w;
    float direct=max(0.,dotL);
    float back=max(0.,-dot(eye,light));
    float young=smoothstep(.35,.91,tissue);
    float blade=smoothstep(.16,.42,tissue);
    vec3 green=mix(vec3(.71,.86,.89),vec3(1.32,1.21,.68),young);
    vec3 c=base*green*(.79+.16*n.y+open*(.17+.54*direct));
    float transmit=max(0.,-dotL)*(.26+back*back*1.04)*(broad?1.:.46);
    c+=leafTransmission(light.y)*open*blade*transmit*(.46+.54*young);
    // New needles scatter pale green light across the whole tuft.
    // Keep the older waxy needles blue-green even on the same stem.
    float flush=part.x==0.?smoothstep(.70,.94,tissue):0.;
    c+=flush*vec3(.159,.216,.038)*(.49+.51*open)*(.56+.58*direct+.66*transmit);
    c*=.64+.36*blade;
    vec3 h=eye+light;
    float spec=max(0.,dot(n,h)*inversesqrt(max(.0001,dot(h,h))));
    spec*=spec;spec*=spec;spec*=spec;spec*=spec;
    c+=vec3(.24,.27,.30)*open*spec*spec*direct*wax;
    if(part.x<0.)c=twigLight(direct,open)*tissue;
    gl_FragColor=vec4(plantDay.rgb*c,a);
  }`;

// Score is squared distance to the shoot centre divided by its span.
// Peripheral shoots lose priority smoothly. Fade before the budget cut so
// crossing a boundary never drops a fully visible shoot.
export function shootBatches(parent,sun,models=shootModels(),{grown=null,blade=null}={}){
  const budget=grown?needleBudget:thicketBudget;
  const pool=[],active=[],limit={value:0};
  const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,side:THREE.DoubleSide,
    uniforms:{plantWind:{value:new THREE.Vector4()},light:{value:sun},plantDay:plantLight(sun),...grown,...(grown?{kind:{value:0}}:{})},
    defines:grown?{GROWN:1}:{},alphaToCoverage:true});
  const buckets=models.map(({position,organ,index,node,normal},kind)=>{
    const cost=index.length/3,capacity=Math.floor(budget/cost);
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(position,3));
    geometry.setAttribute('organ',new THREE.BufferAttribute(organ,4));
    if(grown)geometry.setAttribute('node',new THREE.BufferAttribute(node,1));
    // The leaves of a beech have their picture, and look where they do.
    const leafy=blade&&kind===1;
    if(leafy)geometry.setAttribute('face',new THREE.BufferAttribute(normal,3,true));
    geometry.setIndex(new THREE.BufferAttribute(index,1));
    const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride);
    buffer.setUsage(THREE.DynamicDrawUsage);
    for(const [i,name] of ['foot','axis','width','pigment'].entries())
      geometry.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,i*4));
    const own=grown&&kind?material.clone():material;
    if(own!==material)own.uniforms={...material.uniforms,kind:{value:kind},...(leafy?{leaf:{value:blade}}:{})};
    if(leafy)own.defines={...material.defines,BLADE:1};
    const mesh=new THREE.Mesh(geometry,own);
    mesh.frustumCulled=mesh.visible=false;
    geometry.instanceCount=0;
    parent.add(mesh);
    return {mesh,buffer,cost,changed:false};
  });
  const maxCost=Math.max(...buckets.map(b=>b.cost));
  const compare=(a,b)=>a.score-b.score;
  let candidates=0;
  const look={value:new THREE.Vector3()};
  function begin(camera){
    if(camera?.getWorldDirection)camera.getWorldDirection(look.value);
    else look.value.set(0,0,-1);
  }
  function score(eye,x,y,z,span){
    const dx=x-eye.x,dy=y-eye.y,dz=z-eye.z;
    const d2=dx*dx+dy*dy+dz*dz,size=Math.max(.15,span);
    if(d2>=9*size)return Infinity;
    const dir=look.value;
    const off=grown?0:Math.max(0,.925-(dx*dir.x+dy*dir.y+dz*dir.z)/Math.sqrt(Math.max(.00001,d2)));
    return d2*(1+18*off*off)/size;
  }
  function collect(source,i,family,score){
    if(score>=9)return;
    const slot=pool[candidates]??={};
    slot.score=score;slot.source=source;slot.i=i;slot.family=family;
    active[candidates++]=slot;
  }
  function finish(){
    active.length=candidates;
    let used=0,threshold=9;
    if(candidates*maxCost>budget)active.sort(compare);
    for(const item of active){
      used+=buckets[item.family].cost;
      if(used>budget){threshold=item.score;break;}
    }
    limit.value=candidates?Math.max(.000001,threshold):0;
    for(const {mesh} of buckets)mesh.geometry.instanceCount=0;
    for(const {source,i,score,family} of active){
      const blend=grown?1-THREE.MathUtils.smoothstep(score,openAt*threshold,flatAt*threshold):
        1-THREE.MathUtils.smoothstep(score,.72*threshold,threshold);
      if(blend<.04||score>=threshold)continue;
      const bucket=buckets[family],k=bucket.mesh.geometry.instanceCount++*stride;
      const data=bucket.buffer.array;
      const alpha=Math.fround(source[i+3]*(grown?blend:Math.min(1,blend*1.54)));
      for(let j=0;j<stride;j++){
        const v=j===3?alpha:source[i+j];
        if(data[k+j]!==v){data[k+j]=v;bucket.changed=true;}
      }
    }
    for(const bucket of buckets){
      const {mesh,buffer}=bucket,count=mesh.geometry.instanceCount;
      mesh.visible=count>0;
      if(bucket.changed){
        bucket.changed=false;
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(0,count*stride);
        buffer.needsUpdate=true;
      }
    }
    for(const slot of active)slot.source=null;
    candidates=0;
    return buckets.some(({mesh})=>mesh.visible);
  }
  return {sample:buckets[0].mesh,limit,look,begin,score,collect,finish,dispose(){
    for(const {mesh} of buckets){mesh.geometry.dispose();mesh.material.dispose();}
  }};
}

// The thickets around the lake have world-space limbs rather than
// instances. Read only cells within touching distance.
export function groveShoots(leaves,sun){
  const {strength}=crownShadow(sun);
  const pool=[];
  const point=()=>new THREE.Vector3();
  const a=point(),b=point(),u=point(),n=point(),mid=point(),colour=point();
  const box=new THREE.Box3();
  let slots;
  return function collect(eye,batches){
    slots=0;
    function put(family,light){
      mid.copy(a).addScaledVector(b,.5);
      const span=b.length();
      const score=batches.score(eye,mid.x,mid.y,mid.z,span);
      if(score>=9)return;
      const item=pool[slots++]??=new Float32Array(16);
      a.toArray(item);item[3]=1;
      b.toArray(item,4);item[7]=u.length();
      u.toArray(item,8);item[11]=-.51*item[7];
      colour.toArray(item,12);item[15]=light;
      batches.collect(item,0,family,score);
    }
    function nearby(group,j){
      box.min.fromArray(group,j+1);box.max.fromArray(group,j+4);
      return box.distanceToPoint(eye)<5;
    }
    for(let j=0;j<leaves.cells.length;j+=7)if(nearby(leaves.cells,j)){
      for(let i=j?leaves.cells[j-7]:0;i<leaves.cells[j];i+=6){
        const k=leaves.index[i],p=3*k;
        a.fromArray(leaves.position,p);
        if(eye.distanceToSquared(a)>25)continue;
        u.fromArray(leaves.position,p+3).sub(a);
        a.addScaledVector(u,.5);
        b.fromArray(leaves.position,p+6);
        mid.fromArray(leaves.position,p+9);
        b.lerp(mid,.5).sub(a);
        u.add(mid.sub(n.fromArray(leaves.position,p+6))).multiplyScalar(.5);
        n.fromArray(leaves.normal,p);
        const open=leaves.open[2*k],face=Math.abs(n.dot(sun)),beam=(.39+.55*face)*open*strength;
        colour.fromArray(leaves.tint,p);
        colour.x*=.27+.105*n.y+.89*beam;
        colour.y*=.29+.105*n.y+.79*beam;
        colour.z*=.381+.105*n.y+.63*beam;
        put(leaves.open[2*k+1]?0:1,open);
      }
    }
  };
}
