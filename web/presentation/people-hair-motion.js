import {Quaternion,Vector3} from 'three';

// Estimate flow and inertial forces in world space at the nape, so a turn
// moves the hair even when the feet stay planted. Two damped modes give
// the free ends a longer response than the middle of a lock.
export function createHairMotion(){
  const previous=new Vector3(),point=new Vector3(),velocity=new Vector3(),speed=new Vector3();
  const force=new Vector3(),inverse=new Quaternion();
  const modes=[24,14].map(rate=>({rate,x:new Vector3(),v:new Vector3(),local:new Vector3()}));
  let last;
  function update(head,time){
    if(time===last)return;
    const dt=time-last;
    last=time;
    point.set(0,.035,-.072).applyMatrix4(head.matrixWorld);
    speed.subVectors(point,previous);
    previous.copy(point);
    if(!(dt>0&&dt<=.25)||speed.length()>dt*12+.08){
      velocity.setScalar(0);
      for(const {x,v,local} of modes){
        x.setScalar(0);
        v.setScalar(0);
        local.setScalar(0);
      }
      return;
    }
    speed.divideScalar(dt).clampLength(0,10);
    // Filter the measured acceleration before applying it to the spring.
    const blend=1-Math.exp(-22*dt);
    force.subVectors(velocity,speed).multiplyScalar(.20*blend/dt).clampLength(0,8);
    velocity.lerp(speed,blend);
    force.addScaledVector(velocity,-1.7);
    force.x+=.68*Math.sin(2.4*time)+.44*Math.sin(4.3*time+.6);
    force.z+=.45*Math.sin(3.1*time);
    force.y*=.44;
    inverse.setFromRotationMatrix(head.matrixWorld).normalize().invert();
    const steps=Math.ceil(dt*120),h=dt/steps;
    for(const {rate,x,v,local} of modes){
      for(let i=0;i<steps;i++){
        v.addScaledVector(force,h).addScaledVector(x,-rate*rate*h).multiplyScalar(Math.exp(-rate*1.04*h));
        x.addScaledVector(v,h);
      }
      local.copy(x).applyQuaternion(inverse).clampLength(0,.072);
    }
  }
  return {update,bend:modes[0].local,swing:modes[1].local};
}
