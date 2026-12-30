import {worldFrame} from './world.js';
import {openOcean} from '../../src/ocean.js';
import {MAX_EFFECTS} from '../../src/scene-effects-schema.js';

// This is a runtime sheet. Never serialise it over a user's world
// recipe, and never replace a user-supplied (even disabled) body.
export function planetWater(scene,world,sky){
  if(world?.source!=='nadir'||sky.mode!=='astronomical')return null;
  const effects=scene.effects??[];
  if(!Array.isArray(effects)||effects.length>=MAX_EFFECTS||effects.some(e=>e?.kind==='water'))return null;
  const site=worldFrame(sky.latitude,sky.longitude);
  const datum=Math.max(0,site.height(0,0));
  const size=world.size,extent=Math.max(...size);
  // SceneV2's validated envelope for one sheet. Wider charts may
  // already contain a mixture of authored lakes and exposed coasts.
  if(datum>1000||extent>1000)return null;
  const probes=Math.min(32,Math.ceil(extent/world.cell));
  let bottom=0;
  for(let i=0;i<=probes;i++)for(let j=0;j<=probes;j++)
    bottom=Math.min(bottom,site.height((i/probes-.5)*size[0],(j/probes-.5)*size[1]));
  if(bottom>=-.01)return null;
  const ids=new Set([...scene.nodes,...effects].map(e=>e.id));
  let id='nadir-eau';
  for(let i=1;ids.has(id);i++)id='nadir-eau-'+i;
  // Sheltered inland basins keep the centimetre wind chop. A named
  // sea state in the project remains authoritative on any sheet.
  return {id,kind:'water',position:[0,-datum,0],size,depth:Math.min(100,-bottom),
    segments:Math.min(192,Math.max(32,Math.ceil(extent/Math.max(.65,world.cell)))),
    ...(openOcean(site)?{}:{waveHeight:Math.min(.018,-bottom*.05),waveLength:6,foam:0})};
}
