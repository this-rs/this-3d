import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {BufferAttribute,BufferGeometry,Matrix4,Triangle,Vector3} from 'three';
import {bindContacts} from '../presentation/people-contact.js';
import {selfContact} from '../presentation/people-self-contact.js';
import {layerContacts} from '../presentation/people-layer-contact.js';

const sheet=z=>[0,0,z,.2,0,z,0,.2,z];
const tip=z=>[.06,.06,z,.1,.06,.03,.06,.1,.03];
function layer(vertices,toile=1,indices){
  const geometry=new BufferGeometry(),posedCloth=Float32Array.from(vertices);
  geometry.setAttribute('position',new BufferAttribute(posedCloth.slice(),3));
  if(indices)geometry.setIndex(indices);
  const data=new Float32Array(posedCloth.length),planes=new Float32Array(vertices.length/3*4);
  const self=toile===4?null:selfContact(geometry);
  self?.solve(posedCloth,data,data.slice());
  return {geometry,posedCloth,data,planes,self,toile,report:{material:'sheet '+toile}};
}
const near=(x,y)=>ok(Math.abs(x-y)<1e-8,x+' ≠ '+y);

test('a contact in the face interior acts on both fabrics and every copy of a UV seam',()=>{
  const inner=layer(sheet(0),2),outer=layer([...tip(.002),.06,.06,.002],1,[0,1,2]);
  outer.data[2]=outer.data[11]=-.0015;
  const s=layerContacts([inner,outer]),pair=s.reports[0];
  const rest=outer.posedCloth.slice(),uv=outer.geometry.index.array.slice();
  s.update();
  equal(s.reports.length,1);
  equal(pair.a,0);equal(pair.b,1);
  equal(pair.materialA,'sheet 2');equal(pair.materialB,'sheet 1');
  near(pair.gapM,.0013);near(pair.maxBeforeM,.0008);
  near(pair.sumBeforeM,.0008);near(pair.sumAfterM,0);
  equal(pair.before,1);equal(pair.after,0);equal(pair.vertices,4);
  ok(inner.data[2]<0&&outer.data[2]>-.0015);
  near(inner.data[2]+inner.data[5]+inner.data[8]+outer.data[2]+.0015,0);
  near(inner.data[2]*.75,inner.data[5]);near(inner.data[5],inner.data[8]);
  deepEqual(outer.data.slice(0,3),outer.data.slice(9));
  deepEqual(outer.posedCloth,rest);deepEqual(outer.geometry.index.array,uv);
  s.update();
  equal(pair.before,0);equal(pair.after,0);equal(pair.vertices,0);
});

test('shoe is rigid, usable clearance is consumed without crossing a skin constraint on a UV copy',()=>{
  const shoe=layer(sheet(0),4),cuff=layer([...tip(.0002),.06,.06,.0002],1,[0,1,2]);
  cuff.planes.set([0,0,-1,.00035],12);
  const s=layerContacts([cuff,shoe]),pair=s.reports[0];
  s.update();
  equal(pair.before,1);equal(pair.after,1);
  near(pair.maxBeforeM,.001);near(pair.maxAfterM,.00065);
  near(cuff.data[2],.00035);near(cuff.data[11],.00035);
  ok(shoe.data.every(x=>!x));
  cuff.planes.fill(0);cuff.data.fill(0);
  cuff.posedCloth[2]=cuff.posedCloth[11]=0;
  s.update();
  equal(pair.before,1);equal(pair.after,0);
  ok(cuff.data[2]>0);ok(shoe.data.every(x=>!x));
});

test('reports include new contacts across three layers after all corrections',()=>{
  const layers=[layer(sheet(0),4),layer(tip(.0001)),layer(sheet(.00175),4)];
  const s=layerContacts(layers);
  s.update();
  const point=(l,i)=>new Vector3().fromArray(l.posedCloth,3*i).add(new Vector3().fromArray(l.data,3*i));
  equal(s.reports.length,3);
  equal(s.reports[0].before,1);equal(s.reports[2].before,0);
  ok(s.reports.some(r=>r.after>0));
  for(const pair of s.reports){
    let after=0,max=0,sum=0;
    for(const [a,b] of [[pair.a,pair.b],[pair.b,pair.a]]){
      const tri=new Triangle(...[0,1,2].map(i=>point(layers[b],i)));
      for(let i=0;i<3;i++){
        const p=point(layers[a],i);
        const d=tri.closestPointToPoint(p,new Vector3()).distanceTo(p);
        if(d<pair.gapM){after++;max=Math.max(max,pair.gapM-d);sum+=pair.gapM-d;}
      }
    }
    equal(pair.after,after);
    near(pair.maxAfterM,max);near(pair.sumAfterM,sum);
  }
});

test('self contact is measured again when an adjacent piece presses into a fold',()=>{
  const shoe=layer(sheet(0),4),cuff=layer([...tip(.0001),...sheet(.0021)]);
  const s=layerContacts([shoe,cuff]);
  equal(cuff.self.report.before,0);
  s.update();
  equal(cuff.self.report.after,1);
  near(cuff.self.report.maxAfterM,cuff.self.report.gapM-(.002-cuff.data[2]));
});

test('fast relative motion refits broad phase, including a reopened triangle and disjoint poses',()=>{
  const shoe=layer(sheet(-.3),4),cuff=layer(tip(.0001));
  const s=layerContacts([shoe,cuff]),pair=s.reports[0];
  s.update();
  equal(pair.tests,0);equal(pair.after,0);
  shoe.posedCloth.fill(0);
  s.update();
  equal(pair.before,0);
  shoe.posedCloth.set(sheet(0));
  s.update();
  equal(pair.before,1);equal(pair.after,0);
  ok(cuff.data.every(Number.isFinite));
  shoe.posedCloth.set(sheet(-.3));
  s.update();
  equal(pair.before,0);equal(pair.tests,0);equal(pair.vertices,0);
  deepEqual(layerContacts([shoe]).reports,[]);
});

test('slow motion across the contact threshold agrees with an uncached solve',()=>{
  const inner=layer(sheet(0)),outer=layer(tip(.00104));
  const solver=layerContacts([inner,outer]);
  const check=(a,b,s,z)=>{
    a.data.fill(0);b.data.fill(0);
    b.posedCloth[2]=z;
    for(const l of [a,b])l.self.solve(l.posedCloth,l.data,l.data.slice(),true);
    s.update();
    for(const l of [a,b])l.self.finish();
    return s.reports[0];
  };
  for(const z of [.00104,.00101,.00095,.00093,.0008,.0006,.002]){
    const a=layer(sheet(0)),b=layer(tip(.00104));
    const r=check(inner,outer,solver,z),f=check(a,b,layerContacts([a,b]),z);
    for(const key of ['before','after','sumBeforeM','sumAfterM','vertices'])equal(r[key],f[key]);
    deepEqual(inner.data,a.data);deepEqual(outer.data,b.data);
  }
});

test('deferred internal contacts are counted even when no other piece is close',()=>{
  const a=layer([...sheet(0),...tip(.00021)]),b=layer(sheet(-.3),4);
  const c=layerContacts([a,b]),raw=new Float32Array(a.data.length);
  const immediate={...a.self.report};
  a.data.fill(0);
  a.self.solve(a.posedCloth,a.data,raw,true);
  c.update();a.self.finish();
  equal(c.reports[0].before,0);
  equal(a.self.report.before,immediate.before);equal(a.self.report.after,immediate.after);
  near(a.self.report.maxAfterM,immediate.maxAfterM);
});

test('bindContacts uses the rendered respiratory shapes on loose cloth across two pieces',()=>{
  const id=new Matrix4(),skeleton={bones:[{matrixWorld:id}],boneInverses:[id]};
  const mesh=(name,v,toile)=>{
    const g=new BufferGeometry();
    g.setIndex([0,1,2]);
    g.setAttribute('position',new BufferAttribute(Float32Array.from(v),3));
    g.setAttribute('skinIndex',new BufferAttribute(new Uint16Array(12),4));
    g.setAttribute('skinWeight',new BufferAttribute(Float32Array.from([1,0,0,0,1,0,0,0,1,0,0,0]),4));
    // Free hems have no correspondence to an interior skin triangle.
    g.setAttribute('liveLink',new BufferAttribute(new Uint16Array(12).fill(65535),4));
    return {skeleton,bindMatrix:id,bindMatrixInverse:id,geometry:g,material:{name,userData:{this:{toile}}}};
  };
  const body=mesh('body',sheet(-.1)),a=mesh('a',sheet(0),2),b=mesh('b',tip(.003),1);
  const rib=new BufferAttribute(new Float32Array(9),3),belly=rib.clone();
  rib.name='inspire-ribs';belly.name='inspire-abdomen';
  rib.setZ(0,-.0012);belly.setZ(0,-.0014);
  b.geometry.morphAttributes.position=[rib,belly];
  b.morphTargetInfluences=[0,0];
  const live=new Uint8Array(24+12);
  new DataView(live.buffer).setUint32(8,1,true);
  const cloth=bindContacts([body,a,b],{live,count:1,contacts:Uint8Array.of(0,0,0,0,255,0,0,0)});
  const delta=new Float32Array(8),pair=cloth.reports.pairs[0];
  cloth.update(delta);
  equal(pair.before,0);
  b.morphTargetInfluences.fill(1);
  cloth.update(delta);
  equal(pair.before,1);equal(pair.after,0);near(pair.maxBeforeM,.0009);
  ok(b.geometry.attributes.clothContact.getZ(0)>0);
  b.morphTargetInfluences.fill(0);
  cloth.update(delta);
  equal(pair.before,0);equal(pair.after,0);
  equal(b.geometry.attributes.clothContact.getZ(0),0);
  cloth.dispose();
  equal(b.geometry.attributes.clothContact,undefined);
});
