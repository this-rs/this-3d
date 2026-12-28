import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Group,Line3,PerspectiveCamera,Vector3} from 'three';
import {bakeCanopy,shootModels} from '../examples/descent/foliage.js';
import {groveShoots,shootBatches} from '../examples/descent/shoots.js';
import {createForest} from '../examples/descent/forest.js';

const v=(...p)=>new Vector3(...p);
const budget=137000;

test('a transferred canopy installs the worker arrays directly, with identical local growth',async t=>{
  // A fresh consumer even when another test already initialised the default atlas.
  const consumer=await import('../examples/descent/foliage.js?transferred');
  const source=bakeCanopy();
  const transfer=[source.pixels.buffer,...source.shapes.flatMap(s=>[s.position.buffer,s.organ.buffer,s.index.buffer])];
  const payload=structuredClone(source,{transfer});
  ok(transfer.every(buffer=>buffer.byteLength===0));
  const library={},texture=consumer.foliageAtlas(library,payload);
  t.after(()=>texture.dispose());
  equal(texture.image.data,payload.pixels);
  equal(consumer.foliageAtlas(library),texture);
  equal(consumer.shootModels(),payload.shapes);
  deepEqual(payload.shapes,shootModels());
  equal(payload.shapes.length,4);
});

for(const [layer,name] of ['spruce','broadleaf','pine','willow'].entries()){
  test(name+' shoots have finite, consistently wound triangles with no unused vertices',()=>{
    const {position,organ,index}=shootModels()[layer];
    const count=position.length/3,edges=new Set(),used=new Set();
    ok(position.every(Number.isFinite)&&organ.every(Number.isFinite));
    equal(organ.length,4*count);
    ok(index instanceof Uint16Array&&count>0&&count<=65536);
    equal(index.length%3,0);
    const point=i=>v().fromArray(position,3*i);
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2];
      ok(Math.max(a,b,c)<count);
      used.add(a).add(b).add(c);
      const p=point(a),normal=point(b).sub(p).cross(point(c).sub(p));
      ok(normal.lengthSq()>1e-16,'collapsed triangle '+i/3);
      for(const [j,k] of [[a,b],[b,c],[c,a]]){
        equal(organ[j*4],organ[k*4]);
        const key=j*count+k;
        ok(!edges.has(key),'repeated directed edge '+j+' → '+k);
        edges.add(key);
      }
    }
    equal(used.size,count);
    equal(Math.max(...index),count-1);
  });

  test(name+' organs meet the branch axes and retain their cross sections',()=>{
    const {position,organ,index}=shootModels()[layer];
    const point=i=>v().fromArray(position,3*i);
    // Stalk vertices alternate between the two triangular end rings.
    const centre=i=>point(i).add(point(i+2)).add(point(i+4)).multiplyScalar(1/3);
    const attached=(p,line)=>line.closestPointToPoint(p,true,v()).distanceTo(p)<1e-6;
    let trunk,branch,stalk,previous,leaves=0,needles=0,cursor=0;
    for(let k=0;k<position.length/3;){
      const type=organ[4*k];
      // No triangle may borrow a vertex from another organ of the same kind.
      const [vertices,faces]=type===-1?[6,6]:type===0?(layer===2?[4,3]:[5,5]):[11,12];
      for(let j=0;j<3*faces;j++){
        const id=index[cursor++];
        ok(id>=k&&id<k+vertices);
      }
      if(type===-1){
        stalk=new Line3(centre(k),centre(k+1));
        if(!trunk)trunk=stalk;
        else if(attached(stalk.start,trunk))branch=stalk;
        else ok(attached(stalk.start,branch),'floating stalk '+k);
      }else if(type===0){
        const tip=point(k),a=point(k+1),b=point(k+2),ridge=point(k+3);
        const root=a.clone().lerp(b,.5);
        ok(attached(root,stalk),'floating needle '+k);
        // The three sides must enclose volume even when seen from the tip.
        const section=b.sub(a).cross(ridge.sub(a));
        ok(Math.abs(section.dot(tip.clone().sub(a)))>1e-8);
        if(layer===0)ok(tip.distanceTo(point(k+4))>.002,'short needle tapers to a point');
        if(layer===2&&needles%2){
          ok(root.distanceTo(previous.root)<1e-6);
          ok(tip.distanceTo(previous.tip)>.001);
        }
        previous={root,tip};
        needles++;
      }else{
        ok(type>=6&&type<=8);
        ok(point(k).distanceTo(stalk.end)<1e-6,'detached petiole '+k);
        for(const row of [k+1,k+4,k+7]){
          const left=point(row),rib=point(row+1),right=point(row+2);
          const angle=left.sub(rib).angleTo(right.sub(rib));
          ok(angle>Math.PI/2&&angle<Math.PI-.1,'flat or folded-over blade '+row);
        }
        leaves++;
      }
      k+=vertices;
    }
    equal(cursor,index.length);
    if(layer%2)ok(leaves>100&&needles===0);
    else ok(needles>1000&&leaves===0);
  });
}

function cost(parent){
  let triangles=0;
  for(const {visible,geometry:g} of parent.children){
    equal(visible,g.instanceCount>0);
    ok(g.instanceCount<=g.attributes.foot.count);
    triangles+=g.index.count/3*g.instanceCount;
  }
  ok(triangles<=budget,'submitted '+triangles+' shoot triangles');
  return triangles;
}

test('all four forms compete for the same triangle budget, even in a dense stand',t=>{
  const group=new Group(),batch=shootBatches(group,v(0,1,0));
  t.after(()=>batch.dispose());
  equal(group.children.length,4);
  const record=Float32Array.of(0,0,-1,1, 0,1,0,1, 1,0,0,0, .1,.2,.1,1);
  for(const family of [0,1,2,3,null]){
    batch.begin();
    for(let i=200;i>0;i--)batch.collect(record,0,family??i%4,i/100);
    batch.finish();
    ok(cost(group)>budget*.5);
    if(family===null)ok(group.children.every(m=>m.visible));
    else ok(group.children[family].visible);
  }
  const versions=()=>group.children.map(m=>m.geometry.attributes.foot.data.version);
  const last=versions();
  batch.begin();
  for(let i=200;i>0;i--)batch.collect(record,0,i%4,i/100);
  batch.finish();
  deepEqual(versions(),last,'stationary branches do not need another GPU upload');
  batch.begin();
  batch.finish();
  equal(cost(group),0);
  equal(batch.limit.value,0);
});

test('a lakeside willow keeps the centreline of its twisted coarse fan',t=>{
  const group=new Group(),sun=v(0,1,0),batch=shootBatches(group,sun);
  t.after(()=>batch.dispose());
  const leaves={
    cells:[6,-1,0,-2,1,1,0],index:[0,1,3,0,3,2],
    position:[-.5,0,-1.1, .5,0,-.9, -.5,1,-.9, .5,1,-1.1],
    normal:[0,0,1],open:[.8,0],tint:[.2,.3,.1],
  };
  const collect=groveShoots(leaves,[],[],sun);
  batch.begin();
  collect(v(0,.5,0),batch);
  batch.finish();
  equal(cost(group),shootModels()[3].index.length/3);
  const {foot,axis,width}=group.children[3].geometry.attributes;
  deepEqual(v().fromBufferAttribute(foot,0),v(0,0,-1));
  deepEqual(v().fromBufferAttribute(axis,0),v(0,1,0));
  deepEqual(v().fromBufferAttribute(width,0),v(1,0,0));
  batch.begin();
  collect(v(0,.5,10),batch);
  batch.finish();
  equal(cost(group),0);
});

// Same 87 cm orbit as the visual comparison. Each row specifies one tree,
// the target shoot, the first eye position and the orbit plane in degrees.
const orbits=[
  [1,[-.0412,3.6989,-1.1534],[.4068,3.9639,-1.8504],120],
  [2,[.3243,2.7093,.785],[1.0413,2.2273,.886],30],
  [0,[-1.025,1.0953,-.2852],[-1.559,1.4053,-.8972],150],
];
test('face and profile retain the same target shoot and replay the exact instance selection',t=>{
  const library={};
  t.after(()=>{for(const texture of Object.values(library))texture.dispose();});
  for(const [family,aim,eye,tilt] of orbits){
    const baked={packed:Float32Array.of(0,0,0,5.35,1,0,1,1,1,0,0,2*family+.05,1,1,1,.09),
      bed:new Float32Array(2),runs:[16],boxes:[-2,-1,-2,2,6,2],shade:new Uint8Array(1024**2).fill(255),obstacles:[0,0,.1]};
    const target=v(...aim),start=v(...eye).sub(target),range=start.length();
    start.normalize();
    const sun=v(start.x,0,start.z).normalize();
    sun.y=.25;
    const forest=createForest(()=>0,sun.normalize(),0,null,baked,library);
    const camera=new PerspectiveCamera(37,1.5,.035,100);
    const tangent=v(start.z,0,-start.x).normalize().applyAxisAngle(start,tilt*Math.PI/180);
    const near=forest.mesh.children[1],g=near.children[family].geometry;
    equal(g.attributes.position.array,shootModels()[family].position);
    equal(g.index.array,shootModels()[family].index);
    function frame(degrees){
      const a=degrees*Math.PI/180;
      camera.position.copy(target).addScaledVector(start,range*Math.cos(a)).addScaledVector(tangent,range*Math.sin(a));
      camera.lookAt(target);
      camera.updateMatrixWorld();
      forest.update(1.7,camera,false);
      ok(cost(near)>0);
      const {foot,axis,width}=g.attributes;
      const records=foot.data.array.slice(0,g.instanceCount*foot.data.stride);
      ok(records.every(Number.isFinite));
      let found;
      for(let i=0;i<g.instanceCount;i++){
        const origin=v().fromBufferAttribute(foot,i),direction=v().fromBufferAttribute(axis,i);
        ok(direction.clone().cross(v().fromBufferAttribute(width,i)).lengthSq()>1e-12);
        const centre=origin.clone().addScaledVector(direction,.5);
        if(centre.distanceTo(target)<.002){
          ok(foot.getW(i)>0&&foot.getW(i)<=1);
          found=[...origin.toArray(),...direction.toArray()];
        }
      }
      ok(found,'target lost at '+degrees+' degrees for family '+family);
      return {found,records};
    }
    const first=frame(0);
    deepEqual(frame(0),first);
    for(const angle of [30,60,90]){
      const current=frame(angle);
      deepEqual(current.found,first.found);
      notDeepEqual(current.records,first.records);
    }
    camera.position.copy(target).addScaledVector(start,10);
    camera.lookAt(target);
    forest.update(1.7,camera,false);
    equal(cost(near),0);
    deepEqual(frame(0),first);
    forest.dispose();
  }
});

test('stem bark and sockets survive reorientation of daylight, growth follows the baked light gap',t=>{
  const camera=new PerspectiveCamera(55,1,.04,30);
  camera.position.set(0,2.1,1.56);
  camera.lookAt(0,2,0);
  camera.updateMatrixWorld();
  const library={atlas:{},silhouettes:{}};
  const h=5.35;
  function sample(sign,access,turn=false){
    const sun=v(.9*sign,.44,0).normalize();
    const baked={packed:Float32Array.of(0,0,0,h,1,0,.91,1,1,0,0,.05,access,access,access,0),
      bed:new Float32Array(2),runs:[16],boxes:[-2,-1,-2,2,6,2],shade:new Uint8Array(1024**2),obstacles:[0,0,.1]};
    const forest=createForest(()=>0,sun,0,null,baked,library);
    t.after(()=>forest.dispose());
    const [stand,near]=forest.mesh.children,tube=near.children[4];
    equal(stand.material.uniforms.growthSun,near.material.uniforms.growthSun);
    equal(tube.material.uniforms.barkAtlas.value,near.material.uniforms.atlas.value);
    if(turn)sun.x=-sun.x; // Before even the first physical shoot is cached.
    forest.update(1.7,camera,false);
    const {foot,axis,width,pigment}=tube.geometry.attributes;
    const records=new Map();
    for(let i=0;i<tube.geometry.instanceCount;i++){
      const anchor=v().fromBufferAttribute(foot,i);
      const arm=v().fromBufferAttribute(axis,i).add(v().fromBufferAttribute(width,i));
      ok(Math.abs(width.getW(i)-h)<1e-5);
      ok(Math.abs(pigment.getX(i)-.91)<1e-6);
      ok(Math.abs(pigment.getZ(i)-(.37*h+6*anchor.y/h))<1e-4);
      equal(pigment.getW(i),access);
      records.set(pigment.getY(i),{anchor,arm});
    }
    return records;
  }
  const east=sample(1,1),west=sample(-1,1),shade=sample(1,0);
  deepEqual(east,sample(1,1,true));
  let count=0;
  for(const [angle,e] of east){
    const w=west.get(angle),s=shade.get(angle);
    if(!w||!s||Math.abs(e.arm.x)<.12)continue;
    ok(e.anchor.distanceTo(w.anchor)<1e-5);
    ok(Math.abs(e.arm.x-w.arm.x)<1e-6&&Math.abs(e.arm.z-w.arm.z)<1e-6);
    ok((e.arm.y-s.arm.y)/e.arm.x>.07);
    ok((w.arm.y-s.arm.y)/e.arm.x<-.07);
    ok(Math.abs(e.arm.y+w.arm.y-2*s.arm.y)<1e-5);
    count++;
  }
  ok(count>=4,'multiple sun-facing and shaded branches must be in view');
});
