import {test} from 'node:test';
import {ok,equal,throws,deepEqual} from 'node:assert/strict';
import {hailJourney} from '../src/hail.js';
import {hailImpact,surfaceMaterials} from '../src/material-impact.js';

const storm={base:4545.961920856464,top:8648.4375,updraft:30,
  supercooled:1.1358395675905246,freezing:1030,altitude:4.175622};
const {ground,release,history}=hailJourney(storm,true);
const near=(x,y)=>ok(Math.abs(x-y)<=1e-12*Math.max(1e-10,Math.abs(y)),x+' vs '+y);

test('the same hailstone compresses against rock and penetrates loose surfaces',()=>{
  const results=Object.keys(surfaceMaterials).map(m=>hailImpact(ground,m));
  const [rock,ice,soil,sand,snow,vegetation,water]=results;
  for(const result of results)equal(result.energy,rock.energy);
  ok(rock.compression>ice.compression&&ice.compression>soil.compression);
  ok(rock.indentation<ice.indentation&&ice.indentation<soil.indentation);
  ok(soil.indentation<sand.indentation&&sand.indentation<vegetation.indentation);
  ok(vegetation.indentation<snow.indentation);
  ok(ice.rebound>vegetation.rebound&&vegetation.rebound>soil.rebound);
  ok(soil.rebound>sand.rebound&&sand.rebound>snow.rebound);
  ok(rock.fracture>0&&rock.fragmentMass>0);
  for(const r of results.slice(1))equal(r.fragments,0);
  equal(water.indentation+water.compression+water.rebound,0);
  equal(water.dissipatedEnergy,water.energy);
});

test('both splitting stress and work to open a crack are needed',()=>{
  // At equal speed and density, Hertz nominal stress is size-independent.
  // Stored energy scales with volume, the first crack with area.
  const scale=s=>({...ground,diameter:ground.diameter*s,ice:ground.ice*s**3,water:ground.water*s**3});
  const small=hailImpact(scale(.5),'rock',5),large=hailImpact(ground,'rock',5);
  near(small.stress,large.stress);
  ok(small.stress>small.strength&&small.fracture===0&&large.fracture>0);
  const slow=hailImpact(scale(4),'rock',3.5);
  ok(slow.energy>large.energy*16&&slow.stress<slow.strength&&slow.fracture===0);
  let previous=0;
  for(const v of [3,5,6,8,10,15,20,40]){
    const r=hailImpact(ground,'rock',v);
    ok(r.fracture>=previous);
    previous=r.fracture;
  }
  ok(previous>.8);
});

test('wetness damps recoil, separating bodies and fully melted drops cannot bounce',()=>{
  const dry=hailImpact(ground,'rock'),wet=hailImpact(ground,'rock',ground.speed,1);
  ok(wet.rebound<dry.rebound&&wet.dissipatedEnergy>dry.dissipatedEnergy);
  equal(wet.fracture,dry.fracture);
  deepEqual(hailImpact(ground,'rock',-1),hailImpact(ground,'rock',0));
  const rain=hailJourney({...storm,freezing:4000}).ground;
  equal(rain.ice,0);
  const drop=hailImpact(rain,'rock');
  equal(drop.rebound+drop.compression+drop.indentation+drop.fragments,0);
  equal(drop.waterMass,rain.water);
  equal(drop.energy,drop.dissipatedEnergy);
});

test('bounded deformation, fragment count, mass and normal energy through the column',()=>{
  for(const body of [history[0],release,ground]){
    for(const material of Object.keys(surfaceMaterials)){
      for(const v of [0,.001,1,7,10,40,150]){
        const r=hailImpact(body,material,v,.4);
        ok(Object.values(r).every(x=>Number.isFinite(x)&&x>=0));
        ok(r.indentation+r.compression<=body.diameter*2);
        ok(r.fracture<=1&&Number.isInteger(r.fragments)&&r.fragments<=6);
        equal(r.fragments===0,r.fracture===0);
        near(r.fragmentMass+r.coreMass,body.ice);
        equal(r.waterMass,body.water);
        near(r.energy,.5*(body.ice+body.water)*v**2);
        near(r.reboundEnergy,.5*r.coreMass*r.rebound**2);
        equal(r.fragmentSpeed===0,r.fragments===0);
        equal(r.fractureEnergy===0,r.fragments===0);
        near(r.fragmentEnergy,.5*r.fragmentMass*r.fragmentSpeed**2);
        ok(r.fragmentEnergy<=.04*r.fracture*(.5*body.ice*v**2-r.fractureEnergy));
        if(r.fragments)ok(r.fractureEnergy>=6*Math.PI*(body.diameter/2)**2);
        near(r.energy,r.dissipatedEnergy+r.reboundEnergy+r.fractureEnergy+r.fragmentEnergy);
        ok(r.rebound<=v);
      }
    }
  }
});

test('invalid inputs never masquerade as an impact on a known material',()=>{
  for(const key of ['constructor','lava','__proto__'])throws(()=>hailImpact(ground,key),RangeError);
  for(const change of [{diameter:0},{density:NaN},{ice:-1},{roughness:2},{water:Infinity}])
    throws(()=>hailImpact({...ground,...change},'rock'),RangeError);
  throws(()=>hailImpact(ground,'soil',NaN),RangeError);
});
