import {districtSite,districtDetail} from './district-site.js';
import {groundRelief} from '../../presentation/ground-relief.js';
import {smooth} from '../../presentation/planet-rings.js';
import {flatSnow} from './biome.js';
import {regionalClimate} from './ecology.js';
import {trailDistance,noise,radius} from './site.js';

const inlet={home:true,basis:[1,0,0,0,1,0,0,0,1]};

// Bearing fractions on the undisturbed slope. A bank grades into sand,
// then soil, then turf. Steep joints shed their load even above the
// snowline. Use stable climate, never a camera or a passing shower.
export function groundMix(origin,x,z,y,up=1){
  const site=origin?.basis?origin:inlet, b=site.basis;
  const snow=up<=.68?0:flatSnow(site,y)*smooth((up-.68)/.25);
  const trail=site.home?(1-smooth((trailDistance(x,z)-.39)/.81))*
    (1-smooth((Math.max(Math.abs(x),Math.abs(z))-(districtSite&&z>0?30:27))/(districtSite&&z>0?2:5))):0;
  const exposure=1-smooth((up-.61)/.28);
  const bare=smooth((y-525)/405)*(1-trail);
  const rock=(1-snow)*Math.max(exposure,bare);
  const loose=1-snow-rock;
  const shore=1-smooth((y-.06)/.51);
  const climate=site.home||loose===0||shore===1?null:regionalClimate(b[3],b[4],b[5],y,.5);
  // Inland, wind-blown fines collect on low dry benches. Bare cliffs
  // still expose their rock and an arid slope can retain coarse soil.
  const dune=(climate?.aridity??0)*smooth((up-.8)/.17)*(1-trail);
  const sand=loose*(shore+(1-shore)*dune);
  const grass=(loose-sand)*(climate?.pasture??1)*smooth((y-.44)/1.62)*(1-trail);
  return {rock,earth:loose-sand-grass,sand,grass,snow};
}

export function groundForm(origin){
  const form=groundRelief({basis:origin.basis,radius,noise,
    mixture:(x,z,y,up)=>groundMix(origin,x,z,y,up)});
  if(!origin.home||!districtSite)return form;
  // Suppress centimetre-scale displacement under the paved surface.
  const {sample}=form;
  form.sample=(x,z,y,up,step)=>{
    const weight=districtDetail(x,z);
    return weight?weight*sample(x,z,y,up,step):0;
  };
  return form;
}
