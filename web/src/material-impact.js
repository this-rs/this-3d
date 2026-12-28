// Normal impact of a porous ice sphere on a half-space. Representative
// effective properties for a short impact, not measured site constants.
// Moduli include the Poisson correction. Optical roughness is independent
// of restitution; a liquid has no load-bearing skeleton in this model.
const material=(modulus,yieldStress,restitution,roughness)=>
  Object.freeze({modulus,yieldStress,restitution,roughness});
export const surfaceMaterials=Object.freeze({
  rock:material(45e9,900e6,.52,.67),
  ice:material(9e9,95e6,.61,.16),
  soil:material(18e6,.36e6,.23,.88),
  sand:material(7e6,.16e6,.12,.79),
  snow:material(.55e6,.028e6,.06,.91),
  vegetation:material(2e6,.095e6,.34,.82),
  water:material(0,0,0,.045)
});
const clamp=x=>Math.min(1,Math.max(0,x));

export function hailImpact(body,material,normalSpeed=body.speed,wetness=0){
  if(typeof material!=='string'||!Object.hasOwn(surfaceMaterials,material))
    throw new RangeError('Unknown impact material');
  const target=surfaceMaterials[material];
  const {ice,water,diameter,density,roughness}=body;
  if(![ice,water,diameter,density,roughness,normalSpeed,wetness].every(Number.isFinite)||
     ice<0||water<0||diameter<=0||density<=0||roughness<0||roughness>1)
    throw new RangeError('Invalid hail impact');
  const v=Math.max(0,normalSpeed);
  const energy=.5*(ice+water)*v*v;
  // The liquid film separates on contact. Its energy cannot drive cracks.
  const solidEnergy=.5*ice*v*v;
  const compact=clamp(density/917);
  const strength=ice>0?4e6*compact**2*(1-.35*roughness):0;
  let indentation=0,compression=0,stress=0,fracture=0,fractureEnergy=0,rebound=0,fragmentSpeed=0;
  if(solidEnergy>0&&target.modulus>0){
    const radius=diameter*.5,area=Math.PI*radius**2;
    const hailModulus=9e9*compact**3;
    const effective=1/(1/hailModulus+1/target.modulus);
    const hailShare=effective/hailModulus;
    // Hertz force k*d^(3/2), contact area pi*R*d. Once the mean
    // pressure reaches substrate yield, force only grows with area.
    const k=4/3*effective*Math.sqrt(radius);
    const limit=Math.min(radius,(Math.PI*radius*target.yieldStress/k)**2);
    const onset=.4*k*limit**2.5;
    let depth,force;
    if(solidEnergy<=onset){
      depth=(2.5*solidEnergy/k)**.4;
      force=k*depth**1.5;
    }else{
      const slope=k*Math.sqrt(limit);
      const squared=limit**2+2*(solidEnergy-onset)/slope;
      // Beyond a hemisphere the projected area stays constant. Stop
      // resolving penetration after two diameters in loose material.
      depth=squared<radius**2?Math.sqrt(squared):
        Math.min(4*radius,radius+(squared-radius**2)/(2*radius));
      force=slope*Math.min(radius,depth);
    }
    const elasticDepth=Math.min(limit,depth);
    compression=elasticDepth*hailShare;
    indentation=depth-compression;
    const stored=Math.min(solidEnergy,.4*force*elasticDepth);
    stress=force/area;

    // Nominal splitting stress and fracture work are separate gates.
    // One through-crack costs Gc times projected area. More crack
    // area releases progressively more chips, with a six-chip budget.
    const crackWork=6*area; // effective fracture energy 6 J/m²
    const available=.18*stored*hailShare;
    if(stress>strength&&available>crackWork){
      fracture=(1-strength/stress)*(1-crackWork/available);
      fractureEnergy=Math.min(available,crackWork*(1+5*fracture));
    }
    const damping=(1-.63*clamp(wetness))*(1-.4*roughness)*ice/(ice+water);
    const recovery=damping*Math.sqrt(2*Math.max(0,stored-fractureEnergy)/ice);
    rebound=target.restitution*(1-fracture)*recovery;
    // Equal-speed chips receive at most 4% of their mass share of
    // unspent elastic energy. The renderer chooses directions only.
    if(fracture>0)fragmentSpeed=.2*recovery;
  }
  const fragmentMass=ice*fracture,coreMass=ice-fragmentMass;
  const reboundEnergy=.5*coreMass*rebound**2;
  const fragmentEnergy=.5*fragmentMass*fragmentSpeed**2;
  const dissipatedEnergy=energy-reboundEnergy-fractureEnergy-fragmentEnergy;
  return {energy,rebound,indentation,compression,stress,strength,fracture,
    fragments:Math.ceil(6*fracture),fragmentMass,coreMass,waterMass:water,
    reboundEnergy,fractureEnergy,fragmentSpeed,fragmentEnergy,dissipatedEnergy};
}
