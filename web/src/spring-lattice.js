// A bounded mass-spring lattice with links that break: a rope, a sheet, a
// truss, a cloth. Fixed step, plain numbers, no renderer and no world. It
// bends, folds, catches the wind, keeps off itself and tears. Every joule is
// somewhere (motion, intact links, bends, height, what damping, rupture,
// folds and contacts took) or came from somewhere (forces, moving pins, the
// air), and each is kept in a ledger that closes to the last digits.
//
// Only sums, products, quotients and square roots: the native twin
// (`crates/lattice`) finds the same bits.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {digest} from './digest.js';

export const LATTICE_FORMAT='this.spring-lattice/1';
/** Positions (m) and speeds (m/s) stay within ±LATTICE_LIMIT, or the step is refused. */
export const MAX_NODES=4096, MAX_LINKS=16384, MAX_BENDS=16384, MAX_FACES=8192, MAX_LATTICE_TICK=0x7fffffff, LATTICE_LIMIT=1e6;
// Passes over the pairs that touch, in one tick, and the share of an overlap taken back in one.
const PASSES=4, PUSH=.2;

const fail=message=>{throw new RangeError('spring lattice: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(x=>finite(x,-LATTICE_LIMIT,LATTICE_LIMIT));
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const optional=(value,min,max)=>value===undefined||finite(value,min,max);
const pairOf=(a,b)=>a<b?a+':'+b:b+':'+a;
const apart=(p,q)=>{const x=q[0]-p[0], y=q[1]-p[1], z=q[2]-p[2];return Math.sqrt(x*x+y*y+z*z);};

function readSpec(spec){
  only(spec,['format','dt','gravity','integrator','nodes','links','bends','faces','air','contact'],'lattice');
  if(spec.format!==LATTICE_FORMAT)fail('expected format '+LATTICE_FORMAT);
  const {dt,gravity=[0,0,0],integrator='verlet',nodes,links,bends=[],faces=[],air,contact}=spec;
  if(!finite(dt,1e-6,.1))fail('dt must be 1e-6 to 0.1 s');
  if(!vec3(gravity))fail('invalid gravity');
  if(integrator!=='verlet'&&integrator!=='euler')fail('integrator must be verlet or euler');
  if(!Array.isArray(nodes)||nodes.length<1||nodes.length>MAX_NODES)fail('expected 1 to '+MAX_NODES+' nodes');
  if(!Array.isArray(links)||links.length>MAX_LINKS)fail('expected at most '+MAX_LINKS+' links');
  if(!Array.isArray(bends)||bends.length>MAX_BENDS)fail('expected at most '+MAX_BENDS+' bends');
  if(!Array.isArray(faces)||faces.length>MAX_FACES)fail('expected at most '+MAX_FACES+' faces');
  const node=i=>int(i,0,nodes.length-1);
  const readNodes=nodes.map((row,i)=>{
    only(row,['mass','position','velocity','pinned'],'nodes['+i+']');
    if(!finite(row.mass,1e-9,1e9)||!vec3(row.position)||(row.velocity!==undefined&&!vec3(row.velocity))||(row.pinned!==undefined&&typeof row.pinned!=='boolean'))
      fail('invalid nodes['+i+']');
    return {mass:row.mass,position:[...row.position],velocity:[...row.velocity??[0,0,0]],pinned:row.pinned===true};
  });
  const seen=new Map();
  const readLinks=links.map((link,i)=>{
    only(link,['a','b','stiffness','rest','damping','breakStrain','toughness'],'links['+i+']');
    const {a,b,stiffness,damping=0,breakStrain,toughness}=link;
    if(!node(a)||!node(b)||a===b||seen.has(pairOf(a,b)))fail('links['+i+'] must join two distinct nodes once');
    seen.set(pairOf(a,b),i);
    const rest=link.rest??apart(readNodes[a].position,readNodes[b].position);
    if(!finite(stiffness,0,1e12)||!finite(damping,0,1e9)||!finite(rest,1e-9,LATTICE_LIMIT)||!optional(breakStrain,1e-9,1e3)||!optional(toughness,1e-12,1e15))fail('invalid links['+i+']');
    if(toughness!==undefined&&(breakStrain===undefined||!(stiffness>0)))fail('links['+i+'] needs a breakStrain and a stiffness to soften from');
    return {a,b,stiffness,rest,damping,breakStrain:breakStrain??null,toughness:toughness??null};
  });
  const readBends=bends.map((bend,i)=>{
    only(bend,['a','b','c','stiffness','rest','damping','yield'],'bends['+i+']');
    const {a,b,c,stiffness,rest=0,damping=0}=bend;
    if(!node(a)||!node(b)||!node(c)||a===b||b===c||a===c)fail('bends['+i+'] must join three distinct nodes');
    // An angle is told by the chord of its two directions, 2 sin(θ/2): from 0, straight, to 2, folded back.
    if(!finite(stiffness,0,1e12)||!finite(damping,0,1e9)||!finite(rest,0,2)||!optional(bend.yield,1e-9,2))fail('invalid bends['+i+']');
    return {a,b,c,stiffness,rest,damping,yield:bend.yield??null};
  });
  const readFaces=faces.map((face,i)=>{
    if(!Array.isArray(face)||face.length!==3||!face.every(node)||new Set(face).size!==3)fail('faces['+i+'] must be three distinct nodes');
    return [...face];
  });
  let readAir=null, readContact=null;
  if(air!==undefined){
    only(air,['density','pressure','friction'],'air');
    const {density,pressure=1.2,friction=0}=air;
    if(!finite(density,0,1e4)||!finite(pressure,0,100)||!finite(friction,0,100))fail('invalid air');
    readAir={density,pressure,friction};
  }
  if(contact!==undefined){
    only(contact,['radius','friction'],'contact');
    const {radius,friction=0}=contact;
    if(!finite(radius,1e-9,1e3)||!finite(friction,0,100))fail('invalid contact');
    readContact={radius,friction};
  }
  return {dt,gravity:[...gravity],integrator,nodes:readNodes,links:readLinks,
    ...(readBends.length?{bends:readBends}:{}),...(readFaces.length?{faces:readFaces}:{}),...(readAir?{air:readAir}:{}),...(readContact?{contact:readContact}:{})};
}
const SUMS=['external','pins','wind','dissipated','released','folded','collided','handed','reframed','scheme'];
const STILL=[0,0,0];

/**
 * `step({forces, impulses, pins, wind, retire})` advances one tick: velocity
 * Verlet (or symplectic Euler). A link breaks at the end of the tick in which
 * its stretch first exceeds `breakStrain` of its rest length, or, with a
 * `toughness`, weakens from there until it has taken that much energy; it
 * never heals. Only stretch breaks a link: a squeezed one holds, and what
 * keeps a squeezed line straight is the stiffness of its `bends`.
 */
export function createSpringLattice(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), key=digest(JSON.stringify(spec));
  const {dt,gravity,integrator,nodes,links,bends=[],faces=[],air=null,contact=null}=spec, n=nodes.length;
  const x=new Float64Array(3*n), v=new Float64Array(3*n), f=new Float64Array(3*n), reaction=new Float64Array(3*n);
  // Of the last forces: the part that no speed enters; each link's direction and its two tensions, elastic and viscous;
  // how the angle of each bend grows with its two sides, and its two moments; what each face takes from the air.
  const A=Int32Array.from(links,link=>link.a), B=Int32Array.from(links,link=>link.b), firm=Float64Array.from(links,link=>link.stiffness), rests=Float64Array.from(links,link=>link.rest), damps=Float64Array.from(links,link=>link.damping);
  const P=Int32Array.from(bends,bend=>bend.a), Q=Int32Array.from(bends,bend=>bend.b), R=Int32Array.from(bends,bend=>bend.c), stiff=Float64Array.from(bends,bend=>bend.stiffness), slow=Float64Array.from(bends,bend=>bend.damping);
  const F=Int32Array.from(faces.flat()), mass=Float64Array.from(nodes,node=>node.mass);
  const steady=new Float64Array(3*n), lines=new Float64Array(5*links.length), turns=new Float64Array(8*bends.length), gusts=new Float64Array(3*faces.length);
  const rubs=air!==null||links.some(link=>link.damping>0)||bends.some(bend=>bend.damping>0);
  const intact=links.map(()=>true), gone=new Uint8Array(n);
  // What each node was given in the middle of the last tick, by whoever touched or held it. The next is likely to be the
  // same: at the end of a tick, where the forces are found, half of it is still to come. Dampers and the air feel the
  // speed with that half; without it, a node that is held still between two kicks would seem to move.
  const held=new Float64Array(3*n), halves=Float64Array.from(nodes,node=>node.pinned?0:.5/node.mass);
  // How far a link that softens has been stretched, and where a bend that yields is at rest.
  const worn=new Float64Array(links.length), sets=Float64Array.from(bends,bend=>bend.rest);
  const breakable=links.some(link=>link.breakStrain!==null);
  const softens=links.some(link=>link.toughness!==null), yields=bends.some(bend=>bend.yield!==null);
  // A bend goes along two links: it is no more once either is broken.
  const at=new Map(links.map((link,l)=>[pairOf(link.a,link.b),l])), along=bends.map(({a,b,c})=>[at.get(pairOf(a,b))??-1,at.get(pairOf(b,c))??-1]);
  const holds=k=>{const [p,q]=along[k];return (p<0||intact[p])&&(q<0||intact[q])&&!gone[bends[k].b];};
  // And a face lies between three.
  const around=faces.map(([a,b,c])=>[at.get(pairOf(a,b))??-1,at.get(pairOf(b,c))??-1,at.get(pairOf(a,c))??-1]);
  const spans=k=>{const [p,q,r]=around[k];return (p<0||intact[p])&&(q<0||intact[q])&&(r<0||intact[r])&&!gone[faces[k][0]];};
  const ledger={external:0,pins:0,wind:0,dissipated:0,released:0,folded:0,collided:0,handed:0,reframed:0,scheme:0,impulse:[0,0,0],forced:[0,0,0],taken:[0,0,0]};
  // What the free nodes get from the pinned ones and from the air, of the last forces, and the part of it no speed enters.
  const pull=[0,0,0], hold=[0,0,0], fixed=Uint8Array.from(nodes,node=>node.pinned?1:0);
  let tick=0, disposed=false;
  // A pinned node has no velocity of its own: it has one only during the tick that moves it.
  nodes.forEach((node,i)=>{x.set(node.position,3*i);if(!node.pinned)v.set(node.velocity,3*i);});
  const alive=()=>{if(disposed)throw new Error('spring lattice is disposed');};
  const copyLedger=()=>({...ledger,impulse:[...ledger.impulse],forced:[...ledger.forced],taken:[...ledger.taken]});

  // Of a link that softens: its stiffness once it has been stretched by `most`. Its tension falls in a straight line
  // from the strain where it starts to give to where it has taken its toughness.
  const stiffnessOf=(l,most)=>{
    const {stiffness,rest,breakStrain,toughness}=links[l], onset=breakStrain*rest;
    if(!(most>onset))return stiffness;
    const end=2*toughness/(stiffness*onset);
    return most>=end?0:stiffness*onset*(end-most)/(most*(end-onset));
  };
  const strength=l=>worn[l]===0?firm[l]:stiffnessOf(l,worn[l]);

  // Forces at the present positions that neither speed nor the caller enters. Returns what springs and weight have in store there.
  function accumulate(){
    let store=0;
    hold[0]=hold[1]=hold[2]=0;
    for(let i=0;i<n;i++){
      const m=gone[i]?0:mass[i], fx=m*gravity[0], fy=m*gravity[1], fz=m*gravity[2];
      steady[3*i]=fx;steady[3*i+1]=fy;steady[3*i+2]=fz;store-=fx*x[3*i]+fy*x[3*i+1]+fz*x[3*i+2];
    }
    for(let l=0,o=0;l<A.length;l++,o+=5){
      const a=A[l], b=B[l], i=3*a, j=3*b, dx=x[j]-x[i], dy=x[j+1]-x[i+1], dz=x[j+2]-x[i+2], length=intact[l]?Math.sqrt(dx*dx+dy*dy+dz*dz):0;
      if(length===0){lines.fill(0,o,o+5);continue;}
      const ux=dx/length, uy=dy/length, uz=dz/length, stretch=length-rests[l], elastic=strength(l)*stretch;
      lines[o]=ux;lines[o+1]=uy;lines[o+2]=uz;lines[o+3]=elastic;
      // Tension along the link, positive when stretched: it pulls a toward b and b toward a, equally.
      between(steady,hold,a,b,elastic*ux,elastic*uy,elastic*uz);
      store+=.5*elastic*stretch;
    }
    for(let k=0;k<bends.length;k++)store+=bend(k);
    return store;
  }
  // A force on `a`, and its opposite on `b`. What the pinned one gives the free one is momentum from outside the free nodes.
  function between(out,outside,a,b,fx,fy,fz){
    out[3*a]+=fx;out[3*a+1]+=fy;out[3*a+2]+=fz;out[3*b]-=fx;out[3*b+1]-=fy;out[3*b+2]-=fz;
    if(fixed[a]===fixed[b])return;
    const s=fixed[a]?-1:1;
    outside[0]+=s*fx;outside[1]+=s*fy;outside[2]+=s*fz;
  }
  // The energy of a bend is ½ k (q − q0)², where q is the chord of the angle between the directions of its two sides.
  function bend(k){
    const o=8*k, stiffness=stiff[k], rest=sets[k], a=3*P[k], b=3*Q[k], c=3*R[k];
    turns[o]=turns[o+1]=turns[o+2]=turns[o+3]=turns[o+4]=turns[o+5]=turns[o+6]=turns[o+7]=0;
    if(!holds(k))return 0;
    const ex=x[b]-x[a], ey=x[b+1]-x[a+1], ez=x[b+2]-x[a+2], gx=x[c]-x[b], gy=x[c+1]-x[b+1], gz=x[c+2]-x[b+2];
    const le=Math.sqrt(ex*ex+ey*ey+ez*ez), lg=Math.sqrt(gx*gx+gy*gy+gz*gz);
    if(le===0||lg===0)return 0;
    const px=ex/le, py=ey/le, pz=ez/le, rx=gx/lg, ry=gy/lg, rz=gz/lg, cx=rx-px, cy=ry-py, cz=rz-pz, q=Math.sqrt(cx*cx+cy*cy+cz*cz);
    if(q===0)return .5*stiffness*rest*rest;
    const ux=cx/q, uy=cy/q, uz=cz/q, pu=px*ux+py*uy+pz*uz, ru=rx*ux+ry*uy+rz*uz, elastic=stiffness*(q-rest);
    turns[o]=-(ux-px*pu)/le;turns[o+1]=-(uy-py*pu)/le;turns[o+2]=-(uz-pz*pu)/le;turns[o+3]=(ux-rx*ru)/lg;turns[o+4]=(uy-ry*ru)/lg;turns[o+5]=(uz-rz*ru)/lg;turns[o+6]=elastic;
    swing(steady,hold,k,elastic);
    return .5*elastic*(q-rest);
  }
  // A moment on a bend, as forces on its three nodes.
  function swing(out,outside,k,moment){
    const a=P[k], b=Q[k], c=R[k], o=8*k;
    between(out,outside,a,b,moment*turns[o],moment*turns[o+1],moment*turns[o+2]);between(out,outside,b,c,moment*turns[o+3],moment*turns[o+4],moment*turns[o+5]);
  }
  // How fast the angle of a bend grows at these speeds.
  function opening(k,speeds){
    const a=3*P[k], b=3*Q[k], c=3*R[k], o=8*k;
    return (speeds[b]-speeds[a])*turns[o]+(speeds[b+1]-speeds[a+1])*turns[o+1]+(speeds[b+2]-speeds[a+2])*turns[o+2]
      +(speeds[c]-speeds[b])*turns[o+3]+(speeds[c+1]-speeds[b+1])*turns[o+4]+(speeds[c+2]-speeds[b+2])*turns[o+5];
  }
  const parting=(l,speeds)=>{const a=3*A[l], b=3*B[l], o=5*l;return (speeds[b]-speeds[a])*lines[o]+(speeds[b+1]-speeds[a+1])*lines[o+1]+(speeds[b+2]-speeds[a+2])*lines[o+2];};
  // All the forces, with those of the caller, and what dampers and the air do at these speeds.
  function rub(speeds,wind,external){
    f.set(steady);
    for(const {node,force} of external){f[3*node]+=force[0];f[3*node+1]+=force[1];f[3*node+2]+=force[2];}
    for(let k=0;k<3;k++)pull[k]=hold[k];
    if(rubs){
      for(let l=0;l<A.length;l++){
        if(!(damps[l]>0))continue;
        const o=5*l, viscous=lines[o+4]=damps[l]*parting(l,speeds);
        between(f,pull,A[l],B[l],viscous*lines[o],viscous*lines[o+1],viscous*lines[o+2]);
      }
      for(let k=0;k<P.length;k++)if(slow[k]>0)swing(f,pull,k,turns[8*k+7]=slow[k]*opening(k,speeds));
      if(air)for(let k=0;k<faces.length;k++)blow(k,speeds,wind);
    }
    // What a pin must supply to hold its node is the opposite of what the lattice asks of it.
    for(let i=0;i<n;i++)if(fixed[i]){reaction[3*i]=0-f[3*i];reaction[3*i+1]=0-f[3*i+1];reaction[3*i+2]=0-f[3*i+2];}
  }
  // The air pushes a face along its normal as the square of the speed at which it meets it, and drags it along as the
  // square of the speed at which it slides over it. A third for each corner.
  function blow(k,speeds,wind){
    const o=3*k, a=F[o], b=F[o+1], c=F[o+2];
    gusts[o]=gusts[o+1]=gusts[o+2]=0;
    if(!spans(k))return;
    const ex=x[3*b]-x[3*a], ey=x[3*b+1]-x[3*a+1], ez=x[3*b+2]-x[3*a+2], gx=x[3*c]-x[3*a], gy=x[3*c+1]-x[3*a+1], gz=x[3*c+2]-x[3*a+2];
    const nx=ey*gz-ez*gy, ny=ez*gx-ex*gz, nz=ex*gy-ey*gx, twice=Math.sqrt(nx*nx+ny*ny+nz*nz);
    if(twice===0)return;
    const each=wind.length===3?0:o;
    const wx=wind[each]-(speeds[3*a]+speeds[3*b]+speeds[3*c])/3, wy=wind[each+1]-(speeds[3*a+1]+speeds[3*b+1]+speeds[3*c+1])/3, wz=wind[each+2]-(speeds[3*a+2]+speeds[3*b+2]+speeds[3*c+2])/3;
    const ux=nx/twice, uy=ny/twice, uz=nz/twice, across=wx*ux+wy*uy+wz*uz, tx=wx-across*ux, ty=wy-across*uy, tz=wz-across*uz;
    const quarter=air.density*twice/4, push=quarter*air.pressure*across*Math.abs(across), drag=quarter*air.friction*Math.sqrt(tx*tx+ty*ty+tz*tz);
    gusts[o]=(push*ux+drag*tx)/3;gusts[o+1]=(push*uy+drag*ty)/3;gusts[o+2]=(push*uz+drag*tz)/3;
    for(let corner=o;corner<o+3;corner++){
      const i=F[corner];
      f[3*i]+=gusts[o];f[3*i+1]+=gusts[o+1];f[3*i+2]+=gusts[o+2];
      if(!fixed[i]){pull[0]+=gusts[o];pull[1]+=gusts[o+1];pull[2]+=gusts[o+2];}
    }
  }
  const mean=new Float64Array(3*n);
  // The speeds that dampers and the air feel, `h` seconds of the last forces on.
  function felt(h){
    for(let i=0;i<n;i++){const w=fixed[i]||gone[i]?0:h/mass[i], half=halves[i];for(let k=3*i;k<3*i+3;k++)mean[k]=h===0?v[k]+held[k]*half:v[k]+f[k]*w+held[k]*half;}
    return mean;
  }
  // The forces act for `h` seconds, and what each kind of them does is counted: the work of a force over a kick is that
  // force times the mean of the velocities before and after it, to the last digit.
  function kick(h,external,booked){
    for(let i=0;i<n;i++){
      if(fixed[i]){mean[3*i]=v[3*i];mean[3*i+1]=v[3*i+1];mean[3*i+2]=v[3*i+2];continue;}
      const w=gone[i]?0:h/mass[i], dx=f[3*i]*w, dy=f[3*i+1]*w, dz=f[3*i+2]*w;
      mean[3*i]=v[3*i]+dx/2;mean[3*i+1]=v[3*i+1]+dy/2;mean[3*i+2]=v[3*i+2]+dz/2;
      v[3*i]+=dx;v[3*i+1]+=dy;v[3*i+2]+=dz;
    }
    let elastic=0, viscous=0, given=0, blown=0, held=0;
    for(let l=0;l<links.length;l++){
      if(!intact[l])continue;
      const longer=parting(l,mean);
      elastic-=lines[5*l+3]*longer;viscous-=lines[5*l+4]*longer;
    }
    for(let k=0;k<bends.length;k++){const wider=opening(k,mean);elastic-=turns[8*k+6]*wider;viscous-=turns[8*k+7]*wider;}
    for(let i=0;i<n;i++){
      if(gone[i])continue;
      const m=mass[i];
      elastic+=m*(gravity[0]*mean[3*i]+gravity[1]*mean[3*i+1]+gravity[2]*mean[3*i+2]);
      if(fixed[i])held+=reaction[3*i]*mean[3*i]+reaction[3*i+1]*mean[3*i+1]+reaction[3*i+2]*mean[3*i+2];
    }
    for(const {node,force} of external){given+=force[0]*mean[3*node]+force[1]*mean[3*node+1]+force[2]*mean[3*node+2];for(let k=0;k<3;k++)booked.forced[k]+=force[k]*h;}
    for(let k=0;k<faces.length;k++){
      const [a,b,c]=faces[k], o=3*k;
      blown+=gusts[o]*(mean[3*a]+mean[3*b]+mean[3*c])+gusts[o+1]*(mean[3*a+1]+mean[3*b+1]+mean[3*c+1])+gusts[o+2]*(mean[3*a+2]+mean[3*b+2]+mean[3*c+2]);
    }
    booked.conservative+=elastic*h;booked.dissipated-=viscous*h;booked.external+=given*h;booked.wind+=blown*h;booked.pins+=held*h;
    for(let k=0;k<3;k++)booked.impulse[k]+=(pull[k]+freeMass()*gravity[k])*h;
  }
  let free;
  const freeMass=()=>free??=nodes.reduce((sum,node,i)=>node.pinned||gone[i]?sum:sum+node.mass,0);

  // Nodes as beads of `radius`: two that would meet within the tick are kept from it, as two bodies that do not bounce,
  // and rub. Those that a link joins, or that were authored closer than two radii, never meet.
  const spared=new Set();
  // Only the bucket heads need clearing. Every reachable entry has already
  // been written for this pass, including after a retirement or a restore.
  let slots=64;
  while(slots<2*n)slots*=2;
  const grid=contact?{fast:new Float64Array(n),cells:new Float64Array(3*n),next:new Int32Array(n),first:new Int32Array(slots)}:null;
  if(contact){
    for(const {a,b} of links)spared.add(Math.min(a,b)*n+Math.max(a,b));
    // Nothing moves yet: whoever is within reach was authored so.
    for(const pair of meetings(contact.radius*2,x,new Float64Array(3*n)))spared.add(pair);
  }
  // The pairs of nodes that could be nearer than `reach` by the end of the tick, the lowest first. A grid of cells as
  // wide as two can be apart and still meet, its cells kept in a table by a mix of their three numbers.
  function meetings(reach,places,speeds){
    let fastest=0, many=0, sx=0, sy=0, sz=0;
    for(let i=0;i<n;i++)if(!gone[i]){many++;sx+=speeds[3*i];sy+=speeds[3*i+1];sz+=speeds[3*i+2];}
    if(many){sx/=many;sy/=many;sz/=many;}
    const {fast,cells,next,first}=grid;
    for(let i=0;i<n;i++){
      if(gone[i])continue;
      const a=speeds[3*i]-sx, b=speeds[3*i+1]-sy, c=speeds[3*i+2]-sz;
      fast[i]=Math.sqrt(a*a+b*b+c*c)*dt;if(fast[i]>fastest)fastest=fast[i];
    }
    const size=reach+2*fastest, out=[];
    first.fill(-1);
    const slotOf=(a,b,c)=>(Math.imul(a,73856093)^Math.imul(b,19349663)^Math.imul(c,83492791))&(slots-1);
    for(let i=0;i<n;i++){
      if(gone[i])continue;
      const a=Math.floor(places[3*i]/size), b=Math.floor(places[3*i+1]/size), c=Math.floor(places[3*i+2]/size);
      cells[3*i]=a;cells[3*i+1]=b;cells[3*i+2]=c;
      for(let p=a-1;p<=a+1;p++)for(let q=b-1;q<=b+1;q++)for(let r=c-1;r<=c+1;r++)for(let j=first[slotOf(p,q,r)];j>=0;j=next[j]){
        if(cells[3*j]!==p||cells[3*j+1]!==q||cells[3*j+2]!==r)continue;
        const dx=places[3*i]-places[3*j], dy=places[3*i+1]-places[3*j+1], dz=places[3*i+2]-places[3*j+2], most=reach+fast[i]+fast[j];
        if(dx*dx+dy*dy+dz*dz<most*most&&!spared.has(j*n+i))out.push(j*n+i);
      }
      const slot=slotOf(a,b,c);next[i]=first[slot];first[slot]=i;
    }
    return Float64Array.from(out).sort();
  }
  function collide(booked){
    const rows=[];
    for(const pair of meetings(contact.radius*2,x,v)){
      const i=Math.floor(pair/n), j=pair-i*n, wi=fixed[i]?0:1/mass[i], wj=fixed[j]?0:1/mass[j], dx=x[3*j]-x[3*i], dy=x[3*j+1]-x[3*i+1], dz=x[3*j+2]-x[3*i+2], far=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if(wi+wj===0||far===0)continue;
      const gap=far-2*contact.radius;
      rows.push({i,j,wi,wj,joint:1/(wi+wj),ux:dx/far,uy:dy/far,uz:dz/far,least:gap>0?-gap/dt:-PUSH*gap/dt,pushed:0,tx:0,ty:0,tz:0});
    }
    if(!rows.length)return;
    const before=Float64Array.from(v);
    const give=(row,x_,y_,z_)=>{
      const {i,j,wi,wj}=row;
      v[3*i]-=wi*x_;v[3*i+1]-=wi*y_;v[3*i+2]-=wi*z_;v[3*j]+=wj*x_;v[3*j+1]+=wj*y_;v[3*j+2]+=wj*z_;
    };
    for(let pass=0;pass<PASSES;pass++)for(const row of rows){
      const {i,j,joint,ux,uy,uz}=row;
      let rx=v[3*j]-v[3*i], ry=v[3*j+1]-v[3*i+1], rz=v[3*j+2]-v[3*i+2], along=rx*ux+ry*uy+rz*uz;
      const pushed=Math.max(0,row.pushed+joint*(row.least-along)), more=pushed-row.pushed;
      row.pushed=pushed;
      give(row,more*ux,more*uy,more*uz);
      if(!(contact.friction>0))continue;
      if(pushed===0){
        // Another contact can unload this one during the solve. Undo its
        // earlier tangential impulse too: without pressure there is no grip.
        if(more<0){give(row,-row.tx,-row.ty,-row.tz);row.tx=row.ty=row.tz=0;}
        continue;
      }
      rx=v[3*j]-v[3*i];ry=v[3*j+1]-v[3*i+1];rz=v[3*j+2]-v[3*i+2];along=rx*ux+ry*uy+rz*uz;
      // Against the sliding, no more than friction holds.
      let tx=row.tx-joint*(rx-along*ux), ty=row.ty-joint*(ry-along*uy), tz=row.tz-joint*(rz-along*uz);
      const size=Math.sqrt(tx*tx+ty*ty+tz*tz), most=contact.friction*pushed;
      if(size>most){const s=most/size;tx*=s;ty*=s;tz*=s;}
      give(row,tx-row.tx,ty-row.ty,tz-row.tz);
      row.tx=tx;row.ty=ty;row.tz=tz;
    }
    // A pin that pushes others does work.
    for(const {i,j,wi,wj,pushed,ux,uy,uz,tx,ty,tz} of rows)if(wi===0||wj===0){
      const p=wi===0?i:j, sign=wi===0?1:-1, work=sign*((pushed*ux+tx)*v[3*p]+(pushed*uy+ty)*v[3*p+1]+(pushed*uz+tz)*v[3*p+2]);
      booked.pins+=work;booked.collided+=work;
    }
    // Between two free nodes nothing is made or lost but motion; against a pinned one, momentum comes from the pin.
    for(let i=0;i<n;i++){
      if(nodes[i].pinned||gone[i])continue;
      for(let k=0;k<3;k++){const o=3*i+k, by=v[o]-before[o];if(by!==0){booked.collided-=nodes[i].mass*by*(v[o]+before[o])/2;booked.impulse[k]+=nodes[i].mass*by;held[o]+=nodes[i].mass*by;}}
    }
  }
  // Momentum handed over in the middle of the tick, before the nodes move.
  function push(impulses,booked){
    for(const {node,impulse} of impulses){
      const w=1/nodes[node].mass;
      for(let k=0;k<3;k++){const o=3*node+k, by=impulse[k]*w;booked.external+=impulse[k]*(v[o]+by/2);v[o]+=by;held[o]+=impulse[k];}
    }
  }
  function readStep(input){
    only(input,['forces','impulses','pins','wind','retire'],'step');
    const {forces=[],impulses=[],pins=[],wind,retire=[]}=input;
    if(![forces,impulses,pins,retire].every(list=>Array.isArray(list)&&list.length<=n))fail('invalid step lists');
    const leaving=new Uint8Array(n);
    for(const node of retire){
      if(!int(node,0,n-1)||gone[node]||leaving[node]||nodes[node].pinned)fail('a node that leaves is free, there, and named once');
      leaving[node]=1;
    }
    if(retire.length)for(let l=0;l<links.length;l++)if(intact[l]&&leaving[links[l].a]!==leaving[links[l].b])fail('a piece leaves whole: link '+l+' would be cut');
    if(retire.length&&(bends.some(({a,b,c},k)=>holds(k)&&(leaving[a]!==leaving[b]||leaving[b]!==leaving[c]))||faces.some(([a,b,c],k)=>spans(k)&&(leaving[a]!==leaving[b]||leaving[b]!==leaving[c]))))fail('a piece leaves whole: a bend or a face would be cut');
    const list=(rows,label,name)=>{
      const seen=new Set();
      return rows.map(row=>{
        only(row,['node',name],label);
        if(!int(row.node,0,n-1)||seen.has(row.node)||nodes[row.node].pinned||gone[row.node]||leaving[row.node]||!vec3(row[name]))fail('a'+(name==='force'?' ':'n ')+name+' acts once on a free node');
        seen.add(row.node);
        return {node:row.node,[name]:[...row[name]]};
      });
    };
    const moved=new Set();
    const pinned=pins.map(row=>{
      only(row,['node','position'],'pin');
      if(!int(row.node,0,n-1)||moved.has(row.node)||!nodes[row.node].pinned||!vec3(row.position))fail('a pin move names a pinned node once');
      moved.add(row.node);
      return {node:row.node,position:[...row.position]};
    });
    if(wind!==undefined&&(!air||!(vec3(wind)||(Array.isArray(wind)&&wind.length===3*faces.length&&wind.every(value=>finite(value,-LATTICE_LIMIT,LATTICE_LIMIT))))))fail('wind is one velocity, or one for each face of a lattice that has air');
    return {forces:list(forces,'force','force'),impulses:list(impulses,'impulse','impulse'),pins:pinned,wind:wind?[...wind]:STILL,retire:[...retire]};
  }
  const energy=()=>{
    let kinetic=0, elastic=0, potential=0;
    for(let i=0;i<n;i++){
      if(gone[i])continue;
      if(!nodes[i].pinned)kinetic+=.5*nodes[i].mass*(v[3*i]*v[3*i]+v[3*i+1]*v[3*i+1]+v[3*i+2]*v[3*i+2]);
      potential-=nodes[i].mass*(gravity[0]*x[3*i]+gravity[1]*x[3*i+1]+gravity[2]*x[3*i+2]);
    }
    for(let l=0;l<links.length;l++)if(intact[l])elastic+=stored(l);
    for(let k=0;k<bends.length;k++)if(holds(k))elastic+=bent(k);
    return {kinetic,elastic,potential};
  };
  const stretchOf=l=>{const {a,b,rest}=links[l], dx=x[3*b]-x[3*a], dy=x[3*b+1]-x[3*a+1], dz=x[3*b+2]-x[3*a+2];return Math.sqrt(dx*dx+dy*dy+dz*dz)-rest;};
  const stored=l=>{const stretch=stretchOf(l);return .5*strength(l)*stretch*stretch;};
  const chordOf=k=>{
    const {a,b,c}=bends[k], ex=x[3*b]-x[3*a], ey=x[3*b+1]-x[3*a+1], ez=x[3*b+2]-x[3*a+2], gx=x[3*c]-x[3*b], gy=x[3*c+1]-x[3*b+1], gz=x[3*c+2]-x[3*b+2];
    const le=Math.sqrt(ex*ex+ey*ey+ez*ez), lg=Math.sqrt(gx*gx+gy*gy+gz*gz);
    if(le===0||lg===0)return sets[k];
    const cx=gx/lg-ex/le, cy=gy/lg-ey/le, cz=gz/lg-ez/le;
    return Math.sqrt(cx*cx+cy*cy+cz*cz);
  };
  const bent=k=>{const by=chordOf(k)-sets[k];return .5*bends[k].stiffness*by*by;};
  const emptyBook=()=>({conservative:0,dissipated:0,external:0,wind:0,pins:0,collided:0,impulse:[0,0,0],forced:[0,0,0]});
  // The last forces hold for as long as nothing they depend on has changed. And the first half
  // of a tick that was looked at, for the tick that follows with the same input.
  let laid=null, looked=null;
  const alike=(p,q,name)=>p.length===q.length&&p.every((row,i)=>row.node===q[i].node&&row[name].every((value,k)=>Object.is(value,q[i][name][k])));
  const lay=()=>(laid??={store:accumulate()}).store;
  // The first half of a tick, up to where the nodes set out: the forces, their kick, and who keeps off whom.
  function setOut({forces,pins,wind},booked){
    // A pin that moves does so at a steady speed over the tick, and the dampers of its links feel it.
    for(const {node,position} of pins)for(let k=0;k<3;k++)v[3*node+k]=(position[k]-x[3*node+k])/dt;
    const store=lay();
    rub(rubs?felt(0):v,wind,forces);
    kick(integrator==='verlet'?dt/2:dt,forces,booked);
    held.fill(0);
    if(contact)collide(booked);
    return store;
  }

  // Reuse the pre-step snapshots. They are never exposed to callers.
  const before=new Float64Array(3*n), speed=new Float64Array(3*n), given=new Float64Array(3*n);
  const api={
    get tick(){return tick;},
    signature:key,
    /**
     * The velocities at which the nodes are about to set out in a tick with this input, before any `impulses`: what
     * decides whether they will meet something, and how hard. Changes nothing.
     */
    ahead(input={}){
      alive();
      if(input?.retire?.length)fail('nobody leaves in a tick that is only looked at');
      const asked=readStep(input), speed=Float64Array.from(v), given=Float64Array.from(held), booked=emptyBook(), store=setOut(asked,booked), speeds=Float64Array.from(v);
      looked={asked,booked,store,speeds,held:Float64Array.from(held)};
      v.set(speed);held.set(given);
      return Float64Array.from(speeds);
    },
    step(input={}){
      alive();
      if(tick>=MAX_LATTICE_TICK)fail('the clock is exhausted');
      const asked=readStep(input), {forces,impulses,pins,wind,retire}=asked;
      before.set(x);speed.set(v);given.set(held);
      const known=looked, same=known&&!retire.length&&alike(known.asked.forces,forces,'force')&&alike(known.asked.pins,pins,'position')&&
        known.asked.wind.length===wind.length&&wind.every((value,k)=>Object.is(value,known.asked.wind[k]));
      const booked=same?known.booked:emptyBook();
      looked=null;
      const whole=retire.length?{intact:[...intact],gone:Uint8Array.from(gone)}:null;
      let handed=0;
      const taken=[0,0,0];
      if(whole){
        const all=energy();
        for(const node of retire)for(let k=0;k<3;k++)taken[k]+=mass[node]*v[3*node+k];
        for(const node of retire){gone[node]=1;held.fill(0,3*node,3*node+3);}
        for(let l=0;l<links.length;l++)if(intact[l]&&gone[links[l].a])intact[l]=false;
        free=undefined;laid=null;
        const left=energy();
        handed=all.kinetic+all.elastic+all.potential-left.kinetic-left.elastic-left.potential;
      }
      if(same){v.set(known.speeds);held.set(known.held);}
      const begun=same?known.store:setOut(asked,booked);
      push(impulses,booked);
      // The preview has already resolved contacts, but a mid-tick impulse
      // changes the swept distances. Project the new speeds before drifting.
      if(contact&&impulses.some(({impulse})=>impulse.some(part=>part!==0)))collide(booked);
      for(let i=0;i<n;i++){if(fixed[i]||gone[i])continue;x[3*i]+=v[3*i]*dt;x[3*i+1]+=v[3*i+1]*dt;x[3*i+2]+=v[3*i+2]*dt;}
      for(const {node,position} of pins)x.set(position,3*node);
      laid=null;
      // The links that entered the tick carry it to its end: their force at the new positions closes the step.
      let kept;
      if(integrator==='verlet'){
        kept=lay();
        rub(v,wind,forces);
        // Dampers and the air answer to the speeds at the end of the tick, which their own forces make: found once
        // roughly, then again with that.
        if(rubs)rub(felt(dt/2),wind,forces);
        kick(dt/2,forces,booked);
      }
      // A lattice that leaves its bounds (a step too long for its stiffest link, a force too great) is not
      // published: it goes back to where the tick found it, and the step is refused.
      for(let i=0;i<3*n;i++)if(!(Math.abs(x[i])<=LATTICE_LIMIT)||!(Math.abs(v[i])<=LATTICE_LIMIT)){
        x.set(before);v.set(speed);held.set(given);laid=null;
        if(whole){gone.set(whole.gone);whole.intact.forEach((flag,l)=>{intact[l]=flag;});free=undefined;}
        fail('the lattice left its bounds; the step is refused');
      }
      for(const name of ['external','pins','wind','dissipated','collided'])ledger[name]+=booked[name];
      ledger.handed+=handed;
      // What springs and weight did, and what they have in store, part by the error of the scheme, which is told apart.
      if(kept===undefined){const {elastic,potential}=energy();kept=elastic+potential;}
      ledger.scheme+=booked.conservative+kept-begun;
      for(let k=0;k<3;k++){ledger.impulse[k]+=booked.impulse[k];ledger.forced[k]+=booked.forced[k];ledger.taken[k]+=taken[k];}
      for(const {node} of pins)v[3*node]=v[3*node+1]=v[3*node+2]=0;
      // Rupture, judged where the tick ends, in link order. What the link held there leaves the model, and is counted;
      // so is what the bends along it held.
      const broken=[], standing=breakable&&bends.length?bends.map((_,k)=>holds(k)):[];
      if(breakable)for(let l=0;l<links.length;l++){
        const {rest,breakStrain,toughness}=links[l];
        if(!intact[l]||breakStrain===null)continue;
        const stretch=stretchOf(l);
        if(stretch/rest>breakStrain)laid=null;
        if(toughness===null){
          if(stretch/rest>breakStrain){ledger.released+=stored(l);intact[l]=false;broken.push(l);}
        }else if(stretch>worn[l]&&stretch/rest>breakStrain){
          const held=stored(l);
          worn[l]=stretch;
          if(stiffnessOf(l,stretch)===0){ledger.released+=held;intact[l]=false;broken.push(l);}else ledger.released+=held-stored(l);
        }
      }
      if(broken.length)for(let k=0;k<bends.length;k++)if(standing[k]&&!holds(k))ledger.released+=bent(k);
      // A bend forced past what it bears keeps the rest of the fold.
      if(yields)for(let k=0;k<bends.length;k++){
        const limit=bends[k].yield;
        if(limit===null||!holds(k))continue;
        const chord=chordOf(k), by=chord-sets[k];
        if(!(Math.abs(by)>limit))continue;
        ledger.folded+=.5*bends[k].stiffness*(by*by-limit*limit);
        sets[k]=by>0?chord-limit:chord+limit;laid=null;
      }
      tick++;
      return {tick,broken};
    },
    /**
     * Positions and velocities of every node, which links are intact, who has left, and the ledgers, detached. `worn` is
     * how far each link that softens has been stretched, `sets` where each bend is at rest.
     */
    state(){
      alive();
      return {tick,positions:Array.from({length:n},(_,i)=>[x[3*i],x[3*i+1],x[3*i+2]]),velocities:Array.from({length:n},(_,i)=>[v[3*i],v[3*i+1],v[3*i+2]]),
        intact:[...intact],gone:leavers(),...(softens?{worn:Array.from(worn)}:{}),...(bends.length?{sets:Array.from(sets)}:{}),ledger:copyLedger()};
    },
    energy(){alive();return energy();},
    /**
     * What is left when every joule is accounted for: what is there now, plus what went, less what came. It does not
     * change by more than rounding from one tick to the next, whatever happens in between.
     */
    account(){
      alive();
      const {kinetic,elastic,potential}=energy();
      return kinetic+elastic+potential+ledger.dissipated+ledger.released+ledger.folded+ledger.collided+ledger.handed-ledger.external-ledger.pins-ledger.wind-ledger.reframed-ledger.scheme;
    },
    /** Linear momentum of the free nodes and their angular momentum about the origin. */
    momentum(){
      alive();
      const linear=[0,0,0], angular=[0,0,0];
      for(let i=0;i<n;i++){
        if(nodes[i].pinned||gone[i])continue;
        const m=nodes[i].mass, px=m*v[3*i], py=m*v[3*i+1], pz=m*v[3*i+2];
        linear[0]+=px;linear[1]+=py;linear[2]+=pz;
        angular[0]+=x[3*i+1]*pz-x[3*i+2]*py;angular[1]+=x[3*i+2]*px-x[3*i]*pz;angular[2]+=x[3*i]*py-x[3*i+1]*px;
      }
      return {linear,angular};
    },
    /** Force a pin supplies to hold its node at the committed state, in newtons, in this wind; zero for a free node. */
    reaction(node,{wind}={}){
      alive();
      if(!int(node,0,n-1))fail('unknown node');
      lay();
      rub(felt(0),readStep(wind===undefined?{}:{wind}).wind,[]);
      return nodes[node].pinned?[reaction[3*node],reaction[3*node+1],reaction[3*node+2]]:[0,0,0];
    },
    /** For each node, the index of the piece it belongs to: pieces are numbered by their lowest node. Minus one once it has left. */
    components(){
      alive();
      const parent=Array.from({length:n},(_,i)=>i);
      const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
      for(let l=0;l<links.length;l++)if(intact[l]){const a=find(links[l].a), b=find(links[l].b);if(a!==b)parent[Math.max(a,b)]=Math.min(a,b);}
      const names=new Map();
      return parent.map((_,i)=>{if(gone[i])return -1;const root=find(i);if(!names.has(root))names.set(root,names.size);return names.get(root);});
    },
    checkpoint(){
      alive();
      return {format:LATTICE_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(LATTICE_FORMAT),lattice:key,tick,positions:Array.from(x),velocities:Array.from(v),intact:[...intact],
        ...(gone.some(Boolean)?{gone:leavers()}:{}),...(softens?{worn:Array.from(worn)}:{}),...(yields?{sets:Array.from(sets)}:{}),...(held.some(value=>value!==0)?{held:Array.from(held)}:{}),ledger:copyLedger()};
    },
    /** Put a checkpoint of this same lattice back in place, or refuse and change nothing. */
    restore(saved,restoreOptions={}){
      alive();
      only(restoreOptions,['checkpointMigration'],'restore options');
      restore(saved,restoreOptions.checkpointMigration);
    },
    /** Tell every place from another zero, `by` from the present one. What the weight has in store changes with it: that is `reframed`. */
    rebase(by){
      alive();
      if(!vec3(by))fail('invalid rebase');
      for(let i=0;i<n;i++){
        for(let k=0;k<3;k++)x[3*i+k]-=by[k];
        if(!gone[i])ledger.reframed+=mass[i]*(gravity[0]*by[0]+gravity[1]*by[1]+gravity[2]*by[2]);
      }
      laid=looked=null;
    },
    dispose(){disposed=true;},
  };
  const leavers=()=>{const out=[];for(let i=0;i<n;i++)if(gone[i])out.push(i);return out;};
  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','lattice','tick','positions','velocities','intact','gone','worn','sets','held','ledger'],'checkpoint');
    // Same build, or a migration the caller asked for by name: a continuation across builds is not promised.
    admitNumericCheckpoint(saved,LATTICE_FORMAT,mode);
    if(saved.lattice!==key)fail('this checkpoint belongs to another lattice');
    const numbers=(list,length,min=-1e12,max=1e12)=>Array.isArray(list)&&list.length===length&&list.every(value=>finite(value,min,max));
    if(!int(saved.tick,0,MAX_LATTICE_TICK)||!numbers(saved.positions,3*n)||!numbers(saved.velocities,3*n)||!Array.isArray(saved.intact)||saved.intact.length!==links.length||
       saved.intact.some(flag=>typeof flag!=='boolean')||(softens?!numbers(saved.worn,links.length,0):saved.worn!==undefined)||(yields?!numbers(saved.sets,bends.length,0,4):saved.sets!==undefined)||(saved.held!==undefined&&!numbers(saved.held,3*n)))fail('invalid checkpoint');
    const left=saved.gone??[];
    if(!Array.isArray(left)||left.some((node,k)=>!int(node,0,n-1)||nodes[node].pinned||(k&&node<=left[k-1]))||links.some((link,l)=>saved.intact[l]&&(left.includes(link.a)||left.includes(link.b))))fail('invalid checkpoint');
    // The first builds counted fewer things: what they did not count was not there.
    const {impulse,forced=[0,0,0],taken=[0,0,0],...sums}=plain(saved.ledger)?saved.ledger:{}, three=list=>Array.isArray(list)&&list.length===3&&list.every(value=>finite(value,-1e18,1e18));
    only(sums,SUMS,'checkpoint.ledger');
    if(!['external','pins','dissipated','released'].every(name=>name in sums)||!Object.values(sums).every(value=>finite(value,-1e18,1e18))||!three(impulse)||!three(forced)||!three(taken))fail('invalid checkpoint ledger');
    // A pinned node has no velocity of its own: a checkpoint that gives it one was not written here.
    for(let i=0;i<n;i++)if(nodes[i].pinned&&(saved.velocities[3*i]!==0||saved.velocities[3*i+1]!==0||saved.velocities[3*i+2]!==0))fail('invalid checkpoint');
    x.set(saved.positions);v.set(saved.velocities);laid=looked=null;
    saved.intact.forEach((flag,l)=>{intact[l]=flag;});
    gone.fill(0);for(const node of left)gone[node]=1;
    free=undefined;
    if(softens)worn.set(saved.worn);
    if(yields)sets.set(saved.sets);
    held.fill(0);if(saved.held)held.set(saved.held);
    for(const name of SUMS)ledger[name]=sums[name]??0;
    Object.assign(ledger,{impulse:[...impulse],forced:[...forced],taken:[...taken]});
    tick=saved.tick;
  }
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}

/**
 * A step that keeps a lattice stable about its rest: `2/ω` for the fastest it could swing, counted from above. It is
 * the longest there is for a long line of links, or of bends. Dampers shorten it: `(2/ω)(√(1+ζ²)−ζ)`.
 */
export function stableStep(source){
  const {nodes,links,bends=[]}=readSpec(source), rows=new Float64Array(nodes.length), viscous=new Float64Array(nodes.length);
  for(const {a,b,stiffness,damping} of links)for(const i of [a,b]){rows[i]+=2*stiffness;viscous[i]+=2*damping;}
  for(const {a,b,c,stiffness,damping} of bends){
    const p=1/apart(nodes[a].position,nodes[b].position), q=1/apart(nodes[b].position,nodes[c].position), all=2*(p+q);
    for(const [i,s] of [[a,p],[b,p+q],[c,q]]){rows[i]+=stiffness*s*all;viscous[i]+=damping*s*all;}
  }
  let least=Infinity;
  nodes.forEach(({mass,pinned},i)=>{
    if(pinned||!(rows[i]>0))return;
    const rate=Math.sqrt(rows[i]/mass), share=viscous[i]/mass/(2*rate);
    least=Math.min(least,2/rate*(Math.sqrt(1+share*share)-share));
  });
  return least;
}

const count=(value,max,label)=>{if(!int(value,1,max))fail('invalid '+label);return value;};

/**
 * A straight rope of `segments` links from `from` along `direction` (unit length is not required): `segments+1` nodes.
 * `bend` (N·m²) is what a rod of that section resists bending with, `E I`: without it a squeezed rope does not stay
 * straight, with it it holds up to Euler's load.
 */
export function ropeLattice(options){
  only(options,['dt','gravity','integrator','segments','from','direction','spacing','mass','stiffness','damping','breakStrain','toughness','bend','contact','pinned'],'rope');
  const {dt,gravity,integrator,segments,from=[0,0,0],direction=[1,0,0],spacing,mass,stiffness,damping,breakStrain,toughness,bend=0,contact,pinned=[]}=options;
  count(segments,MAX_NODES-1,'segments');
  if(!vec3(from)||!vec3(direction)||!finite(spacing,1e-9,LATTICE_LIMIT)||!finite(bend,0,1e12)||!Array.isArray(pinned))fail('invalid rope');
  const length=Math.sqrt(direction[0]*direction[0]+direction[1]*direction[1]+direction[2]*direction[2]);
  if(!(length>0))fail('invalid rope direction');
  const unit=direction.map(value=>value/length);
  return {format:LATTICE_FORMAT,dt,...(gravity?{gravity}:{}),...(integrator?{integrator}:{}),
    nodes:Array.from({length:segments+1},(_,i)=>({mass,position:from.map((value,k)=>value+unit[k]*spacing*i),...(pinned.includes(i)?{pinned:true}:{})})),
    links:Array.from({length:segments},(_,i)=>({a:i,b:i+1,stiffness,rest:spacing,...(damping?{damping}:{}),...(breakStrain?{breakStrain}:{}),...(toughness?{toughness}:{})})),
    ...(bend>0?{bends:Array.from({length:segments-1},(_,i)=>({a:i,b:i+1,c:i+2,stiffness:bend/spacing}))}:{}),...(contact?{contact}:{})};
}

/**
 * A rectangular sheet in the plane of `across` and `along`: node `column+row*columns`. Structural links join
 * neighbours; `shear` (a stiffness) adds both diagonals of every square so the sheet resists skewing. `bend` (N·m) is
 * what a plate resists bending with, the same in every direction. With `air`, two faces to a square.
 */
export function sheetLattice(options){
  only(options,['dt','gravity','integrator','columns','rows','origin','across','along','spacing','mass','stiffness','shear','damping','breakStrain','toughness','bend','air','contact','pinned'],'sheet');
  const {dt,gravity,integrator,columns,rows,origin=[0,0,0],across=[1,0,0],along=[0,0,1],spacing,mass,stiffness,shear=0,damping,breakStrain,toughness,bend=0,air,contact,pinned=[]}=options;
  count(columns,MAX_NODES,'columns');count(rows,MAX_NODES,'rows');
  if(columns*rows>MAX_NODES||!vec3(origin)||!vec3(across)||!vec3(along)||!finite(spacing,1e-9,LATTICE_LIMIT)||!finite(shear,0,1e12)||!finite(bend,0,1e12)||!Array.isArray(pinned))fail('invalid sheet');
  const nodes=[], links=[], extra={...(damping?{damping}:{}),...(breakStrain?{breakStrain}:{}),...(toughness?{toughness}:{})};
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const i=column+row*columns;
    nodes.push({mass,position:origin.map((value,k)=>value+spacing*(across[k]*column+along[k]*row)),...(pinned.includes(i)?{pinned:true}:{})});
  }
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const i=column+row*columns;
    if(column+1<columns)links.push({a:i,b:i+1,stiffness,...extra});
    if(row+1<rows)links.push({a:i,b:i+columns,stiffness,...extra});
    if(shear>0&&column+1<columns&&row+1<rows){
      links.push({a:i,b:i+columns+1,stiffness:shear,...extra});
      links.push({a:i+1,b:i+columns,stiffness:shear,...extra});
    }
  }
  return {format:LATTICE_FORMAT,dt,...(gravity?{gravity}:{}),...(integrator?{integrator}:{}),nodes,links,
    ...(bend>0?{bends:plateBends(columns,rows,bend)}:{}),...(air?{faces:sheetFaces(columns,rows),air}:{}),...(contact?{contact}:{})};
}
// Bends along the rows, the columns and both diagonals, weighed so that a plate of Poisson's ratio 1/3 comes out, whose
// stiffness is `bend` whichever way it is bent. A row at the edge stands for half as much of the plate; the diagonals
// next to an edge, which none crosses, for what lies between as well.
function plateBends(columns,rows,bend){
  const out=[];
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const i=column+row*columns, inside=column>0&&column+1<columns, within=row>0&&row+1<rows;
    const reach=(k,n)=>1+(k===1?.5:0)+(k===n-2?.5:0), slant=bend/3*reach(column,columns)*reach(row,rows);
    if(inside)out.push({a:i-1,b:i,c:i+1,stiffness:2*bend/3*(within?1:.5)});
    if(within)out.push({a:i-columns,b:i,c:i+columns,stiffness:2*bend/3*(inside?1:.5)});
    if(inside&&within){out.push({a:i-columns-1,b:i,c:i+columns+1,stiffness:slant});out.push({a:i-columns+1,b:i,c:i+columns-1,stiffness:slant});}
  }
  return out;
}
/** Two triangles for each square of a sheet. The diagonal turns from one to the next: they lean no way more than another. */
export function sheetFaces(columns,rows){
  count(columns,MAX_NODES,'columns');count(rows,MAX_NODES/columns,'rows');
  const out=[];
  for(let row=0;row+1<rows;row++)for(let column=0;column+1<columns;column++){
    const a=column+row*columns, b=a+1, c=a+columns, d=c+1;
    if((row+column)%2)out.push([a,c,b],[b,c,d]);else out.push([a,c,d],[a,d,b]);
  }
  return out;
}

/**
 * A sheet of a material: `young` (Pa), `thickness` (m) and `density` (kg/m³) say what its nodes weigh and how it
 * stretches, skews and bends. A square lattice of springs is a material whose Poisson's ratio is 1/3.
 */
export function clothLattice({young,thickness,density,columns,rows,spacing,...rest}){
  if(!finite(young,1e-3,1e13)||!finite(thickness,1e-7,10)||!finite(density,1e-3,1e5)||!finite(spacing,1e-9,LATTICE_LIMIT))fail('invalid cloth');
  for(const name of ['mass','stiffness','shear','bend'])if(rest[name]!==undefined)fail('a cloth has its '+name+' from its material');
  const spec=sheetLattice({...rest,columns,rows,spacing,mass:density*thickness*spacing*spacing,stiffness:3*young*thickness/4,shear:3*young*thickness/8,bend:3*young*thickness*thickness*thickness/32});
  const edge=i=>({column:i%columns===0||i%columns===columns-1,row:i<columns||i>=columns*(rows-1)});
  // At the edge a node has half the material around it, a quarter at a corner; so has a link that runs along it.
  spec.nodes.forEach((node,i)=>{const {column,row}=edge(i);node.mass*=(column?.5:1)*(row?.5:1);});
  for(const link of spec.links){
    const a=edge(link.a), b=edge(link.b);
    if((link.b===link.a+1&&a.row&&b.row&&rows>1)||(link.b===link.a+columns&&a.column&&b.column&&columns>1))link.stiffness/=2;
  }
  return spec;
}
