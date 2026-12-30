import {test} from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createGeneration} from '../src/generation.js';
import {createTerrainTiles} from '../src/terrain.js';
import {landscapeDetail} from '../examples/descent/game-detail.js';
import {worldFrame} from '../examples/descent/world.js';
import {settleStand} from '../examples/descent/game-stand.js';
import {packGrowth} from '../examples/descent/game-growth.js';
import {gameLandscape,bakeLandscape,landscapeTransfers,gameGround,distantRelief} from '../examples/descent/game-landscape.js';
import {snowPackGLSL,surfaceFilmGLSL} from '../examples/descent/stone.js';
import {biomeGLSL,snowChart} from '../examples/descent/biome.js';

const wasm=await WebAssembly.compile(await readFile(new URL('../build/generation.wasm',import.meta.url)));
test('checked and original terrain share vertices, contacts and both triangulations',async()=>{
  const solver=await createGeneration(wasm),raw=await createTerrainTiles(wasm);
  const request={recipe:{seed:834},x:-3,z:2,cells:64,cellSize:.5,coarseView:true,heightOrder:'column-major'};
  const {receipt,...tile}=solver.generateTile(request);
  deepEqual(tile,raw.generateTile(request));
  deepEqual(receipt,{key:tile.key,samples:4225,triangles:8192});
  throws(()=>solver.generateTile({...request,cellSize:0}),RangeError);
  deepEqual(solver.generateTile(request).receipt,receipt);
  equal(solver.coarseView(.5,2,1,.15,false),false);
  equal(solver.coarseView(.5,2,1,.15,true),true);
  equal(solver.coarseView(.5,1),true);
  throws(()=>solver.coarseView(NaN,1),TypeError);
  throws(()=>solver.coarseView(.5,0),RangeError);
  solver.dispose();
  throws(()=>solver.coarseView(.1,2),/disposed/);
});

test('native descent returns to a cheaper ring if no forest fits',async()=>{
  const solver=await createGeneration(wasm);
  for(const extent of [16,64,200,759,760,4096])for(const sea of [false,'swell']){
    let last=0;
    for(const quality of ['low','standard','high']){
      const plan=landscapeDetail(solver,{extent,quality,sea,stage:!sea});
      ok(plan.triangles<=plan.budget&&plan.triangles>=last);
      equal(plan.trees===0,!!sea||extent>=760);
      if(quality==='low'&&extent===16)ok(plan.receipt.returned>0);
      last=plan.triangles;
    }
  }
  throws(()=>landscapeDetail({descend:()=>({status:'unknown'})},{extent:16}),/Unresolved/);
});

test('real root charts, competing stems and their settlements are deterministic',async()=>{
  const solver=await createGeneration(wasm),site=worldFrame(0,0);
  const make=()=>[0,.01,8].map(x=>({form:1,wide:10,size:10,k:0,data:[x,0,20]}));
  const trees=make(),a=settleStand(solver,site,trees);
  deepEqual(a,settleStand(solver,site,make()));
  equal(a.status,'ok');
  ok(a.trees.length<trees.length&&a.trees.length>0);
  ok(a.trees.some(t=>t.things.length>0));
  equal(trees.filter(t=>Number.isFinite(t.angle)).length,a.trees.length);
  throws(()=>solver.solveStand([{x:0,z:0,form:20,scale:1}]),RangeError);
  throws(()=>solver.solveStand(Array(33).fill({})),RangeError);
});

test('game landscape uses real grown trees and a bounded per-site descent',async()=>{
  const solver=await createGeneration(wasm);
  globalThis.__NADIR_GROWTH__=packGrowth(await readFile(new URL('../examples/descent/materials/trees.bin',import.meta.url)));
  try{
    const options={solver,latitude:0,longitude:0,extent:28,center:[0,0,0],stage:true,quality:'low'};
    const generated=bakeLandscape(options,solver);
    const transferred=structuredClone(generated,{transfer:landscapeTransfers(generated)});
    equal(generated.index.byteLength,0);
    const surface={freshSnow:{value:[1,4]},rainFilm:{value:[.23,1,.1]},frostFilm:{value:[0,0,0]},
      groundSun:{value:[0,1,0]}};
    const scene=gameLandscape(options,{surface},'',transferred);
    const {uniforms,fragmentShader}=scene.mesh.material;
    for(const [name,input] of Object.entries(surface))equal(uniforms[name],input);
    deepEqual(uniforms.snowOrigin,snowChart(worldFrame()).snowOrigin);
    for(const chunk of [snowPackGLSL,surfaceFilmGLSL,biomeGLSL])ok(fragmentShader.includes(chunk));
    equal(uniforms.nadirPowder,undefined);
    const trees=scene.mesh.children[0].children.reduce((n,m)=>n+m.count,0);
    ok(trees>0&&trees<=scene.detail.trees);
    ok(scene.mesh.geometry.index.count/3+6*trees<=scene.detail.budget);
    equal(scene.stand.status,'ok');
    ok(scene.stand.trees.length>0);
    scene.dispose();
  }finally{delete globalThis.__NADIR_GROWTH__;}
});

test('local terrain blends the Nadir ground cover continuously across tile edges',async()=>{
  const solver=await createGeneration(wasm),cover=gameGround({latitude:0,longitude:0});
  const tile=x=>solver.generateTile({recipe:{seed:15,amplitude:36,wavelength:90},x,z:0,cells:64,cellSize:1});
  const left=tile(-1),right=tile(0);
  const a=cover(left.positions,left.normals),b=cover(right.positions,right.normals);
  for(let i=0;i<=64;i++){
    const p=i*65*3,q=p+64*3;
    deepEqual(a.slice(q,q+3),b.slice(p,p+3));
  }
  ok(new Set(a).size>10);
});

test('a game spends only unused triangles on the explorer’s measured skyline and shoreline splits',async()=>{
  const solver=await createGeneration(wasm);
  const options={latitude:0,longitude:0,extent:64,quality:'low'};
  const plan=landscapeDetail(solver,options);
  const base=distantRelief(worldFrame(),64,false,false,plan.half);
  const baked=bakeLandscape(options,solver);
  const count=base.getAttribute('position').count;
  const attribute=name=>baked.attributes.find(a=>a.name===name).array;
  equal(baked.detail.triangles,baked.index.length/3+6*plan.trees);
  ok(baked.detail.triangles>plan.triangles&&baked.detail.triangles<=plan.budget);
  deepEqual(attribute('position').subarray(0,count*3),base.getAttribute('position').array);
  ok(attribute('position').length>count*3);
  ok(attribute('normal').every(Number.isFinite));
  base.dispose();
});
