// Worlds for the tests of actor locomotion, and what they share. Not part of
// the published API.
import {ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

// The contract is docs/actor-locomotion.md.
export const DT=1/60, HALF=.2, GAP=.02, SKIN=.01, TOLERANCE=1e-4;
export const near=(actual,expected,tolerance,message)=>ok(Math.abs(actual-expected)<=tolerance,`${message}: ${actual} instead of ${expected} ± ${tolerance}`);
export const about=(axis,angle)=>[...axis.map(v=>v*Math.sin(angle/2)),Math.cos(angle/2)];
export function random(seed){
  const next=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
  return (a=0,b=1)=>a+(b-a)*next();
}
// bodies: {id, at, half | shape, q?, path?}; actors: {id, at, radius?, speed?, jumpSpeed?}.
export async function world(t,{bodies=[],actors=[{id:'p',at:[0,0,0]}],terrain}){
  const made=await createWorld({format:'this.world/1',seed:1,scene:{version:'2',nodes:[
    ...bodies.map(b=>({id:b.id,position:b.at,...(b.q?{quaternion:b.q}:{}),primitive:{kind:'box'}})),
    ...actors.map(a=>({id:a.id,position:a.at,primitive:{kind:'sphere',radius:a.radius??.35}}))]},
    simulation:{gravity:[0,-9.81,0],...(terrain?{terrain}:{}),
      bodies:bodies.map(b=>({id:b.id,mode:b.path?'kinematic':'fixed',shape:b.shape??{kind:'box',halfExtents:b.half}})),
      actors:actors.map(({id,radius=.35,speed=2,jumpSpeed})=>({id,radius,speed,...(jumpSpeed?{jumpSpeed}:{})})),
      ...(bodies.some(b=>b.path)?{paths:bodies.filter(b=>b.path).map(b=>({id:b.id,keys:b.path.map(([tick,position])=>({tick,position}))}))}:{})}},{journalLimit:0});
  t.after(()=>made.dispose());
  return made;
}
export const step=(w,moves={},options={})=>Object.fromEntries(w.step(Object.entries(moves).map(([id,move])=>w.actor(id).intent(move,w.tick,options[id]))).events.map(e=>[e.id,e]));
// Height of an actor's sole above y.
export const sole=(position,y,radius=.35)=>position[1]-HALF-radius-y;
export const slab=(id,angle,{at=[0,0,0],half=[2.9,.1,2.9]}={})=>({id,half,q:about([0,0,1],angle),
  at:[at[0]+Math.sin(angle)*half[1],at[1]-Math.cos(angle)*half[1],at[2]]}); // its upper face goes through `at`
