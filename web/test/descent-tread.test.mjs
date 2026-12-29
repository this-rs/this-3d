import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Box3,Frustum,Matrix4,PerspectiveCamera,Vector3} from 'three';
import {createTread,treadSurface} from '../examples/descent/tread.js';

function setup(t,base,seed){
  const tread=createTread(base,seed);
  t.after(()=>tread.geometry.dispose());
  return tread;
}

test('crossing waist depth keeps the dry edge and deep water skips the receiver',t=>{
  ok(setup(t,()=>-1.2).nearShore(0,0,-1.2));
  let probes=0;
  const {nearShore}=setup(t,x=>{probes++;return .6*x;});
  for(const x of [-1,-1.25,-2,-4,-6])ok(nearShore(x,0,x*.6));
  equal(nearShore(-7,0,-4.2),false);
  const previous=probes;
  equal(nearShore(-7.02,.1,-4.2),false);
  equal(probes,previous);
  ok(nearShore(-3,0,-1.8));
});

test('the moving patch inherits interpolated normals over a crease and at its outer seam',t=>{
  const base=(x,z,n)=>{
    n?.set([.0625*x,1,-.125]);
    return 1+Math.abs(x);
  };
  const {geometry,move}=createTread(base,17,{terrainNormals:true});
  t.after(()=>geometry.dispose());
  const {position:p,slopeLevel:n}=geometry.attributes;
  for(const cx of [0,.25,-.25]){
    move(cx,0);
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i);
      if(Math.hypot(x,z)>1&&Math.max(Math.abs(x-cx),Math.abs(z))!==6)continue;
      equal(n.getX(i),.0625*x);
      equal(n.getY(i),1);
      equal(n.getZ(i),-.125);
    }
  }
});

test('world relief respects the landing and bed and stays independent of the moving chart',t=>{
  const plane=()=>1;
  const p=setup(t,plane,93),repeat=setup(t,plane,93),other=setup(t,plane,27);
  const planting=treadSurface(plane,93);
  const lake=setup(t,()=>-.22,93),shallows=setup(t,()=>-.145,93);
  equal(p.height(0,0),1);
  equal(p.height(-1.5,0),1);
  equal(p.height(.9,1.2),1);
  let min=0,max=0,different=0;
  for(let i=0;i<256;i++){
    const x=i*.076-9.2,z=-8.417;
    const h=p.height(x,z);
    min=Math.min(min,h-1);
    max=Math.max(max,h-1);
    equal(h,repeat.height(x,z));
    equal(h,planting.height(x,z));
    equal(h,1+p.relief(x,z,1));
    if(Math.abs(h-other.height(x,z))>.001)different++;
    equal(lake.height(x,z),-.22);
    ok(Math.abs(shallows.height(x,z)+.145-.5*(h-1))<1e-12);
    ok(Math.abs(p.height(x+1e-5,z)-h)<1e-5);
  }
  ok(min>=-.025&&min<-.006&&max<=.025&&max>.006);
  ok(different>128);
  const before=p.height(2,-7);
  p.move(2,-7);
  p.move(24,-53);
  equal(p.height(2,-7),before);
});

test('three resolutions share watertight seams, upright normals and one short outer skirt',t=>{
  const base=(x,z)=>2+x/32-z/16;
  const {geometry,move,height}=setup(t,base);
  const {x,z,half}=move(3.75,-1.25);
  const {position,elevation,slopeLevel,parent,parentSlope}=geometry.attributes;
  const vertices=new Set(),skirt=new Set();
  for(let i=0;i<position.count;i++){
    const px=position.getX(i),y=position.getY(i),pz=position.getZ(i);
    const r=Math.max(Math.abs(px-x),Math.abs(pz-z));
    ok(r<=half);
    equal(elevation.getX(i),y);
    equal(parent.getX(i),px);
    equal(parent.getY(i),y);
    equal(parent.getZ(i),pz);
    equal(parent.getW(i),y);
    equal(slopeLevel.getW(i),99);
    equal(parentSlope.getX(i),slopeLevel.getX(i));
    const ny=slopeLevel.getY(i);
    ok(ny>0&&Math.abs(Math.hypot(slopeLevel.getX(i),ny,slopeLevel.getZ(i))-1)<1e-6);
    if(r<=4)equal(y,Math.fround(height(px,pz)));
    if(r===half&&y<base(px,pz)-.01){
      ok(Math.abs(base(px,pz)-y-.12)<1e-6);
      skirt.add(i);
    }else{
      if(r===half)equal(y,base(px,pz));
      if(pz===z)vertices.add(px-x);
    }
  }
  ok(vertices.has(1/32)&&vertices.has(2+1/16)&&vertices.has(4+1/8));
  ok(!vertices.has(2+1/32)&&!vertices.has(4+1/16));
  const indices=geometry.index.array,edges=new Map();
  function edge(i,j){
    const id=Math.min(i,j)*65536+Math.max(i,j);
    edges.set(id,(edges.get(id)??0)+1);
  }
  let area=0;
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k],b=indices[k+1],c=indices[k+2];
    const ax=position.getX(a),az=position.getZ(a);
    const twice=(position.getZ(b)-az)*(position.getX(c)-ax)-(position.getX(b)-ax)*(position.getZ(c)-az);
    if(skirt.has(a)||skirt.has(b)||skirt.has(c))ok(twice===0);
    else ok(twice>0);
    area+=twice*.5;
    edge(a,b);edge(b,c);edge(c,a);
  }
  equal(area,144);
  let open=0;
  for(const [id,n] of edges){
    if(n===2)continue;
    equal(n,1);
    ok(skirt.has(Math.floor(id/65536))&&skirt.has(id%65536));
    open++;
  }
  equal(open,skirt.size);
  equal(open,384);
});

test('a quarter-metre shift reuses overlapping samples without modifying contact heights',t=>{
  ok(setup(t,()=>-1.2).nearShore(0,0,-1.2));
  let probes=0;
  const {geometry,move}=setup(t,(x,z)=>{probes++;return .75+.13*x-.06*z;});
  const center=move(-2,1.75),initial=probes;
  deepEqual(center,{x:-2,z:1.75,half:6});
  const {position}=geometry.attributes;
  const version=position.data.version;
  const saved=position.array.slice();
  deepEqual(move(-1.88,1.66),center);
  equal(probes,initial);
  equal(position.data.version,version);
  const samples=new Map();
  const key=i=>position.getX(i)*32768+position.getZ(i);
  for(let i=0;i<position.count;i++)samples.set(key(i),position.getY(i));
  deepEqual(move(-1.86,1.75),{x:-1.75,z:1.75,half:6});
  ok(probes>initial&&probes-initial<initial*.1);
  ok(position.data.version>version);
  let same=0;
  for(let i=0;i<position.count;i++){
    if(Math.max(Math.abs(position.getX(i)+2),Math.abs(position.getZ(i)-1.75))>3.75)continue;
    const old=samples.get(key(i));
    if(old===undefined)continue;
    equal(old,position.getY(i));
    same++;
  }
  ok(same>10000);
  move(-2,1.75);
  deepEqual(position.array,saved);
});

test('moving and turning repacks only visible tread tiles and restores the original warmup mesh',t=>{
  const {geometry,move,select}=setup(t,(x,z)=>3+.25*Math.sin(x*2)-.08*z);
  const {index,drawRange,attributes:{position}}=geometry;
  const full=index.array.slice(),eye=new PerspectiveCamera(54,16/9,.1,80);
  const frustum=new Frustum(),box=new Box3(),point=new Vector3();
  for(const [x,z,yaw,pitch] of [[0,0,0,0],[0,0,1.3,-.67],[83,-17,-1,-.28]]){
    move(x,z);
    eye.position.set(x,4.7-.08*z,z);
    eye.rotation.set(pitch,yaw,0,'YXZ');
    eye.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse));
    select(frustum);
    ok(drawRange.count>0&&drawRange.count<full.length*.75);
    const version=index.version;
    select(frustum);
    equal(index.version,version);
    const key=(a,i)=>a[i]*2**32+a[i+1]*65536+a[i+2];
    const kept=new Set();
    for(let i=0;i<drawRange.count;i+=3)kept.add(key(index.array,i));
    equal(kept.size,drawRange.count/3);
    for(let i=0;i<full.length;i+=3){
      box.makeEmpty();
      for(let j=i;j<i+3;j++)box.expandByPoint(point.fromBufferAttribute(position,full[j]));
      if(frustum.intersectsBox(box))ok(kept.has(key(full,i)));
    }
  }
  select(null);
  equal(drawRange.count,full.length);
  deepEqual(index.array,full);
});
