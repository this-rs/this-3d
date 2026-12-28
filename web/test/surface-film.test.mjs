import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createSurfaceFilm,finishes} from '../src/surface-film.js';
import {createRunoff} from '../examples/descent/runoff.js';

const close=(a,b)=>ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);

test('a connected film conserves mass between patches and detached drops',()=>{
  const areas=[.14,.08,.04];
  const film=createSurfaceFilm({areas,edges:[[0,1],[1,2]]});
  const coat={coat:.1,pores:0,uptake:0,seep:0,dry:0,drain:2};
  const state={dt:1/60,positions:[0,1,0, 0,.7,0, 0,.4,0],
    materials:areas.map(()=>coat),motion:[0,0,0],immersed:[1,0,0]};
  film.advance(state);
  const initial=areas[0]*coat.coat;
  close(film.free[0],initial);
  state.immersed[0]=0;
  let shed=0;
  for(let i=0;i<360;i++){
    film.advance(state);
    if(i===0){
      ok(film.free[1]>0);
      equal(film.free[2],0); // a transfer cannot cross two edges in one step
    }
    if(i===1)ok(film.free[2]>0);
    for(const mass of film.lost){
      ok(mass>=0);
      shed+=mass;
    }
    close(film.carried,film.free[0]+film.free[1]+film.free[2]);
    close(film.carried+shed,initial);
  }
  ok(shed>.99*initial);
});

test('lifting and lowering the hand reverses drainage and a level arm stops it',()=>{
  const film=createSurfaceFilm({areas:[.1,.1],edges:[[0,1]]});
  const state={dt:.1,positions:[0,1,0, 0,.7,0],immersed:[1,1],
    materials:[finishes.skin,finishes.skin],motion:[0,0]};
  film.advance(state);
  state.immersed.fill(0);
  function transfer(){
    const before=film.free.slice();
    film.advance(state);
    return before.map((mass,i)=>mass-film.free[i]-film.lost[i]);
  }
  const up=transfer();
  ok(up[0]>0);
  close(up[0],-up[1]);
  state.positions[1]=.4;
  const down=transfer();
  ok(down[0]<0);
  close(down[0],-down[1]);
  state.positions[1]=.7;
  state.positions[0]=.3;
  for(const amount of transfer())close(amount,0);
});

test('a branching film shares one discharge according to slope and available seam width',()=>{
  const areas=[.16,.16,.04,.16];
  const edges=[[0,1],[0,2],[0,3]];
  const state={dt:1/60,positions:[0,1,0, .3,.6,0, -.3,.6,0, 0,.7,.4],
    immersed:[1,0,0,0],motion:[0,0,0,0],materials:areas.map(()=>finishes.skin)};
  const film=createSurfaceFilm({areas,edges});
  const reversed=createSurfaceFilm({areas,edges:[[3,0],[2,0],[1,0]]});
  for(const f of [film,reversed])f.advance(state);
  const water=film.free[0];
  state.immersed[0]=0;
  let detached=0;
  for(let i=0;i<180;i++){
    if(i>0)state.positions[1]=.7+.3*Math.cos(.04*i);
    for(const f of [film,reversed])f.advance(state);
    deepEqual(film.free,reversed.free);
    deepEqual(film.lost,reversed.lost);
    if(i===0){
      // The first two slopes are .8, with half the width on branch 2.
      // Branch 3 has the full width but a .6 slope.
      ok(film.free[1]>0);
      close(film.free[2],.5*film.free[1]);
      close(film.free[3],.75*film.free[1]);
      close(film.lost[0],.13*(water-film.free[0]));
    }
    for(const mass of film.lost){
      ok(mass>=0);
      detached+=mass;
    }
    close(film.carried+detached,water);
  }
});

test('crossing equal slopes keeps both sleeves draining without an abrupt side swap',()=>{
  const areas=[.1,.1,.1];
  const film=createSurfaceFilm({areas,edges:[[0,1],[0,2]]});
  function split(h){
    film.reset();
    const state={dt:1/60,positions:[0,1,0, .3,.8+h,0, -.3,.8-h,0],
      immersed:[1,0,0],motion:[0,0,0],materials:areas.map(()=>finishes.neoprene)};
    film.advance(state);
    state.immersed[0]=0;
    film.advance(state);
    return film.free[1]/(film.free[1]+film.free[2]);
  }
  close(split(0),.5);
  const left=split(-.00001),right=split(.00001);
  ok(left>.5&&right<.5&&left-right<.0001);
  close(left+right,1);
});

test('the porous reservoir fills with immersion time and reset clears both layers',()=>{
  const film=createSurfaceFilm({areas:[.1,.1],edges:[[0,1]]});
  const state={dt:.25,positions:[0,1,0, 0,.6,0],immersed:[1,1],
    materials:[finishes.neoprene,finishes.fabric],motion:[0,0]};
  film.advance(state);
  const brief=film.bound.slice();
  for(let i=0;i<20;i++)film.advance(state);
  for(let i=0;i<2;i++){
    ok(film.bound[i]>brief[i]&&brief[i]>0);
    ok(film.bound[i]<=.1*state.materials[i].pores);
  }
  ok(film.bound[1]>film.bound[0]);
  equal(film.carried,0);
  state.immersed.fill(0);
  film.advance(state);
  ok(film.carried>0&&film.active);
  film.reset();
  for(let i=0;i<2;i++){
    for(const layer of [film.free,film.bound,film.lost,film.flux])ok(layer.every(v=>v===0));
    equal(film.carried,0);
    equal(film.active,false);
    film.advance(state);
  }
});

test('on shore neoprene sheds earlier, while trail clothing retains water and drips longer',t=>{
  function exit(wetsuit){
    let impacts=0;
    const runoff=createRunoff({groundAt:()=>.1,onImpact:()=>impacts++});
    t.after(()=>runoff.dispose());
    const points=Array.from({length:14},()=>({x:0,y:-.09,z:0}));
    // Identical probe heights isolate the material response from pose.
    const result={early:0,late:0};
    for(let i=-300;i<=900;i++){
      for(const p of points)p.y=Math.min(.91,-.09+Math.max(0,i)/30);
      runoff.update({elapsed:(i+300)/60,wet:i<=8,points,wetsuit,viewportHeight:720});
      const drops=runoff.mesh.geometry.drawRange.count/6;
      if(i<=0)equal(drops,0);
      if(i>8&&i<=30)result.early+=drops;
      if(i>=120)result.late+=drops;
      if(i===30)result.pores=runoff.layers[8*3+1];
      if(i===120)result.afterTwo=runoff.carried;
    }
    result.afterFifteen=runoff.carried;
    ok(result.afterTwo>result.afterFifteen&&result.afterFifteen>0);
    equal(impacts,0);
    return result;
  }
  const suit=exit(true),trail=exit(false);
  ok(suit.early>trail.early&&trail.early>0);
  ok(trail.late>suit.late);
  ok(trail.pores>suit.pores);
  ok(trail.afterTwo>suit.afterTwo&&trail.afterFifteen>suit.afterFifteen);
});

test('reset and clothing changes discard airborne drops and residual wetness',t=>{
  let impacts=0;
  const runoff=createRunoff({onImpact:()=>impacts++});
  t.after(()=>runoff.dispose());
  const points=Array.from({length:14},()=>({x:0,y:0,z:0}));
  const step=(elapsed,y,wetsuit)=>{
    for(const p of points)p.y=y;
    runoff.update({elapsed,wet:true,points,wetsuit,viewportHeight:720});
  };
  for(const change of [false,true]){
    const start=change?2:0;
    step(start,-.1,false);
    step(start+.25,-.1,false);
    step(start+.4,.45,false);
    ok(runoff.mesh.visible&&runoff.carried>0);
    if(!change)runoff.reset();
    for(let i=0;i<75;i++){
      step(start+.42+i/60,.45,change);
      equal(runoff.mesh.geometry.drawRange.count,0);
      equal(runoff.active,false);
      equal(runoff.carried,0);
      ok(runoff.layers.every(v=>v===0));
    }
  }
  equal(impacts,0);
});

test('a submerged cuff dampens just one calf and ventilation speeds late drying',t=>{
  function puddle(speed,interval=.25){
    const runoff=createRunoff({groundAt:()=>.1});
    t.after(()=>runoff.dispose());
    const points=Array.from({length:14},()=>({x:0,y:.8,z:0}));
    points[2].y=-.34;
    points[11].y=.14;
    const update=(elapsed,wet)=>runoff.update({elapsed,wet,points,speed,wetsuit:false,viewportHeight:720});
    for(let i=0;i<=300;i++)update(i/60,true);
    for(const p of points)p.y+=.6;
    update(5+1/60,false);
    for(let i=interval;i<=60;i+=interval)update(5+i,false);
    const retained=i=>runoff.layers[3*i+1];
    ok(runoff.drying&&!runoff.active);
    ok(retained(2)>.3&&retained(14)>.3);
    equal(retained(15),0); // opposite calf
    equal(retained(11),0); // dry knee
    equal(retained(8),0); // dry pelvis
    return runoff.wetness;
  }
  const still=puddle(0);
  ok(still>puddle(3));
  ok(Math.abs(still-puddle(0,60))<.001*still);
});
