import {test} from 'node:test';
import {ok,equal,throws} from 'node:assert/strict';
import {Bone} from 'three';
import {createDynamics} from '../presentation/people-dynamics.js';

function piece({depth=80,tone=120,weight=255}={}){
  const bone=new Bone();bone.name='Hips';
  const rest=[],normal=[],field=[],area=[];
  for(const x of [.1,-.1])for(const w of [255,64,16,0]){
    rest.push(x,.7,w*.0001);
    normal.push(0,0,1);
    field.push(depth,tone,w?weight:0,w,0,0,0,0,0,0,0,0,255,0,0,0);
    area.push(w===255?1:2);
  }
  const task=createDynamics(new Uint8Array(field),[bone],rest,normal,area);
  const data=new Float32Array(area.length*8);
  function pose(seconds,y,sole){
    bone.position.y=y;bone.updateMatrixWorld();
    const dirty=task.update(seconds,{soles:[null,sole]});
    data.fill(0);task.apply(data);
    return dirty;
  }
  return {pose,data,area};
}

test('recruitment follows the loaded side, redistributes volume and relaxes at rest',()=>{
  const {pose,data,area}=piece();
  const sole={fixed:true,load:2.1,phase:.1,progress:.25,motion:1,run:1};
  pose(0,0);
  for(let i=1;i<=12;i++)pose(i/60,0,sole);
  ok(data[2]>.001&&data[10]<0);
  ok(Math.abs(area.reduce((v,a,i)=>v+a*data[i*8+2],0))<1e-8);
  ok(data.subarray(24).every(x=>x===0));
  const peak=data[2];
  pose(13/60,0);
  ok(data[2]>0&&data[2]<peak);
  for(let i=14;i<80;i++)pose(i/60,0);
  ok(data.every(x=>Math.abs(x)<1e-7));
  equal(pose(80/60,0),false);
});

test('acceleration excites shear and deeper tissue independently of the foot driver',()=>{
  const trace=config=>{
    const {pose,data}=piece(config);
    const y=[];
    for(let i=0;i<150;i++){
      pose(i/120,i<8?0:.012);
      y.push(data[1]);
      equal(data[25],0);
    }
    ok(y[8]<0&&y.some(v=>v>0)&&Math.abs(y.at(-1))<1e-7);
    return -Math.min(...y);
  };
  ok(trace({depth:120})>trace({depth:0})*2);
  ok(trace({tone:50})>trace({tone:220}));
  ok(trace({weight:80})<trace({weight:190}));
});

test('constant speed, paused clock, cuts and seeks do not excite the skin',()=>{
  const {pose,data}=piece();
  for(let i=0;i<40;i++)pose(i/60,.035*i);
  ok(data.every(v=>Math.abs(v)<1e-8));
  pose(40/60,1.30);
  const snapshot=data.slice();
  equal(pose(40/60,1.30),false);
  ok(snapshot.every((v,i)=>v===data[i]));
  for(const [t,y] of [[41/60,15],[.3,1],[2,1.1]]){
    pose(t,y);
    ok(data.every(x=>x===0));
  }
  throws(()=>createDynamics(new ArrayBuffer(16),[],[0,0,0,0,1,1]),/size/);
});

test('a repeated bounce converges at normal presentation rates',()=>{
  const sample=hz=>{
    const {pose,data}=piece(),result=[];
    for(let i=0;i<=hz*2;i++){
      const t=i/hz;
      pose(t,.036*Math.sin(2*Math.PI*2.8*t));
      if(i>=hz&&i%(hz/30)===0)result.push(data[1]);
    }
    return result;
  };
  const reference=sample(120);
  for(const hz of [30,60]){
    const values=sample(hz);
    ok(values.every((v,i)=>Math.abs(v-reference[i])<.0016));
  }
});
