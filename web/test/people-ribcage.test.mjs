import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {BufferAttribute,CylinderGeometry,Vector3} from 'three';
import {ribcage} from '../presentation/people-ribcage.js';

// Integrate the displaced shell, independently of the strain solver.
function torso(width,depth){
  const height=.413;
  const g=new CylinderGeometry(1,1,height,48,36,true).scale(width,1,depth).translate(0,height/2,0);
  const n=g.attributes.position.count;
  g.setAttribute('skinIndex',new BufferAttribute(new Uint16Array(n*4),4));
  const weights=new BufferAttribute(new Float32Array(n*4),4);
  for(let i=0;i<n;i++)weights.setX(i,1);
  g.setAttribute('skinWeight',weights);
  const body={geometry:g,material:{name:'body'},skeleton:{bones:[{name:'Spine2'}]}};
  const spine=[.019,.108,.106,.180].map(y=>({position:new Vector3(0,y,0)}));
  const field=ribcage([body],new Vector3(),spine);
  const inhale=(x,y,z)=>field(new Vector3(),x,y,z,true).add(field(new Vector3(),x,y,z,false));
  let delta=0;
  for(let i=0;i<200;i++){
    const y=height*(i+.5)/200;
    const a=width+inhale(width,y,0).x;
    const b=depth+(inhale(0,y,depth).z-inhale(0,y,-depth).z)/2;
    delta+=Math.PI*(a*b-width*depth)*height/200;
  }
  return {ml:delta*1e6,sternum:inhale(0,.32,depth),belly:inhale(0,.125,depth)};
}

test('measured chest sections distribute inspiration across different rib cage widths',()=>{
  const narrow=torso(.11,.095),wide=torso(.16,.095);
  for(const shape of [narrow,wide]){
    ok(shape.ml>460&&shape.ml<500);
    ok(shape.sternum.y>0&&shape.belly.y<0);
    ok(shape.sternum.z>shape.belly.z&&shape.belly.z>0);
  }
  ok(narrow.sternum.z>1.3*wide.sternum.z);
});
