// A character's skin is kept clear of other shapes by Rapier. If another
// capsule stands on top, the two skins can pin the lower one to the floor.
// A step shorter than their measured *surface* gap cannot hit the passenger.
const clearanceMargin=.001;

export function ridersClearOfStep(physics,id,dx,dy,dz){
 const carrier=physics.pets.get(id);
 if(!carrier||physics.pets.size<2||dy>0)return null;
 const travel=Math.hypot(dx,dy,dz),skin=physics.controller.offset()+.004;
 if(!Number.isFinite(travel)||travel+clearanceMargin>=skin)return null;
 const base=carrier.body.translation();
 let riders=null;
 for(const passenger of physics.pets.values()){
  if(passenger===carrier)continue;
  const p=passenger.body.translation(),rise=p.y-base.y;
  // A side neighbour may also be treated as a moving platform by Rapier.
  const probe=skin*2;
  const sx=p.x-base.x,sz=p.z-base.z,reach=carrier.height+passenger.height+probe;
  if(sx*sx+rise*rise+sz*sz>reach*reach)continue;
  const contact=carrier.collider.contactCollider(passenger.collider,probe);
  if(!contact)continue;
  let clearance=contact.distance;
  const rider=rise>0&&contact.normal1.y>=.8&&clearance<=skin;
  if(!rider){
   if(Math.abs(contact.normal1.y)>.2)continue;
   // Reserve the controller skin and the neighbour's entire pending step.
   const next=passenger.body.nextTranslation();
   clearance-=physics.controller.offset()+Math.hypot(next.x-p.x,next.y-p.y,next.z-p.z);
  }
  if(clearance<=travel+clearanceMargin)continue;
  riders??=new Map();
  riders.set(passenger.collider.handle,clearance);
 }
 return riders;
}

// Autostep and snapping can produce a displacement longer than requested.
// In that case run the regular sweep again with all passenger colliders.
export function clearsRiders(riders,movement){
 const travel=Math.hypot(movement.x,movement.y,movement.z);
 for(const clearance of riders.values())if(travel+clearanceMargin>=clearance)return false;
 return true;
}
