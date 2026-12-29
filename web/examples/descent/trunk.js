import {girth,tile} from './wood.js';
import {places,pointBytes,curve,under,flares,long} from './tree-mesh.js';
import * as THREE from 'three';

// The stem of a tree with its foot and its roots, as one surface. What
// crates/flora has solved says three things about it, and all of them of
// the same places: where the wood is (its flutes, its swellings, its
// roots), how high the bark is there, and which piece of the picture lies
// there. The shader moves the surface out by that height, and light, tone
// and cracks come from the same texel. No piece of the picture is drawn
// out: where two parts of the wood meet it goes over from the one to the
// other.
//
// Each point has its place on two pictures, and how much there is of the
// second. A stem that gets thinner goes over to fewer pictures around it.
const step=1.6;

// Where on the pictures of the bark each height of a stem is. A stem that
// gets thinner goes over to fewer of them around it.
const known=new WeakMap();
export function stem(tree){
  if(known.has(tree))return known.get(tree);
  const {thick,top}=tree.foot,{point:line}=places(tree),rings=[];
  for(let i=0;i<tree.runs[1];i++)rings.push({p:new THREE.Vector3(line[4*i],line[4*i+1],line[4*i+2]),r:line[4*i+3],o:i*pointBytes,run:0,flare:0});
  curve(rings,0);
  let whole=0;
  rings.forEach((ring,i)=>ring.run=whole+=i?ring.p.distanceTo(rings[i-1].p):0);
  const along=s=>{
    let i=1;
    while(i<rings.length-1&&rings[i].run<s)i++;
    const a=rings[i-1],b=rings[i],t=Math.min(1,(s-a.run)/Math.max(1e-6,b.run-a.run));
    const p=a.p.clone().lerp(b.p,t);
    return {p,r:(a.r+(b.r-a.r)*t)*flares(p.y,thick),o:t<.5?a.o:b.o,d:b.p.clone().sub(a.p).normalize()};
  };
  const pieces=[Math.max(1,Math.round(2*Math.PI*thick/tile[0]))];
  while(pieces.at(-1)>1)pieces.push(Math.max(1,Math.min(pieces.at(-1)-1,Math.round(pieces.at(-1)/step))));
  const fine=pieces[0]*tile[0]/(2*Math.PI*thick);
  let start=0;
  while(start<whole&&along(start).p.y<top-.24*thick)start+=.02;
  // Every five centimetres, how far along each of them one is: along as
  // it is around, so that nothing is drawn out.
  const every=.05,rows=[pieces.map(()=>along(0).p.y*fine/tile[1])];
  let r=along(0).r;
  for(let s=every;s<whole+every;s+=every){
    const next=along(Math.min(s,whole)).r;
    rows.push(rows.at(-1).map((v,j)=>v+every*pieces[j]*tile[0]/(Math.PI*(r+next)*tile[1])));
    r=next;
  }
  // `first` and `second`: the two whose pictures are nearest there to the
  // size that they were solved in, and how much there is of the second.
  function sheets(s){
    const right=2*Math.PI*along(s).r*fine/tile[0];
    let j=0;
    while(j<pieces.length-2&&right<pieces[j+1])j++;
    const next=Math.min(j+1,pieces.length-1);
    const between=next===j?0:Math.log(pieces[j]/Math.max(right,1e-3))/Math.log(pieces[j]/pieces[next]);
    const i=Math.min(rows.length-2,Math.floor(s/every)),t=s/every-i;
    return {first:j,second:next,w:Math.min(1,Math.max(0,3*(between-.5)+.5)),runs:pieces.map((_,k)=>rows[i][k]*(1-t)+rows[i+1][k]*t)};
  }
  // What comes out of the stem has the bark of the place: `share` of the
  // way around, `y` over the ground.
  function at(share,y){
    let s=y;
    for(let k=0;k<4;k++)s=Math.min(whole,Math.max(0,s+y-along(s).p.y));
    const {first,second,w,runs}=sheets(s),j=w<.5?first:second;
    return [share*pieces[j],runs[j]*tile[1]];
  }
  const all={rings,whole,along,pieces,fine,start,sheets,at};
  known.set(tree,all);
  return all;
}

export function* startTrunk(tree,dense){
  const {skins}=tree.foot,at=[],normal=[],sheet=[],blend=[],light=[],index=[];
  let count=0;
  const vertex=(p,n,a,b,w,l,sky)=>{
    at.push(p.x,p.y,p.z);normal.push(n.x,n.y,n.z);sheet.push(a[0],a[1],b[0],b[1]);blend.push(w);
    for(let c=0;c<8;c++)light.push(tree.point[l+c]*(c===7?sky:.35+.65*sky));
    return count++;
  };
  yield;
  // The foot. Near the eye each of its triangles is nine, on the curve
  // that the corners make together.
  const skin=skins[dense?0:1],{size,place,bark,blend:second,open}=skin,share=dense?3:1;
  const point=i=>({p:new THREE.Vector3(place[0][i],place[1][i],place[2][i]).multiplyScalar(size/32767),
    n:new THREE.Vector3(skin.normal[0][i],skin.normal[1][i],skin.normal[2][i]).normalize()});
  const twin=new Map(),p=new THREE.Vector3(),n=new THREE.Vector3(),q=new THREE.Vector3();
  for(let t=0;t<skin.index.length;t+=3){
    if(t%3000===2997)yield;
    const c=[0,1,2].map(k=>skin.index[t+k]),corner=c.map(point),rows=[];
    // Under the ground there is nothing to be seen closer.
    const cut=share>1&&corner.some(({p})=>p.y>-.06)?share:1;
    for(let i=0;i<=cut;i++){
      const row=[];
      for(let j=0;j<=cut-i;j++){
        const w=[(cut-i-j)/cut,j/cut,i/cut],on=w.map((v,k)=>v?c[k]+':'+Math.round(v*cut):'').filter(Boolean).sort().join();
        let id=twin.get(on);
        if(id===undefined){
          p.set(0,0,0);n.set(0,0,0);
          for(let k=0;k<3;k++){p.addScaledVector(corner[k].p,w[k]);n.addScaledVector(corner[k].n,w[k]);}
          n.normalize();
          // Three quarters of the way to where each corner's own plane is.
          if(cut>1){
            const flat=p.clone();
            for(let k=0;k<3;k++)p.addScaledVector(corner[k].n,.75*w[k]*q.subVectors(corner[k].p,flat).dot(corner[k].n));
          }
          const mix=of=>of[c[0]]*w[0]+of[c[1]]*w[1]+of[c[2]]*w[2];
          id=vertex(p,n,[mix(bark[0])/4096,mix(bark[1])/4096],[mix(bark[2])/4096,mix(bark[3])/4096],mix(second)/255,8,mix(open)/255);
          twin.set(on,id);
        }
        row.push(id);
      }
      rows.push(row);
    }
    for(let i=0;i<cut;i++)for(let j=0;j<cut-i;j++){
      index.push(rows[i][j],rows[i][j+1],rows[i+1][j]);
      if(j<cut-i-1)index.push(rows[i][j+1],rows[i+1][j+1],rows[i+1][j]);
    }
  }
  // The stem over it: a line, and how thick it is on each side.
  const {whole,along,pieces,start,sheets}=stem(tree);
  const side=new THREE.Vector3(1,0,0),up=new THREE.Vector3(),out=new THREE.Vector3(),turn=new THREE.Vector3();
  let s=start,last=null,previous=-1,piece=-1,sides=0;
  function ring(at,first,second,w,runs){
    up.crossVectors(at.d,side);
    const k=count,e=.03;
    for(let i=0;i<=sides;i++){
      const a=2*Math.PI*i/sides,c=Math.cos(a),z=Math.sin(a),g=girth(tree,a,at.p.y);
      out.copy(side).multiplyScalar(c).addScaledVector(up,z);
      turn.copy(up).multiplyScalar(c).addScaledVector(side,-z);
      const ga=(girth(tree,a+e,at.p.y)-girth(tree,a-e,at.p.y))/(2*e),gy=(girth(tree,a,at.p.y+e)-girth(tree,a,at.p.y-e))/(2*e);
      n.copy(out).multiplyScalar(g).addScaledVector(turn,-ga).addScaledVector(at.d,-gy*at.r-g*at.taper).normalize();
      const on=j=>[i/sides*pieces[j],runs[j]];
      vertex(p.copy(at.p).addScaledVector(out,at.r*g),n,on(first),on(second),w,at.o+8,1);
    }
    return k;
  }
  while(true){
    const now=along(Math.min(s,whole)),wide=2*Math.PI*now.r;
    side.addScaledVector(now.d,-side.dot(now.d)).normalize();
    now.taper=last?(now.r-last.r)/Math.max(1e-4,s-last.s):0;
    const {first:j,second:next,w,runs}=sheets(Math.min(s,whole));
    const near=now.p.y<2.9;
    const many=dense?Math.max(12,Math.min(176,Math.round(wide/(near?.0165:.05)))):Math.max(6,Math.min(36,Math.round(8+wide*13)));
    if(piece<0){piece=j;sides=many;}
    if(j!==piece){
      // The same ring again, for the next two.
      const k=ring(now,piece,Math.min(piece+1,pieces.length-1),1,runs);
      join(previous,k);
      previous=-1;
      piece=j;
    }
    const k=count;
    ring(now,j,next,w,runs);
    if(previous>=0)join(previous,k);
    previous=k;
    // Fewer sides are enough further up: from there on another ring.
    if(many<.7*sides){sides=many;previous=count;ring(now,j,next,w,runs);}
    if(s>=whole)break;
    last={...now,s};
    const on=dense?near?.0165:Math.min(.3,.03+.05*(now.p.y-2.9)):Math.min(.4,.09+.02*now.p.y);
    s=Math.min(whole,s+Math.max(on,.0165));
    if(count%4000<many)yield;
  }
  function join(a,b){
    if(a<0)return;
    for(let i=0;i<sides;i++)index.push(a+i,a+i+1,b+i,a+i+1,b+i+1,b+i);
  }
  const g=new THREE.InstancedBufferGeometry(),r=.05;
  const foot=new Uint16Array(4*count),local=new Int16Array(4*count);
  for(let i=0;i<count;i++){
    for(let a=0;a<3;a++){
      const v=(at[3*i+a]-normal[3*i+a]*r)/tree.size+(a===1?under:.5);
      foot[4*i+a]=65535*Math.min(1,Math.max(0,v));
      local[4*i+a]=normal[3*i+a]*r/long*32767;
    }
    local[4*i+3]=2*8191;
  }
  g.setAttribute('position',new THREE.BufferAttribute(foot,4,true));
  g.setAttribute('local',new THREE.BufferAttribute(local,4,true));
  g.setAttribute('sheet',new THREE.BufferAttribute(Float32Array.from(sheet),4));
  g.setAttribute('second',new THREE.BufferAttribute(Uint8Array.from(blend,w=>255*w),1,true));
  const rays=Uint8Array.from(light),part=o=>{
    const some=new Uint8Array(4*count);
    for(let i=0;i<count;i++)for(let c=0;c<4;c++)some[4*i+c]=rays[8*i+o+c];
    return new THREE.BufferAttribute(some,4,true);
  };
  g.setAttribute('beam',part(0));
  g.setAttribute('glow',part(4));
  g.setIndex(new THREE.BufferAttribute(count<65536?Uint16Array.from(index):Uint32Array.from(index),1));
  let reach=0,low=0,high=0;
  for(let i=0;i<count;i++){
    reach=Math.max(reach,Math.hypot(at[3*i],at[3*i+2]));low=Math.min(low,at[3*i+1]);high=Math.max(high,at[3*i+1]);
  }
  g.userData={fine:stem(tree).fine,reach,low,high,triangles:index.length/3};
  return g;
}
export function buildTrunk(tree,dense){
  const work=startTrunk(tree,dense);
  let state;
  do state=work.next();while(!state.done);
  return state.value;
}
