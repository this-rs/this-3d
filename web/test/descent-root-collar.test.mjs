import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {bakeForest,createForest,rootGradient} from '../examples/descent/forest.js';
import {worldFrame} from '../examples/descent/world.js';

const sun=new Vector3(.748,.36,-.567).normalize();

test('collars retain the bed under each stem when culling reassigns the instance slots',t=>{
  const origin=worldFrame(4,122);
  let probes=0;
  function height(x,z,n){
    probes++;
    n?.set([-.34*Math.cos(.1*x),1,.23*Math.sin(.1*z)]);
    return 40+3.4*Math.sin(.1*x)+2.3*Math.cos(.1*z);
  }
  const baked=structuredClone(bakeForest(height,sun,origin)),cost=probes;
  equal(baked.bed.length,baked.packed.length/8);
  const forest=createForest(height,sun,0,origin,baked);
  t.after(()=>forest.dispose());
  const [stand,branches]=forest.mesh.children;
  const {root,bedSlope}=branches.geometry.attributes;
  equal(stand.geometry.attributes.bedSlope,undefined);
  const camera=new PerspectiveCamera(65,1.5,.1,1200);
  const observed=new Set();
  for(const x of [0,18,37,-12,0]){
    camera.position.set(x,43,9);
    camera.lookAt(x,42,-10);
    forest.update(2,camera);
    for(let i=0;i<branches.geometry.instanceCount;i++){
      observed.add(root.getX(i));
      ok(Math.abs(bedSlope.getX(i)-.34*Math.cos(.1*root.getX(i)))<1e-6);
      ok(Math.abs(bedSlope.getY(i)+.23*Math.sin(.1*root.getZ(i)))<1e-6);
    }
    const revision=bedSlope.version;
    forest.update(2,camera);
    equal(bedSlope.version,revision);
  }
  ok(observed.size>10);
  equal(probes,cost);
  deepEqual(rootGradient([NaN,NaN,NaN]),[0,0]);
  ok(Math.hypot(...rootGradient([3,.01,4]))<=1.000001);
});

test('tapering lateral roots return below the soil on unequal runs, in the trunk batch',t=>{
  const forest=createForest(()=>-Infinity,sun);
  t.after(()=>forest.dispose());
  const {attributes,index}=forest.mesh.children[1].geometry;
  const {position,pattern,pine,broadleaf}=attributes;
  const buried=new Set();
  let shoulder=0;
  for(let i=0;i<position.count;i++){
    if(pattern.getZ(i)!==3)continue;
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    for(const family of [pine,broadleaf]){
      equal(family.getX(i),x);
      equal(family.getY(i),y);
      equal(family.getZ(i),z);
    }
    const d=Math.hypot(x,z);
    if(d>.094)ok(y<-.04,"long root tips disappear below uneven ground");
    if(d>.05&&y<0)buried.add(Math.round(d*100));
    if(d>.045&&y>0)shoulder++;
  }
  ok(buried.size>=3&&shoulder>=4);
  // Long crests must stay above the bed past the collar. The extra
  // bends share the original stem and root triangle budget.
  let faces=0,crests=0;
  for(let i=0;i<index.count;i+=3)faces+=pattern.getZ(index.getX(i))===3;
  for(let i=0;i<position.count;i++){
    if(pattern.getZ(i)===3&&position.getY(i)>.001&&Math.hypot(position.getX(i),position.getZ(i))>.065)crests++;
  }
  ok(faces<=380&&crests>=3);
});

test('bark keeps dark fissures and raised lips across the repeated atlas seam',t=>{
  const forest=createForest(()=>-Infinity,sun);
  t.after(()=>forest.dispose());
  const {data,width,height}=forest.atlas.image;
  const relief=(x,y)=>data[4*((y%height)*width+x%width)+3];
  let dark=0,light=0,edge=0,interior=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const a=relief(x,y);
    dark+=a<55;
    light+=a>170;
    const dx=Math.abs(a-relief(x+1,y)),dy=Math.abs(a-relief(x,y+1));
    if(x===width-1)edge+=dx;
    if(y===height-1)edge+=dy;
    interior+=dx+dy;
  }
  const area=width*height;
  ok(dark>.025*area&&light>.08*area);
  ok(edge/(width+height)<1.25*interior/(2*area));
});
