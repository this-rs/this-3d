import {thalweg,reachWidth} from '../../presentation/alluvial-valley.js';
import {noise} from './site.js';

export const channel=z=>thalweg(z,noise);
export const halfWidth=z=>reachWidth(z,noise);
export const crossing=370;
export const lane=(v,side)=>channel(v)+side*(37+4.4*noise(v/49,side*7.7)+2.4*Math.sin(.086*v+side*2));
export const laneStart=side=>side===1?227:217;
export function laneRadius(v,side){
  const start=laneStart(side);
  const square=Math.max(0,1-Math.abs(v-crossing)/11);
  return (1.38+2.35*square+.41*noise(v/8,side*3))*
    Math.min(1,(v-start+1)/24,(start+267-v)/25);
}
// South limits of the two market rows differ. Reserve the actual paved
// strips in the planting chart, including room for the widest grass cards.
const west={from:333,to:358,depth:5},east={from:339,to:361,depth:7};
export const shopWalk=side=>side===1?east:west;
export function paved(u,v){
  if(v<217||v>493||u< -690||u> -420)return false;
  if(Math.abs(v-crossing)<2.25&&Math.abs(u-channel(crossing))<40)return true;
  const side=u<channel(v)?-1:1;
  const start=laneStart(side);
  if(v<start||v>start+266)return false;
  const offset=side*(u-lane(v,side)),walk=shopWalk(side);
  if(offset>=0&&offset<=walk.depth+1.25&&v>=walk.from-1&&v<=walk.to+1)return true;
  return Math.abs(offset)<laneRadius(v,side);
}
export function bridgehead(u,v,sign){
  return sign===1&&Math.abs(v-crossing)<5&&Math.abs(u-channel(crossing))<40;
}
export function occupied(u,v,sign){
  if(sign!==1||u< -725||u> -379||v<30||v>820)return false;
  const bank=Math.abs(u-channel(v));
  return bank<halfWidth(v)+1.2||bridgehead(u,v,sign)||(v>224&&v<488&&bank>22&&bank<61);
}
