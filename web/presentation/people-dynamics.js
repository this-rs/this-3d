import {Quaternion,Vector3} from 'three';
import {createActivation} from './people-activation.js';

// Relative displacement of a mass on a moving support, in world metres.
// Exact underdamped solution for a constant forcing over the sample.
// The coefficients are perceptual estimates, not subject measurements.
function mode(){
  const displacement=new Vector3(),velocity=new Vector3(),local=new Vector3();
  const x=new Vector3(),equilibrium=new Vector3();
  function step(dt,force,hz,damping,inverse){
    if(!dt){
      displacement.setScalar(0);velocity.setScalar(0);local.setScalar(0);
      return false;
    }
    const w=2*Math.PI*hz,a=damping*w,b=Math.sqrt(w*w-a*a);
    const decay=Math.exp(-a*dt),c=decay*Math.cos(b*dt),s=decay*Math.sin(b*dt)/b;
    equilibrium.copy(force).divideScalar(w*w);
    x.subVectors(displacement,equilibrium);
    displacement.copy(x).multiplyScalar(c+a*s).addScaledVector(velocity,s).add(equilibrium);
    velocity.multiplyScalar(c-a*s).addScaledVector(x,-w*w*s);
    local.copy(displacement).applyQuaternion(inverse);
    return displacement.lengthSq()>1e-14||velocity.lengthSq()>1e-10;
  }
  return {local,step};
}

// Use the weighted centre of each moving region, off the joint pivot.
// Bone indices are carried by the unsplit surface. A swinging arm remains
// independent of the waist even on a body where they touch in bind pose.
function region(bone){
  const skin=mode(),fat=mode(),centre=new Vector3(),previous=new Vector3();
  const point=new Vector3(),speed=new Vector3(),velocity=new Vector3(),force=new Vector3();
  const inverse=new Quaternion();
  let total=0,tone=0,depth=0,primed=false;
  function add(p,w,firm,mm){
    centre.addScaledVector(p,w);total+=w;tone+=w*firm;depth+=w*mm;
  }
  function bind(){
    // In a Lead the rest bone axes are parallel to the model axes.
    centre.divideScalar(total).sub(bone.getWorldPosition(point));
    tone/=total;depth/=total;
  }
  function step(dt,load){
    point.copy(centre).applyMatrix4(bone.matrixWorld);
    speed.subVectors(point,previous);
    previous.copy(point);
    if(!dt||speed.length()>dt*17+.08){
      primed=false;velocity.setScalar(0);dt=0;
    }else{
      speed.divideScalar(dt);
      // The first interval measures velocity, not acceleration.
      if(!primed)velocity.copy(speed);
      const blend=1-Math.exp(-dt/.019);
      force.subVectors(velocity,speed).multiplyScalar(blend/dt).clampLength(0,66);
      velocity.lerp(speed,blend);primed=true;
    }
    inverse.setFromRotationMatrix(bone.matrixWorld).normalize().invert();
    const firm=Math.min(1,tone+.21*load);
    const heavy=Math.min(1,depth/28);
    const moving=fat.step(dt,force,8.7+4.4*firm-3.1*heavy,.34+.24*firm,inverse);
    return skin.step(dt,force,12+6*firm,.50+.22*firm,inverse)||moving;
  }
  return {add,bind,step,skin:skin.local,fat:fat.local};
}

// Muscle bellies lift the surface while their margins recede. Subtract
// the area-weighted mean independently on each side so every recruitment
// has near-zero first-order volume change, including partial activation.
function contractions(points){
  const groups=Array.from({length:10},()=>({sum:0,area:0}));
  for(const p of points)for(const m of p.muscles){
    const g=groups[m.id],area=p.area*m.weight;
    g.area+=area;g.sum+=area*m.belly;
  }
  for(const p of points)for(const m of p.muscles){
    const g=groups[m.id];
    m.gain=.010*m.weight*(m.belly-g.sum/Math.max(1e-15,g.area));
  }
}

export function createDynamics(buffer,bones,rest,normals,area){
  const field=new Uint8Array(buffer);
  if(field.length!==16*rest.length/3)throw Error('Invalid People tissue size');
  const activation=createActivation(bones),levels=new Float32Array(10);
  const drivers=new Map(),points=[],point=new Vector3();
  for(let i=0;i<rest.length/3;i++){
    const s=i*16,mobility=field[s+2]/255;
    if(!mobility)continue;
    const tone=field[s+1]/255,mm=field[s]*.25;
    point.fromArray(rest,i*3);
    const links=[],muscles=[];
    let sum=0;
    for(let k=0;k<4;k++)sum+=field[s+12+k];
    if(Math.abs(sum-255)>2)throw Error('Invalid People tissue weights');
    for(let k=0;k<4;k++){
      const weight=field[s+12+k]/sum;
      if(!weight)continue;
      const bone=bones[field[s+8+k]];
      if(!bone)throw Error('Unknown People tissue joint');
      if(!drivers.has(bone))drivers.set(bone,region(bone));
      const driver=drivers.get(bone);
      driver.add(point,weight*mobility*area[i],tone,mm);
      links.push({driver,weight});
    }
    for(let k=0;k<5;k++){
      const belly=field[s+3+k]/255;
      if(belly)muscles.push({id:k+(point.x>=0?0:5),belly,
        weight:Math.sqrt(belly)/(1+.036*mm),gain:0});
    }
    points.push({address:8*i,normal:new Vector3().fromArray(normals,3*i),links,muscles,area:area[i],
      skin:mobility*(1.22-.68*tone),fat:mobility*Math.min(1,mm/22)*(1.13-.48*tone)});
  }
  for(const driver of drivers.values())driver.bind();
  contractions(points);
  let last,active=false;
  function update(seconds,avatar){
    if(!Number.isFinite(seconds)||seconds===last)return false;
    const dt=seconds-last;
    last=seconds;
    activation.update(seconds,avatar);
    const step=dt>0&&dt<=.25?dt:0;
    let dirty=active;
    active=false;
    for(let i=0;i<10;i++){
      const value=i<5?activation.left[i]:activation.right[i-5];
      if(Math.abs(value-levels[i])>1e-5){levels[i]=value;dirty=true;}
    }
    for(const [bone,driver] of drivers){
      const offset=bone.name.startsWith('Right')?5:0;
      const load=bone.name.endsWith('UpLeg')?Math.max(levels[offset],levels[offset+1]):
        bone.name.endsWith('Leg')?levels[offset+2]:bone.name.endsWith('Arm')?levels[offset+4]:
        bone.name==='Hips'?Math.max(levels[3],levels[8]):0;
      if(driver.step(step,load))active=true;
    }
    return dirty||active;
  }
  const glide=new Vector3(),bulk=new Vector3();
  function apply(data){
    for(const p of points){
      glide.setScalar(0);bulk.setScalar(0);
      for(const {driver,weight} of p.links){
        glide.addScaledVector(driver.skin,weight);
        bulk.addScaledVector(driver.fat,weight);
      }
      let lift=0,load=0;
      for(const m of p.muscles){
        const level=levels[m.id];
        lift+=level*m.gain;load+=level*m.belly;
      }
      // Superficial shear slides mostly along the tangent plane. The
      // deeper layer also changes the silhouette. Loading stiffens both.
      const compliance=1/(1+.40*load);
      glide.addScaledVector(p.normal,-.78*glide.dot(p.normal)).multiplyScalar(p.skin*compliance);
      glide.addScaledVector(bulk,p.fat*compliance).addScaledVector(p.normal,lift);
      const j=p.address;
      data[j]+=glide.x;data[j+1]+=glide.y;data[j+2]+=glide.z;
    }
  }
  return {update,apply};
}
