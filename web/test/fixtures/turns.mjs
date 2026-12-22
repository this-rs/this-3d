// A second opinion on motion in three dimensions, for the tests alone: rotations as 3×3 matrices, by Rodrigues' formula, blended
// by the logarithm and the exponential. It shares no line with the modules it judges, and knows of quaternions only how an axis
// and an angle are written as one, and which matrix one stands for.
import {ok} from 'node:assert/strict';

export const close=(a,b,tolerance=1e-12)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<=tolerance);
export const near=(a,b,tolerance,label)=>ok(close(a,b,tolerance),`${label}: ${a} for ${b}`);
/** Numbers that are the same on every run. */
export function dice(seed){
  const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32, between=(a,b)=>a+(b-a)*random();
  const direction=()=>{for(;;){const v=[between(-1,1),between(-1,1),between(-1,1)], n=Math.hypot(...v);if(n>.2&&n<1)return v.map(x=>x/n);}};
  return {random,between,direction};
}

export const written=([x,y,z],angle)=>{const s=Math.sin(angle/2);return [x*s,y*s,z*s,Math.cos(angle/2)];};
const cell=f=>[0,1,2].map(i=>[0,1,2].map(j=>f(i,j)));
export const product=(a,b)=>cell((i,j)=>a[i][0]*b[0][j]+a[i][1]*b[1][j]+a[i][2]*b[2][j]);
export const transpose=a=>cell((i,j)=>a[j][i]);
export const applied=(a,v)=>a.map(row=>row[0]*v[0]+row[1]*v[1]+row[2]*v[2]);
export const turning=([x,y,z],angle)=>{const c=Math.cos(angle), s=Math.sin(angle), k=[[0,-z,y],[z,0,-x],[-y,x,0]], kk=product(k,k);return cell((i,j)=>(i===j?1:0)+s*k[i][j]+(1-c)*kk[i][j]);};
export const logarithm=r=>{const skew=[r[2][1]-r[1][2],r[0][2]-r[2][0],r[1][0]-r[0][1]], n=Math.hypot(...skew), angle=Math.atan2(n/2,(r[0][0]+r[1][1]+r[2][2]-1)/2);return {axis:n>1e-12?skew.map(v=>v/n):[1,0,0],angle};};
export const halfway=(a,b,t)=>{const {axis,angle}=logarithm(product(transpose(a),b));return product(a,turning(axis,angle*t));};
export const quaternionOf=turn=>{const {axis,angle}=logarithm(turn);return written(axis,angle);};
export const matrixOf=([x,y,z,w])=>[[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]];
export const lerp=(a,b,t)=>Array.isArray(a)?a.map((v,i)=>v+(b[i]-v)*t):a+(b-a)*t;

/** Where every bone is, each given as `{turn: matrix, at: vector, size: number}` under its parent. */
export const placed=(bones,local)=>{
  const world={};
  for(const {name,parent} of bones){
    const own=local[name];
    if(!parent){world[name]={turn:own.turn,at:own.at,size:own.size??1};continue;}
    const over=world[parent];
    world[name]={turn:product(over.turn,own.turn),at:applied(over.turn,own.at.map(v=>v*over.size)).map((v,i)=>v+over.at[i]),size:over.size*(own.size??1)};
  }
  return world;
};
/** A resolved pose is where the matrices say, and faces the same way. */
export const agrees=(world,expected,label,tolerance=1e-12)=>{
  for(const name in expected){
    near(world[name].position,expected[name].at,tolerance,label+', '+name+' is');
    near(matrixOf(world[name].rotation).flat(),expected[name].turn.flat(),tolerance,label+', '+name+' faces');
  }
};
