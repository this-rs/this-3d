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
  const {sun,moon,sunRadius,moonRadius,lunarEclipse}=sky;
  const dx=x-moon[0],dy=y-moon[1],dz=z-moon[2];
  const r2=dx*dx+dy*dy+dz*dz;
  const s2=(x-sun[0])**2+(y-sun[1])**2+(z-sun[2])**2;
  const pixel=Math.min(.004,.65/focal);
  if(r2>(moonRadius+pixel)**2&&s2>(sunRadius+pixel)**2)return;
  const limb=Math.min(1,Math.max(0,.5+.5*(moonRadius-Math.sqrt(r2))/pixel));
  const solar=Math.min(1,Math.max(0,.5+.5*(sunRadius-Math.sqrt(s2))/pixel));
  const beam=Math.max(0,solar-limb)*(space?1:Math.min(1,Math.max(0,sun[1]*50)));
  const facing=Math.sqrt(Math.max(0,1-r2/(moonRadius*moonRadius)));
  const light=Math.max(0,(dx*sun[0]+dy*sun[1]+dz*sun[2])/moonRadius-
    (facing+.5*r2/moonRadius)*(x*sun[0]+y*sun[1]+z*sun[2]));
  const reflected=Math.sqrt(Math.min(1,2.12*light/(.12+light+facing)));
  const moonGlow=limb*reflected*(space?1:Math.min(1,Math.max(0,moon[1]*12)));
  const keep=space?1-limb:1;
  rgb[k]=keep*rgb[k]+255*beam+242*moonGlow*(1-.64*lunarEclipse);
  rgb[k+1]=keep*rgb[k+1]+251*beam+238*moonGlow*(1-.86*lunarEclipse);
  rgb[k+2]=keep*rgb[k+2]+240*beam+228*moonGlow*(1-.94*lunarEclipse);
}
