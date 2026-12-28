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
          // Short, ovate aspen leaves carry a longer petiole and a
          // broad base. The other channel is a narrow riparian spray.
          const r=twig?1-.69*t:off?(t<.14?.067:3.18*Math.sqrt(t-.14)*(1-t)):
            4*t*(1-t)*(.66+.60*t);
          const f=Math.min(1,.5+width*(r-Math.abs(d)));
          if(f<=0)continue;
          const k=(i+j*size)*4+off;
          const l=tone*(twig?1:.73+.36*t+(d>0?.16:0)+.17*(Math.abs(d)<.055));
          bytes[k]+=f*(255-bytes[k]);
          bytes[k+1]+=f*(Math.min(255,l)-bytes[k+1]);
        }
    }
    leaf(192,2,Math.PI*.5,333,2,52,true);
    for(let i=0;i<17;i++) {
      const t=(i+rand())/17,base=12+302*t;
      const a=Math.PI*.5+(i%2?1:-1)*(.78+.46*rand());
      const run=(60+105*rand())*(1-.59*t);
      leaf(192,base,a,run,1.56,63,true);
      const count=off?11:19;
      for(let k=0;k<count;k++) {
        const f=.07+.93*(k+rand())/count;
        const x=192+f*Math.cos(a)*run,y=base+f*Math.sin(a)*run;
        const turn=a+(k%2?1:-1)*(.39+.91*rand());
        const l=12+23*rand();
        leaf(x,y,turn,l,l*(off?.29+.16*rand():.09+.2*rand()),(105+114*rand())*(.75+.27*f));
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
  attribute vec3 tint;
  attribute vec2 open;
  uniform vec3 light;
  varying vec2 st;
  varying vec3 pigment;
  varying float species;
  void main(){
    vec3 p=position;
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
  uniform float growth;
  varying vec2 st;
  varying vec3 pigment;
  varying float species;
  void main(){
    vec4 leaf=texture2D(leaves,st,-.28);
    vec2 sampleLeaf=mix(leaf.rg,leaf.ba,species);
    float cover=growth*smoothstep(.04,.77,sampleLeaf.x);
    if(cover<.075)discard;
    gl_FragColor=vec4(pigment*(.24+1.31*sampleLeaf.y/sampleLeaf.x),cover);
  }`;

// Young aspens grow in clonal groups on the meadow edge. Their lower
// branches and the thickets below use the same light-space sweep as the
// spruces. Large limbs join the existing wood draw and collision grid.
export function plantCopse({mapSite,sites,lakeHeight,height,sun,shade,canopy,limb,buttress,obstacles}) {
  let rand=sequence(34672);
  const positions=[],normals=[],uv=[],anchors=[],colours=[],indices=[];
  const samples=[],variant=[];
  function plant(east,south,h,site) {
    if(!site&&lakeHeight(east,south)<.37)return;
    const {x,z,turn}=site??mapSite.project(east,south);
    const y=height(x,z);
    const root=v(x,y,z),anchor=root.toArray(),big=h>3,project=shade.project(x,y,z);
    const girth=h*(.011+.006*rand());
    const hue=rand(),phase=tau*rand();
    // Use the tree's chart, never the tangent or shadow of the current
    // landing. The original inlet has hand-placed stems and no habitat.
    const {damp=.65,cover=.4,leaf=.5,warmth=.5,vigor=.66,stress=.2}=site?.habitat??{};
    const grade=Math.min(1,site?.slope??0),down=site?.down??0;
    const dry=.48*stress+.32*(1-damp)+.2*grade;
    const broad=.1+.56*leaf+.21*damp+.13*hue;
    const spread=(.9+.37*rand())*(.86+.21*vigor-.18*dry);
    shade.crowns?.push(x,z,(big?.31:.64)*h*spread,big?.72:.46);
    const crownBase=big?.24+.19*cover+.09*dry:.06+.1*dry;
    const lean=v((rand()-.5)*.24,1,(rand()-.5)*.23).applyAxisAngle(v(0,1,0),-turn);
    if(big)obstacles.push({x,z,radius:1.28*girth});
    const colour=[.195+.098*hue+.126*dry+.059*warmth,
      .262+.106*vigor+.085*hue-.056*stress,
      .142+.061*damp+.038*(1-warmth)+.026*(1-hue)];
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
      const index=positions.length/3,form=rand()<broad?1:0,gain=.79+.45*rand();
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
      if(!big)tip.add(radial(a,(.32+.17*dry)*h,0));
      const joint=t=>root.clone().addScaledVector(tip,t).add(radial(a+t*7,h*.036*t,0));
      const count=big?10:4;
      for(let i=0;i<count;i++) {
        const t=i/count,p=joint(i?t-.005:-.05),next=joint((i+1)/count);
        const r=girth*(big?1:.6)*(1-t)**.77;
        limb(p,next,r*(i?1:1.23),r*(1-1/(count-i))**.77,anchor,big?7:3,true);
        project(p,r+.052,.49);
        canopy.cast(p.x,p.y,p.z,r+.036,1.3);
      }
      const whorls=big?18:4;
      for(let i=0;i<whorls;i++) {
        const t=(i+rand())/whorls,b=joint(crownBase+t*((big?.95:.89)-crownBase));
        const turn=a+2.39996*i+.94*rand();
        // More room on the downhill side, with a tighter, more upright
        // crown in closed stands. Keep the same limb and card counts.
        const opening=1+.22*grade*Math.cos(turn-down);
        const length=h*(big?.212:.41)*spread*opening*(1-.38*t)*(.61+.66*rand());
        const d=radial(turn,length,length*(.08+.72*rand()+.41*t+.31*cover-.12*dry));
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
    if(big)buttress?.(anchor,girth,turn,phase);
    shade.stamp(x,z,h*(big?.057:.33),.47);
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
    const exposure=new Float32Array(samples.length*2),tint=new Float32Array(colours);
    for(let i=0;i<samples.length;i++){
      const beam=Math.sqrt(light[samples[i]]);
      exposure[2*i]=beam;
      exposure[2*i+1]=variant[i];
      // Shaded foliage retains more chlorophyll than sun leaves.
      // Keep direct irradiance separate for the directional shader.
      tint[3*i]*=.87+.13*beam;
      tint[3*i+2]*=1.08-.08*beam;
    }
    return {position:new Float32Array(positions),normal:new Float32Array(normals),uv:new Float32Array(uv),
      anchor:new Float32Array(anchors),tint,open:exposure,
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
