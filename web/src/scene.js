import {engineMotion} from './motion.js';

// Only fixed simulation steps write this history. Rendering reads a reusable batch.
export class SceneMotion {
 constructor({engine=engineMotion, pose=actor=>actor}={}){
  this.engine=engine;
  this.pose=pose;
  this.previous=new Float64Array(0);
  this.current=new Float64Array(0);
  this.display=new Float64Array(0);
  this.actors=[];
  this.time=0;
  this.previousTime=0;
 }
 capture(actors,time){
  if(actors.length*4>this.current.length){
   const capacity=Math.max(actors.length*4,this.current.length*2);
   const history=new Float64Array(capacity);
   history.set(this.current);
   this.current=history;
   this.previous=new Float64Array(capacity);
   this.display=new Float64Array(capacity);
  }
  [this.previous,this.current]=[this.current,this.previous];
  this.previousTime=this.actors.length?this.time:time;
  this.time=time;
  for(let i=0;i<actors.length;i++){
   const p=actors[i],offset=i*4,pose=this.pose(p);
   this.current[offset]=pose.x;
   this.current[offset+1]=pose.y;
   this.current[offset+2]=pose.z;
   this.current[offset+3]=pose.yaw;
   // Births and slot replacements start at their own pose.
   if(this.actors[i]!==p){
    this.previous.set(this.current.subarray(offset,offset+4),offset);
    this.actors[i]=p;
   }
  }
  this.actors.length=actors.length;
 }
 // The frame of the simulation is now this many metres further: what was captured is told from there, so that nothing
 // jumps between the two.
 shift([x,y,z]){
  for(const history of [this.previous,this.current])for(let i=0;i<this.actors.length*4;i+=4){history[i]-=x;history[i+1]-=y;history[i+2]-=z;}
 }
 sample(alpha){
  this.engine.interpolate(this.previous,this.current,alpha,this.display,this.actors.length);
  return this.display;
 }
 renderTime(alpha){
  return this.previousTime+(this.time-this.previousTime)*alpha;
 }
}
