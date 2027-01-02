import test from 'node:test';
import {deepEqual,equal} from 'node:assert/strict';
import {BufferAttribute,BufferGeometry} from 'three';
import {bakeTerrainBatches,terrainBatches} from '../src/terrain-batches.js';

test('transferred ranges retain their anchors, ordering and per-view visibility state',t=>{
  const position=[],anchor=[],indices=[];
  for(let i=0;i<6;i++)for(let j=0;j<3;j++){
    position.push(i*10+2,1,j);
    anchor.push(i*10,0,0);
    indices.push(indices.length);
  }
  const source=Uint16Array.from(indices);
  const cells=bakeTerrainBatches(source,{position:Float32Array.from(position),anchor:Float32Array.from(anchor)});
  const packed=structuredClone(cells,{transfer:[cells.buffer]});
  const views=Array.from({length:2},()=>{
    // Nothing needs to read a vertex after baking these bounds.
    const g=new BufferGeometry().setIndex(new BufferAttribute(source.slice(),1));
    t.after(()=>g.dispose());
    const select=terrainBatches(g,packed);
    return {g,select};
  });
  const [{g,select},second]=views;
  const test={intersectsBox:box=>[0,10,30,40].some(x=>box.min.x<x&&box.max.x>x+2)};
  select(test);
  equal(g.drawRange.count,12);
  deepEqual([...g.index.array.slice(0,12)],[0,1,2,3,4,5,9,10,11,12,13,14]);
  const version=g.index.version;
  second.select({intersectsBox:()=>false});
  equal(second.g.drawRange.count,0);
  select(test);
  equal(g.index.version,version);
  select(null);
  deepEqual(g.index.array,source);
  equal(g.drawRange.count,source.length);
});
