import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {BufferAttribute,BufferGeometry,Vector3} from 'three';
import {fragmentShell} from '../examples/descent/fragments.js';
import {createPebbles} from '../examples/descent/pebbles.js';
import {bakeTerrainBatches,terrainBatches} from '../src/terrain-batches.js';

const flat=()=>2;
const stride={x:0,z:0,yaw:0,roll:.5,elapsed:1,force:900,impulse:128,material:'rock',vx:2,vz:0};
function fixture(radius=.012){
  const vertices=[],roots=[],soil=[],triangles=[];
  // A loose stone beside a clod, an immobile block and another stone
  // outside the footprint. Same packed shell as the grove.
  for(const [x,r,earth] of [[0,radius,0],[.01,.018,1],[0,.12,0],[1,.03,0]]){
    const base=soil.length;
    for(const i of fragmentShell(5))triangles.push(i+base);
    for(let i=0;i<12;i++){
      const a=i*2*Math.PI/5,d=i>=10?0:r;
      vertices.push(x+d*Math.cos(a),2+(i<5||i===10?.4:-.4)*r,d*Math.sin(a));
      roots.push(x,2,0);
      soil.push(earth);
    }
  }
  const index=Uint16Array.from(triangles);
  const buffers={position:Float32Array.from(vertices),anchor:Float32Array.from(roots),earth:Uint8Array.from(soil)};
  buffers.normal=Float32Array.from(vertices,(_,i)=>Number(i%3===1));
  buffers.tint=new Float32Array(vertices.length).fill(.25);
  const baked={buffers,index,cells:bakeTerrainBatches(index,buffers)};
  const geometry=new BufferGeometry().setIndex(new BufferAttribute(index.slice(),1));
  const pebbles=createPebbles(geometry,baked,flat,new Vector3(0,1,0));
  const select=terrainBatches(geometry,pebbles.cells);
  return {pebbles,baked,geometry,select,position:geometry.attributes.position};
}

test('the tangential pulse respects shoe direction, pressure, size, drag and footprint',()=>{
  function slide(load,r){
    const {pebbles}=fixture(r);
    pebbles.onLoad({...stride,...load});
    pebbles.update(2);
    equal(pebbles.stats().active,0);
    return pebbles.stats().last?.x??0;
  }
  const travel=slide({});
  ok(travel>.06&&travel<.6);
  equal(slide({vx:-2}),-travel);
  for(const less of [slide({force:350}),slide({impulse:35}),slide({material:'grass'}),
      slide({depth:.015}),slide({},.052)])ok(less>0&&less<travel);
  for(const noSlip of [{standing:true},{refresh:true},{force:0},{impulse:0},{material:'snow'},
      {vx:0},{x:.1},{z:.18}])equal(slide(noSlip),0);
  ok(slide({z:.1,roll:.12})>slide({z:.1,roll:.86}));
});

test('sliding updates only the touched shell and its culling box, preserving the shared bake',()=>{
  const {pebbles,baked,geometry,select,position}=fixture();
  const original=structuredClone(baked);
  equal(pebbles.stats().count,2);
  const visible={intersectsBox:box=>box.min.x>.02&&box.max.x<.85};
  select(visible);
  equal(geometry.drawRange.count,0);
  const groundAt=x=>1.995-.24*x;
  pebbles.onLoad({...stride,groundAt,force:1650,impulse:190,vx:4.6});
  pebbles.update(1.05);
  pebbles.update(2);
  const {last:{x,y},moved}=pebbles.stats();
  equal(moved,1);
  equal(y,groundAt(x));
  const {normal,tint}=geometry.attributes;
  ok(Math.abs(normal.getX(0))>.01);
  ok(Math.abs(normal.getX(0)**2+normal.getY(0)**2-1)<1e-6);
  ok(tint.array.every(Number.isFinite));
  const box=pebbles.cells;
  ok(box[2]<y&&box[5]>y);
  for(let i=0;i<36;i++){
    const axis=i%3;
    ok(box[axis+1]<=position.array[i]&&position.array[i]<=box[axis+4]);
  }
  // Opposite poles retain the original shell thickness while tumbling.
  const a=new Vector3().fromBufferAttribute(position,10),b=new Vector3().fromBufferAttribute(position,11);
  ok(Math.abs(a.distanceTo(b)-.8*.012)<1e-6);
  deepEqual(normal.updateRanges,position.updateRanges);
  deepEqual(tint.updateRanges,position.updateRanges);
  deepEqual(position.updateRanges,[{start:0,count:36}]);
  deepEqual(position.array.subarray(36),baked.buffers.position.subarray(36));
  select(visible);
  equal(geometry.drawRange.count,60);
  deepEqual(geometry.index.array.subarray(0,60),baked.index.subarray(0,60));
  position.onUploadCallback();
  const version=position.version;
  pebbles.update(100);
  equal(position.version,version);
  // A second shoe can reach the same pebble after it crosses a bin.
  ok(x>.25,String(x));
  pebbles.onLoad({...stride,x,elapsed:101,vx:-2,groundAt});
  pebbles.update(102);
  ok(pebbles.stats().last.x<x);
  deepEqual(position.updateRanges,[{start:0,count:36}]);
  deepEqual(baked,original);
});

test('a change of cadence or a relight during motion gives the same resting position',()=>{
  const a=fixture(),b=fixture(),c=fixture();
  for(const f of [a,b])f.pebbles.onLoad(stride);
  for(let i=0;i<6;i++)a.pebbles.update(1+i/60);
  equal(a.pebbles.stats().active,1);
  c.pebbles.restore(JSON.parse(JSON.stringify(a.pebbles.snapshot())),flat);
  deepEqual(c.position.array,a.position.array);
  for(let i=6;i<=60;i++)a.pebbles.update(1+i/60);
  for(const f of [b,c]){
    f.pebbles.update(2);
    deepEqual(f.pebbles.snapshot(),a.pebbles.snapshot());
    deepEqual(f.position.array,a.position.array);
  }
});

test('a standing correction follows compaction without a kick, and restoring an empty history resets the bake',()=>{
  const {pebbles,position,baked}=fixture();
  pebbles.onLoad({...stride,standing:true,depth:.01,groundAt:()=>1.99});
  pebbles.update(1);
  equal(pebbles.stats().active,0);
  equal(position.getX(0),baked.buffers.position[0]);
  ok(Math.abs(position.getY(0)-baked.buffers.position[1]+.01)<1e-6);
  const resumed=fixture();
  resumed.pebbles.restore(JSON.parse(JSON.stringify(pebbles.snapshot())));
  deepEqual(resumed.position.array,position.array);
  pebbles.restore([]);
  deepEqual(position.array,baked.buffers.position);
  deepEqual(pebbles.cells,baked.cells);
  equal(pebbles.stats().moved,0);
});

test('a later visit resumes a live stone on a fresh clock and rejects damaged poses',()=>{
  const moving=fixture(),other=fixture();
  moving.pebbles.onLoad({...stride,elapsed:456});
  moving.pebbles.update(456+1/60);
  const saved=moving.pebbles.snapshot();
  ok(moving.pebbles.moving);
  other.pebbles.restore(saved.map(s=>({...s,q:[1,0,0]})));
  equal(other.pebbles.snapshot().length,0);
  other.pebbles.restore(saved,undefined,0);
  ok(other.pebbles.moving);
  other.pebbles.update(.9);
  equal(other.pebbles.moving,false);
  moving.pebbles.update(457);
  deepEqual(other.position.array,moving.position.array);
});
