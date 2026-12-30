// Geographic frame: +Y at 0° N, 0° E, +X at 90° E and -Z at the north pole.
// Hours are apparent solar time at the reference meridian, never civil time.
const year=365,equinox=80,perihelion=3;
const daily=2*Math.PI/year,hourly=Math.PI/12;
export const solarTilt=23.44*Math.PI/180;
const tilt=Math.sin(solarTilt);

// First-order equation of centre for an Earth-like orbit. Anchor longitude
// to the March equinox while preserving the unequal lengths of the seasons.
const correction=day=>2*.0167*Math.sin(daily*(day-perihelion));
const offset=correction(equinox);
export function solarLongitude(day){
  return daily*(day-equinox)+correction(day)-offset;
}
function checkDay(day){
  if(!Number.isFinite(day)||day<1||day>year)throw new RangeError('Expected day from 1 to 365');
}

/** Unit direction towards the sun in the planet-fixed frame. */
export function solarDirection(hour,day=equinox){
  if(!Number.isFinite(hour)||hour<0||hour>24)throw new RangeError('Expected solar hour from 0 to 24');
  checkDay(day);
  return solarVector(hour,day);
}

// Nadir and games share an unwrapped day. Keep the fractional day when
// calculating declination, even immediately before midnight.
export function solarAtTime(hour,day){
  if(!Number.isFinite(day)||(day<1&&!(day===0&&hour>=12))||day>Number.MAX_SAFE_INTEGER||
     !Number.isFinite(hour)||hour<0||hour>24)throw new RangeError('Invalid solar day or hour');
  return solarVector(hour,1+(day-1+hour/24));
}
function solarVector(hour,day){
  const longitude=solarLongitude(day);
  const north=tilt*Math.sin(longitude),horizontal=Math.sqrt(1-north*north);
  const angle=(12-hour%24)*hourly;
  return [horizontal*Math.sin(angle),horizontal*Math.cos(angle),-north];
}

// Match the original Vector3.normalize() operation order bit for bit.
const original=[.748,.36,-.567];
const scale=1/Math.sqrt(original.reduce((sum,c)=>sum+c*c,0));
const initial=original.map(c=>c*scale);

/** Resolve once at startup. An unspecified hour preserves the initial site's
 * historic lighting, even when it lies outside the astronomical sun path. */
export function globalSun(basis,hour,day){
  if(hour!=null)return solarDirection(hour,day);
  const [e,u,s]=initial;
  return [0,1,2].map(i=>basis[i]*e+basis[i+3]*u+basis[i+6]*s);
}

/** Project one fixed global direction onto the east, up and south columns
 * of a worldFrame basis. Negative up means the sun is below the horizon. */
export function projectSun(basis,[x,y,z]){
  return [0,3,6].map(i=>basis[i]*x+basis[i+1]*y+basis[i+2]*z);
}

/** Local direction for a given time, or the legacy direction at startup.
 * Use projectSun on subsequent moves to preserve the same global light. */
export function localSun(basis,hour,day){
  return hour==null?initial.slice():projectSun(basis,solarDirection(hour,day));
}

// Invert the small seasonal correction by fixed-point iteration. Its slope
// is at most 2e, so four steps are sufficient for rounding to a calendar day.
function dayAt(longitude){
  const mean=equinox+(longitude+offset)/daily;
  let day=mean;
  for(let i=0;i<4;i++)day=mean-correction(day)/daily;
  return 1+(Math.round(day)-1+year)%year;
}

/** Approximate controls for a global direction. If two dates fit, choose
 * the one closest to nearDay. Out-of-season directions clamp to a solstice.
 * Keep the original direction until the user actually changes a control. */
export function solarTime([x,y,z],nearDay=equinox){
  checkDay(nearDay);
  const length=Math.hypot(x,y,z);
  if(!Number.isFinite(length)||!length)throw new RangeError('Expected a finite nonzero direction');
  const hour=(12-Math.atan2(x,y)/hourly)%24;
  const longitude=Math.asin(Math.max(-1,Math.min(1,-z/length/tilt)));
  const a=dayAt(longitude),b=dayAt(Math.PI-longitude);
  const distance=day=>Math.min(Math.abs(day-nearDay),year-Math.abs(day-nearDay));
  return {hour,day:distance(a)<=distance(b)?a:b};
}
