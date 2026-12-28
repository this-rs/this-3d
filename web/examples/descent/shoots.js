import {plantWindGLSL,leafTransmissionGLSL,plantLight,crownShadow} from './plant-light.js';
import * as THREE from 'three';
import {boughModel,boughGLSL,boughBend,barkGLSL,skyResponse} from './bough.js';
import {shootModels} from './foliage.js';

// One set of geometry per growth habit, never a mesh per leaf. Limit
// the number of submitted branches independently of forest density.
const budget=137000;
const stride=16;
export const scoreGLSL=/* glsl */`
  uniform vec3 shootLook;
  uniform float detailLimit;
  float shootOpacity(vec3 delta,float span){
    if(detailLimit<=0.)return 1.;
    float d2=dot(delta,delta);
    float off=max(0.,.925-dot(delta,shootLook)*inversesqrt(max(d2,.00001)));
    float score=d2*(1.+18.*off*off)/max(.15,span);
    return min(1.,1.54*smoothstep(.42*detailLimit,detailLimit,score));
  }
`;
const vertexShader=plantWindGLSL+/* glsl */`
  attribute vec4 organ,foot,axis,width,pigment;
  uniform vec3 light;
  uniform vec4 plantDay;
  varying vec4 part;
  varying vec3 ray,base;
  varying float weight,open;
  ${barkGLSL}
  ${boughGLSL}
  void main(){
    part=organ;
    weight=foot.w;
    open=pigment.w;
    if(organ.x< -1.5){
      vec3 wood=boughPoint();
      ray=wood-cameraPosition;
      gl_Position=projectionMatrix*viewMatrix*vec4(wood,1.);
      return;
    }
    vec3 n=cross(width.xyz,axis.xyz);
    n*=inversesqrt(max(dot(n,n),1e-14));
    vec3 side=width.xyz+n*width.w*(position.y-.5);
    vec3 p=foot.xyz+axis.xyz*position.y+side*position.x+n*axis.w*position.z;
    p.xz+=.12*length(axis.xyz)*position.y*position.y*gustLoad(foot.xz);
    base=pigment.rgb*(.81+.34*position.y);
    ray=p-cameraPosition;
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;
const fragmentShader=/* glsl */`
  ${barkGLSL}
  ${leafTransmissionGLSL}
  uniform sampler2D barkAtlas;
  uniform vec3 light;
  uniform vec4 plantDay;
  varying vec4 part;
  varying vec3 ray,base;
  varying float weight,open;
  void main(){
    // Wood and foliage are separate instanced draws using one program.
    if(part.x< -1.5){
      float grain=texture2D(barkAtlas,part.yz).a;
      gl_FragColor=vec4(plantDay.rgb*base*barkRelief(grain),weight);
      return;
    }
    vec3 dx=dFdx(ray),dy=dFdy(ray);
    vec3 n=cross(dx,dy);
    n*=inversesqrt(max(dot(n,n),1e-26));
    vec3 eye=-ray*inversesqrt(max(1.e-7,dot(ray,ray)));
    float a=weight;
    float x=part.y,t=part.z;
    bool broad=part.x>1.;
    float tissue=part.w;
    float wax=1.;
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
    if(a<.055)discard;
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
export function shootBatches(parent,sun,models=shootModels(),barkAtlas=null){
  const pool=[],active=[],limit={value:0};
  const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,side:THREE.DoubleSide,
    uniforms:{plantWind:{value:new THREE.Vector4()},light:{value:sun},plantDay:plantLight(sun),barkAtlas:{value:barkAtlas}},alphaToCoverage:true});
  const buckets=models.map(({position,organ,index})=>{
    const cost=index.length/3,capacity=Math.floor(budget/cost);
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(position,3));
    geometry.setAttribute('organ',new THREE.BufferAttribute(organ,4));
    geometry.setIndex(new THREE.BufferAttribute(index,1));
    const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride);
    buffer.setUsage(THREE.DynamicDrawUsage);
    for(const [i,name] of ['foot','axis','width','pigment'].entries())
      geometry.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,i*4));
    const mesh=new THREE.Mesh(geometry,material);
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
    const off=Math.max(0,.925-(dx*dir.x+dy*dir.y+dz*dir.z)/Math.sqrt(Math.max(.00001,d2)));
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
      const blend=1-THREE.MathUtils.smoothstep(score,.42*threshold,threshold);
      if(blend<.04||score>=threshold)continue;
      const bucket=buckets[family],k=bucket.mesh.geometry.instanceCount++*stride;
      const data=bucket.buffer.array;
      const alpha=Math.fround(source[i+3]*Math.min(1,blend*1.54));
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
    for(const {mesh} of buckets)mesh.geometry.dispose();
    material.dispose();
  }};
}

// Precompute one centre per indexed fan. All four vertices must supply
// the same centre and coverage to avoid opening seams inside the fan.
export function forestShoots(near,sun,scales){
  const geometry=near.geometry,{pattern}=geometry.attributes;
  const {x:sunX,y:sunZ}=near.material.uniforms.growthSun.value;
  const {strength}=crownShadow(sun);
  const batches=shootBatches(near,sun,[...shootModels(),boughModel()],near.material.uniforms.atlas.value);
  const families=['position','broadleaf','pine'].map((name,family)=>{
    const p=geometry.attributes[name],centres=new Float32Array(p.count*4);
    const indices=[],bends=new Float32Array(p.count);
    function midpoint(k){
      return new THREE.Vector3().fromBufferAttribute(p,k)
        .lerp(new THREE.Vector3().fromBufferAttribute(p,k+1),.5);
    }
    let joint,first,second;
    for(let i=0;i<geometry.index.count;i+=6){
      const k=geometry.index.getX(i);
      if(pattern.getZ(k)===4&&pattern.getZ(k+4)===4){
        // The two wood fans always share a centre and a fade. Skip the
        // short dead spars, which have no continuation or terminal fan.
        if(pattern.getZ(k+8)===2){
          const base=midpoint(k);
          joint=midpoint(k+2);
          first=joint.clone().sub(base);
          second=midpoint(k+6).sub(joint);
          const span=1.46*midpoint(k+10).distanceTo(base);
          for(let j=k;j<k+8;j++)centres.set([joint.x,joint.y,joint.z,span],4*j);
          indices.push(k);
          i+=6;
        }
        continue;
      }
      if(pattern.getZ(k)!==2)continue;
      const a=midpoint(k),b=midpoint(k+2);
      // Project each lateral socket onto its original two-span bough.
      // Rotation, tint and site scaling leave this parameter invariant.
      const along=(a.x-joint.x)*first.x+(a.z-joint.z)*first.z;
      const span=along<0?first:second;
      const t=1+along/(first.x*span.x+first.z*span.z);
      bends[k]=boughBend(t);
      const size=a.distanceTo(b);
      a.lerp(b,.5);
      for(let j=k;j<k+4;j++)centres.set([a.x,a.y,a.z,size],4*j);
      indices.push(k);
    }
    geometry.setAttribute('centre'+family,new THREE.BufferAttribute(centres,4));
    return {p,indices,centres,bends};
  });
  const cache=new Map();
  const fract=x=>x-Math.floor(x);
  const vec=()=>new THREE.Vector3();
  const a=vec(),b=vec(),c=vec(),d=vec(),m=vec(),u=vec(),w=vec();
  const curve=vec();
  function transform(src,i,f){
    const {p,centres,indices,bends}=families[f];
    const x=src[i],y=src[i+1],z=src[i+2],h=src[i+3];
    const cs=src[i+4],sn=src[i+5],gain=src[i+6],width=src[i+8],tint=src[i+11]-2*f;
    const stress=src[i+15],taper=(fract(h*7.72-tint)-.5)*.88;
    const form=f*6+Math.floor(fract(Math.fround(Math.fround(h*Math.fround(17.23))+Math.fround(tint*Math.fround(7.61))))*6);
    const scale=scales[form];
    const bow=(f===1?.06:.031)*(fract(h*3.13+tint)-.5);
    const spin=.15*tint+.19*(stress-.5);
    const response=skyResponse(src[i+12],src[i+13],src[i+14]);
    const lerp=THREE.MathUtils.lerp,smooth=THREE.MathUtils.smoothstep;
    function sunlight(Y){
      return lerp(lerp(src[i+12],src[i+13],smooth(Y,.09,.49)),src[i+14],smooth(Y,.49,.91));
    }
    function point(v){
      const Y=1-(1-v.y)*scale;
      const X=cs*v.x-sn*v.z,Z=cs*v.z+sn*v.x;
      const s=spin*(1-Y),co=1-.5*s*s,r=width*(1+taper*(Y-.64));
      const k=bow*Math.max(0,Math.min(2.5*Y,(1-Y)/.6));
      const rx=(X*co-Z*s)*r,rz=(Z*co+X*s)*r;
      const lift=response*(rx*sunX+rz*sunZ);
      return v.set(x+h*(rx+cs*k+src[i+9]*Y),
        y+h*(Y*(1-.5*stress)+lift),z+h*(rz+sn*k+src[i+10]*Y));
    }
    const items=new Float32Array(20*indices.length);
    let at=0;
    for(const k of indices){
      point(a.fromBufferAttribute(p,k));point(b.fromBufferAttribute(p,k+1));
      point(c.fromBufferAttribute(p,k+2));point(d.fromBufferAttribute(p,k+3));
      if(pattern.getZ(k)===4){
        const radius=a.distanceTo(b)*.455;
        a.lerp(b,.5);
        // Use the physical shoot's socket and extend under its stem.
        point(m.fromArray(centres,4*k));
        point(c.fromBufferAttribute(p,k+6));point(d.fromBufferAttribute(p,k+7));
        c.lerp(d,.5);
        a.toArray(items,at);items[at+3]=1;
        u.subVectors(m,a).toArray(items,at+4);items[at+7]=radius;
        w.subVectors(c,m).toArray(items,at+8);
        curve.subVectors(u,w);
        // Positive height identifies a tube (fans store nonpositive
        // twist). Pigment holds the tree gain and the bark UV at its
        // socket, independent of world coordinates and the camera.
        const level=1-(1-.5*(p.getY(k)+p.getY(k+1)))*scale;
        items[at+11]=h;
        items[at+12]=gain;
        items[at+13]=tint+pattern.getW(k)+spin*(1-level)/(2*Math.PI);
        items[at+14]=.37*h+6*level;
        items[at+15]=sunlight(level);
        m.toArray(items,at+16);items[at+19]=Math.max(.15,h*centres[4*k+3]);
        at+=20;
        continue;
      }
      const brightness=pattern.getW(k);
      u.subVectors(b,a);w.subVectors(d,c);
      const twist=w.distanceTo(u);
      u.lerp(w,.5);
      const mirror=brightness<.95?-1:1;
      // Move the socket onto the curve around the unchanged shoot
      // centre, which is also the pivot of its parent fan during LOD.
      a.lerp(b,.5).addScaledVector(curve,bends[k]);
      c.lerp(d,.5).addScaledVector(curve,-bends[k]).sub(a);
      a.toArray(items,at);items[at+3]=1;
      c.toArray(items,at+4);items[at+7]=u.length();
      u.multiplyScalar(mirror).toArray(items,at+8);items[at+11]=-.62*twist;
      point(m.fromArray(centres,4*k));
      m.toArray(items,at+16);
      items[at+19]=Math.max(.15,h*centres[4*k+3]);
      const Y=(m.y-y)/h/(1-.5*stress),reach=Math.hypot(m.x-x,m.z-z);
      const open=sunlight(Y);
      const diffuse=strength*((m.x-x)*sun.x+(m.z-z)*sun.z)/Math.max(reach,.012*h);
      const lit=Math.min(1,Math.max(0,.2+.42*Y+.61*diffuse))*(.21+.79*open);
      const tone=brightness*gain*lerp(.51,1.08,lerp(.52,1,smooth(reach/h,.012,.14)+.17*Y));
      items[at+12]=tone*(lerp(f===1?.063:f===2?.061:.041,f===1?.242:f===2?.224:.188,lit)+.029*open+.052*tint);
      items[at+13]=tone*(lerp(f===1?.094:f===2?.098:.074,f===1?.305:f===2?.286:.246,lit)+.034*open+.031*tint);
      items[at+14]=tone*(lerp(f===1?.055:f===2?.069:.063,f===1?.149:.152,lit)+.012*open-.018*tint);
      items[at+15]=.2+.8*open;
      at+=20;
    }
    return items;
  }
  function consider(key,src,i,eye){
    const family=Math.round(.5*src[i+11]);
    let items=cache.get(key);
    if(!items){
      if(cache.size>=64)cache.delete(cache.keys().next().value);
      items=transform(src,i,family);
      cache.set(key,items);
    }
    for(let k=0;k<items.length;k+=20){
      const score=batches.score(eye,items[k+16],items[k+17],items[k+18],items[k+19]);
      if(score<9)batches.collect(items,k,items[k+11]>0?4:family,score);
    }
  }
  return {...batches,consider};
}

// The planting around the lake has world-space limbs rather than
// regional tree instances. Read only cells within touching distance.
// Its shoots compete for the same budget as the surrounding forest.
export function groveShoots(leaves,sprays,cells,sun){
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
    for(let j=0;j<cells.length;j+=7)if(nearby(cells,j)){
      for(let i=j?cells[j-7]:0;i<cells[j];i+=15){
        a.fromArray(sprays,i);
        if(eye.distanceToSquared(a)>25)continue;
        b.fromArray(sprays,i+3);u.fromArray(sprays,i+6);
        colour.fromArray(sprays,i+9);
        const open=THREE.MathUtils.clamp(.17+2.27*(colour.y-.112),.17,1);
        put(0,open);
        const span=b.length();
        n.crossVectors(b,u).multiplyScalar(.88/span);
        u.multiplyScalar(.2).add(n);
        b.multiplyScalar(.83).addScaledVector(u,.28);b.y-=.13*span;
        colour.multiplyScalar(.852);
        put(0,open*.852);
      }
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
        put(leaves.open[2*k+1]?1:3,open);
      }
    }
  };
}
