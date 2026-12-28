import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {buildRings,stride} from '../presentation/planet-rings.js';
import {refineTerrain} from '../src/terrain-refine.js';
import {grid} from '../examples/descent/site.js';
import {terrainJob} from '../examples/descent/geography.js';
import {createFooting} from '../examples/descent/footing.js';

test('inland diagonals reduce off-centre height error within the 4,800 knot allowance',t=>{
  const height=(x,z)=>85+9*Math.sin(x*.091+z*.074)+2*Math.cos(x*.21-z*.017);
  const original=buildRings({...grid,height});
  let prefix;
  const {data}=terrainJob('mesh',{height},{},local=>{prefix=local;});
  const ground=createFooting(grid,data),coarse=createFooting(grid,original);
  const near=createFooting({...grid,levels:prefix.levels},prefix);
  const lod={level:0,blend:1},n=new Float64Array(3),m=new Float64Array(3);
  equal(data.blockEnds[6].at(-1),7*data.ringLength);
  for(let level=7;level<=9;level++){
    const added=(data.blockEnds[level].at(-1)-data.blockEnds[level-1].at(-1)-data.ringLength)/6;
    ok(added>0&&added<=1600);
    // Compare against the analytic surface away from either diagonal.
    // The test probes are not candidates for midpoint subdivision.
    const step=grid.minStep*2**level;
    let before=0,after=0;
    for(let i=-48;i<48;i+=2)for(let j=-48;j<48;j+=2){
      const x=step*(i+.33),z=step*(j+.56);
      if(Math.max(Math.abs(x),Math.abs(z))<24*step)continue;
      const expected=height(x,z)-(x*x+z*z)/(2*grid.radius);
      const y=ground(x,z,lod,n);
      equal(near(x,z,lod,m),y);
      deepEqual(m,n);
      before+=(coarse(x,z,lod)-expected)**2;
      after+=(y-expected)**2;
    }
    t.diagnostic('level '+level+' RMS ratio '+Math.sqrt(after/before).toFixed(3));
    ok(after<.9*before);
  }
});

test('the inland pass spends no contour or skyline splits and skips flat cells',()=>{
  const shape={half:12,levels:5,minStep:1,radius:grid.radius};
  const contour={firstLevel:1,elevation:0,band:2,tolerance:.025,splitsPerLevel:40};
  const height=(x,z)=>.4*x+2*Math.sin(x*.28+z*.21);
  const settings={...shape,firstLevel:3,lastLevel:4,splitsPerLevel:36,height,contour};
  const original=buildRings(settings);
  const baseline=refineTerrain(original,settings);
  const refine=landSplitsPerLevel=>refineTerrain(original,{...settings,contour:{...contour,landSplitsPerLevel}});
  const mesh=refine(80);
  const extra=(mesh.vertices.length-baseline.vertices.length)/stride;
  ok(extra>0&&extra<=80);
  equal(mesh.annuli.length-baseline.annuli.length,extra*6);
  deepEqual(mesh.centers,baseline.centers);
  // All shore knots precede the inland pass of the last local level.
  // The skyline follows it and must have exactly the original samples.
  const end=baseline.blockEnds[2].at(-1);
  const cut=original.vertices.length+(end-3*original.ringLength)/6*stride;
  deepEqual(mesh.vertices.subarray(0,cut),baseline.vertices.subarray(0,cut));
  deepEqual(mesh.vertices.subarray(cut+extra*stride),baseline.vertices.subarray(cut));
  for(const n of [-1,.5,Infinity])throws(()=>refine(n),RangeError);
  const flat=buildRings({...shape,height:()=>45});
  const plane=refineTerrain(flat,{...settings,splitsPerLevel:0,contour:{...contour,landSplitsPerLevel:80},
    height(){throw Error('flat land needs no centre samples');}});
  deepEqual(plane.annuli,flat.annuli);
});
