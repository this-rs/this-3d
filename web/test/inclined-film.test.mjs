import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createInclinedFilm} from '../examples/inclined-film/model.mjs';

const settings={thickness:.15,kinematicViscosity:.03,slope:.2,gravity:9.81};
const a=settings.gravity*Math.sin(settings.slope);
const {thickness:h,kinematicViscosity:nu}=settings;
const exactSteady=y=>a*(h*y-y*y/2)/nu;

// Solution of u_t=nu*u_yy+a on [0,h] with Dirichlet at 0 and
// Neumann at h. Half-integer sine modes, independent of the grid.
function modes(y,t){
  let speed=0, flux=0;
  for(let n=0;n<160;n++){
    const k=(n+.5)*Math.PI/h;
    const c=-2*a/(h*nu*k**3)*Math.expm1(-nu*k*k*t);
    speed+=c*Math.sin(k*y);
    flux+=c/k;
  }
  return {speed,flux};
}
function at(intervals, until){
  const film=createInclinedFilm({...settings,intervals});
  const steps=Math.ceil(until/.01);
  for(let i=0;i<steps;i++)film.advance(until/steps);
  return film.state();
}

test('gravity startup converges in profile and discharge, independent of the wall discretization',()=>{
  const t=.12, sizes=[12,24,48];
  const errors=sizes.map(n=>{
    const f=at(n,t);
    ok(Math.abs(f.time-t)<1e-14);
    ok(Math.abs(f.surfaceGradient)<1e-12);
    equal(f.velocity[0],0);
    const profile=Math.max(...f.velocity.map((v,i)=>Math.abs(v-modes(f.spacing*i,t).speed)));
    const discharge=Math.abs(f.flowPerWidth-modes(h,t).flux);
    return {profile,discharge};
  });
  console.log("inclined film t=0.12 s errors [m/s, m²/s]", errors);
  for (const [rough,fine] of [[errors[0],errors[1]],[errors[1],errors[2]]]){
    ok(fine.profile<rough.profile*.47,JSON.stringify(errors));
    ok(fine.discharge<rough.discharge*.62,JSON.stringify(errors));
  }
  ok(errors[2].profile<1e-4);
  ok(errors[2].discharge<1e-5);
});

test('steady free surface moves at the analytic velocity, unlike a top wall',()=>{
  const f=at(24,7);
  for(let i=0;i<f.velocity.length;i++)
    ok(Math.abs(f.velocity[i]-exactSteady(i*f.spacing))<2e-8);
  ok(Math.abs(f.flowPerWidth-a*h**3/(3*nu))<4e-5);
  ok(f.velocity.at(-1)>.7);
  console.log("inclined film t=7 s", {surface:f.velocity.at(-1),flux:f.flowPerWidth,reference:a*h**3/(3*nu)});
});

test('no driving force gives exactly zero; reversed slope reverses velocity and discharge',()=>{
  const make=change=>{
    const f=createInclinedFilm({...settings,...change});
    f.advance(.02);
    return f.state();
  };
  for (const s of [make({slope:0}),make({gravity:0})]) {
    equal(s.flowPerWidth,0);
    ok(s.velocity.every(v=>v===0));
  }
  const pos=make({}),neg=make({slope:-settings.slope});
  equal(neg.flowPerWidth,-pos.flowPerWidth);
  for(let i=0;i<pos.velocity.length;i++)equal(neg.velocity[i],i===0?0:-pos.velocity[i]);
});

test('snapshot owns its bytes and failed substep leaves both clock and flux unchanged',()=>{
  const f=createInclinedFilm(settings);f.advance(.01);
  const old=f.state();
  f.state().velocity.fill(100);
  throws(()=>f.advance(60),/diffusion substep budget/);
  deepEqual(f.state(),old);
  throws(()=>createInclinedFilm({...settings,slope:Math.PI}),/invalid slope/);
});
