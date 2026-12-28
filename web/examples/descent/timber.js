import {plantLight} from './plant-light.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {daylightGLSL} from '../../src/daylight.js';
import {sunMapGLSL} from './sun-map.js';
import {scoreGLSL} from './shoots.js';
import {tonesGLSL,leafShadeGLSL} from './leaf-look.js';
import * as THREE from 'three';

// The trees that crates/flora has grown (its `pack` example writes
// materials/trees.bin): eighteen of them, six of each family, from a
// sapling to a tree of the open wood. What stands in the world are
// these, turned and scaled a little.
const sprayBytes=24,pointBytes=16,under=1/32,thick=.8,long=1.5;
const low=.42;
export const each=6;

let grown;
export function readTrees(buffer){
  const head=new DataView(buffer);
  if(head.getUint32(0,false)!==0x4e414454)throw Error('Not a stand of trees');
  const trees=[];
  let at=8+24*head.getUint32(4,true);
  for(let k=8,end=at;k<end;k+=24){
    const [sprays,points,axes]=[12,16,20].map(o=>head.getUint32(k+o,true));
    const tree={family:head.getUint32(k,true),height:head.getFloat32(k+4,true),size:head.getFloat32(k+8,true),sprays,points,axes};
    tree.spray=new Uint8Array(buffer,at,sprays*sprayBytes);at+=sprays*sprayBytes;
    tree.point=new Uint8Array(buffer,at,points*pointBytes);at+=points*pointBytes;
    tree.runs=new Uint16Array(buffer,at,axes);at+=2*(axes+axes%2);
    trees.push(tree);
  }
  return trees;
}
export async function loadTrees(){
  if(grown)return grown;
  const embedded=typeof __NADIR_TREES__==='undefined'?null:__NADIR_TREES__;
  const bytes=embedded
    ? Uint8Array.from(atob(embedded),c=>c.charCodeAt(0)).buffer
    : await (await fetch('./materials/trees.bin')).arrayBuffer();
  return grown=readTrees(bytes);
}

// Which of the six it is follows from how tall it is, and then from
// chance: the shaders of the far stand say the same.
export const formGLSL=/* glsl */`
  float treeForm(float family,float h,float tint){
    float draw=fract(h*17.23+tint*7.61);
    return ${each}.*family+(h<7.6?0.:h<13.4?1.+floor(draw*2.):3.+floor(draw*3.));
  }
`;
export function treeForm(family,h,tint){
  const v=Math.fround(Math.fround(h*Math.fround(17.23))+Math.fround(tint*Math.fround(7.61)));
  const draw=v-Math.floor(v);
  return each*family+(h<7.6?0:h<13.4?1+Math.floor(draw*2):3+Math.floor(draw*3));
}

// A tree's box, how tall it is, how far under the ground its places
// start, and its half width compared to its height.
export function boxOf(tree){
  let wide=0;
  for(const [bytes,step] of [[tree.point,pointBytes],[tree.spray,sprayBytes]]){
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let o=0;o<v.byteLength;o+=step)
      wide=Math.max(wide,Math.hypot(v.getUint16(o,true)/65535-.5,v.getUint16(o+4,true)/65535-.5)*tree.size);
  }
  return new THREE.Vector4(tree.size,tree.height,under,Math.min(.75,(wide+.35)/tree.height));
}

// One vertex stands at `foot` (a share of the box, and its rank) and is
// `local` away from there. Sprays grow when there are fewer of them.
class Builder{
  constructor(){this.foot=[];this.local=[];this.leaf=[];this.glow=[];this.beam=[];this.index=[];}
  get count(){return this.foot.length/4;}
  vertex(foot,rank,x,y,z,kind,u,v,age,light,at){
    // What hangs lower than the box ends at its bottom.
    this.foot.push(foot[0],Math.max(0,foot[1]),foot[2],rank);
    this.local.push(x/long*32767,y/long*32767,z/long*32767,kind*8191);
    // Along the wood, metres from a metre under the ground on, in two bytes.
    const run=Math.round(Math.min(1,Math.max(0,(v+1)/40))*65535);
    if(kind)this.leaf.push(255*u,run>>8,age,run&255);
    else this.leaf.push(255*u,255*v,age,0);
    for(let i=0;i<4;i++){this.beam.push(light[at+i]);this.glow.push(light[at+4+i]);}
  }
  finish(){
    const g=new THREE.InstancedBufferGeometry(),n=(name,array,size)=>
      g.setAttribute(name,new THREE.BufferAttribute(array,size,true));
    // Three.js reads three numbers of a position. The rank is the fourth.
    const foot=new THREE.InterleavedBuffer(new Uint16Array(this.foot),4);
    g.setAttribute('position',new THREE.InterleavedBufferAttribute(foot,3,0,true));
    g.setAttribute('rank',new THREE.InterleavedBufferAttribute(foot,1,3,true));
    n('local',new Int16Array(this.local),4);
    n('leaf',new Uint8Array(this.leaf),4);
    n('beam',new Uint8Array(this.beam),4);
    n('glow',new Uint8Array(this.glow),4);
    g.setIndex(this.count<65536?new THREE.BufferAttribute(new Uint16Array(this.index),1):new THREE.BufferAttribute(new Uint32Array(this.index),1));
    return g;
  }
}

// A branch has no corners. Two more rings between those of each shoot,
// on the curve through all of them.
function curve(rings,first){
  const out=rings.slice(0,first);
  for(let i=first;i<rings.length;i++){
    const b=rings[i],c=rings[i+1];
    out.push(b);
    if(!c||b.p.distanceTo(c.p)<.12)continue;
    const a=rings[Math.max(first,i-1)].p,d=(rings[i+2]??c).p;
    for(const t of [1/3,2/3]){
      const at=(k,s)=>.5*(2*b.p[k]+(c.p[k]-a[k])*s+(2*a[k]-5*b.p[k]+4*c.p[k]-d[k])*s*s+(3*b.p[k]-a[k]-3*c.p[k]+d[k])*s*s*s);
      const p=new THREE.Vector3(at('x',t),at('y',t),at('z',t));
      const on=new THREE.Vector3(at('x',t+.05),at('y',t+.05),at('z',t+.05));
      out.push({p,r:b.r+(c.r-b.r)*t,o:t<.5?b.o:c.o,d:on.sub(p).normalize(),run:b.run+(c.run-b.run)*t,flare:0});
    }
  }
  for(let i=Math.max(1,first);i<out.length-1;i++)out[i].d=new THREE.Vector3().subVectors(out[i+1].p,out[i-1].p).normalize();
  rings.splice(0,rings.length,...out);
}

// A drawing of a shoot is a twig of this length, and as wide. Of a shorter
// one it shows the end: a leaf has its size on any twig. The drawings
// leave a margin at the top, and their side twigs rise by this much.
const twig=.62,top=.95,rising=.6;

function build(tree,{share,fold,least,round,smooth}){
  const b=new Builder(),view=new DataView(tree.point.buffer,tree.point.byteOffset,tree.point.byteLength);
  const dir=new THREE.Vector3(),side=new THREE.Vector3(),up=new THREE.Vector3(),p=new THREE.Vector3(),q=new THREE.Vector3();
  const place=(i,v)=>v.set(view.getUint16(i,true)/65535-.5,view.getUint16(i+2,true)/65535-under,view.getUint16(i+4,true)/65535-.5).multiplyScalar(tree.size);
  let start=0;
  tree.runs.forEach((many,axis)=>{
    const first=start*pointBytes;start+=many;
    const base=view.getUint16(first+6,true)/65535*thick;
    if(base<least)return;
    const trunk=axis===0;
    const sides=Math.max(3,Math.min(trunk?14:9,Math.round(round*(2.4+Math.sqrt(base*900)))));
    let run=0,previous=-1;
    side.set(1,0,0);
    const rings=[];
    for(let i=0;i<many;i++){
      const o=first+i*pointBytes,r=view.getUint16(o+6,true)/65535*thick;
      place(o,p);
      if(i<many-1){place(o+pointBytes,q);dir.subVectors(q,p).normalize();}
      if(i)run+=p.distanceTo(rings.at(-1).p);
      // The foot of a trunk opens into its roots.
      if(trunk&&i===0)for(const y of [-.95*under*tree.size,-.12,.02,.16,.34,.62])
        rings.push({p:p.clone().addScaledVector(dir,y),r,o,d:dir.clone(),run:y,flare:Math.exp(-Math.max(0,y+.06)/(.10+1.1*r))});
      else rings.push({p:p.clone(),r,o,d:dir.clone(),run,flare:0});
    }
    if(smooth&&many>2)curve(rings,trunk?5:0);
    const around=Math.max(1,Math.round(base*2*Math.PI/.55));
    for(const ring of rings){
      side.addScaledVector(ring.d,-side.dot(ring.d));
      if(side.lengthSq()<1e-6)side.set(ring.d.y,-ring.d.x,0);
      side.normalize();
      up.crossVectors(ring.d,side);
      const k=b.count,foot=[(ring.p.x/tree.size+.5)*65535,(ring.p.y/tree.size+under)*65535,(ring.p.z/tree.size+.5)*65535];
      for(let i=0;i<=sides;i++){
        const a=2*Math.PI*i/sides,c=Math.cos(a),s=Math.sin(a);
        const lobe=ring.flare*(.42+.62*Math.max(0,Math.cos(5*a+1.3*Math.sin(2*a+tree.height)))**2);
        const r=ring.r*(1+lobe);
        b.vertex(foot,0,(side.x*c+up.x*s)*r,(side.y*c+up.y*s)*r,(side.z*c+up.z*s)*r,
          trunk?2:1,i/sides*around/16,ring.run,255*Math.min(1,ring.r/.25),tree.point,ring.o+8);
        if(previous>=0&&i<sides)b.index.push(previous+i,previous+i+1,k+i,previous+i+1,k+i+1,k+i);
      }
      previous=k;
    }
  });
  const wood=b.index.length,s=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength);
  const count=Math.ceil(share*tree.sprays);
  for(let i=0;i<count;i++){
    const o=i*sprayBytes,foot=[s.getUint16(o,true),s.getUint16(o+2,true),s.getUint16(o+4,true)];
    dir.set(s.getInt8(o+8),s.getInt8(o+9),s.getInt8(o+10)).normalize();
    side.set(s.getInt8(o+12),s.getInt8(o+13),s.getInt8(o+14)).normalize();
    up.crossVectors(side,dir);
    const l=s.getUint8(o+11)/255*long,w=s.getUint8(o+15)/255*long,age=s.getUint8(o+6),rank=i/tree.sprays*65535;
    const flip=i&1?1:-1,k=b.count,from=top*Math.max(0,1-l/twig),part=2*w/twig;
    // Cut along the side twigs rather than through them.
    const cut=from&&fold?Math.min(.9,rising*.5*part/(top-from)):0;
    for(const end of [0,1])for(const u of fold?[-1,0,1]:[-1,1]){
      const v=end||cut*Math.abs(u);
      // The sides of a twig hang from its middle, and its end does too.
      const drop=(fold?.30*w*(1-Math.abs(u)):0)-.10*l*v*v;
      b.vertex(foot,rank,dir.x*l*v+side.x*w*u+up.x*drop,dir.y*l*v+side.y*w*u+up.y*drop,dir.z*l*v+side.z*w*u+up.z*drop,
        0,.5+.5*u*flip*part,from+(top-from)*v,age,tree.spray,o+16);
    }
    if(fold)b.index.push(k,k+1,k+3,k+1,k+4,k+3,k+1,k+2,k+4,k+2,k+5,k+4);
    else b.index.push(k,k+1,k+2,k+1,k+3,k+2);
  }
  const geometry=b.finish();
  geometry.userData={wood,triangles:b.index.length/3};
  return geometry;
}

const vertexShader='#ifndef CAST\n'+treeAirGLSL+'\n#endif\n'+/* glsl */`
  attribute vec4 local,leaf,beam,glow;
  attribute vec4 root,shape,trait,crown;
  uniform vec3 light;
  uniform vec4 plantDay;
  uniform vec2 box;
  #ifdef NEAR
    ${scoreGLSL}
  #endif
  varying vec4 look;
  varying vec3 ray,skin;
  varying vec2 lit;
  varying float opacity;
  varying vec3 tone,transmittance,scatter;
  void main(){
    float k=root.w/box.y,kind=floor(local.w*4.+.5);
    vec3 foot=(position-vec3(.5,${under},.5))*box.x;
    vec3 away=local.xyz*${long.toFixed(1)};
    // Fewer sprays, and larger ones, as there are fewer pixels for them.
    float d=distance(root.xyz+vec3(0.,.5*root.w,0.),cameraPosition);
    #ifdef CAST
      float kept=.39;
    #else
      float kept=clamp(24./max(d,1.),.22,1.);
    #endif
    float grows=1.;
    if(kind<.5){
      grows=inversesqrt(kept)*(1.-smoothstep(.82*kept,kept,POSITION_RANK));
      if(grows<=0.){gl_Position=vec4(0.,0.,2.,1.);return;}
    }
    vec3 at=foot+away*grows;
    // Turned around its stem, and leaning a little.
    float wide=mix(1.,sqrt(trait.x),step(kind,1.5));
    vec2 flat2=mat2(shape.x,shape.y,-shape.y,shape.x)*at.xz*wide;
    float y=at.y/box.y;
    flat2+=trait.yz*y*box.y;
    vec3 p=root.xyz+vec3(flat2.x,at.y,flat2.y)*k;
    // What gets through its own crown from where the sun is.
    vec2 to=vec2(dot(shape.xy,light.xz),dot(vec2(-shape.y,shape.x),light.xz));
    float high=smoothstep(${Math.sin(low).toFixed(3)},.98,light.y);
    vec2 q=to*inversesqrt(max(dot(to,to),1e-6));
    float sum=0.,all=0.;
    for(int i=0;i<6;i++){
      float a=float(i)*1.0471976;
      float w=max(0.,dot(q,vec2(cos(a),sin(a)))-.45);
      w*=w;
      sum+=w*(i<4?beam[i]:glow[i-4]);all+=w;
    }
    float through=mix(sum/max(all,1e-4),glow.z,high);
    float beyond=mix(mix(crown.x,crown.y,smoothstep(.09,.49,y)),crown.z,smoothstep(.49,.91,y));
    lit=vec2(through*beyond,glow.w*(.55+.45*beyond));
    skin=normalize(vec3(shape.x*away.x-shape.y*away.z,away.y,shape.y*away.x+shape.x*away.z)+1e-5);
    ray=p-cameraPosition;
    #ifndef CAST
      float far=max(.001,length(ray));
      landscapeTransport(ray/far,far,transmittance,scatter);
    #endif
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    look=kind<.5?vec4(leaf.xy,kind,leaf.z)
      :vec4(leaf.x,(leaf.y*65280.+leaf.w*255.)*(40./65535.)/2.6,kind,y);
    opacity=shape.w;
    #ifdef NEAR
      // Within reach a spray gives way to its own leaves. All its corners
      // ask about the same point.
      if(kind<.5){
        vec2 own=mat2(shape.x,shape.y,-shape.y,shape.x)*foot.xz*wide+trait.yz*foot.y;
        opacity*=shootOpacity(root.xyz+vec3(own.x,foot.y,own.y)*k-cameraPosition,.5*k);
      }
    #endif
    tone=vec3(shape.z,trait.w-2.*floor(.5+.5*trait.w),fract(rank*97.));
  }`.replace('POSITION_RANK','rank')
    .replace('attribute vec4 local','attribute float rank;\n  attribute vec4 local');

const fragmentShader='#ifndef CAST\n'+daylightGLSL+'\n#endif\n'+/* glsl */`
  uniform highp sampler2DArray foliar;
  uniform sampler2D bark;
  uniform vec3 light;
  uniform vec4 plantDay;
  uniform float family;
  varying vec4 look;
  varying vec3 ray,skin;
  varying vec2 lit;
  varying vec3 tone,transmittance,scatter;
  varying float opacity;
  #ifndef CAST
    ${sunMapGLSL}
  #endif
  ${tonesGLSL}
  ${leafShadeGLSL}
  #ifdef CAST
  void main(){
    if(look.z<.5&&texture(foliar,vec3(look.xy,family)).a<.55)discard;
    gl_FragColor=vec4(1.);
  }
  #else
  void main(){
    vec3 eye=-normalize(ray);
    vec3 dp=dFdx(ray),dq=dFdy(ray);
    vec3 c;
    float cover=1.;
    float day=plantDay.w;
    if(look.z>.5){
      // Wood.
      vec2 st=vec2(look.x*16.,look.y);
      vec3 n=normalize(skin);
      // A beech keeps the skin of its first year: smooth, with blotches,
      // and fine wrinkles across instead of furrows along.
      float smoothed=isBeech(family)?1.:0.;
      float blotch=smoothed>.5?texture(bark,vec2(st.x,st.y*.31)*.5).a-.5:0.;
      if(smoothed>.5)st=vec2(st.y*.37,st.x);
      float grain=texture(bark,st).a;
      float g=texture(bark,st+vec2(.004,0.)).a-texture(bark,st-vec2(.004,0.)).a;
      float e=texture(bark,st+vec2(0.,.004)).a-texture(bark,st-vec2(0.,.004)).a;
      grain=mix(grain,.47+.30*(grain-.5)+.95*blotch,smoothed);
      if(smoothed>.5){float along=g;g=.22*e;e=.22*along;}
      vec3 t=normalize(vec3(-n.z,.001,n.x));
      n=normalize(n-(t*g+vec3(0.,1.,0.)*e)*1.1);
      vec3 dark,pale;
      woodTones(family,look.w,dark,pale);
      vec3 skinTone=mix(dark,pale,smoothstep(.18,.72,grain))*(.86+.2*tone.x);
      float moss=look.z>1.5?smoothstep(.055,-.01,look.w+.05*(grain-.5)):0.;
      skinTone=mix(skinTone,vec3(.07,.095,.03),.7*moss);
      vec2 spots=throughTrees(ray+cameraPosition+n*.04,.14,.10);
      float direct=max(0.,dot(n,light))*mix(lit.x,spots.x,spots.y)*day;
      c=skinTone*(sunny*direct+(blue*lit.y*(.62+.38*n.y)+vec3(.62,.80,.40)*(.16*lit.x*day+.20*lit.y)*(1.-.5*n.y))*(.35+.9*grain));
    }else{
      vec2 st=look.xy;
      vec2 du=dFdx(st),dv=dFdy(st);
      // A leaf is hardly a pixel from thirty metres on. Read finer than
      // the footprint: the samples of the edge average what is left.
      vec4 leaf=textureGrad(foliar,vec3(st,family),du*.42,dv*.42);
      float pixels=max(dot(du,du),dot(dv,dv));
      float blur=smoothstep(.0002,.006,pixels);
      cover=smoothstep(mix(.25,.24,blur),mix(.75,.92,blur),leaf.a);
      if(cover*opacity<.06)discard;
      vec3 field=leaf.rgb/max(.004,leaf.a);
      vec3 tx=dp*dv.y-dq*du.y,ty=dq*du.x-dp*dv.x;
      vec3 tangent=tx*inversesqrt(max(dot(tx,tx),1e-20));
      vec3 axis=cross(tangent,ty);
      axis*=inversesqrt(max(dot(axis,axis),1e-20));
      vec2 tilt=(field.xy*2.-1.)*mix(1.,.5,blur);
      vec3 n=axis*sqrt(max(.03,1.-dot(tilt,tilt)))+tangent*tilt.x+cross(axis,tangent)*tilt.y;
      if(dot(n,eye)<0.)n=-n;
      float young=smoothstep(.40,.92,field.b),wood=1.-smoothstep(.10,.18,field.b);
      vec2 spots=throughTrees(ray+cameraPosition,.22,0.);
      float sunlit=mix(lit.x,.18*lit.x+.82*spots.x,spots.y);
      c=leafShade(family,young,wood,tone,n,eye,light,day,sunlit,lit,1.-blur);
    }
    float alpha=opacity*cover;
    if(alpha<.06)discard;
    vec3 hash=fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    hash+=dot(hash,hash.yzx+33.33);
    alpha+=(fract((hash.x+hash.y)*hash.z)-.5)*2.*min(.29,min(alpha,1.-alpha))*(look.z>.5&&opacity>.99?0.:1.);
    // Decode the surface only: the light of the air between is
    // independent of what covers it.
    vec3 surface=sRGBTransferEOTF(vec4(plantDay.rgb*shown(c),1.)).rgb;
    gl_FragColor=vec4(dayDisplay(surface*transmittance+scatter),alpha);
  }
  #endif`;

const levels=[
  {until:24,share:1,fold:true,least:0,round:1,smooth:true},
  {until:42,share:1,fold:true,least:.011,round:.62},
  {until:62,share:.58,fold:false,least:.016,round:.5},
  {until:1e9,share:.39,fold:false,least:.034,round:.42},
];
export const buildTree=(tree,level)=>build(tree,levels[level]);
const stride=16;

// What `add` gets is one record of the forest: the same that its other
// batches read.
export function createTimber(trees,{sun,air,foliar,bark,shadows,near}){
  const group=new THREE.Group(),day=plantLight(sun),batches=[];
  const shared={...treeAirUniforms(sun,air),light:{value:sun},plantDay:day,foliar:{value:foliar},bark:{value:bark},...shadows,...near};
  const shapes=[],casters=[],shades=new THREE.Group();
  const shape=(form,level)=>shapes[form*levels.length+level]??=build(trees[form],levels[level]);
  const capacity=[128,256,384,768];
  function batch(form,level,cast=false){
    const tree=trees[form],most=cast?512:capacity[level];
    // The two uses of a tree share its vertices, never its instances.
    const geometry=new THREE.InstancedBufferGeometry(),from=shape(form,level);
    geometry.setIndex(from.index);
    for(const [name,attribute] of Object.entries(from.attributes))geometry.setAttribute(name,attribute);
    const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*most),stride,1);
    buffer.setUsage(THREE.DynamicDrawUsage);
    ['root','shape','trait','crown'].forEach((name,i)=>geometry.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,4*i)));
    const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,defines:cast?{CAST:1}:level?{}:{NEAR:1},side:THREE.DoubleSide,alphaToCoverage:!cast,
      uniforms:{...shared,box:{value:new THREE.Vector2(tree.size,tree.height)},family:{value:tree.family}}});
    if(cast)for(const name of Object.keys(shadows??{}))delete material.uniforms[name];
    const mesh=new THREE.Mesh(geometry,material);
    mesh.frustumCulled=mesh.visible=false;
    (cast?shades:group).add(mesh);
    return {mesh,buffer,geometry,material,count:0,capacity:most};
  }
  const close=new Map(),pool=[];
  let used=0;
  // The same place for each spray as the vertex shader gives it, in the
  // format of shoots.js.
  function stand(tree,data,i){
    const v=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength),out=new Float32Array(16*tree.sprays);
    const k=data[i+3]/tree.height,c=data[i+4],s=data[i+5],wide=Math.sqrt(data[i+8]),family=Math.round(.5*data[i+11]);
    for(let n=0;n<tree.sprays;n++){
      const o=n*sprayBytes,t=16*n;
      const x=(v.getUint16(o,true)/65535-.5)*tree.size*wide,y=(v.getUint16(o+2,true)/65535-under)*tree.size,z=(v.getUint16(o+4,true)/65535-.5)*tree.size*wide;
      out[t]=data[i]+k*(c*x-s*z+data[i+9]*y);
      out[t+1]=data[i+1]+k*y;
      out[t+2]=data[i+2]+k*(s*x+c*z+data[i+10]*y);
      out[t+3]=.5*k;
      const real=v.getUint8(o+11)/255*long,from=top*Math.max(0,1-real/twig);
      for(const [at,to,size] of [[8,4,Math.max(real,twig)/top],[12,8,twig]]){
        const a=v.getInt8(o+at)*wide,b=v.getInt8(o+at+1),d=v.getInt8(o+at+2)*wide;
        const l=k*size/Math.max(1,Math.hypot(v.getInt8(o+at),b,v.getInt8(o+at+2)));
        out[t+to]=l*(c*a-s*d);out[t+to+1]=l*b;out[t+to+2]=l*(s*a+c*d);
      }
      out[t+7]=Math.hypot(out[t+8],out[t+9],out[t+10]);
      // With its family, how much of the shoot is not there.
      out[t+11]=family+.5*from;
      out[t+12]=data[i+6];
      out[t+13]=data[i+11]-2*family;
      const rank=n/tree.sprays*97;
      out[t+14]=rank-Math.floor(rank);
      out[t+15]=tree.spray[o+23]/255;
    }
    return out;
  }
  function formOf(data,i){
    const family=Math.round(.5*data[i+11]);
    return treeForm(family,data[i+3],data[i+11]-2*family);
  }
  function put(b,data,i,opacity){
    if(b.count>=b.capacity)return false;
    const o=stride*b.count++;
    for(let j=0;j<stride;j++)b.buffer.array[o+j]=data[i+j];
    b.buffer.array[o+7]=opacity;
    return true;
  }
  function publish(list){
    for(const b of list)if(b){
      b.mesh.visible=b.count>0;
      b.geometry.instanceCount=b.count;
      if(b.count){
        b.buffer.clearUpdateRanges();
        b.buffer.addUpdateRange(0,b.count*stride);
        b.buffer.needsUpdate=true;
      }
      b.count=0;
    }
  }
  // Compiled ahead of the first tree that is met.
  batches[0]=batch(0,0);batches[1]=batch(0,1);casters[0]=batch(0,3,true);
  const samples=[batches[0],batches[1],casters[0]].map(b=>b.mesh);
  return {group,shades,samples,
    add(data,i,distance,opacity){
      let level=0;
      while(distance>levels[level].until)level++;
      const form=formOf(data,i);
      return put(batches[form*levels.length+level]??=batch(form,level),data,i,opacity);
    },
    finish(){publish(batches);group.visible=true;},
    // The leaves of the sprays within reach of `eye`, one by one.
    reach(id,data,i,eye,batches){
      let near=close.get(id);
      if(!near){
        if(close.size>=24)close.delete(close.keys().next().value);
        close.set(id,near=stand(trees[formOf(data,i)],data,i));
      }
      const family=Math.round(.5*data[i+11]);
      for(let k=0;k<near.length;k+=16){
        const score=batches.score(eye,near[k],near[k+1],near[k+2],near[k+3]);
        if(score<9){
          const record=pool[used++]??=new Float32Array(16);
          record.set(near.subarray(k,k+16));
          record[3]=1;
          batches.collect(record,0,family,score);
        }
      }
    },
    reached(){used=0;},
    cast(data,i){const form=formOf(data,i);put(casters[form]??=batch(form,3,true),data,i,1);},
    castEnd(){publish(casters);},
    dispose(){for(const b of [...batches,...casters])if(b){b.geometry.dispose();b.material.dispose();}}};
}
