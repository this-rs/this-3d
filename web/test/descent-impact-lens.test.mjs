import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {hailImpact,surfaceMaterials} from '../src/material-impact.js';
import {followHail} from '../examples/descent/hail-lens.js';
import {impactPose} from '../examples/descent/impact-lens.js';

const tower={base:4546,top:8648,updraft:30,supercooled:1.136,freezing:1030,altitude:4};
const body=followHail(tower).ground;
const close=(a,b)=>ok(Math.abs(a-b)<1e-6*Math.max(1e-6,Math.abs(b)),a+' vs '+b);

test('the macro view carries the same indentation and maximum load into release',()=>{
  for(const material of Object.keys(surfaceMaterials)){
    const hit=hailImpact(body,material);
    const duration=2*(hit.indentation+hit.compression)/body.speed;
    const pose=impactPose({body,hit,time:duration,progress:.3,material});
    const {pieces,radius,aspect,indentation}=pose;
    close((1-aspect)*body.diameter,hit.compression);
    close(indentation*radius,hit.indentation);
    close(pieces[1],aspect-indentation);
    equal(pieces[3],1);
    equal(pieces.slice(4).some(Boolean),false);
  }
});

test('the macro view uses ballistic speeds and preserves ice volume as the core fragments',()=>{
  const material='rock',hit=hailImpact(body,material);
  const duration=2*(hit.indentation+hit.compression)/body.speed;
  const t=.015;
  const state={body,hit,material,time:t+duration,progress:.46};
  const {pieces,radius,indentation}=impactPose(state);
  close((pieces[1]-pieces[3]+indentation)*radius,hit.rebound*t-4.905*t*t);
  let volume=pieces[3]**3;
  for(let i=1;i<=hit.fragments;i++){
    const [x,y,z,r]=pieces.slice(i*4,i*4+4);
    volume+=r**3;
    close(Math.hypot(x*radius,(y-r)*radius+4.905*t*t,z*radius)/t,hit.fragmentSpeed);
  }
  close(volume*4*Math.PI/3*radius**3+body.water/1000,Math.PI/6*body.diameter**3);
  deepEqual(impactPose(state).pieces,pieces);
});

test('water takes in the core and produces jets, a melted drop spreads on solid ground',()=>{
  const material='water',hit=hailImpact(body,material);
  const {pieces}=impactPose({body,material,hit,time:.008,progress:.72});
  ok(pieces[1]<0&&pieces[7]>0);
  equal(hit.fragments,0);
  const drop=followHail({...tower,freezing:4000}).ground;
  const film=impactPose({body:drop,material:'rock',hit:hailImpact(drop,'rock'),time:.02,progress:1});
  ok(film.liquid&&film.aspect<.1);
  equal(film.pieces.slice(4).some(Boolean),false);
});
