import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {tissueGrid} from '../presentation/people-tissue-grid.js';
import {handEffort} from '../presentation/people-tendons.js';
import {fingerActors} from './people-fingers.metrics.mjs';

test('a loaded skin column opposes the muscle and changes adipose thickness',()=>{
  const g=tissueGrid([0],[]);
  g.m[0]=g.k[0]=g.t[0]=1;
  g.bf[0]=1;
  g.solve();
  equal(g.s[0],1);
  equal(g.f[0],1);
  g.p[0]=1;
  g.solve();
  equal(g.s[0],1/3);
  equal(g.f[0],2/3);
  // A fixed contact also opposes volume recovery in the fat.
  g.bs[0]=.1;g.bf[0]=.9;
  g.solve();
  ok(Math.abs(g.f[0]-1.9/3)<1e-10);
  ok(Math.abs(g.s[0]-1.1/3)<1e-10);
});

test('elastic residuals cross scales without leaking to a neighbouring unconnected finger',()=>{
  const groups=Array.from({length:256},(_,i)=>i>>7);
  const edges=[];
  for(let i=1;i<256;i++)if(i!==128)edges.push([i-1,i,1]);
  const g=tissueGrid(groups,edges);
  equal(g.levels.length,4);
  g.m.fill(1);g.t.fill(1);g.k.fill(2);
  g.bf.fill(.5,0,128);g.bu.fill(-.24,0,128);
  g.solve();
  const free=g.s[63];
  ok(Math.abs(free-.5)<.05);
  g.p[63]=5;
  g.solve();
  ok(g.s[63]>0&&g.s[63]<g.s[64]&&g.s[64]<free);
  ok(g.f[63]>g.s[63]&&g.f[63]<g.f[64]);
  ok(g.u[63]<-.2);
  for(const a of [g.s,g.f,g.u])ok(a.subarray(128).every(x=>x===0));
  const held=g.s.slice();
  g.solve();
  deepEqual(g.s,held);
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('native motor receives actual grip resistance, with independent hands and no camera LOD dependency',
  {skip:!dir},async()=>{
    for await(const {body,camera,actor} of fingerActors(dir)){
      const hand=body.skeleton.bones.find(t=>t.name==='LeftHand');
      const pose=(t,squeeze,side='left')=>actor.update(camera,800,t,undefined,false,
        {side,squeeze,deferPadCamera:true});
      pose(0,0);
      equal(body.geometry.userData.handTissue,undefined);
      pose(.1,.45);
      const field=body.geometry.userData.handTissue;
      const left=field.reports.find(r=>r.side==='LeftHand');
      equal(left.levels.length,4);
      ok(left.levels.every((n,i,a)=>n>0&&(!i||n<a[i-1])));
      pose(.2,1);
      const load=left.loads.slice();
      ok(load.every(x=>x>0&&x<=1));
      const first=handEffort(hand).map(d=>d.flexor);
      camera.position.set(1,1,100);
      pose(.23,1);
      const response=handEffort(hand);
      ok(response.every((d,i)=>d.resistance>0&&d.resistance<=load[i]+1e-8));
      ok(response.some((d,i)=>d.flexor>first[i]));
      ok(left.peakFasciaMm>0&&left.peakSlipMm>0&&left.compression>0);
      ok(field.compression.every(x=>x>=0&&x<=1)&&field.compression.some(x=>x>.5));
      ok(field.shear.every(x=>Math.abs(x)<=1)&&field.shear.some(x=>Math.abs(x)>.01));
      pose(.27,.65,'right');
      equal(left.active,false);
      ok(left.loads.every(x=>x===0));
      equal(left.compression+left.peakFasciaMm+left.peakSlipMm,0);
      ok(field.reports.find(r=>r.side==='RightHand').active);
      pose(.33,0);
      ok(field.compression.every(x=>x===0)&&field.shear.every(x=>x===0));
      ok(field.reports.every(h=>!h.active));
      break;
    }
  });
