import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {buildRings,selectRings,stride} from '../presentation/planet-rings.js';
import {createFooting} from '../examples/descent/footing.js';
import {elevation,eyeHeight,grid} from '../examples/descent/site.js';

// A small curved patch with non-planar cells. The surface height differs
// both from a bilinear sample and from the pre-projection elevation field.
function patch() {
  const shape={half:6,levels:4,minStep:.5,radius:55};
  const height=(x,z)=>1.2*Math.sin(x*.74+z*.51)+Math.cos(z*1.9)-.23*Math.sin(x*z);
  const mesh=buildRings({...shape,height});
  return {shape,mesh,ground:createFooting(shape,mesh)};
}

// Pick a known point on a rendered triangle directly from the packed
// attributes. This requires neither a cell lookup nor a ray intersection.
function point(vertices,indices,first,lod,weights,attribute=0) {
  const p=[0,0,0];
  for(let i=0;i<3;i++) {
    const k=indices[first+i]*stride;
    const t=vertices[k+7]===lod.level?lod.blend:1;
    for(let axis=0;axis<3;axis++) {
      const parent=vertices[k+8+attribute+axis];
      p[axis]+=weights[i]*(parent+t*(vertices[k+attribute+axis]-parent));
    }
  }
  return p;
}

test('foot contacts and shading read the same morphed triangle',()=>{
  const {mesh,ground}=patch(),{vertices,annuli,ringLength}=mesh;
  const slope=new Float64Array(3),weights=[.18,.55,.27];
  for(const blend of [.16,.62,1]){
    const lod={level:1,blend};
    for(let i=ringLength;i<3*ringLength;i+=9){
      const [x,y,z]=point(vertices,annuli,i,lod,weights);
      const expected=point(vertices,annuli,i,lod,weights,4);
      ok(Math.abs(ground(x,z,lod,slope)-y)<1e-8);
      ok(slope.every((n,j)=>Math.abs(n-expected[j])<1e-8));
    }
  }
});

function check(ground,[x,y,z],lod,epsilon=1e-8) {
  const h=ground(x,z,lod);
  ok(Math.abs(h-y)<epsilon,`level ${lod.level} at ${x},${z}: ${h} vs ${y}`);
}

test('footing follows every triangle of the active centre, morphing ring and fixed outer rings',()=>{
  const {shape,mesh,ground}=patch();
  for(let level=0;level<shape.levels;level++) for(const blend of [0,.16,.5,.89,1]) {
    const lod={level,blend};
    for(const [indices,start,end] of [
      [mesh.annuli,level*mesh.ringLength,mesh.annuli.length],
      [mesh.centers,level*mesh.coreLength,(level+1)*mesh.coreLength],
    ]) {
      for(let k=start;k<end;k+=3)
        check(ground,point(mesh.vertices,indices,k,lod,[.19,.54,.27]),lod);
    }
  }
});

test('footing can reuse a detached chart topology and follows reordered triangles on a new site',()=>{
  const {shape,mesh}=patch();
  const moved=structuredClone(mesh,{transfer:[mesh.annuli.buffer,mesh.centers.buffer]});
  const previous=createFooting(shape,moved),lod={level:0,blend:.46};
  const next=structuredClone(moved);
  for(const [indices,n] of [[next.centers,next.coreLength],[next.annuli,next.ringLength]]){
    const first=indices.slice(0,n/2);
    indices.copyWithin(0,n/2,n);
    indices.set(first,n/2);
  }
  const ground=createFooting(shape,next);
  for(const [indices,n] of [[next.centers,next.coreLength],[next.annuli,next.ringLength]]){
    for(let i=0;i<n;i+=3){
      const p=point(next.vertices,indices,i,lod,[.14,.33,.53]);
      check(ground,p,lod);
      check(previous,p,lod);
    }
  }
});

test('folded 2:1 edges, corners and both sides of each seam have a continuous walking surface',()=>{
  const {mesh,ground,shape:{half,levels}}=patch();
  const width=2*half+1, count=width*width;
  for(let l=0;l<levels-1;l++) {
    const offset=l*count;
    const edge=(x,z)=>offset+(z+half)*width+x+half;
    for(let j=-half;j<half;j+=2) {
      let x=-half,z=j,dx=0,dz=2;
      for(let side=0;side<4;side++) {
        const a=edge(x,z),b=edge(x+dx,z+dz);
        const ids=[a,b,b];
        for(const t of [0,.25,.5,.75,1]) {
          const lod={level:l,blend:.27};
          const p=point(mesh.vertices,ids,0,lod,[1-t,t,0]);
          check(ground,p,lod);
          check(ground,p,{level:l+1,blend:1});
          // Crossing in either direction must not fall through the mesh.
          for(const d of [1-1e-6,1+1e-6])
            check(ground,[p[0]*d,p[1],p[2]*d],lod,.0001);
        }
        [x,z,dx,dz]=[-z,x,-dz,dx];
      }
    }
  }
});

test('the parent centre takes over the same ground when the fine blend reaches zero',()=>{
  const {shape,mesh,ground}=patch();
  for(let l=0;l<shape.levels-1;l++) {
    const fine={level:l,blend:0},parent={level:l+1,blend:1};
    for(let k=(l+1)*mesh.coreLength;k<(l+2)*mesh.coreLength;k+=3) {
      const p=point(mesh.vertices,mesh.centers,k,parent,[.16,.47,.37]);
      check(ground,p,parent);
      // Parent edge midpoints stored on the child round to float32.
      check(ground,p,fine,.000003);
    }
  }
});

test('the actual Nadir trail, forest and submerged coast use the drawn local mesh at walking resolutions',()=>{
  const mesh=buildRings({...grid,height:elevation}),ground=createFooting(grid,mesh);
  for(const focal of [156,353,707,1060]) {
    const lod=selectRings(grid.levels,grid.minStep,eyeHeight,focal);
    equal(Math.fround(ground(0,0,lod)),Math.fround(elevation(0,0)));
    ok(ground(0,-64,lod)<0);
    for(let level=lod.level;level<=14;level++) {
      for(let k=level*mesh.ringLength;k<(level+1)*mesh.ringLength;k+=3*107)
        check(ground,point(mesh.vertices,mesh.annuli,k,lod,[.33,.26,.41]),lod);
    }
  }
});

test('a point outside the projected chart cannot fall back to a nominal grid cell',()=>{
  const {shape,mesh,ground}=patch();
  const lod={level:0,blend:1};
  const edge=shape.half*shape.minStep*2**(shape.levels-1);
  // Curvature pulls the last row inward, so even this nominal endpoint
  // is outside. More distant and non-finite probes fail closed as well.
  for(const coordinate of [-edge,edge,2*edge,-Infinity,Infinity,NaN]) {
    equal(ground(coordinate,0,lod),-Infinity);
    equal(ground(0,coordinate,lod),-Infinity);
  }
  const last=mesh.annuli.length-3;
  check(ground,point(mesh.vertices,mesh.annuli,last,lod,[.2,.3,.5]),lod);
});

test('collision follows each refined face, including blends and the unchanged levels beyond it',async()=>{
  const {refineTerrain}=await import('../src/terrain-refine.js');
  const shape={half:8,levels:5,minStep:.5,radius:1800};
  const height=(x,z)=>2*Math.sin(x*1.6)+Math.cos(z*1.3);
  const mesh=refineTerrain(buildRings({...shape,height}),{...shape,height,firstLevel:1,lastLevel:3});
  const ground=createFooting(shape,mesh);
  ok(mesh.children[1].at(-1)-mesh.children[1][0]>mesh.ringLength);
  for(let level=0;level<shape.levels;level++)for(const blend of [0,.38,1]) {
    const lod={level,blend};
    const first=level?mesh.blockEnds[level-1].at(-1):0;
    for(let i=first;i<mesh.annuli.length;i+=3)
      check(ground,point(mesh.vertices,mesh.annuli,i,lod,[.19,.54,.27]),lod);
  }
});

test('stitched shoreline and replacement caps use the same positions throughout the handoff',async()=>{
  const {refineTerrain}=await import('../src/terrain-refine.js');
  const shape={half:8,levels:5,minStep:.5,radius:1800,height:(x,z)=>2*Math.sin(x*1.6)+Math.cos(z*1.3)};
  const mesh=refineTerrain(buildRings(shape),{...shape,firstLevel:3,lastLevel:3,
    contour:{firstLevel:1,elevation:0,band:2,tolerance:.025,splitsPerLevel:90}});
  const ground=createFooting(shape,mesh);
  ok(mesh.coreChildren[2]);
  for(let level=0;level<shape.levels;level++)for(const blend of [0,.38,1]){
    const lod={level,blend};
    for(const [ids,first,last] of [
      [mesh.annuli,level?mesh.blockEnds[level-1].at(-1):0,mesh.annuli.length],
      [mesh.centers,mesh.coreEnds[level],mesh.coreEnds[level+1]]
    ])for(let i=first;i<last;i+=3)
      check(ground,point(mesh.vertices,ids,i,lod,[.19,.54,.27]),lod);
  }
});
