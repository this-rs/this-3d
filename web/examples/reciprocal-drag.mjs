import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';

const coupling=await createReciprocalDrag1D({
  bodyMass:2,fluidMass:8,dragCoefficient:1.6,initialBodyVelocity:1,
});
try{
  for(let tick=0;tick<60;tick++)coupling.step(tick);
  const state=coupling.state();
  const {bodyMass,bodyVelocity,fluidMass,fluidVelocity,fluidMomentum}=state;
  console.log(JSON.stringify({...state,momentum:bodyMass*bodyVelocity+fluidMomentum,
    kineticEnergy:.5*(bodyMass*bodyVelocity**2+fluidMass*fluidVelocity**2)},null,2));
}finally{coupling.dispose();}
