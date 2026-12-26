import {CINEMATIC_FORMAT,validateCinematic,sampleCinematic} from '../../src/cinematic.js';
export const duration=8.5;
// Centre, direction of travel and distance use metres. Each car is 4.5 m long.
// The side street is left clear when an oncoming car is in the junction.
export const fleet=[
  {x:.34,z:-7.20,yaw:0,speed:0,color:0x303440,style:0,brake:true},
  ...[2.72,6.43,11.22].map((at,i)=>({x:-3.24,z:-at*8.15,yaw:180,speed:8.15,color:[0x849097,0x732723,0xd4cbbc][i],style:i%2+1})),
  {x:-22.3,z:-18.5,yaw:-90,speed:8.9,color:0x72695e,style:1},
  {x:42,z:-20.9,yaw:90,speed:7.45,color:0xd9d3be,style:2},
  {x:-12.25,z:-16.32,yaw:-90,speed:0,color:0x262a39,style:2,parked:true},
  {x:.36,z:-39.25,yaw:0,speed:0,color:0x612128,style:1,brake:true}
];
const axes=[[0,-1],[ -1,0 ],[0,1],[1,0]];
export const document3d={format:CINEMATIC_FORMAT, duration,tracks:fleet.map(({x,z,yaw,speed},i)=>{
  const [dx,dz]=axes[(yaw/90+4)%4];
  return {type:'node',node:'car-'+i,keys:[0,duration].map(at=>({at,position:[x+dx*speed*at,0,z+dz*speed*at],rotation:[0,yaw,0]}))};
})};
const clip=validateCinematic(document3d);
export function traffic(t){return sampleCinematic(clip,t).nodes}
