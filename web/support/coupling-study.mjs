// Models compared at equal error. Each comparison has a closed-form oracle, a target error and a ladder of
// resolutions; a model's resolution is the coarsest rung of the ladder at which it meets the target.
import {createSpringLattice,ropeLattice} from '../src/spring-lattice.js';
import {anchoredRope,rigidNet} from './coupling-fixture.mjs';

const SPAN=.2;

/** Error of the relative speed of the rigid net after 0.2 s, as a share of the stream speed. */
export function dragError({scheme,rate,waterStride=1}){
  const couple=rigidNet({dt:1/rate,scheme,waterStride}), windows=Math.round(SPAN*rate/waterStride);
  for(let i=0;i<windows;i++)couple.port.advance(i);
  const net=couple.port.side('net'), water=couple.port.side('water');
  return Math.abs(water.discharge[0]/water.depth[0]-net.velocities[0]-couple.oracle(SPAN).relative)/couple.stream;
}

/** Error of a held chain in its first mode after 1.3 periods, in the energy norm, as a share of the amplitude. */
export function modeError({integrator,rate,nodes=8}){
  const k=400, m=.5, a=.1, A=1e-3, w=2*Math.sqrt(k/m)*Math.sin(Math.PI/(2*(nodes+1))), dt=1/rate;
  const spec=ropeLattice({dt,integrator,segments:nodes+1,spacing:a,mass:m,stiffness:k,pinned:[0,nodes+1]});
  spec.nodes.forEach((node,i)=>{if(!node.pinned)node.position=[i*a+A*Math.sin(Math.PI*i/(nodes+1)),0,0];});
  const lattice=createSpringLattice(spec), steps=Math.round(1.3*2*Math.PI/w/dt), t=steps*dt;
  for(let s=0;s<steps;s++)lattice.step();
  const {positions,velocities}=lattice.state();
  let worst=0;
  for(let i=1;i<=nodes;i++){
    const shape=A*Math.sin(Math.PI*i/(nodes+1));
    worst=Math.max(worst,Math.hypot(positions[i][0]-i*a-shape*Math.cos(w*t),(velocities[i][0]+shape*w*Math.sin(w*t))/w)/A);
  }
  return {error:worst,steps};
}

/** Where the tip of the anchored rope is after 0.25 s in a stream at 0.9 of the threshold, in metres. */
export function ropeTip({scheme,rate}){
  const couple=anchoredRope({dt:1/rate,factor:.9,shape:.5,scheme}), windows=Math.round(.25*rate);
  for(let i=0;i<windows;i++)couple.port.advance(i);
  return couple.port.side('rope').positions[3*couple.nodes];
}

export const STUDY=Object.freeze({
  drag:{target:2e-3,ladder:[30,60,120,240,480,960,1920],models:['explicit','relaxed']},
  mode:{target:1e-3,ladder:[125,250,500,1000,2000,4000,8000,16000,32000],models:['verlet','euler']},
  stride:{target:1e-3,rate:480,ladder:[8,4,2,1],models:['explicit','relaxed']},
  // No closed form here: each law is measured against itself at 1/7680 s.
  rope:{target:5e-4,reference:7680,ladder:[60,120,240,480,960,1920],models:['explicit','relaxed']},
});

/** Runs the three comparisons. `errors` lists the whole ladder; `chosen` is the coarsest rung under the target. */
export function runStudy(){
  const pick=(ladder,errors,target)=>{const at=errors.findIndex(error=>error<=target);return at<0?null:{rung:ladder[at],error:errors[at]};};
  const drag=STUDY.drag.models.map(scheme=>{
    const errors=STUDY.drag.ladder.map(rate=>dragError({scheme,rate}));
    return {model:scheme,errors,chosen:pick(STUDY.drag.ladder,errors,STUDY.drag.target)};
  });
  const mode=STUDY.mode.models.map(integrator=>{
    const runs=STUDY.mode.ladder.map(rate=>modeError({integrator,rate})), errors=runs.map(run=>run.error);
    const chosen=pick(STUDY.mode.ladder,errors,STUDY.mode.target);
    return {model:integrator,errors,chosen:chosen&&{...chosen,steps:runs[STUDY.mode.ladder.indexOf(chosen.rung)].steps}};
  });
  const stride=STUDY.stride.models.map(scheme=>{
    const errors=STUDY.stride.ladder.map(waterStride=>dragError({scheme,rate:STUDY.stride.rate,waterStride}));
    return {model:scheme,errors,chosen:pick(STUDY.stride.ladder,errors,STUDY.stride.target)};
  });
  const references=STUDY.rope.models.map(scheme=>ropeTip({scheme,rate:STUDY.rope.reference}));
  const rope=STUDY.rope.models.map((scheme,m)=>{
    const errors=STUDY.rope.ladder.map(rate=>Math.abs(ropeTip({scheme,rate})-references[m]));
    return {model:scheme,errors,chosen:pick(STUDY.rope.ladder,errors,STUDY.rope.target),reference:references[m]};
  });
  return {drag,mode,stride,rope,ropeReferenceGap:Math.abs(references[0]-references[1])};
}

// Below 1e-12 an error is rounding, and its digits are not a result.
const show=value=>value<1e-12?'< 1e-12':value.toExponential(1);
/** The rows the documentation publishes, one string per model. */
export function studyRows(study){
  const rows=[];
  for(const row of study.drag)rows.push('| '+row.model+' drag, free net | '+show(STUDY.drag.target)+' | '+(row.chosen?'1/'+row.chosen.rung+' s | '+show(row.chosen.error)+' | '+Math.round(SPAN*row.chosen.rung)+' |':'no rung of the ladder | — | — |'));
  for(const row of study.mode)rows.push('| '+row.model+' integrator, held chain | '+show(STUDY.mode.target)+' | '+(row.chosen?'1/'+row.chosen.rung+' s | '+show(row.chosen.error)+' | '+row.chosen.steps+' |':'no rung of the ladder | — | — |'));
  for(const row of study.stride)rows.push('| '+row.model+' drag, water stepped less often | '+show(STUDY.stride.target)+' | '+(row.chosen?'1 water step per '+row.chosen.rung+' fine ticks | '+show(row.chosen.error)+' | '+Math.round(SPAN*STUDY.stride.rate/row.chosen.rung)+' |':'no rung of the ladder | — | — |'));
  for(const row of study.rope)rows.push('| '+row.model+' drag, anchored rope | '+show(STUDY.rope.target)+' m | '+(row.chosen?'1/'+row.chosen.rung+' s | '+show(row.chosen.error)+' m | '+Math.round(.25*row.chosen.rung)+' |':'no rung of the ladder | — | — |'));
  return rows;
}

if(import.meta.url===new URL(process.argv[1]??'','file:').href){
  const study=runStudy();
  for(const [name,rows] of Object.entries(study))if(Array.isArray(rows))for(const row of rows)console.log(name,row.model,row.errors.map(show).join(' '),'→',JSON.stringify(row.chosen));
  console.log('gap between the two rope references',study.ropeReferenceGap);
  console.log(studyRows(study).join('\n'));
}
