import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createSubmerged} from '../examples/descent/submerged.js';

const pose={x:0,z:-55,yaw:0,base:-3.6,dive:1,elapsed:0,eyeY:-1};
test('submerged bed plants stay anchored below the lake, with a bounded mesh and complete disposal',()=>{
  const {group,update,dispose}=createSubmerged((x,z)=>z< -72?-Infinity:z> -50?.03:-4);
  equal(group.visible,false);
  equal(group.children.length,3);
  const [bed,shadow,air]=group.children;
  ok(bed.isMesh&&shadow.isMesh&&air.isPoints);
  let disposed=0;
  for(const item of group.children)for(const resource of [item.material,item.geometry])
    resource.addEventListener('dispose',()=>disposed++);
  for(const g of [bed.geometry,shadow.geometry]){
    const p=g.attributes.position;
    ok(p.count>1000&&g.index.count/3<65000);
    for(const i of g.index.array)ok(i<p.count);
    ok(p.array.every(Number.isFinite));
    for(let i=0;i<p.count;i++)ok(p.getY(i)<0);
  }
  const {position,tint,normal}=bed.geometry.attributes;
  equal(normal.count,position.count);
  ok(normal.array.every(Number.isFinite));
  let tips=0,roots=0;
  for(let i=0;i<tint.count;i++){
    if(tint.getW(i)>0)tips++;
    else if(position.getY(i)<-4)roots++;
  }
  ok(tips>1000&&roots>1000);
  update({...pose,eyeY:0});
  equal(group.visible,false);
  update(pose);
  equal(group.visible,true);
  dispose();
  equal(disposed,6);
});

test('exhaled air keeps world positions and survives different drawing cadences without growing buffers',t=>{
  function collect(fps){
    const {group,update,dispose}=createSubmerged(()=>0);
    t.after(dispose);
    equal(group.children[0].geometry.index.count,0);
    const {geometry}=group.children.at(-1),dust=geometry.drawRange.count;
    const {position,life}=geometry.attributes;
    for(let i=0;i<=fps;i++)update({...pose,x:i/fps,elapsed:i/fps});
    const count=geometry.drawRange.count;
    ok(count>dust);
    const trail=position.array.slice(dust*3,count*3);
    for(let i=dust;i<count;i++){
      const time=life.getY(i);
      ok(time>0&&time<=1);
      ok(Math.abs(position.getX(i)-time)<.022);
      ok(Math.abs(position.getZ(i)-(pose.z-.63))<.022);
    }
    for(let elapsed=1;elapsed<30;elapsed+=.125)update({...pose,x:1,elapsed});
    equal(geometry.attributes.position,position);
    equal(geometry.drawRange.count,position.count);
    update({...pose,elapsed:0});
    equal(geometry.drawRange.count,dust);
    update({...pose,elapsed:.4});
    ok(geometry.drawRange.count>dust);
    update({...pose,eyeY:.1});
    equal(group.visible,false);
    equal(geometry.drawRange.count,dust);
    return trail;
  }
  const baseline=collect(60);
  for(const fps of [20,30,144])deepEqual(collect(fps),baseline);
});

test('bubbles emerge at the moving mouth only after it goes below the waterline',t=>{
  const scene=createSubmerged(()=>0);
  t.after(scene.dispose);
  const {geometry}=scene.group.children.at(-1),dust=geometry.drawRange.count;
  const mouth={x:1.75,y:.28,z:-53.77};
  scene.update({...pose,elapsed:6,mouth});
  scene.update({...pose,elapsed:6.1,mouth});
  equal(geometry.drawRange.count,dust);
  mouth.y=-.7;
  scene.update({...pose,elapsed:6.2,mouth});
  ok(geometry.drawRange.count>dust);
  const p=geometry.attributes.position;
  for(let i=dust;i<geometry.drawRange.count;i++){
    ok(Math.abs(p.getX(i)-mouth.x)<.022&&Math.abs(p.getZ(i)-mouth.z)<.022);
    ok(p.getY(i)<-.119);
  }
});
