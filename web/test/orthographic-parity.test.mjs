import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSceneV2,orthographicFrustum} from '../src/scene-v2.js';
import {pickSceneObject,projectScenePoint} from '../src/three.js';
import {createOpticsRenderer} from '@this-rs/3d/optics';

// The same grid and cameras are traced natively by crates/optics/tests/orthographic.rs.
const fixture=JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/orthographic-grid.json',import.meta.url),'utf8'));
const wasm=readFileSync(new URL('../build/optics.wasm',import.meta.url));

test('the orthographic frustum contains the authored rectangle in every viewport shape',()=>{
  const c={left:-4,right:2,bottom:-1,top:3};
  deepEqual(orthographicFrustum(c,300,200),{left:-4,right:2,bottom:-1,top:3});
  deepEqual(orthographicFrustum(c,200,400),{left:-4,right:2,bottom:-5,top:7});
  deepEqual(orthographicFrustum(c,400,100),{left:-9,right:7,bottom:-1,top:3});
  deepEqual(orthographicFrustum(undefined,100,100),{left:-3,right:3,bottom:-3,top:3});
  // A fitted frustum is a fixed point for a viewport of the same shape.
  const fitted=orthographicFrustum(c,200,400);
  deepEqual(orthographicFrustum(fitted,200,400),fitted);deepEqual(orthographicFrustum(fitted,50,100),fitted);
});

test('Three and the Rust tracer put an orthographic grid on the same pixels, and picking agrees',async t=>{
  const tracer=await createOpticsRenderer(wasm);
  t.after(()=>tracer.dispose());
  let worst=0,picks=0;
  for(const {name,camera,width,height} of fixture.cases){
    const doc={version:'2',camera,nodes:fixture.nodes};
    tracer.render(doc,width,height);
    const {ids}=tracer.guides();
    const sums=fixture.nodes.map(()=>[0,0,0]);
    ids.forEach((id,i)=>{if(id){const s=sums[id-1];s[0]+=i%width+.5;s[1]+=Math.floor(i/width)+.5;s[2]++;}});
    const built=buildSceneV2(doc);
    try{
      Object.assign(built.camera,orthographicFrustum(camera,width,height));
      built.camera.updateProjectionMatrix();
      const rect={left:0,top:0,width,height};
      for(const [i,node] of fixture.nodes.entries()){
        const [x,y,n]=sums[i];
        ok(n>20,`${name}: ${node.id} covers ${n} pixels`);
        const p=projectScenePoint(built.camera,node.position,rect);
        worst=Math.max(worst,Math.abs(p.clientX-x/n),Math.abs(p.clientY-y/n));
        // The raster path picks, at the traced centroid, the node the tracer drew there.
        const at=ids[Math.floor(y/n)*width+Math.floor(x/n)];
        if(at===i+1){
          equal(pickSceneObject(built.camera,built.objects,{clientX:x/n,clientY:y/n,rect})?.id,node.id,name);
          picks++;
        }
      }
    }finally{built.dispose();}
  }
  t.diagnostic(`worst web/Rust centroid difference ${worst.toFixed(4)} px over ${fixture.cases.length} views, ${picks} picks`);
  ok(worst<.25,String(worst));
  ok(picks>=fixture.cases.length*fixture.nodes.length*.9,String(picks));
});
