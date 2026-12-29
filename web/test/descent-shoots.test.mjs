import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Group,Line3,PerspectiveCamera,Vector3} from 'three';
import {bakeCanopy,shootModels} from '../examples/descent/foliage.js';
import {bakeTwigs,twigModels} from '../examples/descent/twigs.js';
import {sprayBytes} from '../examples/descent/tree-mesh.js';
import {groveShoots,shootBatches} from '../examples/descent/shoots.js';
import {createForest} from '../examples/descent/forest.js';
import {treeForm} from '../examples/descent/timber.js';
import {grown,trees} from './support/grown-stand.mjs';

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
  equal(payload.shapes.length,2);
});

const models={broadleaf:()=>shootModels()[0],willow:()=>shootModels()[1],
  spruce:()=>twigModels()[0],beech:()=>twigModels()[1],pine:()=>twigModels()[2]};
for(const [name,model] of Object.entries(models)){
  const twig=['spruce','beech','pine'].includes(name),needled=name==='spruce'||name==='pine';
  test(name+' shoots have finite, consistently wound triangles with no unused vertices',()=>{
    const {position,organ,index}=model();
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
    const {position,organ,index,node}=model();
    const point=i=>v().fromArray(position,3*i);
    // Stalk vertices alternate between the two triangular end rings.
    const centre=i=>point(i).add(point(i+2)).add(point(i+4)).multiplyScalar(1/3);
    const attached=(p,line)=>line.closestPointToPoint(p,true,v()).distanceTo(p)<1e-6;
    // The wood of a twig is that of the tree: its leaves start from there.
    let trunk=twig?new Line3(v(0,-1,0),v(0,0,0)):undefined;
    let branch,stalk,previous,leaves=0,needles=0,cursor=0;
    for(let k=0;k<position.length/3;){
      const type=organ[4*k];
      // No triangle may borrow a vertex from another organ of the same kind.
      const [vertices,faces]=type===-1?[6,6]:type===0?(name==='pine'?[4,3]:[5,5]):[11,12];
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
        ok(stalk&&attached(root,stalk)||twig&&attached(root,trunk),'floating needle '+k);
        // The three sides must enclose volume even when seen from the tip.
        const section=b.sub(a).cross(ridge.sub(a));
        ok(Math.abs(section.dot(tip.clone().sub(a)))>1e-8);
        if(name==='spruce')ok(tip.distanceTo(point(k+4))>.0005,'short needle tapers to a point');
        if(name==='pine'&&needles%2){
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
    if(twig){
      // An organ is there as a whole or not at all, and it stands at its node.
      equal(node.length,position.length/3);
      ok(node.every(y=>y<=0&&y>-.7));
    }
    if(!needled)ok(twig?leaves>10:leaves>100&&needles===0);
    else ok(needles>(name==='pine'?150:1000)&&leaves===0);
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

test('both forms compete for the same triangle budget, even in a dense stand',t=>{
  const group=new Group(),batch=shootBatches(group,v(0,1,0));
  t.after(()=>batch.dispose());
  equal(group.children.length,2);
  const record=Float32Array.of(0,0,-1,1, 0,1,0,1, 1,0,0,0, .1,.2,.1,1);
  for(const family of [0,1,null]){
    batch.begin();
    for(let i=200;i>0;i--)batch.collect(record,0,family??i%2,i/100);
    batch.finish();
    ok(cost(group)>budget*.5);
    if(family===null)ok(group.children.every(m=>m.visible));
    else ok(group.children[family].visible);
  }
  const versions=()=>group.children.map(m=>m.geometry.attributes.foot.data.version);
  const last=versions();
  batch.begin();
  for(let i=200;i>0;i--)batch.collect(record,0,i%2,i/100);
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
  equal(cost(group),shootModels()[1].index.length/3);
  const {foot,axis,width}=group.children[1].geometry.attributes;
  deepEqual(v().fromBufferAttribute(foot,0),v(0,0,-1));
  deepEqual(v().fromBufferAttribute(axis,0),v(0,1,0));
  deepEqual(v().fromBufferAttribute(width,0),v(1,0,0));
  batch.begin();
  collect(v(0,.5,10),batch);
  batch.finish();
  equal(cost(group),0);
});

test('an eye that turns around a twig replays the exact selection of leaves, and none remain further away',t=>{
  const sun=v(.748,.36,-.567).normalize();
  for(const family of [0,1,2]){
    const baked={packed:Float32Array.of(0,0,0,12,1,0,1,1,1,0,0,2*family+.05,1,1,1,.09),
      runs:[16],boxes:[-6,-1,-6,6,14,6],shade:new Uint8Array(1024**2).fill(255),obstacles:[0,0,.1]};
    const forest=createForest(()=>0,sun,0,null,baked,undefined,grown);
    t.after(()=>forest.dispose());
    // One of the outer sprays, half a metre from the eye.
    const tree=trees[treeForm(family,12,Math.fround(2*family+.05)-2*family)],k=12/tree.height;
    const data=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength);
    let target=v(),wide=0;
    for(let i=0;i<tree.sprays;i++){
      const p=v(data.getUint16(sprayBytes*i,true)/65535-.5,data.getUint16(sprayBytes*i+2,true)/65535-1/32,data.getUint16(sprayBytes*i+4,true)/65535-.5).multiplyScalar(k*tree.size);
      if(Math.hypot(p.x,p.z)>wide){wide=Math.hypot(p.x,p.z);target=p;}
    }
    const leaves=forest.timber.group.children.find(child=>child.isGroup),g=leaves.children[family].geometry;
    equal(g.attributes.position.array,twigModels()[family].position);
    const camera=new PerspectiveCamera(37,1.5,.035,100),out=v(target.x,0,target.z).normalize();
    function frame(degrees){
      camera.position.copy(target).addScaledVector(out.clone().applyAxisAngle(v(0,1,0),degrees*Math.PI/180),.5);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      forest.update(1.7,camera,false);
      ok(cost(leaves)>0&&cost(leaves)<=budget);
      const {foot}=g.attributes;
      const records=foot.data.array.slice(0,g.instanceCount*foot.data.stride);
      ok(records.every(Number.isFinite));
      let found=false;
      for(let i=0;i<g.instanceCount;i++)found||=v().fromBufferAttribute(foot,i).distanceTo(target)<.005;
      ok(found,'target lost at '+degrees+' degrees for family '+family);
      return records;
    }
    const first=frame(0);
    deepEqual(frame(0),first);
    notDeepEqual(frame(60),first);
    camera.position.copy(target).addScaledVector(out,12);
    camera.lookAt(target);
    forest.update(1.7,camera,false);
    equal(cost(leaves),0);
    deepEqual(frame(0),first);
  }
});

test('spruce has one stalk per lateral bud and broad flushing tips within the existing budget',()=>{
  const {position,organ,node,index}=twigModels()[0];
  const point=i=>v().fromArray(position,3*i);
  const stalks=new Set();
  const young=[],old=[],flushLengths=[],olderLengths=[];
  for(let i=0;i<node.length;){
    if(organ[4*i]===-1){
      ok(!stalks.has(node[i]),'two stalks leaving the same lateral bud');
      stalks.add(node[i]);
      i+=6;
      continue;
    }
    const width=point(i+1).distanceTo(point(i+2)),end=point(i).distanceTo(point(i+4));
    ok(end<width&&width<.004);
    (organ[4*i+3]>.80?young:old).push(end);
    const root=point(i+1).lerp(point(i+2),.5),tip=point(i).lerp(point(i+4),.5);
    (organ[4*i+3]>.80?flushLengths:olderLengths).push(tip.distanceTo(root));
    i+=5;
  }
  const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
  ok(stalks.size>20&&young.length>400&&old.length>600);
  ok(mean(young)>.002&&mean(young)>1.5*mean(old));
  // Soft growth forms a close brush. Outliers, not the mean, used to
  // extend beyond the silhouette as far as the fully grown needles.
  const p95=a=>a.sort((x,y)=>x-y)[Math.floor(.95*a.length)];
  ok(p95(flushLengths)<.87*p95(olderLengths));
  ok(index.length/3*19<=budget);
});

test('each family folds into the atlas continuously before the shoot budget cut',t=>{
  const group=new Group(),batch=shootBatches(group,v(0,1,0),twigModels(),{grown:{}});
  t.after(()=>batch.dispose());
  const record=Float32Array.of(0,0,-1,1, 0,1,0,.2, 1,0,0,-1, .7,0,.5,1);
  for(const [family,mesh] of group.children.entries()){
    function sample(score){
      batch.begin();
      batch.collect(record,0,family,score);
      batch.finish();
      return mesh.visible?mesh.geometry.attributes.foot.getW(0):0;
    }
    const out=Array.from({length:101},(_,i)=>sample(7+.02*i));
    equal(out[0],1);
    equal(out.at(-1),0);
    for(let i=100;i>0;i--){
      equal(sample(7+.02*i),out[i]);
      ok(out[i]<=out[i-1]&&out[i-1]-out[i]<.06);
    }
  }
});
