import {solarVisibility} from '../../src/lunar-shadow.js';
import {noise} from './site.js';
import {directionCell,stellarAtlas} from '../../src/stellar-atlas.js';

const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
function points(rgb,k,sky,x,y,z,focal,space,r2,s2){
  const dark=space?1:Math.max(1-smooth((sky.sun[1]+.3)/.255),.53*smooth((sky.solarEclipse-.97)/.03))*smooth(y/.07);
  if(!dark||r2<sky.moonRadius**2||s2<sky.sunRadius**2)return;
  const {frame:f,bodies}=sky.night;
  const u=x*f[0]+y*f[1]+z*f[2],v=x*f[3]+y*f[4]+z*f[5],w=x*f[6]+y*f[7]+z*f[8];
  const data=stellarAtlas().data;
  const index=4*directionCell(u,v,w),end=4*(data[index]+data[index+1]);
  const footprint=.76*Math.min(.004,1/focal)**2;
  let red=0,green=0,blue=0;
  for(let j=4*data[index];j<end;j+=4){
    const d=((data[j]-u)**2+(data[j+1]-v)**2+(data[j+2]-w)**2)/footprint;
    if(d>=9)continue;
    const c=data[j+3],gain=5*Math.exp(-d)/65025;
    red+=(c&255)**2*gain;
    green+=((c>>>8)&255)**2*gain;
    blue+=(c>>>16)**2*gain;
  }
  for(let i=0;i<bodies.length;i++){
    const p=bodies[i],a=p.direction;
    const d=((x-a[0])**2+(y-a[1])**2+(z-a[2])**2)/(footprint+p.radius**2);
    if(d>=64)continue;
    const gain=p.energy*(Math.exp(-.86*d)+.025*Math.exp(-.1*d));
    red+=gain*p.color[0];green+=gain*p.color[1];blue+=gain*p.color[2];
  }
  const moonlight=space?0:sky.moonlight,halo=moonlight/(1+200*r2);
  const contrast=1/(1+2.8*moonlight+22*halo);
  const path=space?0:Math.max(0,1/Math.sqrt(.0013+y*y)-1);
  // Canvas works in display values. Add light in approximately linear
  // space instead of adding colour codes to the night sky.
  const strength=dark*65025;
  rgb[k]=Math.sqrt(rgb[k]**2+strength*(red*contrast*Math.exp(-.14*path)+.033*halo));
  rgb[k+1]=Math.sqrt(rgb[k+1]**2+strength*(green*contrast*Math.exp(-.20*path)+.043*halo));
  rgb[k+2]=Math.sqrt(rgb[k+2]**2+strength*(blue*contrast*Math.exp(-.33*path)+.063*halo));
}


// Display-referred shoulder. Apply one scale to all three channels
// before quantisation, retaining the colour and slope of sunlit snow.
// Unit slope up to 174, continuous derivative, asymptote at 254.
export function highlight(peak){
  if(peak<=174)return 1;
  const d=peak-174;
  return (174+80*d/(80+d))/peak;
}

// Keep unconfigured software-renderer callers on the original light.
export const initialSun=[.748,.36,-.567];

// Display-referred counterpart of lunarDiscs. A worker calls this only
// for sky pixels before the premultiplied weather layer. Directions use
// the walker's local axes on the ground, the rotated chart in orbit.
export function drawDiscs(rgb,k,sky,x,y,z,focal,space=false){
  const {sun,moon,sunRadius,moonRadius,positionKm}=sky;
  const dx=x-moon[0],dy=y-moon[1],dz=z-moon[2];
  const r2=dx*dx+dy*dy+dz*dz;
  const s2=(x-sun[0])**2+(y-sun[1])**2+(z-sun[2])**2;
  if(sky.night)points(rgb,k,sky,x,y,z,focal,space,r2,s2);
  const pixel=Math.min(.004,.65/focal);
  const corona=!space&&sky.solarEclipse>.97&&sunRadius>0;
  if(r2>(moonRadius+pixel)**2&&s2>((corona?4:1)*sunRadius+pixel)**2)return;
  const limb=Math.min(1,Math.max(0,.5+.5*(moonRadius-Math.sqrt(r2))/pixel));
  const solar=Math.min(1,Math.max(0,.5+.5*(sunRadius-Math.sqrt(s2))/pixel));
  const beam=Math.max(0,solar-limb)*(space?1:Math.min(1,Math.max(0,sun[1]*50)));
  if(corona&&limb<1){
    const height=Math.max(0,Math.sqrt(s2)/sunRadius-1);
    const t=(sky.solarEclipse-.97)/.03;
    const glow=Math.sqrt((1-limb)*t*t*(3-2*t)*(.72*Math.exp(-16*height)+.28*Math.exp(-3.8*height)));
    rgb[k]+=187*glow;
    rgb[k+1]+=201*glow;
    rgb[k+2]+=221*glow;
  }
  const facing=Math.sqrt(Math.max(0,1-r2*(1-.25*r2)/(moonRadius*moonRadius)));
  const scale=facing+.5*r2/moonRadius;
  const nx=dx/moonRadius-scale*x,ny=dy/moonRadius-scale*y,nz=dz/moonRadius-scale*z;
  const light=Math.max(0,nx*sun[0]+ny*sun[1]+nz*sun[2]);
  // Fade in dark plains on the sphere when a telescope resolves at
  // least 32 pixels across its diameter. Ordinary sky rays skip noise.
  let albedo=1;
  const diameter=2*focal*moonRadius;
  if(limb>0&&light>0&&diameter>32){
    const u=3.8*nx+17.3,v=3.8*ny+17.3,w=3.8*nz;
    const plains=.56*noise(u+w,v-w)+.3*noise(2.7*u,2.7*(v+w))+.14*noise(7.1*(u-w),7.1*v);
    albedo-=Math.min(1,(diameter-32)/24)*Math.min(.6,Math.max(0,.19+.61*plains));
  }
  const reflected=Math.sqrt(Math.min(1,2.12*light*albedo/(.12+light+facing)));
  const phase=sky.fraction??1;
  const earthshine=.009*(1-phase)**2*smooth((phase-.001)/.064)*(1-smooth((phase-.2)/.28));
  const moonGlow=limb*Math.sqrt(reflected*reflected+earthshine*facing)*(space?1:Math.min(1,Math.max(0,moon[1]*12)));
  // Measure each sunlit point's distance to Earth's shadow axis. Use
  // the planet-centred position even when the eye is out in orbit.
  let shadow=sky.lunarEclipse;
  if(moonGlow>0&&positionKm&&sunRadius>0){
    const a=positionKm[0]+1737.4*nx,b=positionKm[1]+1737.4*ny,c=positionKm[2]+1737.4*nz;
    const depth=-(a*sun[0]+b*sun[1]+c*sun[2]);
    shadow=0;
    if(depth>0){
      const offset=Math.hypot(a+depth*sun[0],b+depth*sun[1],c+depth*sun[2]);
      const r=depth*Math.sin(sunRadius);
      shadow=1-solarVisibility(offset,6371*(1+r/695700),r);
    }
  }
  const keep=space?1-limb:1;
  const tint=!space&&sky.spectrum;
  if(tint){
    for(let i=0;i<3;i++){
      const red=i===0?.11:i===1?.022:.008;
      rgb[k+i]=keep*rgb[k+i]+255*(beam*Math.sqrt(tint.solarTint[i])+
        moonGlow*Math.sqrt((1-shadow)*tint.lunarTint[i]+shadow*red));
    }
    return;
  }
  rgb[k]=keep*rgb[k]+255*beam+242*moonGlow*Math.sqrt(1-.89*shadow);
  rgb[k+1]=keep*rgb[k+1]+251*beam+238*moonGlow*Math.sqrt(1-.977*shadow);
  rgb[k+2]=keep*rgb[k+2]+240*beam+228*moonGlow*Math.sqrt(1-.991*shadow);
}
