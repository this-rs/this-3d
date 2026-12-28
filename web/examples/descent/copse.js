import * as THREE from 'three';
import {terrainBatches} from '../../src/terrain-batches.js';

const tau=2*Math.PI;
const sequence=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const v=(x,y,z)=>new THREE.Vector3(x,y,z);

// Two compound shoots, each storing its own coverage and premultiplied
// brightness. The same leaf is drawn on both sides of the stem, but
// varies in its angle to the light and its visible width.
function shoots() {
  const size=384,bytes=new Uint8ClampedArray(size*size*4),rand=sequence(96675);
  for(const off of [0,2]) {
    function leaf(x,y,angle,length,width,tone,twig=false) {
      const c=Math.cos(angle),s=Math.sin(angle);
      const x1=x+c*length,y1=y+s*length;
      const i1=Math.min(size-2,Math.ceil(Math.max(x,x1)+width));
      const j1=Math.min(size-2,Math.ceil(Math.max(y,y1)+width));
      for(let j=Math.max(2,Math.floor(Math.min(y,y1)-width));j<j1;j++)
        for(let i=Math.max(2,Math.floor(Math.min(x,x1)-width));i<i1;i++) {
          const t=((i-x)*c+(j-y)*s)/length;
          if(t<0||t>1)continue;
          const d=((j-y)*c-(i-x)*s)/width;
          const r=twig?1-.69*t:4*t*(1-t)*(.66+.60*t);
          const f=Math.min(1,.5+width*(r-Math.abs(d)));
          if(f<=0)continue;
          const k=(i+j*size)*4+off;
          const l=tone*(twig?1:.73+.36*t+(d>0?.16:0)+.17*(Math.abs(d)<.055));
          bytes[k]+=f*(255-bytes[k]);
          bytes[k+1]+=f*(l-bytes[k+1]);
        }
    }
    leaf(192,2,Math.PI*.5,333,2,52,true);
    for(let i=0;i<17;i++) {
      const t=(i+rand())/17,base=12+302*t;
      const a=Math.PI*.5+(i%2?1:-1)*(.78+.46*rand());
      const run=(60+105*rand())*(1-.59*t);
      leaf(192,base,a,run,1.56,63,true);
      for(let k=0;k<19;k++) {
        const f=.07+.93*(k+rand())/19;
        const x=192+f*Math.cos(a)*run,y=base+f*Math.sin(a)*run;
        const turn=a+(k%2?1:-1)*(.39+.91*rand());
        const l=(12+23*rand())*(off?.84:1);
        leaf(x,y,turn,l,l*(.09+.28*rand()),(105+114*rand())*(.75+.27*f));
      }
    }
  }
  const map=new THREE.DataTexture(new Uint8Array(bytes.buffer),size,size);
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

const vertexShader=/* glsl */`
  attribute vec3 anchor,tint;
  attribute vec2 open;
  uniform vec3 light;
  uniform float growth;
  varying vec2 st;
  varying vec3 pigment;
  varying float species;
  void main(){
    vec3 p=mix(anchor,position,growth);
    float back=max(0.,dot(normalize(p-cameraPosition),light));
    float face=abs(dot(normal,light));
    vec3 beam=vec3(.89,.79,.63)*(.32+.67*face)+vec3(.85,.68,.39)*pow(back,5.);
    vec3 ambient=vec3(.27,.29,.381)+.105*normal.y;
    pigment=tint*(ambient+beam*open.x)*(.75+.42*uv.y);
    species=open.y;
    st=uv;
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;
const fragmentShader=/* glsl */`
  uniform sampler2D leaves;
  varying vec2 st;
  varying vec3 pigment;
  varying float species;
  void main(){
    vec4 leaf=texture2D(leaves,st,-.28);
    vec2 sampleLeaf=mix(leaf.rg,leaf.ba,species);
    float cover=smoothstep(.04,.77,sampleLeaf.x);
    if(cover<.075)discard;
    gl_FragColor=vec4(pigment*(.24+1.31*sampleLeaf.y/sampleLeaf.x),cover);
  }`;

// Young aspens grow in clonal groups on the meadow edge. Their lower
// branches and the thickets below use the same light-space sweep as the
// spruces. Large limbs join the existing wood draw and collision grid.
export function plantCopse({mapSite,sites,lakeHeight,height,sun,shade,canopy,limb,obstacles}) {
  let rand=sequence(34672);
  const positions=[],normals=[],uv=[],anchors=[],colours=[],indices=[];
  const samples=[],variant=[];
  function plant(east,south,h,site) {
    if(!site&&lakeHeight(east,south)<.37)return;
    const {x,z,turn}=site??mapSite.project(east,south);
    const y=height(x,z);
    const root=v(x,y,z),anchor=root.toArray(),big=h>3,project=shade.project(x,y,z);
    const girth=h*(.011+.006*rand());
    const hue=rand(),phase=tau*rand(),spread=.9+.37*rand();
    const lean=v((rand()-.5)*.24,1,(rand()-.5)*.23).applyAxisAngle(v(0,1,0),-turn);
    if(big)obstacles.push({x,z,radius:1.28*girth});
    const colour=[.258+.134*hue,.31+.105*hue,.185+.071*(1-hue)];
    const radial=(a,r,rise)=>v(r*Math.cos(a+turn),rise,r*Math.sin(a+turn));
    function cluster(p,dir,length,w) {
      const axis=dir.clone().normalize().multiplyScalar(length);
      const across=v(-axis.z,0,axis.x).normalize()
        .applyAxisAngle(dir.clone().normalize(),(rand()-.5)*2.65).multiplyScalar(w);
      const mid=p.clone().addScaledVector(axis,.52),radius=.38*(length+w);
      const normal=axis.clone().cross(across).normalize();
      if(normal.y<0)normal.negate();
      canopy.cast(mid.x,mid.y,mid.z,radius,.82);
      project(mid,radius*.85,.27+.27*rand());
      const index=positions.length/3,form=rand()<.5?0:1,gain=.79+.45*rand();
      for(const j of [0,1])for(const i of [0,1]) {
        const pt=p.clone().addScaledVector(axis,j).addScaledVector(across,i-.5);
        positions.push(...pt.toArray());
        anchors.push(...anchor);
        normals.push(...normal.toArray());
        uv.push(i,j);
        colours.push(colour[0]*gain,colour[1]*gain,colour[2]*gain);
        samples.push(canopy.receiver(pt.x,pt.y,pt.z,.08));
        variant.push(form);
      }
      indices.push(index,index+1,index+3,index,index+3,index+2);
    }
    const stems=big?1:3;
    for(let stem=0;stem<stems;stem++) {
      const a=phase+stem*2.39996;
      const tip=lean.clone().multiplyScalar(h*(big?1:.57+.38*rand()));
      if(!big)tip.add(radial(a,.39*h,0));
      const joint=t=>root.clone().addScaledVector(tip,t).add(radial(a+t*7,h*.036*t,0));
      const count=big?10:4;
      for(let i=0;i<count;i++) {
        const t=i/count,p=joint(i?t-.005:-.05),next=joint((i+1)/count);
        const r=girth*(big?1:.6)*(1-t)**.77;
        limb(p,next,r*(i?1:1.48),r*(1-1/(count-i))**.77,anchor,big?7:3,true);
        project(p,r+.052,.49);
        canopy.cast(p.x,p.y,p.z,r+.036,1.3);
      }
      const whorls=big?18:4;
      for(let i=0;i<whorls;i++) {
        const t=(i+rand())/whorls,b=joint((big?.32:.08)+t*(big?.63:.81));
        const turn=a+2.39996*i+.94*rand();
        const length=h*(big?.212:.41)*spread*(1-.38*t)*(.61+.66*rand());
        const d=radial(turn,length,length*(.12+.72*rand()+.41*t));
        const m=b.clone().addScaledVector(d,.57);
        m.y-=.14*length;
        const end=b.clone().add(d);
        const radius=girth*(.37-.18*t);
        if(big) {
          limb(b,m,radius,radius*.62,anchor,4);
          limb(m,end,radius*.68,.003,anchor,3);
        }
        const shoots=big?6:3;
        for(let k=0;k<shoots;k++) {
          const u=(k+.2)/shoots;
          const start=u<.5?b.clone().lerp(m,2*u):m.clone().lerp(end,2*u-1);
          const span=h*(big?.12:.29)*(.71+.69*rand())*spread;
          const o=turn+(k%2?1:-1)*(.33+1.25*rand());
          const dir=radial(o,1,-.53+1.79*rand());
          if(big && k%2===0) {
            const fork=start.clone().addScaledVector(dir,.48*span);
            limb(start,fork,.011,.003,anchor,3);
            cluster(fork,radial(o+.6,1,.97),span*.81,span*.91);
          }
          cluster(start,dir,span,span*(.68+.54*rand()));
        }
      }
    }
    shade.stamp(x,z,h*(big?.077:.33),.47);
  }
  if(mapSite.atLake){
    for(const tree of [[14.8,-9.6,9.3],[15.4,-10.9,6.8],[17.7,-9.3,5.4],
      [20.3,-13.7,10.6],[21.5,-14.5,7.3],[18.9,-17.2,8.2],[11.3,-20.4,6.5],
      [8.4,-19.2,4.2],[-12.7,-17.4,7.7],[-13.8,-19.9,6.1]])plant(...tree);
    for(const [x,z,r] of [[4.5,-8.7,1.05],[7.6,-14,1.43],[8.2,-23.5,.9],[-5.7,-10.4,.74],
      [-6.4,-18.9,1.28],[-9,-23,.93],[12,-5.7,1.42],[15.3,-12.1,1.15],
      [18.4,-2.4,1.62],[23.8,-7,1.1],[12.1,-19.2,1.7],[15,-24.4,1.17]]) {
      for(let k=0;k<4;k++)plant(x+(rand()-.5)*3*r,z+(rand()-.5)*2*r,r*(.42+.76*rand()));
    }
  }
  for(const p of sites.aspen){
    rand=sequence(p.seed);
    plant(p.u,p.v,p.h,p);
  }
  return light=>{
    const exposure=new Float32Array(samples.length*2);
    for(let i=0;i<samples.length;i++){
      exposure[2*i]=Math.sqrt(light[samples[i]]);
      exposure[2*i+1]=variant[i];
    }
    return {position:new Float32Array(positions),normal:new Float32Array(normals),uv:new Float32Array(uv),
      anchor:new Float32Array(anchors),tint:new Float32Array(colours),open:exposure,
      index:positions.length/3>=65535?new Uint32Array(indices):new Uint16Array(indices)};
  };
}

export function createCopse({index,cells,sphere,...attributes},group,growth,sun,library){
  const meshData=new THREE.BufferGeometry();
  for(const [name,array] of Object.entries(attributes)){
    meshData.setAttribute(name,new THREE.BufferAttribute(array,name==='uv'||name==='open'?2:3));
  }
  meshData.setIndex(new THREE.BufferAttribute(index,1));
  if(sphere)meshData.boundingSphere=new THREE.Sphere().copy(sphere);
  const atlas=library?.leaves??shoots();
  if(library)library.leaves=atlas;
  const shader=new THREE.ShaderMaterial({vertexShader,fragmentShader,alphaToCoverage:true,
    side:THREE.DoubleSide,uniforms:{growth,leaves:{value:atlas},light:{value:sun}}});
  const mesh=new THREE.Mesh(meshData,shader);
  mesh.frustumCulled=false;
  group.add(mesh);
  return {select:terrainBatches(meshData,cells),dispose(){if(!library)atlas.dispose();}};
}
