// CPU bake. All coordinates sampled by the relief model live on the unit
// sphere, so the longitude cut and the choice of pole meridian disappear.
import {smooth} from './planet-rings.js';

const rad = Math.PI / 180;
const clamp = t => Math.max(0, Math.min(1, t));
const mix = (a,b,t) => a + (b-a)*t;
function settings(options,keys) {
  if (!options || typeof options!=='object' || Array.isArray(options) ||
      Object.keys(options).some(key=>!keys.includes(key)))
    throw new RangeError('Invalid planet geology options');
  return options;
}
function checked(name, value, low, high, integer=false) {
  if (!Number.isFinite(value) || value<low || value>high || (integer && !Number.isInteger(value)))
    throw new RangeError('Invalid planet geology '+name);
  return value;
}
function longitude(lon) {
  const turn = checked('longitude', lon, -Number.MAX_VALUE, Number.MAX_VALUE) % 360;
  return turn>=180 ? turn-360 : turn< -180 ? turn+360 : turn || 0;
}

function scramble(i) {
  i = Math.imul(i ^ (i>>>16), 2246822507);
  i = Math.imul(i ^ (i>>>13), 3266489909);
  return (i ^ (i>>>16)) >>> 0;
}

// Trilinear value noise with smooth weights, in the same lattice for all
// scales of a given world. No random sequence advances during a query.
function noise(seed,x,y,z,f) {
  x*=f; y*=f; z*=f;
  const i=Math.floor(x), j=Math.floor(y), k=Math.floor(z);
  const a=smooth(x-i), b=smooth(y-j), c=smooth(z-k);
  const p=seed ^ Math.imul(i,1597334677), q=seed ^ Math.imul(i+1,1597334677);
  const u=Math.imul(j,3812015801), v=Math.imul(j+1,3812015801);
  const m=Math.imul(k,2798796415), n=Math.imul(k+1,2798796415);
  return mix(
    mix(mix(scramble(p^u^m),scramble(q^u^m),a),mix(scramble(p^v^m),scramble(q^v^m),a),b),
    mix(mix(scramble(p^u^n),scramble(q^u^n),a),mix(scramble(p^v^n),scramble(q^v^n),a),b),c
  ) / 2147483648 - 1;
}

function makeField(seed,seaLevel) {
  let state=seed;
  const random=()=>scramble(state=(state+0x9e3779b9)|0)/4294967296;
  function point() {
    const y=2*random()-1, lon=2*Math.PI*random(), r=Math.sqrt(1-y*y);
    return {x:r*Math.cos(lon),y,z:r*Math.sin(lon)};
  }
  const plates=Array.from({length:32},()=>({...point(),spin:point(),buoyancy:random()-.5}));
  const impacts=Array.from({length:56},()=>({...point(),radius:.008+.039*random()**2}));
  const cones=Array.from({length:48},()=>({...point(),radius:.006+.024*random()}));

  return function sample(lat,lon) {
    const phi=checked('latitude',lat,-90,90)*rad, theta=longitude(lon)*rad;
    const r=Math.abs(lat)===90 ? 0 : Math.cos(phi);
    const x=r*Math.cos(theta), y=Math.sin(phi), z=r*Math.sin(theta);
    // Warp the spherical Voronoi boundaries. Within a boundary belt,
    // include *all* neighbours so a triple junction has no nearest-pair seam.
    const a=x+.12*noise(seed,x,y,z,5)+.028*noise(seed,x,y,z,24);
    const b=y+.12*noise(seed+1,x,y,z,5)+.028*noise(seed+1,x,y,z,24);
    const c=z+.12*noise(seed+2,x,y,z,5)+.028*noise(seed+2,x,y,z,24);
    const distance=p=>Math.sqrt((p.x-a)**2+(p.y-b)**2+(p.z-c)**2);
    let best=Infinity;
    for (const p of plates) best=Math.min(best,distance(p));
    let total=0, buoyancy=0, convergence=0, divergence=0;
    const active=[];
    for (const p of plates) {
      const w=1-smooth((distance(p)-best)/.12);
      if (!w) continue;
      total+=w;
      buoyancy+=w*p.buoyancy;
      for (const {plate:q,weight} of active) {
        // Relative Euler velocity (omega_p - omega_q) cross position,
        // projected onto the normal pointing from p toward q.
        const u=p.spin.x-q.spin.x, v=p.spin.y-q.spin.y, t=p.spin.z-q.spin.z;
        const dx=q.x-p.x, dy=q.y-p.y, dz=q.z-p.z;
        const speed=((v*z-t*y)*dx+(t*x-u*z)*dy+(u*y-v*x)*dz)/Math.hypot(dx,dy,dz);
        convergence+=w*weight*Math.max(0,speed);
        divergence+=w*weight*Math.max(0,-speed);
      }
      active.push({plate:p,weight:w});
    }
    convergence=clamp(4*convergence/(total*total));
    divergence=clamp(4*divergence/(total*total));

    const broad=noise(seed+7,x,y,z,2.7)+.43*noise(seed+4,x,y,z,7);
    const folds=noise(seed+5,x,y,z,16)+.52*noise(seed+5,x,y,z,39);
    const continentality=smooth(.41+.72*(broad+buoyancy/total+.23*folds));
    // Abyssal plain, continental slope and shallow shelf. Convergence
    // creates a trench offshore and folded mountains on buoyant crust.
    const shelf=smooth((continentality-.18)/.36);
    const land=smooth((continentality-.48)/.39);
    let height=mix(-4750,-165,shelf)+land*1200+350*folds+460*broad;
    height+=convergence*mix(-2800,3850,shelf)+divergence*mix(2450,-850,shelf);
    const arc=convergence*shelf+divergence*(1-shelf);
    let volcanism=arc*smooth((noise(seed+8,x,y,z,56)-.16)*2);
    height+=volcanism*2100;
    for (const p of cones) {
      const d2=(p.x-x)**2+(p.y-y)**2+(p.z-z)**2;
      if (d2>=p.radius*p.radius) continue;
      const d=Math.sqrt(d2)/p.radius, lava=(1-d)**2;
      volcanism+=lava;
      height+=p.radius*(205000*lava-65000*smooth(1-10*d));
    }
    volcanism=clamp(volcanism);
    let impact=0;
    for (const p of impacts) {
      const d2=(p.x-x)**2+(p.y-y)**2+(p.z-z)**2;
      if (d2>=1.69*p.radius*p.radius) continue;
      const d=Math.sqrt(d2)/p.radius;
      const bowl=1-smooth(d), rim=smooth(1-Math.abs(1-d)/.3);
      impact+=p.radius*(19000*rim-59000*bowl);
    }
    const hardness=clamp(.5+.32*noise(seed+11,x,y,z,78)+.17*convergence+.24*volcanism);
    const relief=.28+.38*land+1.9*convergence+.5*divergence+.8*volcanism;
    for (let f=75, amp=480; f<12000; f*=2.09, amp*=.61) {
      const h=noise(seed+6,x,y,z,f);
      height+=amp*relief*mix(h,.31-Math.abs(h),.65*convergence);
    }
    const elevation=checked('elevation',height+impact-seaLevel,-1e6,1e6);
    return {elevation,continentality,convergence,divergence,volcanism,impact,hardness};
  };
}

export function createPlanetGeology(options={}) {
  const {seed=24,radius=6371000,seaLevel=0}=settings(options,['seed','radius','seaLevel']);
  checked('seed',seed,0,4294967295,true);
  checked('radius',radius,100000,100000000);
  checked('seaLevel',seaLevel,-100000,100000);
  const sample=makeField(seed,seaLevel);
  function solve(window={}) {
    return solveWindow(settings(window,['lat','lon','size','spacing','steps','rainfall']),radius,sample);
  }
  return Object.freeze({seed,radius,seaLevel,sample,solve});
}

function checkGrid(size,spacing,steps,rainfall) {
  checked('size',size,3,257,true);
  checked('spacing',spacing,.01,100000);
  checked('steps',steps,0,32,true);
  checked('rainfall',rainfall,0,100);
}

function solveWindow({lat=0,lon=0,size=65,spacing=1000,steps=6,rainfall=1},radius,sample) {
  checkGrid(size,spacing,steps,rainfall);
  checked('latitude',lat,-90,90);
  lon=longitude(lon);
  // Lambert azimuthal equal-area chart. Limit the extent so that a
  // constant metric for the D8 neighbour distances is a local approximation.
  checked('window extent',size*spacing,0,.5*radius);
  const mid=(size-1)/2, co=Math.abs(lat)===90 ? 0 : Math.cos(lat*rad), si=Math.sin(lat*rad);
  const latitude=new Float64Array(size*size), longitudeGrid=new Float64Array(size*size);
  const elevation=new Float64Array(size*size), hardness=new Float64Array(size*size);
  for (let j=0;j<size;j++) for (let i=0;i<size;i++) {
    const k=j*size+i, east=(i-mid)*spacing/radius, north=(mid-j)*spacing/radius;
    const r2=east*east+north*north, up=1-r2/2, scale=Math.sqrt(1-r2/4);
    const x=up*co-north*scale*si, y=up*si+north*scale*co, z=east*scale;
    latitude[k]=r2 ? Math.atan2(y,Math.hypot(x,z))/rad : lat;
    longitudeGrid[k]=r2 ? longitude(lon+Math.atan2(z,x)/rad) : lon;
    const cell=sample(latitude[k],longitudeGrid[k]);
    elevation[k]=cell.elevation;
    hardness[k]=cell.hardness;
  }
  const grid=solvePlanetDrainage({size,spacing,steps,rainfall,elevation,hardness});
  return {...grid,latitude,longitude:longitudeGrid};
}

function copyGrid(name,input,count,low,high) {
  if (typeof input!=='object' || input?.length!==count) throw new RangeError('Invalid '+name+' grid');
  const grid=new Float64Array(count);
  for (let k=0;k<count;k++) grid[k]=checked(name,input[k],low,high);
  return grid;
}

// D8 routing on a local DEM. Each visit uses the incoming water and
// sediment from *all* tributaries. Strict descent makes a topological
// pass possible without sorting, repeated scans or a recursion limit.
export function solvePlanetDrainage(options) {
  const {size,spacing=1000,steps=6,rainfall=1,elevation,hardness}=
    settings(options,['size','spacing','steps','rainfall','elevation','hardness']);
  checkGrid(size,spacing,steps,rainfall);
  const count=size*size, area=spacing*spacing;
  const initial=copyGrid('elevation',elevation,count,-1e6,1e6), bed=initial.slice();
  const rock=hardness===undefined ? new Float64Array(count).fill(.5) : copyGrid('hardness',hardness,count,0,1);
  const erosion=new Float64Array(count), deposition=new Float64Array(count);
  const receiver=new Int32Array(count), flow=new Float64Array(count), load=new Float64Array(count);
  const pending=new Uint8Array(count), queue=new Uint32Array(count), grade=new Float64Array(count);
  const delta=[1,size+1,size,size-1,-1,-size-1,-size,1-size];
  const edge=k=>k<size || k>=count-size || k%size===0 || k%size===size-1;
  let exported=0, land=0, retained=0, outflow=0;
  // Rebuild after the last erosion/deposition pass so even a zero-step
  // query describes drainage on precisely the returned terrain.
  for (let pass=0;pass<=steps;pass++) {
    receiver.fill(-1);
    load.fill(0);
    land=retained=outflow=0;
    for (let k=0;k<count;k++) {
      const h=bed[k];
      flow[k]=h>0 ? rainfall : 0;
      if (h>0) land++;
      if (h<=0 || edge(k)) continue;
      let best=0;
      for (let d=0;d<8;d++) {
        const next=k+delta[d];
        const drop=(h-Math.max(0,bed[next]))*(d%2 ? Math.SQRT1_2 : 1);
        if (drop>best) {
          receiver[k]=next;
          best=drop;
        }
      }
      grade[k]=best/spacing;
      if (best>0) pending[receiver[k]]++;
    }
    let end=0;
    for (let k=0;k<count;k++) if (!pending[k]) queue[end++]=k;
    for (let i=0;i<end;i++) {
      const k=queue[i], next=receiver[k];
      if (next>=0) {
        flow[next]+=flow[k];
        if (--pending[next]===0) queue[end++]=next;
      } else if (edge(k) || bed[k]<=0) outflow+=flow[k];
      else retained+=flow[k];
      if (pass===steps) continue;

      // Equal-area cells carry solids as an equivalent bed thickness.
      // Capacity grows with grade and contributing area. Limit transport
      // to 8% of the head drop, even for an extreme upstream catchment.
      const incoming=load[k];
      let outgoing=0;
      if (next>=0) {
        const capacity=spacing*grade[k]*Math.min(.08,.02*Math.sqrt(flow[k]));
        outgoing=Math.min(incoming,capacity)+(1-rock[k])*Math.max(0,capacity-incoming);
        load[next]+=outgoing;
      } else if (edge(k) || bed[k]<=0) {
        // Closed depressions settle their entire load. Open outlets
        // remove it from this window and its bed inventory.
        exported+=incoming;
        continue;
      }
      const change=incoming-outgoing;
      bed[k]+=change;
      if (change<0) erosion[k]-=change;
      else deposition[k]+=change;
    }
    if (end!==count) throw new Error('Unresolved drainage cycle');
  }

  let eroded=0, deposited=0;
  const slope=new Float64Array(count), moisture=new Float64Array(count);
  for (let k=0;k<count;k++) {
    const x=k%size, w=x ? k-1 : k, e=x<size-1 ? k+1 : k;
    const n=k<size ? k : k-size, s=k>=count-size ? k : k+size;
    slope[k]=Math.hypot((bed[e]-bed[w])/(e-w),(bed[s]-bed[n])*size/(s-n))/spacing;
    moisture[k]=bed[k]<=0 ? 1 : flow[k]/(flow[k]+3+80*slope[k]);
    eroded+=erosion[k];
    deposited+=deposition[k];
  }
  eroded*=area;
  deposited*=area;
  exported*=area;
  const budget={eroded,deposited,exported,residual:eroded-deposited-exported};
  const rain=land*rainfall*area;
  const waterBudget={rainfall:rain,retained:retained*area,exported:outflow*area,
    residual:rain-retained*area-outflow*area};
  if (!(Math.abs(budget.residual)<=1e-9*Math.max(1,eroded) &&
        Math.abs(waterBudget.residual)<=1e-9*Math.max(1,rain)))
    throw new Error('Unbalanced drainage volumes');
  return {size,spacing,steps,elevation:bed,initial,erosion,deposition,flow,receiver,slope,moisture,budget,waterBudget};
}

export {solveSurfaceRunoff} from './planet-runoff.js';
