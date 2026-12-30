import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PerspectiveCamera,Vector3} from 'three';
import {solveElbow} from '../presentation/people-grasp.js';
import {createPeopleLead} from '../presentation/people-lead.js';

test('arm IK preserves both lengths, including coincident, pole-aligned and unreachable targets',()=>{
  const shoulder=new Vector3(-.2,1.4,0);
  for(const delta of [[0,0,0],[-.58,-1,-.28],[2,-1,.3],[.08,.12,.22],[.001,0,0]]){
    const wrist=shoulder.clone().add(new Vector3(...delta));
    const elbow=solveElbow(shoulder,wrist,.3,.27,new Vector3(),new Vector3());
    ok(Math.abs(elbow.distanceTo(shoulder)-.3)<1e-8);
    ok(Math.abs(elbow.distanceTo(wrist)-.27)<1e-8);
  }
});

// THIS_3D_PEOPLE_GLB points to the generated quartier lead. Evaluate
// skinned vertices in the handle's frame, not the undeformed mesh.
const file=process.env.THIS_3D_PEOPLE_GLB;
test('quartier lead grips both props through the lift, switches light and releases without drift',
  {skip:!file},async t=>{
    const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,original));
    const lead=await createPeopleLead(readFileSync(file));
    t.after(()=>lead.dispose());
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(-.35,1.66,1);
    const get=name=>lead.group.getObjectByName(name);
    const xyz=name=>get(name).getWorldPosition(new Vector3());
    let body;
    lead.group.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')body=o;});
    const {position,skinIndex}=body.geometry.attributes,points=[];
    for(let i=0;i<position.count;i++){
      const bone=body.skeleton.bones[skinIndex.getX(i)];
      if(bone.name.startsWith('RightHand'))points.push([i,bone.name.slice(9).replace(/\d+$/,'')||'Palm']);
    }
    ok(points.length>2000);
    const pose=(tool,lift,power=true)=>lead.update(camera,800,.15,undefined,false,{tool,lift,power});
    pose();
    const rest=xyz('RightHandIndex3');
    const socket=get('People grip'),point=new Vector3();
    for(const tool of ['mic','lamp']){
      for(const lift of [0,.25,.5,.75,1]){
        pose(tool,lift);
        equal(socket.children.length,1);
        equal(socket.children[0].name,tool);
        const wrist=xyz('RightHand');
        const flexion=wrist.clone().sub(xyz('RightForeArm')).angleTo(xyz('RightHandMiddle1').sub(wrist));
        ok(flexion<Math.PI/5);
        const local=socket.matrixWorld.clone().invert().multiply(body.matrixWorld),gap=new Map();
        for(const [i,digit] of points){
          const {x,y,z}=body.getVertexPosition(i,point).applyMatrix4(local).multiplyScalar(1000);
          const r=13+3*(y+87.5)/159;
          const clearance=Math.max(Math.hypot(x,z)-r,Math.abs(y+8)-79.5);
          gap.set(digit,Math.min(clearance,gap.get(digit)??Infinity));
        }
        equal(gap.size,6);
        for(const [digit,d] of gap)ok(d>=0&&d<=2,tool+' '+digit+' gap '+d+' mm');
        pose(tool,lift);
        ok(wrist.distanceTo(xyz('RightHand'))<1e-6);
      }
    }
    const led=get('lamp').children.find(o=>o.isSpotLight);
    ok(led.intensity>0);
    pose('lamp',1,false);
    equal(led.intensity,0);
    pose();
    equal(socket.children.length,0);
    ok(rest.distanceTo(xyz('RightHandIndex3'))<1e-6);
  });
