import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';
import {planPath,validatePath} from '@this-rs/3d/navigation';

const mesh={positions:[0,0,0,.3,0,0,0,.3,0],indices:[0,1,2]};
const node=(id,position)=>({id,position,mesh});
const radius=.3,halfHeight=.4;
const station=(full)=>({
  format:'this.world/1',seed:42,
  scene:{version:'2',title:'Station room inert witness',nodes:[
    node('alpha',[0,0,1]),node('target',[4,.7,1]),
    node('floor',[2,-.25,1]),node('door',[1.5,full?1:.225,5]),
  ]},
  simulation:{gravity:[0,0,0],actors:[{id:'alpha',speed:2,sight:10,radius,halfHeight}],
    bodies:[
      {id:'floor',mode:'fixed',shape:{kind:'box',halfExtents:[2.5,.25,1.5]}},
      {id:'target',mode:'fixed',shape:{kind:'sphere',radius:.1}},
      {id:'door',mode:'kinematic',shape:{kind:'box',halfExtents:[.1,full?1:.225,.4]}},
    ],
    paths:[{id:'door',keys:[{tick:0,position:[1.5,full?1:.225,5]},{tick:8,position:[1.5,full?1:.225,1]}]}],
  }
});
const query={grid:{origin:[0,0],cell:1,width:5,depth:3},agent:{radius,halfHeight},
  maxStep:.1,maxDrop:.3,maxSlope:Math.PI/6,skin:.02,start:[0,1],startHeight:0,goal:[4,1],excludeBodyIds:['target']};
const seen=w=>w.actor('alpha').observe().visible.some(v=>v.id==='target');
const xz=w=>{const [x,,z]=w.pose('alpha').position;return [x,z];};
const close=(s,w)=>{for(let i=0;i<8;i++){const r=s.step();equal(r.receipt.commands.length,0);equal(w.tick,i+1);}};
test('station: deferred intent for a newly occluded, stationary target is refused',async t=>{
  const doc=station(true),open=await createWorld(doc),w=await createWorld(doc);
  t.after(()=>{open.dispose();w.dispose();});
  const control=createDecisionScheduler(open),ticketOpen=control.begin('alpha');
  ok(seen(open));equal(ticketOpen.submit({move:[1,0],target:'target',ticks:1}).status,'queued');
  equal(control.step().receipt.commands.length,1);equal(open.tick,1);
  const s=createDecisionScheduler(w),ticket=s.begin('alpha'),pose=xz(w),target=w.pose('target');
  ok(ticket.observation.visible.some(v=>v.id==='target'));
  let resolve;const reply=new Promise(r=>{resolve=r}).then(intent=>ticket.submit(intent));
  close(s,w);deepEqual(w.pose('target'),target);ok(!seen(w),'closed tall door occludes unchanged target');
  resolve({move:[1,0],target:'target',ticks:2});
  const rejected=await reply;
  deepEqual([rejected.status,rejected.reason,rejected.observedAt,rejected.validatedAt],['rejected','target-changed',0,8]);
  for(let i=0;i<3;i++)equal(s.step().receipt.commands.length,0);
  equal(w.tick,11);deepEqual(xz(w),pose);t.diagnostic(JSON.stringify({case:'A',reply:rejected,tick:w.tick,pose:xz(w),targetVisible:seen(w)}));
  const restored=await createWorld(doc,{snapshot:structuredClone(w.checkpoint())});t.after(()=>restored.dispose());
  deepEqual(restored.pose('alpha'),w.pose('alpha'));
  deepEqual(restored.step(),s.step().receipt);equal(w.tick,12);
});
test('station: low door blocks a capsule but not visibility; host validates and replans',async t=>{
  const doc=station(false),w=await createWorld(doc);t.after(()=>w.dispose());
  const s=createDecisionScheduler(w),origin=xz(w),target=w.pose('target');
  ok(seen(w));ok(w.pose('alpha').position[1]>.45,'LOS centre is above low door');
  const old=planPath(w,query);
  equal(old.status,'found');ok(Math.abs(old.cost-4)<1e-5);
  equal(validatePath(w,query,old.path).valid,true);
  close(s,w);deepEqual(w.pose('target'),target);ok(seen(w),'low door does not occlude centre ray');
  deepEqual(xz(w),origin);
  const oldCheck=validatePath(w,query,old.path);
  equal(oldCheck.valid,false);equal(oldCheck.tick,8);
  const next=planPath(w,query);
  equal(next.status,'found');equal(next.tick,8);ok(Math.abs(next.cost-6)<1e-5);
  ok(next.path.some(q=>q.cell[1]!==1),'a genuine alternate row is used');
  equal(validatePath(w,query,next.path).valid,true);
  // Only derive an intent from the freshly validated route, not from stale data.
  const [a,b]=next.path,dx=b.position[0]-a.position[0],dz=b.position[2]-a.position[2],len=Math.hypot(dx,dz);
  ok(len>0);
  const cmd=w.actor('alpha').intent([dx/len,dz/len],w.tick);
  const restored=await createWorld(doc,{snapshot:structuredClone(w.checkpoint())});t.after(()=>restored.dispose());
  deepEqual(planPath(restored,query),next);
  const receipt=s.step([cmd]).receipt;
  equal(receipt.commands.length,1);equal(w.tick,9);
  deepEqual(restored.step([cmd]),receipt);deepEqual(restored.pose('alpha'),w.pose('alpha'));
  const [x,z]=xz(w);
  ok((x-origin[0])*dx+(z-origin[1])*dz>0,'movement follows the admitted route');t.diagnostic(JSON.stringify({case:'B',oldCost:old.cost,oldRoute:old.path.map(q=>q.cell),oldCheck,newCost:next.cost,newRoute:next.path.map(q=>q.cell),tick:w.tick,pose:xz(w),targetVisible:seen(w)}));
});

