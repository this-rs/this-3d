import {catalogue,names} from './star-catalog.js';
import {stellarColor} from './light-spectrum.js';
import {projectSun,solarTilt,solarLongitude,solarAtTime} from './solar-position.js';

const rad=Math.PI/180,auKm=149597870.7;
const reference=[1,0,0,0,1,0,0,0,1];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

function direction(ra,dec){
  const r=Math.cos(dec);
  return [r*Math.cos(ra),r*Math.sin(ra),Math.sin(dec)];
}

function decodeStars(){
  const data=atob(catalogue);
  const bytes=new DataView(Uint8Array.from(data,c=>c.charCodeAt(0)).buffer);
  const palette=[];
  return Object.freeze(Array.from({length:bytes.byteLength/7},(_,i)=>{
    const offset=i*7;
    const ra=bytes.getUint16(offset,true)*(2*Math.PI/65536);
    const dec=bytes.getUint16(offset+2,true)*(Math.PI/65535)-Math.PI/2;
    const magnitude=bytes.getInt16(offset+4,true)/100;
    const index=bytes.getUint8(offset+6);
    const color=palette[index]??=Object.freeze(stellarColor(index/64-.5));
    return Object.freeze({name:names[i]??'',direction:Object.freeze(direction(ra,dec)),magnitude,color});
  }));
}

/** Fixed equatorial J2000 directions in order of increasing visual magnitude. */
export const stars=decodeStars();

function elapsed(day,hour){
  if(!Number.isFinite(day)||(day<1&&!(day===0&&hour>=12))||day>Number.MAX_SAFE_INTEGER||
     !Number.isFinite(hour)||hour<0||hour>24)throw new RangeError('Invalid celestial day or hour');
  return day-1+hour/24;
}

function validFrame(basis){
  if(basis?.length!==9||!Array.from(basis).every(Number.isFinite))return false;
  for(let i=0;i<9;i+=3)for(let j=i;j<9;j+=3){
    const d=basis[i]*basis[j]+basis[i+1]*basis[j+1]+basis[i+2]*basis[j+2];
    if(Math.abs(d-(i===j?1:0))>1e-6)return false;
  }
  return true;
}

/** Column-major J2000 equatorial → local (east, up, south). The Sun's
 * right ascension sets sidereal time because the game's clock reads
 * apparent solar time. A legacy fixed Sun can override its hour angle. */
export function equatorialFrame(day,hour,basis=reference,solar){
  const longitude=solarLongitude(1+elapsed(day,hour));
  if(basis!==reference&&!validFrame(basis))
    throw new RangeError('Expected an orthonormal east, up, south basis');
  solar??=solarAtTime(hour,day);
  if(solar.length!==3||!Array.from(solar).every(Number.isFinite)||Math.abs(Math.hypot(solar[0],solar[1],solar[2])-1)>1e-6)
    throw new RangeError('Expected a unit solar direction');
  const ra=Math.atan2(Math.cos(solarTilt)*Math.sin(longitude),Math.cos(longitude));
  const sidereal=ra-Math.atan2(solar[0],solar[1]);
  const c=Math.cos(sidereal),s=Math.sin(sidereal);
  return [...projectSun(basis,[-s,c,0]),...projectSun(basis,[c,s,0]),...projectSun(basis,[0,0,-1])];
}

// JPL, Approximate Positions of the Planets, Table 1 (1800–2050).
// https://ssd.jpl.nasa.gov/planets/approx_pos.html
// a (AU), e, I, L, longitude of perihelion and ascending node (degrees)
// at J2000 and rates per Julian century in the mean ecliptic of J2000.
const elements=[
  // Mercury
  [0.38709927,0.20563593,7.00497902,252.25032350,77.45779628,48.33076593,
   0.00000037,0.00001906,-0.00594749,149472.67411175,0.16047689,-0.12534081],
  // Venus
  [0.72333566,0.00677672,3.39467605,181.97909950,131.60246718,76.67984255,
   0.00000390,-0.00004107,-0.00078890,58517.81538729,0.00268329,-0.27769418],
  // EM Bary
  [1.00000261,0.01671123,-0.00001531,100.46457166,102.93768193,0.0,
   0.00000562,-0.00004392,-0.01294668,35999.37244981,0.32327364,0.0],
  // Mars
  [1.52371034,0.09339410,1.84969142,-4.55343205,-23.94362959,49.55953891,
   0.00001847,0.00007882,-0.00813131,19140.30268499,0.44441088,-0.29257343],
  // Jupiter
  [5.20288700,0.04838624,1.30439695,34.39644051,14.72847983,100.47390909,
   -0.00011607,-0.00013253,-0.00183714,3034.74612775,0.21252668,0.20469106],
  // Saturn
  [9.53667594,0.05386179,2.48599187,49.95424423,92.59887831,113.66242448,
   -0.00125060,-0.00050991,0.00193609,1222.49362201,-0.41897216,-0.28867794],
  // Uranus
  [19.18916464,0.04725744,0.77263783,313.23810451,170.95427630,74.01692503,
   -0.00196176,-0.00004397,-0.00242939,428.48202785,0.40805281,0.04240589],
  // Neptune
  [30.06992276,0.00859048,1.77004347,-55.12002969,44.96476227,131.78422574,
   0.00026291,0.00005105,0.00035372,218.45945325,-0.32241464,-0.00508664],
];

function orbit(index,t){
  const p=elements[index];
  // Keep the 2050 ellipse and advance only the mean longitude beyond the
  // fit interval. Extrapolating eccentricity forever can break old worlds.
  const epoch=Math.min(t,.5);
  const a=p[0]+epoch*p[6],e=p[1]+epoch*p[7],i=(p[2]+epoch*p[8])*rad;
  const longitude=p[3]+t*p[9],perihelion=p[4]+epoch*p[10],node=p[5]+epoch*p[11];
  const mean=(longitude-perihelion)%360*rad;
  let anomaly=mean;
  for(let k=0;k<5;k++)
    anomaly-=(anomaly-e*Math.sin(anomaly)-mean)/(1-e*Math.cos(anomaly));
  const x=a*(Math.cos(anomaly)-e),y=a*Math.sqrt(1-e*e)*Math.sin(anomaly);
  const w=(perihelion-node)*rad,n=node*rad;
  const u=x*Math.cos(w)-y*Math.sin(w),v=x*Math.sin(w)+y*Math.cos(w);
  return [u*Math.cos(n)-v*Math.cos(i)*Math.sin(n),
          u*Math.sin(n)+v*Math.cos(i)*Math.cos(n),v*Math.sin(i)];
}

// Mean radii (km) and approximate intrinsic tints in linear sRGB.
const bodies=[
  [0,'Mercure',2439.7,[1,.88,.77]],
  [1,'Vénus',6051.8,[1,.95,.8]],
  [3,'Mars',3389.5,[1,.42,.19]],
  [4,'Jupiter',69911,[1,.81,.62]],
  [5,'Saturne',58232,[1,.83,.5]],
  [6,'Uranus',25362,[.5,.9,1]],
  [7,'Neptune',24622,[.32,.56,1]],
];
const saturnPole=direction(40.589*rad,83.537*rad);

// Approximate V phase laws after Mallama & Hilton (2018). Use ring
// opening to the observer for Saturn and omit small seasonal variations.
function phaseMagnitude(index,a,view){
  switch(index){
    case 0:return -.613+a*(.06328+a*(-.0016336+a*(.000033644+a*(-3.4265e-7+a*(1.6893e-9-3.0334e-12*a)))));
    case 1:return a<=163.7
      ? -4.384+a*(-.001044+a*(.0003687+a*(-.000002814+8.938e-9*a)))
      : 236.05828+a*(-2.81914+.00839034*a);
    case 3:return -1.601+a*(.02267-.0001302*a);
    case 4:return -9.395+a*(-.00037+.000616*a);
    case 5:{
      const tilt=Math.abs(dot(saturnPole,view));
      return -8.914-1.825*tilt+.026*a-.378*tilt*Math.exp(-2.25*a);
    }
    case 6:return -7.11;
    case 7:return -7;
  }
}

const obliquity=23.43928*rad,ce=Math.cos(obliquity),se=Math.sin(obliquity);
const relative=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]];

/** Geocentric planets at a Nadir time. Day 1 at noon maps to J2000.
 * A 365-day game year spans one Julian year to track the seasonal Sun. */
export function planets(day,hour){
  const t=(elapsed(day,hour)-.5)/36500;
  const earth=orbit(2,t); // Earth–Moon barycentre
  return bodies.map(([index,name,km,color])=>{
    // Retard the planet's orbit by one light travel time.
    const delay=Math.hypot(...relative(orbit(index,t),earth))*.00577551833109/36525;
    const planet=orbit(index,t-delay),delta=relative(planet,earth);
    const r=Math.hypot(...planet),distanceAU=Math.hypot(...delta);
    const [x,y,z]=delta;
    const view=[x/distanceAU,(ce*y-se*z)/distanceAU,(se*y+ce*z)/distanceAU];
    const cosine=Math.max(-1,Math.min(1,dot(planet,delta)/(r*distanceAU)));
    const magnitude=5*Math.log10(r*distanceAU)+phaseMagnitude(index,Math.acos(cosine)/rad,view);
    return {name,direction:view,magnitude,color:color.slice(),distanceAU,fraction:(1+cosine)/2,
      radius:Math.asin(km/(auKm*distanceAU))};
  });
}
