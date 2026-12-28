import {smooth} from '../../presentation/planet-rings.js';
import {flatSnow} from './biome.js';
import {regionalClimate} from './ecology.js';

// Read layer zero of the resident ground arrays with the shader's
// REPEAT/LINEAR convention. Impact tests never read back the framebuffer.
function channel({data,width,height},u,v,c){
  const x=u*width-.5,z=v*height-.5;
  const i=Math.floor(x),j=Math.floor(z),a=x-i,b=z-j;
  const l=4*(i&(width-1))+c,r=4*((i+1)&(width-1))+c;
  const t=width*4*(j&(height-1)),s=width*4*((j+1)&(height-1));
  return ((1-b)*((1-a)*data[t+l]+a*data[t+r])+b*((1-a)*data[s+l]+a*data[s+r]))/255;
}

// A contact needs a single bearing medium. Estimate the dominant layer
// from the same mask, bank, grain bed and stocks as shore() and filmAt().
// Use the actual strike height and normal, independent of the spectator.
export function impactTerrain(origin,{pathMask,minerals,freshSnow,frostFilm},iceAt){
  const {basis}=origin,trail=pathMask.value.image,grains=minerals.value.image;
  return (x,z,h,up)=>{
    const cover=freshSnow.value,glaze=frostFilm.value;
    const patch=(1-smooth((Math.hypot(x,z)-240)/720))*
      (1-smooth((Math.abs(h-cover.y)-45)/165))*smooth(h/.04);
    const dust=(1-Math.exp(-cover.x*.9))*smooth((up-.44)/.5)*patch;
    if(dust>.5||flatSnow(origin,h)*smooth((up-.38)/.46)>.5)return 'snow';
    const u=x/64+.5,v=z/64+.5;
    const r=channel(trail,u,v,0),wet=channel(trail,u,v,1),drift=channel(trail,u,v,3)-.5;
    const path=channel(trail,u,v,2)*(1-smooth((Math.max(Math.abs(x),Math.abs(z))-27)/5));
    const a=x-.83*drift*(.42-1.37*drift)+.14*(r-.5);
    const b=z-.83*drift*1.14+.14*(wet-.5);
    const bed=channel(grains,(.28*a-.96*b)/20.3,(.96*a+.28*b)/20.3,1);
    const bank=1-smooth((h+.39*(r-.5)-.22)/1.88);
    const aggregate=smooth((r-.25*(wet-.5)-.22)/.47);
    const habitat=regionalClimate(basis[3],basis[4],basis[5],h,wet);
    const vegetated=(1-bank)*(1-smooth((path-.11)/.57));
    const gravel=habitat.aridity*vegetated*smooth((bed+.28*(r-.5)-.22)/.53);
    const coarse=Math.max(bank*(.4+.6*aggregate),gravel);
    const rock=(.13+.28*aggregate)*(1-coarse)+.87*coarse;
    const exposed=up<.69||bed>.52&&smooth((bed-.52)/.37)*rock>.45;
    const stock=glaze.z+(glaze.x+(glaze.y-glaze.x)*(exposed?1:rock)-glaze.z)*smooth((up-.65)/.345);
    // Stock in mm water equivalent, the catchment stores metres.
    if(patch>0&&iceAt(x,z,stock*.001)*patch>.00067)return 'ice';
    if(exposed)return 'rock';
    if(h<.315)return 'sand';
    if(vegetated*habitat.pasture*(1-gravel)>.5)return 'vegetation';
    return h>875&&path<.4?'rock':'soil';
  };
}
