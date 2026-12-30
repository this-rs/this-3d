import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Matrix4,Vector3} from 'three';
import {bindPadLoad} from '../presentation/people-pad-load.js';
import {samplePulp} from '../scripts/people-pulp.mjs';
import {fingerActors} from './people-fingers.metrics.mjs';

// The anatomical and the private rendering vertices are deliberately
// permuted. Child 5 inherits the movement of a midpoint, not just roots.
function patch(hand){
  const skin=new BufferGeometry(),geometry=new BufferGeometry();
  skin.setIndex([2,0,1]);
  skin.setAttribute('skinIndex',new Float32BufferAttribute([0,0,0,1],1));
  const pad=new Float32BufferAttribute(new Float32Array(24),4);
  for(let i=0;i<6;i++)pad.setXYZW(i,1,0,.92,0);
  pad.setXYZW(3,5,7,.82,.6);
  geometry.setAttribute('position',new Float32BufferAttribute([
    0,0,0, .002,0,0, 0,.002,0, .008,.022,0, .001,0,0, .0005,0,0],3));
  geometry.setAttribute('digitPad',pad);
  geometry.setAttribute('fingerOffset',new Float32BufferAttribute(new Float32Array(18),3));
  const mesh={geometry:skin,skeleton:{bones:[{name:'RightHandThumb3'},{name:'RightHand'}]}};
  const move=bindPadLoad(mesh,hand?new Set([0,1]):0,{
    geometry,source:[2,0,1,3],skip:[0],a:[0,0,0,0,0,0],b:[0,0,0,0,1,4]});
  const frame=new Matrix4().makeRotationZ(.48).setPosition(5,1.3,-4.8);
  const channel=hand?0:3;
  function read(){
    move(frame);
    return [0,1,2,4,5].map(i=>[pad.getY(i),pad.getComponent(i,channel)]);
  }
  return {skin,pad,read};
}

test('the private whole-hand and optical patches prolong load and signed tissue slip to the same samples',()=>{
  for(const hand of [true,false]){
    const {skin,pad,read}=patch(hand);
    const free=read();
    ok(free.every(([pressure,shear])=>pressure===0&&shear===0));
    const {compression,shear}=skin.userData.handTissue={
      compression:Float32Array.of(.25,0,.75,1),shear:Float32Array.of(-.5,0,1,.7)};
    const active=read(),version=pad.version;
    deepEqual(active,[[.75,1],[.25,-.5],[0,0],[.5,.25],[.625,.625]]);
    if(hand)deepEqual([pad.getX(3),pad.getY(3),pad.getW(3)],[5,7,Math.fround(.6)]);
    for(const i of [0,1,2,4,5])equal(pad.getZ(i),Math.fround(.92));
    deepEqual(read(),active);
    equal(pad.version,version);
    shear[2]=-1;
    deepEqual(read()[4],[.625,-.875]);
    compression[0]=1.01;shear[0]=-1.02;
    deepEqual(read()[1],[1,-1]);
    delete skin.userData.handTissue;
    deepEqual(read(),free);
  }
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('a live close and release reaches all five pads of each hand without affecting the source UVs',
  {skip:!dir},async()=>{
    for await(const {actor,body,camera} of fingerActors(dir)){
      const {bones}=body.skeleton;
      const original=body.geometry.attributes.digitPad.array.slice();
      let tick=0;
      for(const side of ['Left','Right'])for(const squeeze of [1,0]){
        actor.update(camera,1200,tick++/30,undefined,false,{squeeze,deferPadCamera:true});
        const centre=bones.find(b=>b.name===side+'HandMiddle1').getWorldPosition(new Vector3());
        camera.position.copy(centre);camera.position.z+=.38;
        camera.lookAt(centre);actor.papillae.update(camera,1200);
        equal(actor.papillae.active,side+'Hand');
        const part=body.children.find(m=>m.name==='People • '+side+'Hand');
        const {digitPad:pad,skinIndex}=part.geometry.attributes;
        const compressed=new Set(),sliding=new Set();
        for(let i=0;i<pad.count;i++)if(pad.getW(i)<0){
          const digit=bones[skinIndex.getX(i)].name;
          ok(digit.startsWith(side+'Hand')&&digit.endsWith('3'));
          const x=Math.abs(pad.getX(i)),y=pad.getY(i);
          ok(x<=1&&y>=0&&y<=1);
          if(x>0)sliding.add(digit);
          if(y>0)compressed.add(digit);
        }
        equal(sliding.size,5*squeeze);
        equal(compressed.size,5*squeeze);
        deepEqual(body.geometry.attributes.digitPad.array,original);
      }
      break; // The lead export carries the full optical hand.
    }
  });

const browser=process.env.THIS_3D_CHROMIUM;
test('at equal compression, positive longitudinal slip moves raised crowns towards the tip on all ten digits',
  {skip:!browser},async()=>{
    const charts=await samplePulp(browser,{width:120,height:148,shearTest:true});
    equal(charts.length,10);
    for(const {values,width,height,i} of charts){
      let responseEnergy=0,work=0,gradient=0;
      const mean=j=>.5*(values[j]+values[j+1]);
      for(let j=2*width;j<2*width*(height-1);j+=2){
        const slope=.5*(mean(j+2*width)-mean(j-2*width));
        const response=values[j]-values[j+1];
        responseEnergy+=response*response;work+=response*slope;gradient+=slope*slope;
      }
      const correlation=work/Math.sqrt(responseEnergy*gradient);
      ok(correlation>.25,'digit '+i+' axial correlation '+correlation);
      const rms=Math.sqrt(responseEnergy/(width*(height-2)));
      ok(rms>.12&&rms<9,'digit '+i+' shear response µm '+rms);
    }
  });
