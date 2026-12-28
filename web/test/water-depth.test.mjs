import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {bakeWaterDepth} from '../src/water-depth.js';
import {buildRings,stride} from '../presentation/planet-rings.js';
import {createFooting} from '../examples/descent/footing.js';
import {elevation,grid} from '../examples/descent/site.js';

const plane=(x,z)=>.25*x+.5*z-1;
const corners=[-8,-8,8,-8,8,8,-8,8];
const vertices=[];
for(let i=0;i<corners.length;i+=2) {
  const x=corners[i],z=corners[i+1];
  vertices.push(x,plane(x,z),z);
}
const chart={vertices,indices:[0,1,2,2,3,0],stride:3,size:16,near:8,far:16,limit:4};

test('both depth channels project texel centres, clip at the shore and saturate at the depth limit',()=>{
  const {size,near,far,limit}=chart;
  const pixels=bakeWaterDepth(chart);
  ok(pixels instanceof Uint8Array);
  equal(pixels.length,2*size*size);
  for(let layer=0;layer<2;layer++) {
    const step=(layer?far:near)/size;
    for(let j=0;j<size;j++)for(let i=0;i<size;i++) {
      const h=plane((i+.5-size/2)*step,(j+.5-size/2)*step);
      const expected=Math.sqrt(Math.min(1,Math.max(0,-h/limit)));
      equal(pixels[2*(i+size*j)+layer],Math.round(expected*255));
    }
  }
  // Opposite winding and diagonal, with a degenerate triangle on the seam.
  deepEqual(bakeWaterDepth({...chart,indices:[3,2,1,1,1,3,3,1,0]}),pixels);
});

test('the lake bed agrees with the uncollapsed walking mesh across the shore and folded 2:1 seams',()=>{
  // Original rings 5 through 9 cover the 24–768 m band. The central cap is
  // dry and the mountain refinement starts outside this band.
  const bands={...grid,minStep:grid.minStep*2**5,levels:5};
  const mesh=buildRings({...bands,height:elevation});
  const heightAt=createFooting(bands,mesh),lod={level:0,blend:1};
  const size=1024,near=384,far=10240,limit=144;
  const pixels=bakeWaterDepth({vertices:mesh.vertices,indices:mesh.annuli,stride,
    heightOffset:3,size,near,far,limit});
  // Follow the lake down to the near/far overlap and continue past the next
  // two far-ring joins. Scan both sides of the centreline and every row.
  for(let layer=0;layer<2;layer++) {
    const step=(layer?far:near)/size;
    for(let j=0;j<size;j++) {
      const z=(j+.5-size/2)*step;
      if(z> -39||z< -460)continue;
      for(let i=0;i<size;i++) {
        const x=(i+.5-size/2)*step;
        if(Math.abs(x)>14)continue;
        // Collision Y is relative to the tangent plane. Depth is relative
        // to the curved lake surface, which drops away from that plane.
        const bed=heightAt(x,z,lod)+(x*x+z*z)/(2*grid.radius);
        ok(Number.isFinite(bed));
        const depth=Math.max(0,Math.min(limit,-bed));
        const value=pixels[2*(i+size*j)+layer];
        ok(Math.abs(value-255*Math.sqrt(depth/limit))<=.5,'Depth mismatch at '+x+', '+z);
      }
    }
  }
});

test('invalid water chart dimensions and incomplete records are rejected',()=>{
  for(const change of [{size:1},{size:4097},{size:7.5},{stride:2},{heightOffset:3},
    {near:0},{near:chart.far},{far:Infinity},{limit:0},{limit:NaN},
    {vertices:vertices.slice(1)},{indices:[0,1]}])
    throws(()=>bakeWaterDepth({...chart,...change}),RangeError);
});
