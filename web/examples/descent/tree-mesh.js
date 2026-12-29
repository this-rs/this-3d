import {scale,width,height,centre,beside,end,rise,hang,spread} from './twigs.js';
import {plans} from './ground-plan.js';
import {loadWood} from './wood.js';
import * as THREE from 'three';

// The trees that crates/flora has grown (its `pack` example writes
// materials/trees.bin): eighteen of them, six of each family, from a
// sapling to a tree of the open wood. What stands in the world are
// these, turned and scaled a little.
export const sprayBytes=26,pointBytes=16,under=1/32;
const thick=.8;
// In metres: the longest that a stretch of a twig can be, and the
// furthest that a vertex can be from its foot.
export const reach=.6,long=1.5;
// Half as high as the picture of a spruce's twig from its side.
const thickest=62/scale;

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
    // Which axis bears each, and how many of the points it has.
    tree.runs=new Uint16Array(buffer,at,2*axes);at+=4*axes;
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
  return grown=dress(readTrees(bytes),await loadWood());
}
// Each tree with its foot.
export function dress(trees,wood){
  const {feet}=wood;
  trees.forEach((tree,k)=>Object.assign(tree,{form:k,foot:feet[k]}));
  return Object.assign(trees,{wood});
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
  constructor(){
    this.axis=this.count=this.corners=this.room=0;
    this.index=new Uint32Array(1<<14);
    this.grow(1<<12);
  }
  grow(room){
    for(const [name,Type,size] of [['foot',Uint16Array,4],['part',Uint16Array,2],['local',Int16Array,4],
      ['leaf',Uint8Array,4],['beam',Uint8Array,4],['glow',Uint8Array,4]]){
      const more=new Type(room*size);
      if(this[name])more.set(this[name]);
      this[name]=more;
    }
    this.room=room;
  }
  vertex(foot,rank,x,y,z,kind,u,v,light,at){
    if(this.count===this.room)this.grow(2*this.room);
    const i=4*this.count,{local,leaf}=this;
    this.part[2*this.count++]=this.axis;
    // What hangs lower than the box ends at its bottom.
    this.foot[i]=foot[0];this.foot[i+1]=Math.max(0,foot[1]);this.foot[i+2]=foot[2];this.foot[i+3]=rank;
    local[i]=x/long*32767;local[i+1]=y/long*32767;local[i+2]=z/long*32767;local[i+3]=kind*8191;
    // Along the wood, metres from a metre under the ground on, in two bytes.
    // Along a twig, a share of its drawing.
    const run=Math.round(Math.min(1,Math.max(0,kind?(v+1)/40:v))*65535);
    // So is how far around it is.
    const wide=Math.round(Math.min(1,Math.max(0,u))*65535);
    leaf[i]=wide>>8;leaf[i+1]=run>>8;leaf[i+2]=wide&255;leaf[i+3]=run&255;
    for(let k=0;k<4;k++){this.beam[i+k]=light[at+k];this.glow[i+k]=light[at+4+k];}
  }
  faces(...corners){
    if(this.corners+corners.length>this.index.length){
      const more=new Uint32Array(2*this.index.length);
      more.set(this.index);
      this.index=more;
    }
    for(const c of corners)this.index[this.corners++]=c;
  }
  finish(){
    const slice=(name,size=4)=>this[name].slice(0,size*this.count);
    const index=this.index.subarray(0,this.corners);
    return restoreTree({foot:slice('foot'),part:slice('part',2),local:slice('local'),
      leaf:slice('leaf'),beam:slice('beam'),glow:slice('glow'),
      index:this.count<65536?Uint16Array.from(index):index.slice()});
  }
}

// Only typed arrays cross the worker boundary. Live Three objects and
// their GPU handles belong to the receiving renderer.
export function packedTree({attributes:a,index,userData}){
  return {foot:a.position.data.array,part:a.part.array,local:a.local.array,
    leaf:a.leaf.array,beam:a.beam.array,glow:a.glow.array,index:index.array,userData};
}

export function restoreTree(data){
  const g=new THREE.InstancedBufferGeometry();
  // Three.js reads three numbers of a position. The rank is the fourth.
  const foot=new THREE.InterleavedBuffer(data.foot,4);
  g.setAttribute('position',new THREE.InterleavedBufferAttribute(foot,3,0,true));
  g.setAttribute('rank',new THREE.InterleavedBufferAttribute(foot,1,3,true));
  g.setAttribute('part',new THREE.BufferAttribute(data.part,2));
  for(const name of ['local','leaf','beam','glow'])g.setAttribute(name,new THREE.BufferAttribute(data[name],4,true));
  g.setIndex(new THREE.BufferAttribute(data.index,1));
  if(data.userData)g.userData=data.userData;
  return g;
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

// Places in metres, x and z from the middle and y from the ground: of
// each point with its radius, and of each spray, with its way along the
// twig, how far from its end it is, and its axis.
export function places(tree){
  const point=new Float32Array(4*tree.points),spray=new Float32Array(8*tree.sprays);
  const v=new DataView(tree.point.buffer,tree.point.byteOffset,tree.point.byteLength);
  const s=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength);
  const place=(v,o,out,at)=>{
    for(let a=0;a<3;a++)out[at+a]=(v.getUint16(o+2*a,true)/65535-(a===1?under:.5))*tree.size;
  };
  for(let i=0;i<tree.points;i++){
    place(v,i*pointBytes,point,4*i);
    point[4*i+3]=v.getUint16(i*pointBytes+6,true)/65535*thick;
  }
  for(let i=0;i<tree.sprays;i++){
    const o=i*sprayBytes,x=s.getInt8(o+8),y=s.getInt8(o+9),z=s.getInt8(o+10);
    const l=s.getUint8(o+11)/255*reach/Math.max(1,Math.hypot(x,y,z));
    place(s,o,spray,8*i);
    spray.set([l*x,l*y,l*z,s.getUint8(o+6)/255*reach,s.getUint16(o+24,true)],8*i+3);
  }
  return {point,spray};
}

// How far a point is from a rod that gets thinner, and how thick that is.
function off(p,a,b){
  const x=b.p.x-a.p.x,y=b.p.y-a.p.y,z=b.p.z-a.p.z;
  const t=Math.min(1,Math.max(0,((p.x-a.p.x)*x+(p.y-a.p.y)*y+(p.z-a.p.z)*z)/Math.max(1e-9,x*x+y*y+z*z)));
  return Math.hypot(p.x-a.p.x-t*x,p.y-a.p.y-t*y,p.z-a.p.z-t*z)-a.r-t*(b.r-a.r);
}
const outside=(p,line)=>{
  let d=Infinity;
  for(let i=1;i<line.length;i++)d=Math.min(d,off(p,line[i-1],line[i]));
  return d;
};

// A twig starts in the middle of what bears it, and its leaves at the
// bark: for each stretch, how much of it is in the wood, in metres.
const buried=new WeakMap();
export function inWood(tree){
  let depth=buried.get(tree);
  if(depth)return depth;
  buried.set(tree,depth=new Float32Array(tree.sprays));
  const {point,spray}=places(tree),starts=new Uint32Array(tree.axes+1);
  for(let axis=0;axis<tree.axes;axis++)starts[axis+1]=starts[axis]+tree.runs[2*axis+1];
  const p=new THREE.Vector3(),a={p:new THREE.Vector3(),r:0},b={p:new THREE.Vector3(),r:0};
  const read=(o,i)=>{o.p.fromArray(point,4*i);o.r=point[4*i+3];};
  for(let i=0;i<tree.sprays;i++){
    const o=8*i,axis=spray[o+7],bearer=tree.runs[2*axis],first=starts[bearer],last=starts[bearer+1];
    if(!axis||last-first<2)continue;
    const l=Math.hypot(spray[o+3],spray[o+4],spray[o+5]);
    let t=0;
    // The way out is at least as long as the way to the nearest bark.
    for(let k=0;k<8&&t<.6*l;k++){
      p.set(spray[o]+spray[o+3]*t/l,spray[o+1]+spray[o+4]*t/l,spray[o+2]+spray[o+5]*t/l);
      let out=Infinity;
      for(let j=first+1;j<last;j++){
        read(a,j-1);read(b,j);
        out=Math.min(out,off(p,a,b));
      }
      if(out>-.001)break;
      t+=.002-out;
    }
    depth[i]=Math.min(t,.6*l);
  }
  return depth;
}

// Where a branch comes out of what bears it the bark is one skin. The
// first rings of a branch are not round: they lie on the surface that
// both make together, with a soft hollow between them (the smooth
// minimum of the two distances), and the outermost is under the bark of
// the bearer, all around. For each: how far along, how wide, how deep.
const steps=[[-1.3,3.3,1],[-.9,2.7,.3],[-.3,2.1,0],[.4,1.65,0],[1.3,1.3,0],[2.5,1.08,0],[4,1,0]];
function join(line,bearer){
  const foot=line[0].p;
  let near=1,best=Infinity;
  for(let i=1;i<bearer.length;i++){
    const d=off(foot,bearer[i-1],bearer[i]);
    if(d<best){best=d;near=i;}
  }
  const host=bearer.slice(Math.max(0,near-3),near+3),own=line.slice(0,6);
  const along=s=>{
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],l=a.p.distanceTo(b.p);
      if(s<=l||i===line.length-1){
        const t=Math.min(1,s/Math.max(l,1e-6));
        return {p:a.p.clone().lerp(b.p,t),r:a.r+(b.r-a.r)*t,o:t<.5?a.o:b.o,d:new THREE.Vector3().subVectors(b.p,a.p).normalize(),side:a.side,flare:0};
      }
      s-=l;
    }
  };
  let whole=0;
  for(let i=1;i<line.length;i++)whole+=line[i-1].p.distanceTo(line[i].p);
  const r=line[0].r;
  let out=0;
  while(out<.5*whole&&outside(along(out).p,host)<0)out+=.2*r;
  if(out>=.5*whole||out+steps.at(-1)[0]*r>.8*whole)return null;
  const soft=2.8*r;
  const skin=p=>{
    const a=outside(p,host),b=outside(p,own),h=Math.min(1,Math.max(0,.5+.5*(b-a)/soft));
    return b+(a-b)*h-soft*h*(1-h);
  };
  const e=.02*r+.001,q=new THREE.Vector3();
  const slope=(p,n,here)=>n.set(
    skin(q.copy(p).setX(p.x+e))-here,
    skin(q.copy(p).setY(p.y+e))-here,
    skin(q.copy(p).setZ(p.z+e))-here).multiplyScalar(1/e);
  const deep=.25*r+.09*bearer[near].r;
  const turn=(v,ring)=>Math.atan2(v.dot(new THREE.Vector3().crossVectors(ring.d,ring.side)),v.dot(ring.side));
  const middle=turn(along(out).p.sub(host[0].p),host[0]);
  const rings=steps.map(([s,wide,sunk])=>{
    const run=Math.max(0,out+s*r),ring=along(run);
    ring.wide=wide;
    // Puts a point on the skin, and gives which way it looks there.
    ring.on=(p,n)=>{
      for(let k=0;k<4;k++){
        const here=skin(p);
        slope(p,n,here);
        p.addScaledVector(n,-(here+sunk*deep)/Math.max(.2,n.lengthSq()));
      }
      slope(p,n,skin(p)).normalize();
    };
    ring.run=run;
    // There the bark is still that of the bearer, and goes with it.
    if(wide>1.5)ring.bark=(p,from)=>{
      let a=host[0],b=host[1],best=Infinity;
      for(let i=1;i<host.length;i++){
        const d=off(p,host[i-1],host[i]);
        if(d<best){best=d;a=host[i-1];b=host[i];}
      }
      const x=q.subVectors(b.p,a.p),t=Math.min(1,Math.max(0,from.subVectors(p,a.p).dot(x)/Math.max(1e-9,x.lengthSq())));
      from.addScaledVector(x,-t);
      const round=2*Math.PI,more=(turn(from,a)-middle)/round;
      return [(1+middle/round+more-Math.round(more))*bearer.girth/16,(a.run+t*(b.run-a.run))*bearer.scale];
    };
    return ring;
  });
  return {rings,run:rings.at(-1).run};
}

// The foot of a trunk as crates/flora has made it, in one skin with its
// roots. Its bark is that of the trunk over it, `around` pictures wide:
// three of them higher, for what is far down a root.
function skin(b,tree,{size,points,place,bark,normal,open,index},around){
  const first=b.count,light=new Uint8Array(8),at=[0,0,0],n=[0,0,0],r=.05;
  for(let k=0;k<points;k++){
    for(let a=0;a<3;a++){
      n[a]=normal[a][k]/127*r;
      at[a]=(place[a][k]/32767*size-n[a])/tree.size+(a===1?under:.5);
      at[a]*=65535;
    }
    // What is beside it hides more of the sky than of what gets through
    // the crown from one side.
    const sky=open[k]/255;
    for(let c=0;c<8;c++)light[c]=tree.point[8+c]*(c===7?sky:.35+.65*sky);
    b.vertex(at,0,n[0],n[1],n[2],2,(bark[0][k]/8192+1)*around/16,bark[1][k]/6000+3.3,light,0);
  }
  for(const i of index)b.faces(first+i);
}

// `side` turned as little as it takes to be square to `d`.
function square(d,side){
  side.addScaledVector(d,-side.dot(d));
  if(side.lengthSq()<1e-6)side.set(d.y,-d.x,0);
  if(side.lengthSq()<1e-6)side.set(1,0,0);
  return side.normalize();
}

// The rings of a trunk from its foot on. The wind asks for more wood
// there, all around: crates/flora says the same of the stem in its skin.
// Where that is drawn the rings start inside its upper edge. Further
// away they go into the ground, and open as far as the roots do.
function footing(rings,tree,near){
  const {thick,top}=tree.foot,wide=y=>1+.22*Math.exp(-Math.max(0,y)/(1.2*thick));
  const at=(y,more={})=>{
    let i=1;
    while(i<rings.length-1&&rings[i].p.y<y)i++;
    const a=rings[i-1],b=rings[i],t=(y-a.p.y)/Math.max(1e-3,b.p.y-a.p.y);
    return {p:a.p.clone().lerp(b.p,t),r:(a.r+(b.r-a.r)*Math.max(0,t))*wide(y),o:rings[0].o,d:a.d.clone(),run:y,flare:0,...more};
  };
  const first=near===undefined
    ? [-.95*under*tree.size,-.12,.02,.5*thick,1.2*thick,2.4*thick].map(y=>at(y,{flare:Math.exp(-Math.max(0,y)/(.55*thick))}))
    : [at(top-.9*thick*.36),at(top)];
  if(near!==undefined)first[0].r*=.96;
  const from=first.at(-1).p.y+.3*thick;
  return [...first,...rings.filter(ring=>ring.p.y>from).map(ring=>({...ring,r:ring.r*wide(ring.p.y),run:ring.p.y}))];
}
const rim=(tree,a)=>{
  const {rim,thick}=plans[tree.form],k=(1-a/(2*Math.PI))*rim.length,i=Math.floor(k),t=k-i;
  return (rim[i%rim.length]*(1-t)+rim[(i+1)%rim.length]*t)/thick;
};

// The wood and the leaves of a tree, as they are drawn at one of the
// `levels`. It can be made a little at a time.
function* build(tree,{share,fold,least,round,smooth,foot:near}){
  const b=new Builder(),{point}=places(tree);
  const dir=new THREE.Vector3(),side=new THREE.Vector3(),up=new THREE.Vector3(),p=new THREE.Vector3(),n=new THREE.Vector3(),from=new THREE.Vector3();
  const lines=[],drawn=[],axes=tree.runs.length/2;
  let trunkEnd=0;
  for(let axis=0,at=0;axis<axes;axis++){
    const line=[];
    for(let i=0;i<tree.runs[2*axis+1];i++,at++)
      line.push({p:new THREE.Vector3(point[4*at],point[4*at+1],point[4*at+2]),r:point[4*at+3],o:at*pointBytes});
    lines.push(line);
  }
  for(let axis=0;axis<axes;axis++){
    const line=lines[axis];
    if(axis%24===23)yield;
    if(!line.length||line[0].r<least)continue;
    b.axis=axis;
    const trunk=axis===0,base=line[0].r,many=line.length;
    const sides=Math.max(3,Math.min(trunk?smooth?26:14:9,Math.round(round*(trunk&&smooth?1.9:1)*(2.4+Math.sqrt(base*900)))));
    const bearer=drawn[tree.runs[2*axis]];
    let run=0,previous=-1;
    side.set(1,0,0);
    let rings=[];
    for(let i=0;i<many;i++){
      const {p,r,o}=line[i];
      if(i<many-1)dir.subVectors(line[i+1].p,p).normalize();
      if(i)run+=p.distanceTo(line[i-1].p);
      rings.push({p:p.clone(),r,o,d:dir.clone(),run,flare:0});
    }
    if(smooth&&many>2)curve(rings,0);
    if(trunk)rings=footing(rings,tree,near);
    drawn[axis]=rings;
    for(const ring of rings)ring.side=square(ring.d,side).clone();
    const joint=!trunk&&fold&&base>(smooth?.009:.03)&&bearer?.length>1?join(rings,bearer):null;
    if(joint)rings=[...joint.rings,...rings.filter(ring=>ring.run>joint.run+.6*base)];
    // What ends where others go on is round at its end.
    const last=rings.at(-1);
    if(last.r>.01&&many>1)for(const t of [.55,.9,1])
      rings.push({...last,p:last.p.clone().addScaledVector(dir,t*last.r),r:last.r*Math.sqrt(Math.max(.0025,1-t*t)),run:last.run+t*last.r});
    const around=Math.max(1,Math.round(base*2*Math.PI/.55));
    // The bark of a thin branch is as much finer. That of a trunk is as
    // it was solved.
    const scale=trunk?1:Math.min(4,around*.55/(base*2*Math.PI));
    Object.assign(drawn[axis],{girth:around,scale});
    // Where the bark of the bearer ends and its own begins there are two
    // rings in one place, one of each.
    const twice=rings.flatMap((ring,k)=>ring.bark&&!rings[k+1]?.bark?[[ring,ring.bark],[ring,null,true]]:[[ring,ring.bark]]);
    for(const [ring,bark,apart] of twice){
      if(apart)previous=-1;
      up.crossVectors(ring.d,square(ring.d,side.copy(ring.side)));
      const k=b.count,share=v=>[(v.x/tree.size+.5)*65535,(v.y/tree.size+under)*65535,(v.z/tree.size+.5)*65535];
      const foot=share(ring.p);
      for(let i=0;i<=sides;i++){
        const a=2*Math.PI*i/sides,c=Math.cos(a),s=Math.sin(a);
        const r=ring.r*(ring.flare?1+ring.flare*(rim(tree,a)-1):1),kind=trunk?2:1,u=i/sides*around/16;
        n.copy(side).multiplyScalar(c).addScaledVector(up,s);
        if(ring.on){
          p.copy(ring.p).addScaledVector(n,r*ring.wide);
          ring.on(p,n);
          const [x,y]=bark?bark(p,from):[u,ring.run*scale];
          b.vertex(share(p.addScaledVector(n,-r)),0,n.x*r,n.y*r,n.z*r,kind,x,y,tree.point,ring.o+8);
        }else b.vertex(foot,0,n.x*r,n.y*r,n.z*r,kind,u,ring.run*scale,tree.point,ring.o+8);
        if(previous>=0&&i<sides)b.faces(previous+i,previous+i+1,k+i,previous+i+1,k+i+1,k+i);
      }
      previous=k;
    }
    if(trunk){
      if(near!==undefined)skin(b,tree,tree.foot.skins[near],around);
      trunkEnd=b.corners;
    }
  }
  const branchEnd=b.corners;
  // The leaves come out of the wood that goes on as a twig, and a
  // stretch of it takes its part of the drawing: see twigs.js.
  const s=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength);
  const count=Math.ceil(share*tree.sprays),family=tree.family,bark=inWood(tree),ahead=(height-2-end)/scale;
  const each=function*(visit){
    for(let i=0;i<count;i++){
      if(i%600===599)yield;
      const o=i*sprayBytes;
      dir.set(s.getInt8(o+8),s.getInt8(o+9),s.getInt8(o+10)).normalize();
      side.set(s.getInt8(o+12),s.getInt8(o+13),s.getInt8(o+14)).normalize();
      up.crossVectors(side,dir);
      b.axis=s.getUint16(o+24,true);
      visit(o,i/tree.sprays*65535,[s.getUint16(o,true),s.getUint16(o+2,true),s.getUint16(o+4,true)],
        s.getUint8(o+11)/255*reach,s.getUint8(o+15)/255*reach,s.getUint8(o+6)/255*reach,bark[i]);
    }
  };
  // Round when it is near, and then a ribbon as wide. The picture of a
  // spruce has its wood, behind needles that all but hide it.
  const around=family?smooth?3:fold?1:0:smooth?1:0;
  if(around)yield* each((o,rank,foot,l,w,beyond)=>{
    const k=b.count;
    for(const [t,r] of [[0,.0017],[1,beyond?.0015:.0007]])for(let i=0;i<=around;i++){
      const a=2*Math.PI*i/(around>1?3:2),c=Math.cos(a)*r,n=Math.sin(a)*r;
      b.vertex(foot,0,dir.x*l*t+side.x*c+up.x*n,dir.y*l*t+side.y*c+up.y*n,dir.z*l*t+side.z*c+up.z*n,
        1,i/48,l*t,tree.spray,o+16);
    }
    for(let i=0,m=around+1;i<around;i++)b.faces(k+i,k+i+1,k+i+m,k+i+1,k+i+m+1,k+i+m);
  });
  const wood=b.corners;
  yield* each((o,rank,foot,l,w,beyond,from)=>{
    // Needles stand all around: two cuts through them. A twig of a
    // spruce is another thing from its side.
    for(const cut of family===1?[0]:[0,1]){
      const across=cut?up:side,off=cut?side:up,flank=cut&&!family;
      const bent=fold&&!flank,wide=flank?Math.min(thickest,w):spread[family]*w;
      const k=b.count;
      for(const far of [0,1])for(const u of bent?[-1,0,1]:[-1,1]){
        const step=flank?0:rise[family]*w*Math.abs(u)*(fold?1:.6);
        const t=far?beyond?l+step:l+ahead:from+step,radial=wide*u,drop=flank?0:-hang[family]*Math.abs(radial);
        b.vertex(foot,rank,dir.x*t+across.x*radial+off.x*drop,dir.y*t+across.y*radial+off.y*drop,dir.z*t+across.z*radial+off.z*drop,
          0,((flank?beside:centre)+radial*scale)/width,(end-(beyond+l-t)*scale)/height,tree.spray,o+16);
      }
      if(bent)b.faces(k,k+1,k+3,k+1,k+4,k+3,k+1,k+2,k+4,k+2,k+5,k+4);
      else b.faces(k,k+1,k+2,k+1,k+3,k+2);
    }
  });
  const geometry=b.finish();
  geometry.userData={trunkEnd,branchEnd,wood,triangles:b.corners/3};
  return geometry;
}

const levels=[
  {until:14,share:1,fold:true,least:0,round:1,smooth:true,foot:0},
  {until:30,share:1,fold:true,least:0,round:.62,foot:1},
  {until:56,share:.88,fold:false,least:.0055,round:.5,foot:1},
  {until:1e9,share:.48,fold:false,least:.034,round:.42},
];
export const ranges=levels.map(l=>l.until);
export const buildTree=(tree,level)=>{
  const work=build(tree,levels[level]);
  let step;
  do step=work.next();while(!step.done);
  return step.value;
};
export const startTree=(tree,level)=>build(tree,levels[level]);
