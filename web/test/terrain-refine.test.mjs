import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {buildRings,onSphere,stride} from '../presentation/planet-rings.js';
import {refineTerrain} from '../src/terrain-refine.js';

const shape={half:8,levels:5,minStep:.5,radius:1800,
  height:(x,z)=>2*Math.sin(x*1.6)+Math.cos(z*1.3)};
const original=buildRings(shape);
const settings={...shape,firstLevel:1,lastLevel:3,splitsPerLevel:147};
const mesh=refineTerrain(original,settings);

function boundary(indices) {
  const edges=new Set();
  for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++) {
    const a=indices[i+k],b=indices[i+(k+1)%3];
    ok(a!==b);
    if(!edges.delete(b+','+a)) {
      ok(!edges.has(a+','+b));
      edges.add(a+','+b);
    }
  }
  return edges;
}

test('split edges are shared across culling blocks, all ring boundaries remain unchanged',()=>{
  const {annuli,vertices,centers,blockEnds,ringLength}=mesh;
  equal(centers,original.centers);
  deepEqual(vertices.subarray(0,original.vertices.length),original.vertices);
  const added=(vertices.length-original.vertices.length)/stride;
  ok(added>0 && added<=settings.splitsPerLevel*3);
  equal(annuli.length-original.annuli.length,added*6);
  let start=0;
  for(let l=0;l<shape.levels;l++) {
    const stop=blockEnds[l].at(-1);
    equal(blockEnds[l].length,original.ends.length);
    ok(stop-start<=ringLength+6*settings.splitsPerLevel);
    const before=original.annuli.subarray(l*ringLength,(l+1)*ringLength);
    const after=annuli.subarray(start,stop);
    if(!mesh.children[l])deepEqual(after,before);
    else {
      deepEqual(boundary(after),boundary(before));
      deepEqual(blockEnds[l],original.ends.map(i=>mesh.children[l][i/3]));
    }
    start=stop;
  }
  equal(start,annuli.length);
});

test('each new vertex samples the terrain, keeps upward unit normals and morphs onto the same parent face',()=>{
  const v=mesh.vertices;
  for(let l=settings.firstLevel;l<=settings.lastLevel;l++) {
    const offsets=mesh.children[l],step=shape.minStep*2**l;
    const point=i=>{
      const scale=2*shape.radius/(2*shape.radius+v[i+3]+v[i+1]);
      return [v[i]*scale,v[i+2]*scale];
    };
    for(let i=0;i<offsets.length-1;i++) {
      const first=l*mesh.ringLength+i*3;
      const [a,b,c]=Array.from(original.annuli.subarray(first,first+3),id=>id*stride);
      const [ax,az]=point(a),[bx,bz]=point(b),[cx,cz]=point(c);
      const det=(bx-ax)*(cz-az)-(bz-az)*(cx-ax);
      for(let j=offsets[i];j<offsets[i+1];j++) {
        const k=mesh.annuli[j]*stride;
        if(k<original.vertices.length)continue;
        equal(v[k+7],l);
        ok(Math.abs(Math.hypot(v[k+4],v[k+5],v[k+6])-1)<1e-6 && v[k+5]>0);
        const [x,z]=point(k);
        ok(Math.abs(v[k+3]-shape.height(x,z))<1e-5);
        const u=((x-ax)*(cz-az)-(z-az)*(cx-ax))/det;
        const w=((z-az)*(bx-ax)-(x-ax)*(bz-az))/det;
        ok(Math.min(u,w,1-u-w)>-2e-6);
        for(let t=8;t<15;t++) {
          const expected=(1-u-w)*v[a+t]+u*v[b+t]+w*v[c+t];
          ok(Math.abs(v[k+t]-expected)<Math.max(1,step)*1e-5);
        }
      }
    }
  }
});

test('asymmetric splits do not tilt a smooth ridge towards the largest triangle',()=>{
  // Axial ridges, diagonal bowl and saddle. The gradient of a quadratic
  // is exact under a centred difference at any spacing and orientation.
  for(const [a,b,c] of [[.1,0,0],[0,0,.1],[.08,.015,.075],[.023,.035,-.028]]){
    const grid={half:12,levels:4,minStep:.5,radius:6371000,
      height:(x,z)=>60+.38*x-.21*z+a*x*x+b*x*z+c*z*z};
    const source=buildRings(grid);
    const {vertices:v}=refineTerrain(source,{...grid,firstLevel:1,lastLevel:2,
      splitsPerLevel:220,passes:4,tolerance:.00001});
    ok(v.length>source.vertices.length);
    for(let k=source.vertices.length;k<v.length;k+=stride){
      const scale=2*grid.radius/(2*grid.radius+v[k+3]+v[k+1]);
      const x=v[k]*scale,z=v[k+2]*scale,dx=-.38-2*a*x-b*z,dz=.21-b*x-2*c*z;
      const s=1/Math.hypot(dx,1,dz);
      ok(Math.hypot(v[k+4]-dx*s,v[k+5]-s,v[k+6]-dz*s)<1e-5);
    }
  }
});

test('zero budget, planar heights and excluded elevations spend no triangle budget',()=>{
  const flat={...shape,height:(x,z)=>2*x-z};
  const data=buildRings(flat);
  deepEqual(refineTerrain(data,flat).annuli,data.annuli);
  for(const options of [{splitsPerLevel:0},{minElevation:5}])
    deepEqual(refineTerrain(original,{...settings,...options}).annuli,original.annuli);
  const coarse=refineTerrain(original,{...settings,firstLevel:4,lastLevel:4});
  for(let k=original.vertices.length;k<coarse.vertices.length;k+=stride)
    deepEqual(coarse.vertices.subarray(k,k+7),coarse.vertices.subarray(k+8,k+15));
});

test('empty angular bins give no extra priority to the four compass axes',()=>{
  // The inner rim of this plateau hides every one-metre bump on its
  // outer slopes. Only the midpoints have bumps, including the ones
  // just to one side of each axis and across the atan2 wrap.
  for(const half of [16,48]){
    const height=(x,z)=>120+(Math.max(Math.abs(x),Math.abs(z))>half*.75&&!Number.isInteger(x+z)?1:0);
    const grid={half,height,minStep:.5,levels:2,radius:6371000};
    const data=buildRings(grid);
    const mesh=refineTerrain(data,{...grid,passes:1,tolerance:.001});
    equal(mesh.vertices.length,data.vertices.length);
  }
});

test('a contour has its own absolute error budget and leaves the outer horizon intact',()=>{
  const options={...settings,firstLevel:3};
  const contour={firstLevel:1,elevation:0,band:.8,tolerance:.025,splitsPerLevel:78};
  const base=refineTerrain(original,options);
  const data=refineTerrain(original,{...options,contour});
  const extra=(data.vertices.length-base.vertices.length)/stride;
  ok(extra>0&&extra<=156);
  const stop=data.blockEnds[2].at(-1);
  equal(stop,original.ringLength*3+6*extra);
  // Two neighbouring rings have different indices for coincident knots.
  // Canonicalise them to check that no new boundary is exposed.
  function seams({vertices},ids){
    const seen=new Map();
    return boundary(ids.map(id=>{
      const key=vertices.slice(id*stride,id*stride+3).join();
      if(!seen.has(key))seen.set(key,seen.size);
      return seen.get(key);
    })).size;
  }
  equal(seams(data,data.annuli.subarray(0,stop)),seams(original,original.annuli.subarray(0,3*original.ringLength)));
  ok(data.coreEnds[3]-data.coreEnds[2]>original.coreLength);
  equal(seams(data,Uint32Array.from([...data.centers.subarray(data.coreEnds[2],data.coreEnds[3]),
    ...data.annuli.subarray(data.blockEnds[1].at(-1),stop)])),4*shape.half);
  deepEqual(data.vertices.subarray(original.vertices.length+extra*stride),base.vertices.subarray(original.vertices.length));
  for(const invalid of [{band:0},{tolerance:NaN},{splitsPerLevel:-1},{firstLevel:3},{elevation:Infinity},
    {lastLevel:1},{lastLevel:4.5},{lastLevel:5}])
    throws(()=>refineTerrain(original,{...options,contour:{...contour,...invalid}}),RangeError);
});

test('offshore refinement resolves bends in kilometre cells without touching the ring seams',()=>{
  // The full coast lies in the last ring. Use a known shore so this test
  // is independent of changes to regional elevation and river generation.
  const shore=z=>12000+215*Math.sin(z*.0028)+85*Math.sin(z*.006);
  const grid={half:16,levels:4,minStep:128,radius:6371000,height:(x,z)=>.05*(x-shore(z))};
  const source=buildRings(grid),start=3*source.ringLength;
  const contour={firstLevel:1,lastLevel:3,elevation:0,band:4,tolerance:.025,splitsPerLevel:200};
  function refine(passes,budget){
    const data=refineTerrain(source,{...grid,firstLevel:2,lastLevel:2,splitsPerLevel:budget,passes,contour});
    deepEqual(data.annuli.subarray(0,start),source.annuli.subarray(0,start));
    deepEqual(boundary(data.annuli.subarray(start)),boundary(source.annuli.subarray(start)));
    ok((data.annuli.length-source.annuli.length)/6<=Math.min(budget,contour.splitsPerLevel));
    return data;
  }
  function error({vertices:v,annuli:ids}){
    const at=(i,k)=>v[i+k]*(2*grid.radius)/(2*grid.radius+v[i+1]+v[i+3]);
    // Measure horizontal displacement at the midpoint of each waterline
    // segment, weighted by its length along the north/south axis.
    let area=0,distance=0;
    for(let i=start;i<ids.length;i+=3){
      let x,z;
      for(let k=0;k<3;k++){
        const a=ids[i+k]*stride,b=ids[i+(k+1)%3]*stride;
        if((v[a+3]>0)===(v[b+3]>0))continue;
        const t=v[a+3]/(v[a+3]-v[b+3]);
        const u=at(a,0)*(1-t)+at(b,0)*t,w=at(a,2)*(1-t)+at(b,2)*t;
        if(x===undefined){x=u;z=w;continue;}
        area+=Math.abs(w-z)*Math.abs((x+u)*.5-shore((z+w)*.5));
        distance+=Math.abs(w-z);
      }
    }
    ok(Math.abs(distance-32768)<.01);
    return area/distance;
  }
  const coarse=error(refine(2,220)),fine=error(refine(4,220));
  ok(fine<coarse*.7&&fine<26);
  refine(4,75);
  refine(4,0);
});

test('invalid charts, sampling and budgets fail before producing an invalid mesh',()=>{
  for(const options of [{half:4},{levels:1},{firstLevel:0},{lastLevel:5},{minStep:0},{tolerance:0},
    {passes:0},{splitsPerLevel:-1},{splitsPerLevel:1.5},{height:()=>NaN}])
    throws(()=>refineTerrain(original,{...settings,...options}),RangeError);
});

test('the mountain skyline approaches a dense terrain reference within a fixed triangle budget',async t=>{
  const {grid,elevation,eyeHeight}=await import('../examples/descent/site.js');
  const {refineRelief}=await import('../examples/descent/relief.js');
  const count=256,eye=elevation(0,0)+eyeHeight,spread=1.8/count;
  const direction=i=>(i+.5-count/2)*spread;
  // Reference independent of both triangle buffers. At each azimuth trace
  // the five belts from the eye on foot, at ~0.1% increments in distance.
  const reference=Array.from({length:count},(_,i)=>{
    const u=direction(i);
    let top=-Infinity;
    for(let d=768;d<=24576;d*=1.001) {
      const [,y,z]=onSphere(u*d,-d,elevation(u*d,-d),grid.radius);
      top=Math.max(top,(eye-y)/z);
    }
    return Math.atan(top/Math.hypot(u,1));
  });
  // Each projected edge is a straight line. The highest intersection of
  // those lines and each ray gives the silhouette of the actual mesh.
  function meanError({vertices:v,annuli:ids}) {
    const tops=new Float64Array(count).fill(-Infinity);
    for(let i=0;i<ids.length;i+=3)for(let k=0;k<3;k++) {
      const a=ids[i+k]*stride,b=ids[i+(k+1)%3]*stride;
      if(v[a+7]<10 || v[a+7]>14 || v[a+2]>=0 || v[b+2]>=0)continue;
      const x=-v[a]/v[a+2],z=-v[b]/v[b+2];
      if(x===z)continue;
      const y=(eye-v[a+1])/v[a+2],w=(eye-v[b+1])/v[b+2];
      const first=Math.max(0,Math.ceil(Math.min(x,z)/spread+count/2-.5));
      for(let j=first;j<count && direction(j)<=Math.max(x,z);j++)
        tops[j]=Math.max(tops[j],y+(w-y)*(direction(j)-x)/(z-x));
    }
    let error=0;
    for(let i=0;i<count;i++)error+=Math.abs(reference[i]-Math.atan(tops[i]/Math.hypot(direction(i),1)));
    return 1000*error/count;
  }
  const base=buildRings({...grid,height:elevation}),fine=refineRelief(base);
  const old=meanError(base),current=meanError(fine);
  const triangles=(fine.annuli.length-base.annuli.length)/3;
  t.diagnostic('mean absolute error (mrad) '+old.toFixed(3)+' -> '+current.toFixed(3)+', +'+triangles+' triangles');
  ok(current<2 && current<old*.3);
  ok(triangles<=47000);
});
