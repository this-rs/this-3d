// Direct sunlight, lunar soil and the scattered skylight share a source.
// Sample every 10 nm. Approximate the CIE 1931 2° observer with the
// asymmetric Gaussian fit of Wyman, Sloan & Shirley (JCGT 2013).
const gaussian=(w,centre,l,r)=>Math.exp(-.5*((w-centre)*(w<centre?l:r))**2);
const bands=[],observer=[];
for(let w=380;w<=780;w+=10){
  const x=1.056*gaussian(w,599.8,.0264,.0323)+.362*gaussian(w,442,.0624,.0374)-.065*gaussian(w,501.1,.049,.0382);
  const y=.821*gaussian(w,568.8,.0213,.0247)+.286*gaussian(w,530.9,.0613,.0322);
  const z=1.217*gaussian(w,437,.0845,.0278)+.681*gaussian(w,459,.0385,.0725);
  const power=(550/w)**5,temperature=14387769/w;
  observer.push({x,y,z,power,temperature});
  const solar=power/Math.expm1(temperature/5772);
  const um=w*.001;
  // Rayleigh optical depth at sea level, a clear continental aerosol
  // (Ångström exponent 1.3) and a broad visible ozone absorption band.
  const air=.008569*um**-4*(1+.0113*um**-2+.00013*um**-4);
  const dust=.068*(.55/um)**1.3;
  const depth=air+dust+.031*gaussian(w,600,.017,.017);
  // Smooth near-side regolith reflectance. Absolute albedo cancels
  // in the normalised colours and relative direct-beam transmission.
  const soil=.105+.00019*(w-550);
  bands.push({x:x*solar,y:y*solar,z:z*solar,soil,depth,scatter:air+.25*dust});
}

function airMass(up){
  const elevation=Math.asin(Math.max(0,Math.min(1,up)))*180/Math.PI;
  return 1/(Math.max(0,up)+.50572*(6.07995+elevation)**-1.6364);
}

function rgb(x,y,z){
  const r=Math.max(0,3.2406*x-1.5372*y-.4986*z);
  const g=Math.max(0,-.9689*x+1.8758*y+.0415*z);
  const b=Math.max(0,.0557*x-.204*y+1.057*z);
  const peak=Math.max(r,g,b);
  return [r/peak,g/peak,b/peak];
}

// Ballesteros (2012) B−V colour temperature, then integrate a blackbody
// against the same observer used for sunlight, before local extinction.
export function stellarColor(bv){
  if(!Number.isFinite(bv)||bv<-.5||bv>4)throw new RangeError('Expected B−V from −0.5 to 4');
  const t=4600*(1/(.92*bv+1.7)+1/(.92*bv+.62));
  let x=0,y=0,z=0;
  for(const band of observer){
    const flux=band.power/Math.expm1(band.temperature/t);
    x+=band.x*flux;y+=band.y*flux;z+=band.z*flux;
  }
  return rgb(x,y,z);
}

// The phase law gives a brightness, not a colour. Keep colour independent
// so eclipse coverage and local shadows are applied exactly once.
export function lightSpectrum({sun,moon}){
  if(!Number.isFinite(sun?.[1])||!Number.isFinite(moon?.[1]))throw new RangeError('Expected finite solar and lunar elevations');
  const solar=airMass(sun[1]),lunar=airMass(moon[1]);
  let sx=0,sy=0,sz=0,mx=0,my=0,mz=0,bx=0,by=0,bz=0;
  for(const band of bands){
    const {x,y,z,soil,depth,scatter}=band;
    const beam=Math.exp(-depth*solar),reflected=soil*Math.exp(-depth*lunar);
    // Single scattering halfway through a clear column. A separate
    // horizon model supplies twilight and multiple scattering fill.
    const diffuse=scatter*Math.exp(-depth*(solar+1)*.5);
    sx+=beam*x;sy+=beam*y;sz+=beam*z;
    mx+=reflected*x;my+=reflected*y;mz+=reflected*z;
    bx+=diffuse*x;by+=diffuse*y;bz+=diffuse*z;
  }
  return {solarTint:rgb(sx,sy,sz),lunarTint:rgb(mx,my,mz),skyTint:rgb(bx,by,bz)};
}

// A small table keeps per-minute eclipse searches inexpensive. Interpolate
// photopic transmission relative to a Moon at the zenith.
const transmission=Float64Array.from({length:257},(_,i)=>{
  let flux=0;
  for(const b of bands)flux+=b.y*b.soil*Math.exp(-b.depth*airMass(i/256));
  return flux;
});
export function lunarExtinction(up){
  if(up<=0)return 0;
  const index=Math.min(1,up)*256,i=Math.min(255,Math.floor(index));
  return (transmission[i]+(transmission[i+1]-transmission[i])*(index-i))/transmission[256];
}
