import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {buildRings, gridIndices, onSphere, selectRings, stride} from '../presentation/planet-rings.js';

const radius = 6_371_000;

test('the site stays tangent at centimetre scale and projects onto the same sphere beyond the horizon', () => {
  for (const [x,z,h] of [[0,0,.01], [.01,-.02,0], [1,-.6,1.7], [-13500,9200,-220],
    [2*radius,0,0], [-3*radius,2*radius,7850]]) {
    const [X,Y,Z] = onSphere(x,z,h,radius);
    ok(Math.abs(Math.hypot(X,Y+radius,Z) - (radius+h)) < 1e-8);
    // Project back from the opposite pole, on the sphere of radius R+h.
    const k = 2*radius/(2*radius+h+Y);
    ok(Math.abs(X*k-x) < 1e-8 && Math.abs(Z*k-z) < 1e-8);
  }
  equal(onSphere(0,0,.01,radius)[1], .01);
  const sag = -onSphere(.01,0,0,radius)[1];
  ok(Math.abs(sag*2*radius - .01**2) < 1e-18);
});

test('the selected spacing follows the projected pixel width at the site, including changes in focal length', () => {
  const min = 1/32, levels = 24;
  for (const focal of [320,768,1920]) {
    const choose = (height,f=focal) => selectRings(levels,min,height,f);
    deepEqual(choose(.01), {level:0, spacing:min, blend:1});
    deepEqual(choose(1e9), {level:23, spacing:min*2**23, blend:1});
    for (let height=1.7; height<14e6; height*=1.23) {
      const {level,spacing,blend} = choose(height);
      const pixels = spacing*focal/height;
      if (level>0) ok(pixels <= 12);
      if (level<levels-1) ok(pixels > 6);
      if (level>0 && level<levels-1) {
        const zoom = choose(height,2*focal);
        equal(zoom.spacing,spacing/2);
        ok(Math.abs(zoom.blend-blend) < 1e-12);
      }
      deepEqual(selectRings(levels,min,height,focal,6),choose(height,2*focal));
    }
  }
});

test('each octave eases to the parent surface before its index buffer takes over', () => {
  const at = power => selectRings(24,1/32,2**(power+1),768);
  for (let level=0; level<23; level++) {
    const start = at(level);
    equal(start.level,level);
    equal(start.blend,1);
    ok(Math.abs(at(level+.5).blend-.5) < 1e-12);
    let previous = start.blend;
    for (let i=1; i<128; i++) {
      const {level:current,blend} = at(level+i/128);
      equal(current,level);
      ok(blend < previous && blend >= 0);
      previous = blend;
    }
    // Both endpoints have zero derivative, even at the last handoff.
    ok(1-at(level+1e-5).blend < 4e-10);
    ok(at(level+1-1e-5).blend < 4e-10);
    deepEqual(at(level+1),{level:level+1, spacing:2*start.spacing, blend:1});
  }
});

test('the only unmatched triangle edges are the exact seams with the centre and the next ring', () => {
  for (const half of [4,6,8,14,48]) {
    const {core,ring,ends} = gridIndices(half), width=2*half+1, count=width**2;
    equal(ends.length,12);
    equal(ends.at(-1),ring.length);
    ends.forEach((end,i) => ok(end%3===0 && end>(ends[i-1]??0)));
    const index = (x,z) => (z+half)*width + x+half;
    const x = i => i%width, z = i => Math.floor(i/width);
    const edge = (a,b) => a*count+b;
    for (const indices of [core,ring]) {
      const edges = new Set(), expected = new Set();
      function border(r,step,inside) {
        // Walk one side and turn through all four. An inner boundary runs backwards.
        for (let i=-r; i<r; i+=step) {
          let a=-r, b=i, c=-r, d=i+step;
          for (let turn=0; turn<4; turn++) {
            const u=index(a,b), v=index(c,d);
            expected.add(inside ? edge(v,u) : edge(u,v));
            [a,b,c,d]=[b,-a,d,-c];
          }
        }
      }
      border(half/2,1,indices===ring);
      if (indices===ring) border(half,2,false);
      let twiceArea=0;
      for (let i=0; i<indices.length; i+=3) {
        const a=indices[i], b=indices[i+1], c=indices[i+2];
        const up = (z(b)-z(a))*(x(c)-x(a)) - (x(b)-x(a))*(z(c)-z(a));
        ok(up>0);
        twiceArea+=up;
        for (const [u,v] of [[a,b],[b,c],[c,a]]) {
          ok(Number.isInteger(u) && u>=0 && u<count);
          ok(!edges.has(edge(u,v)));
          edges.add(edge(u,v));
        }
      }
      equal(twiceArea,(indices===core ? 2 : 6)*half**2);
      for (const e of edges) {
        const reverse = edge(e%count,Math.floor(e/count));
        if (!edges.has(reverse)) ok(expected.delete(e),'unmatched edge or T-junction');
      }
      equal(expected.size,0);
    }
  }
});

test('each slice of the packed buffers is the grid at its own scale, up to the coarsest level', () => {
  const half=4, levels=24, width=2*half+1, count=width**2;
  const height = (x,z) => 3 + .2*Math.sin(x) - .1*Math.cos(z);
  const {vertices,annuli,centers,ends} = buildRings({half,levels,radius,minStep:1/32,height});
  const grid = gridIndices(half);
  equal(vertices.length,count*levels*stride);
  deepEqual(ends,grid.ends);
  for (const [buffer,indices] of [[annuli,grid.ring],[centers,grid.core]]) {
    equal(buffer.length,indices.length*levels);
    for (let level=0; level<levels; level++) {
      const step = 2**level/32;
      for (const [i,id] of indices.entries()) equal(buffer[level*indices.length+i],level*count+id);
      for (const id of new Set(indices)) {
        const x=(id%width-half)*step, z=(Math.floor(id/width)-half)*step, h=height(x,z);
        const offset=(level*count+id)*stride;
        deepEqual([...vertices.subarray(offset,offset+4)],[...onSphere(x,z,h,radius),h].map(Math.fround));
        if (level===levels-1)
          deepEqual(vertices.subarray(offset,offset+7),vertices.subarray(offset+8,offset+15));
      }
    }
  }
});

test('every fine triangle morphs exactly onto a single parent triangle, including height and lighting', () => {
  const half=6, levels=4, width=2*half+1, count=width**2;
  // A non-planar saddle distinguishes the two diagonals and a four-corner average.
  const height = (x,z) => .17*x*z + Math.sin(x+z);
  const {vertices,annuli,centers,ringLength,coreLength} = buildRings({half,levels,radius,minStep:.25,height});
  const key = (a,b,c) => [a,b,c].sort((x,y)=>x-y).join(',');
  for (let level=levels-2; level>=0; level--) {
    const parent = new Set();
    for (let i=(level+1)*coreLength; i<(level+2)*coreLength; i+=3)
      parent.add(key(centers[i],centers[i+1],centers[i+2]));
    const at = (x,z) => (level+1)*count + (z+half)*width + x+half;
    for (const [indices,length] of [[centers,coreLength],[annuli,ringLength]]) {
      for (let i=level*length; i<(level+1)*length; i+=3) {
        const points = Array.from(indices.subarray(i,i+3), id => {
          equal(Math.floor(id/count),level);
          equal(vertices[id*stride+7],level);
          return {id,x:(id%width-half)/2,z:(Math.floor(id%count/width)-half)/2};
        });
        // The centroid selects the containing coarse cell and side of its diagonal.
        const mx = points.reduce((s,p)=>s+p.x,0)/3, mz = points.reduce((s,p)=>s+p.z,0)/3;
        const x = Math.floor(mx), z = Math.floor(mz), lower = mx-x > mz-z;
        const a=at(x,z), b=lower ? at(x+1,z) : at(x,z+1), c=at(x+1,z+1);
        ok(parent.has(key(a,b,c)));
        for (const p of points) {
          const u=p.x-x, v=p.z-z;
          const [wa,wb,wc] = lower ? [1-u,u-v,v] : [1-v,v-u,u];
          ok(wa>=0 && wb>=0 && wc>=0,'a fine triangle crosses a coarse edge');
          for (let k=0; k<7; k++) {
            const value = Math.fround(wa*vertices[a*stride+k]+wb*vertices[b*stride+k]+wc*vertices[c*stride+k]);
            equal(vertices[p.id*stride+8+k],value);
            // Both endpoints match the neighbour, so every intermediate blend matches too.
            if (Math.max(Math.abs(p.x),Math.abs(p.z))===half/2) equal(vertices[p.id*stride+k],value);
          }
        }
      }
    }
  }
});

test('stitching the outside edge does not bias the normal on the next row', () => {
  const half=4, width=2*half+1;
  for (const height of [(x,z)=>z*z,(x,z)=>x*x]) {
    const {vertices} = buildRings({half,levels:2,radius,minStep:1,height});
    for (let x=1-half; x<half; x++) for (let z=1-half; z<half; z++) {
      const i=((z+half)*width+x+half)*stride;
      const dx=(height(x-1,z)-height(x+1,z))/2, dz=(height(x,z-1)-height(x,z+1))/2;
      const n=Math.hypot(dx,1,dz);
      deepEqual([...vertices.subarray(i+4,i+7)],[dx/n,1/n,dz/n].map(Math.fround));
    }
  }
});

test('centimetre slopes remain constant at altitude across knots, folds and parent morphs',()=>{
  for(const [a,b] of [[.013,.028],[.573,-.092],[-1.327,.437]]){
    const grid={half:8,levels:4,minStep:1/32,radius,height:(x,z)=>5214+a*x+b*z};
    const packed=buildRings({...grid,reuseKnots:true});
    deepEqual(packed,buildRings(grid));
    const v=packed.vertices,s=1/Math.hypot(a,1,b);
    for(let i=0;i<v.length;i+=stride)for(const k of [i+4,i+12]){
      ok(Math.abs(v[k]+a*s)<1e-6&&Math.abs(v[k+1]-s)<1e-6&&Math.abs(v[k+2]+b*s)<1e-6);
    }
  }
});

test('invalid grids and scales fail before a mesh is built', () => {
  for (const half of [0,2,5,8.5]) throws(()=>gridIndices(half),RangeError);
  for (const levels of [0,1.5,NaN]) throws(()=>selectRings(levels,1,1,1),RangeError);
  for (const bad of [0,-1,Infinity,NaN]) {
    for (let i=1; i<=4; i++) {
      const args=[4,1,1,1,1];
      args[i]=bad;
      throws(()=>selectRings(...args),RangeError);
    }
    for (const name of ['minStep','radius','levels'])
      throws(()=>buildRings({half:4,levels:2,minStep:1,radius,[name]:bad}),RangeError);
  }
});
