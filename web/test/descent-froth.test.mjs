import {test} from 'node:test';
import {ok,equal,deepEqual,notDeepEqual} from 'node:assert/strict';
import {createFroth} from '../examples/descent/froth.js';

function snapshot(froth){
  froth.update(true,720);
  const {drawRange:{count},attributes:{position}}=froth.mesh.geometry;
  return position.data.array.slice(0,count*position.data.stride);
}
const current=()=>({currentX:.28,currentZ:-.42});

test('entrained air follows the current and rises to the local free surface before bursting',()=>{
  const moving=createFroth({sample:current}),still=createFroth({sample:()=>({})});
  for(const f of [moving,still])f.emit(2,3,.018,.7,-.3,.14);
  const first=snapshot(moving);
  ok(first.length>100);
  ok(first.some((v,i)=>i%5===1&&v<-.02));
  for(let i=0;i<9;i++){
    moving.advance(1/60);
    still.advance(1/60);
  }
  const a=snapshot(moving),b=snapshot(still);
  equal(a.length,b.length);
  for(let i=0;i<a.length;i+=5){
    ok(Math.abs(a[i]-b[i]-.28*.15)<1e-6);
    ok(Math.abs(a[i+2]-b[i+2]+.42*.15)<1e-6);
    ok(a[i+1]<=0);
    ok(a[i+3]>0 && a[i+4]>0 && a[i+4]<=1);
  }
  for(const f of [moving,still]){
    for(let i=0;i<120;i++)f.advance(1/60);
    equal(snapshot(f).length,0);
    equal(f.mesh.visible,false);
    f.dispose();
  }
});

test('a redraw cannot advance, reseed or duplicate a bubble, and a seek clears the pool',()=>{
  const f=createFroth({sample:current});
  const emit=()=>f.emit(0,0,.002,2,1,.1);
  emit();
  const first=snapshot(f);
  f.update(false,540);
  equal(f.mesh.visible,false);
  deepEqual(snapshot(f),first);
  emit();
  notDeepEqual(snapshot(f).slice(first.length),first);
  f.reset();
  equal(snapshot(f).length,0);
  emit();
  deepEqual(snapshot(f),first);
  const allocation=f.mesh.geometry.attributes.position.data.array;
  for(let i=0;i<300;i++)f.emit(i,0,.01,1,1,.1);
  const data=snapshot(f);
  equal(allocation,f.mesh.geometry.attributes.position.data.array);
  ok(data.length<=allocation.length&&data.every(Number.isFinite));
  equal(f.mesh.geometry.attributes.position.data.updateRanges.length,1);
  f.dispose();
});

test('a local cross-current bends a bubble strand even when both ends are stationary',()=>{
  // A narrow current crosses the centre of this deterministic strand.
  const moving=createFroth({sample:x=>({currentX:0,currentZ:Math.abs(x-.51)<.02?.9:0})});
  const still=createFroth({sample:()=>({})});
  for(const f of [moving,still]){
    f.emit(.5,0,.002,1.3,0,.1);
    f.advance(1/60);
  }
  const a=snapshot(moving),b=snapshot(still);
  equal(a.length,b.length);
  let min=Infinity,max=0;
  for(let i=0;i<a.length;i+=5){
    const dz=Math.abs(a[i+2]-b[i+2]);
    min=Math.min(min,dz);
    max=Math.max(max,dz);
    equal(a[i+1],b[i+1]);
  }
  ok(max>.01&&max-min>.005);
  moving.dispose();
  still.dispose();
});

test('surface motion changes entrainment depth and only velocity differences disperse the raft',t=>{
  function pocket(vertical){
    const f=createFroth({sample:(x,z)=>({vertical:vertical(x,z)})});
    t.after(()=>f.dispose());
    f.emit(.5,0,.002,1.3,0,.1);
    const start=snapshot(f);
    f.advance(1/60);
    const next=snapshot(f);
    equal(next.length,start.length);
    return {start,next};
  }
  const {start,next}=pocket(()=>0);
  const up=pocket(()=>.5).next,down=pocket(()=>-.5).next;
  const choppy=pocket(x=>4*(x-.5)).next;
  let submerged=0,moved=0;
  for(let i=0;i<next.length;i+=5){
    equal(start[i],next[i]);
    equal(start[i+2],next[i+2]);
    equal(next[i],up[i]);
    equal(next[i+2],down[i+2]);
    equal(next[i+3],start[i+3]);
    ok(next[i+4]<start[i+4]);
    ok(up[i+1]<=next[i+1]&&next[i+1]<=down[i+1]&&down[i+1]<=0);
    if(next[i+1]<-.01){
      submerged++;
      ok(up[i+1]<down[i+1]);
    }
    moved+=Math.hypot(choppy[i]-next[i],choppy[i+2]-next[i+2]);
  }
  ok(submerged>0&&moved>.001);
});
