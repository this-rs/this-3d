// A read-only sample in SI units. The physical centre and inertia, including
// offset compound shapes, come from the backend rather than the scene mesh.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export function sampleRigidEnergy(world,check) {
  const {tick,origin=[0,0,0],bodies}=world.visible();
  const gravity=world.gravity;
  const rows=[];
  const linearMomentum=[0,0,0], angularMomentum=[0,0,0];
  let translationJ=0, rotationJ=0, potentialJ=0;
  // Visible bodies include copies admitted by the host. Only dynamics have
  // a velocity. This skips static scenery, paths and actors.
  for(const {id,velocity} of bodies) {
    if(!velocity)continue;
    check();
    const {mass,centerOfMass,linearVelocity}=world.rigidBodyKinematics(id);
    const {generation}=world.rigidBodyReference(id);
    const center=centerOfMass.map((v,k)=>v+origin[k]);
    const linear=.5*mass*dot(linearVelocity,linearVelocity);
    const {rotationJ:angular,angularMomentum:spin}=world.rigidBodySpin(id);
    // Orbital angular momentum uses the same fixed document origin on every tick.
    const [x,y,z]=center, p=linearVelocity.map(v=>mass*v), [px,py,pz]=p;
    const h=[spin[0]+(y*pz-z*py),spin[1]+(z*px-x*pz),spin[2]+(x*py-y*px)];
    for(let k=0;k<3;k++){
      linearMomentum[k]+=p[k];
      angularMomentum[k]+=h[k];
    }
    const potential=-mass*dot(gravity,center);
    rows.push({id,generation,center,translationJ:linear,rotationJ:angular,potentialJ:potential,
      linearMomentum:p,angularMomentum:h});
    translationJ+=linear;
    rotationJ+=angular;
    potentialJ+=potential;
  }
  const totalJ=translationJ+rotationJ+potentialJ;
  if(!Number.isFinite(totalJ))throw new Error('non-finite rigid energy');
  if(!linearMomentum.every(Number.isFinite)||!angularMomentum.every(Number.isFinite))throw new Error('non-finite rigid momentum');
  return {tick,bodies:rows,translationJ,rotationJ,potentialJ,totalJ,linearMomentum,angularMomentum};
}

// Two consecutive captures of one world and the receipt between them. The
// remainder includes ALL unmeasured work, including friction and constraints.
export function rigidEnergyChange(before,receipt,after) {
  if(before.tick+1!==after.tick || receipt.tick!==after.tick)
    throw new RangeError('Expected consecutive energy samples and their receipt');
  if(before.bodies.length!==after.bodies.length)throw new RangeError('Rigid body population changed');
  const moved=new Map();
  let changeJ=0, forceWorkJ=0, motorWorkJ=0;
  for(let i=0;i<before.bodies.length;i++){
    const a=before.bodies[i], b=after.bodies[i];
    if(a.id!==b.id || a.generation!==b.generation)throw new RangeError('Rigid body population changed');
    // Difference each component before summing, so a large potential zero
    // cannot swallow a small kinetic change.
    changeJ+=(b.translationJ-a.translationJ)+(b.rotationJ-a.rotationJ)+(b.potentialJ-a.potentialJ);
    moved.set(a.id,b.center.map((v,k)=>v-a.center[k]));
  }
  for(const {body,force,torque} of receipt.wrenches??[]){
    if(torque.some(t=>t!==0))throw new RangeError('External torque work is unavailable');
    if(!moved.has(body))throw new RangeError('Unknown body in receipt');
    forceWorkJ+=dot(force,moved.get(body));
  }
  for(const motor of receipt.motors??[])motorWorkJ+=motor.work;
  return {changeJ,forceWorkJ,motorWorkJ,residualJ:changeJ-forceWorkJ-motorWorkJ};
}
