import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Vector3,Matrix3} from 'three';
import {createBodyShadow} from '../examples/descent/body-shadow.js';
import {createAvatar} from '../examples/descent/avatar.js';

test('sun projection preserves limb radii, ray depth and skinned sole contacts',t=>{
  const avatar=createAvatar({height:()=>1430,light:{uniforms:{}}});
  t.after(()=>avatar.dispose());
  avatar.update({x:4,z:11,base:1430,yaw:.7,swim:0,speed:1.75,distance:.34,elapsed:.4});
  for(const sun of [new Vector3(.748,.36,-.567).normalize(),new Vector3(0,1,0)]){
    const shadow=createBodyShadow(sun);
    shadow.update(avatar.points,avatar.soles);
    const {solarFrame,walkerOrigin,walkerJoints,soleEnds}=shadow.uniforms;
    const frame=new Matrix3().fromArray(solarFrame.value);
    const origin=new Vector3().fromArray(walkerOrigin.value);
    const project=p=>new Vector3().copy(p).sub(origin).applyMatrix3(frame);
    const shoulder=project(avatar.points[5]);
    const receiver=project(new Vector3().copy(avatar.points[5]).addScaledVector(sun,-4));
    ok(shoulder.distanceTo(new Vector3().fromArray(walkerJoints.value,7*4))<1e-6);
    ok(shoulder.sub(receiver).distanceTo(new Vector3(0,0,4))<1e-6);
    for(const [i,foot] of avatar.soles.entries()){
      const heel=new Vector3().fromArray(soleEnds.value,6*(1-i)).add(origin);
      const ball=new Vector3().fromArray(soleEnds.value,6*(1-i)+3).add(origin);
      ok(heel.distanceTo(foot.heel)<1e-6&&ball.distanceTo(foot.ball)<1e-6);
    }
  }
});

test('the refracted shadow keeps the original interface projection',()=>{
  const sun=new Vector3(.748,.36,-.567).normalize(),shadow=createBodyShadow(sun);
  const points=Array.from({length:14},(_,i)=>({x:.25,y:(i-6)*.1,z:.48}));
  shadow.update(points);
  equal(shadow.uniforms.walkerOrigin.value[3],0);
  const expected=points.flatMap(({x,y,z})=>{
    const distance=y/(y>0?sun.y:Math.sqrt(1.333**2-1+sun.y**2));
    return [x-sun.x*distance,z-sun.z*distance,y];
  });
  deepEqual(shadow.uniforms.bodyLight.value,new Float32Array(expected));
});

test('the refracted bounds contain every limb and its growing penumbra through a stroke',t=>{
  const avatar=createAvatar({height:()=>-20,light:{uniforms:{}}});
  t.after(()=>avatar.dispose());
  const shadow=createBodyShadow(new Vector3(.748,.36,-.567).normalize());
  const {bodyLight,bodyBounds}=shadow.uniforms;
  const segments=[[8,7,.21],[7,13,.13]];
  for(let i=0;i<2;i++)segments.push([5+i,9+i,.079],[9+i,i,.058],[8,11+i,.108],[11+i,2+i,.078]);
  for(let frame=0;frame<36;frame++){
    const elapsed=frame/12;
    avatar.update({x:-203,z:118+elapsed,base:-1.12-.85*Math.sin(elapsed),yaw:elapsed,
      swim:1,dive:frame>=18?1:0,speed:1.55,distance:1.55*elapsed,elapsed,wetsuit:true});
    shadow.update(avatar.points,avatar.soles,true);
    const [left,top,right,bottom]=bodyBounds.value;
    // At the interface the box should be much smaller than the previous
    // seven-metre circle, even during the airborne recovery of one arm.
    ok((right-left)*(bottom-top)<Math.PI*7**2/4);
    for(const [a,b,r] of segments)for(let step=0;step<=8;step++){
      const f=step/8,q=bodyLight.value;
      const lerp=i=>q[3*a+i]*(1-f)+q[3*b+i]*f;
      const x=lerp(0),z=lerp(1),y=lerp(2);
      for(const h of [.21,0,-.01,-.74,-3,-12,-55]){
        const pad=(.058+.047)*Math.max(-h,0);
        const radius=r+.027+.058*Math.max(0,y-h)+.047*Math.max(-h,0);
        ok(x-radius>=left-pad&&x+radius<=right+pad);
        ok(z-radius>=top-pad&&z+radius<=bottom+pad);
      }
    }
  }
});
