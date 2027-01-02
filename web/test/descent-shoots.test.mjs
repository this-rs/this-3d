import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Group,Line3,PerspectiveCamera,Vector3} from 'three';
import {bakeCanopy,shootModels} from '../examples/descent/foliage.js';
import {beside,centre,end,height,scale,width} from '../examples/descent/twigs.js';
import {sprayBytes} from '../examples/descent/tree-mesh.js';
import {groveShoots,needleBudget,shootBatches} from '../examples/descent/shoots.js';
import {createForest} from '../examples/descent/forest.js';
import {treeForm} from '../examples/descent/timber.js';
import {grown,trees,wood as solved} from './support/grown-stand.mjs';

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
  spruce:()=>solved.shapes[0],beech:()=>solved.shapes[1],pine:()=>solved.shapes[2]};
for(const [name,model] of Object.entries(models)){
  const twig=['spruce','beech','pine'].includes(name);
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

  if(!twig)test(name+' organs meet the branch axes and retain their cross sections',()=>{
    const {position,organ,index}=model();
    const point=i=>v().fromArray(position,3*i);
    // Stalk vertices alternate between the two triangular end rings.
    const centre=i=>point(i).add(point(i+2)).add(point(i+4)).multiplyScalar(1/3);
    const attached=(p,line)=>line.closestPointToPoint(p,true,v()).distanceTo(p)<1e-6;
    let trunk,branch,stalk,leaves=0,cursor=0;
    for(let k=0;k<position.length/3;){
      const type=organ[4*k];
      // No triangle may borrow a vertex from another organ of the same kind.
      const [vertices,faces]=type===-1?[6,6]:[11,12];
      for(let j=0;j<3*faces;j++){
        const id=index[cursor++];
        ok(id>=k&&id<k+vertices);
      }
      if(type===-1){
        stalk=new Line3(centre(k),centre(k+1));
        if(!trunk)trunk=stalk;
        else if(attached(stalk.start,trunk))branch=stalk;
        else ok(attached(stalk.start,branch),'floating stalk '+k);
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
    ok(leaves>100);
  });
}

function cost(parent,most=budget){
  let triangles=0;
  for(const {visible,geometry:g} of parent.children){
    equal(visible,g.instanceCount>0);
    ok(g.instanceCount<=g.attributes.foot.count);
    triangles+=g.index.count/3*g.instanceCount;
  }
  ok(triangles<=most,'submitted '+triangles+' shoot triangles');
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
    equal(g.attributes.position.array,solved.shapes[family].position);
    const camera=new PerspectiveCamera(37,1.5,.035,100),out=v(target.x,0,target.z).normalize();
    function frame(degrees){
      camera.position.copy(target).addScaledVector(out.clone().applyAxisAngle(v(0,1,0),degrees*Math.PI/180),.5);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      forest.update(1.7,camera,false);
      ok(cost(leaves,needleBudget)>0);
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
    equal(cost(leaves,needleBudget),0);
    deepEqual(frame(0),first);
  }
});

// What a needled twig is made of: pieces of wood, and strips from there.
function parts({position,organ,node}){
  const wood=[],needles=[],point=i=>v().fromArray(position,3*i);
  for(let k=0;k<node.length;){
    if(organ[4*k]===-1){
      const ring=i=>point(i).add(point(i+2)).add(point(i+4)).multiplyScalar(1/3);
      wood.push({line:new Line3(ring(k),ring(k+1)),node:node[k],thick:2*point(k).distanceTo(ring(k)),bud:organ[4*k+3]<.6});
      k+=6;
    }else{
      equal(organ[4*k],0);
      const [a,b,c,d]=[0,1,2,3].map(i=>point(k+i));
      needles.push({root:a.clone().lerp(b,.5),tip:c.clone().lerp(d,.5),corners:[a,b,c,d],node:node[k]});
      k+=4;
    }
  }
  return {wood,needles};
}
for(const [name,family] of [['spruce',0],['pine',2]])test('each needle of a '+name+' stands on wood, and its twig is one piece',()=>{
  const {wood,needles}=parts(solved.shapes[family]);
  const main=w=>Math.max(...[w.line.start,w.line.end].map(p=>Math.hypot(p.x,p.z)))<3e-5;
  const beam=new Line3(v(0,(1-end)/scale,0),v(0,0,0)),near=(p,line)=>line.closestPointToPoint(p,true,v()).distanceTo(p)<5e-5;
  const by=new Map();
  for(const w of wood)by.set(w.node,[...by.get(w.node)??[],w]);
  for(const [i,w] of wood.entries())if(!main(w)){
    ok(near(w.line.start,beam)||wood.some((o,j)=>j!==i&&o.node===w.node&&near(w.line.start,o.line)),'floating wood '+i);
  }
  for(const [i,{root,tip,corners:[a,b,c,d],node}] of needles.entries()){
    ok(near(root,beam)||by.get(node)?.some(w=>near(root,w.line)),'floating needle '+i);
    // It turns on its way: there is no side from which it is not seen.
    const [across,along,over]=[b.clone().sub(a),tip.clone().sub(root),d.clone().sub(c)];
    ok(Math.abs(across.clone().cross(over).dot(along))>.1*across.length()*over.length()*along.length());
    ok(across.length()<.0017&&along.length()<(family?.075:.022));
  }
});

test('the shoots of a spruce are the round brushes that were measured',()=>{
  const {wood,needles}=parts(solved.shapes[0]);
  // Stenberg 1999: 13 to 23 needles on a centimetre, and up to 31 elsewhere.
  const long=wood.filter(w=>!w.bud).reduce((sum,w)=>sum+w.line.distance(),0);
  const crowd=needles.length/long/100;
  ok(crowd>13&&crowd<31,crowd+' needles on a centimetre');
  // Pokorny 2004: brushes 2.2 to 3.1 centimetres wide, whatever their age.
  // As wide a hand's breadth from the end as they are in the middle.
  const beam=new Line3(v(0,(1-end)/scale,0),v(0,0,0));
  const own=needles.filter(n=>Math.hypot(n.root.x,n.root.z)<3e-5);
  const breadth=(from,to)=>{
    const some=own.filter(n=>-n.root.y>from&&-n.root.y<to).map(n=>2*beam.closestPointToPoint(n.tip,false,v()).distanceTo(n.tip)).sort((a,b)=>a-b);
    return some[Math.floor(.9*some.length)];
  };
  for(const [from,to] of [[.02,.06],[.10,.16],[.30,.36]]){
    const d=breadth(from,to);
    ok(d>.022&&d<.031,d+' m across');
  }
  // A needle is ten to twenty times as long as it is wide.
  for(const {root,tip,corners:[a,b]} of needles){
    const slender=root.distanceTo(tip)/a.distanceTo(b);
    ok(slender>8&&slender<24,'a needle of '+slender);
  }
});

test('a pine has its pairs of needles as they were counted',()=>{
  // Silva Fennica: 7.8 short shoots on a centimetre, most needles of 30 to
  // 50 millimetres. Those of the oldest years have begun to fall.
  const {needles}=parts(solved.shapes[2]),young=needles.filter(n=>-n.root.y<.12);
  const crowd=young.length/2/12;
  ok(crowd>7&&crowd<8.8,crowd+' pairs on a centimetre');
  const long=needles.map(n=>n.root.distanceTo(n.tip)).sort((a,b)=>a-b);
  ok(long[Math.floor(.15*long.length)]>.028&&long[Math.floor(.85*long.length)]<.055);
  for(let i=0;i<needles.length;i+=2){
    ok(needles[i].root.distanceTo(needles[i+1].root)<5e-5);
    ok(needles[i].tip.distanceTo(needles[i+1].tip)>.001);
  }
});

test('both pictures of a spruce are of the needles that stand near the eye',()=>{
  const {needles}=parts(solved.shapes[0]),pixels=solved.twig.data;
  for(const [middle,axis] of [[centre,'x'],[beside,'z']]){
    let seen=0,all=0;
    for(const {root,tip} of needles){
      const p=root.clone().lerp(tip,.5),x=Math.round(middle+p[axis]*scale),y=Math.round(end+p.y*scale);
      if(x<3||x>width-4||y<1||y>height-4)continue;
      all++;
      if(Math.max(...[-1,0,1].map(i=>pixels[4*(y*width+x+i)+3]))>120)seen++;
    }
    ok(all>.97*needles.length&&seen>.97*all,seen+' of '+all+' needles in the picture around '+middle);
  }
});

test('a beech has whole leaves on stalks that start from the wood of its tree',()=>{
  const {position,organ,normal,node,index}=solved.shapes[1],point=i=>v().fromArray(position,3*i),stem=new Line3(v(0,-1,0),v(0,0,0));
  equal(node.length,position.length/3);
  ok(node.every(y=>y<=0&&y>-.7));
  let tip,leaves=0;
  const stalks=[];
  for(let k=0;k<node.length;){
    if(organ[4*k]===-1){
      const ring=i=>point(i).add(point(i+2)).add(point(i+4)).multiplyScalar(1/3);
      ok(stem.closestPointToPoint(ring(k),true,v()).distanceTo(ring(k))<1e-4,'a stalk out of the air');
      stalks.push(ring(k+1));
      k+=6;
      continue;
    }
    // Six rows of three, from its foot to its tip, in one of the pictures.
    ok(organ[4*k]>=1&&organ[4*k]<=solved.leaf.layers);
    const foot=point(k+1);
    ok(stalks.some(p=>p.distanceTo(foot)<1e-4),'a leaf without a stalk');
    tip=point(k+16);
    ok(tip.distanceTo(foot)>.05&&tip.distanceTo(foot)<.09);
    const wide=point(k+6).distanceTo(point(k+8))/tip.distanceTo(foot);
    ok(wide>.5&&wide<.75,'as wide as '+wide);
    for(let i=k;i<k+18;i++)ok(Math.abs(Math.hypot(...normal.subarray(3*i,3*i+3))/127-1)<.02&&node[i]===node[k]);
    leaves++;
    k+=18;
  }
  ok(leaves>=15&&leaves===stalks.length&&index.length===3*26*leaves);
});

test('each family folds into the atlas continuously before the shoot budget cut',t=>{
  const group=new Group(),batch=shootBatches(group,v(0,1,0),solved.shapes,{grown:{},blade:{}});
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
