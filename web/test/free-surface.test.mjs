// A liquid and its gas resolved on a grid: planes in cubes, rest, waves that beat, turn over and break, drops, bubbles, jets,
// and every litre accounted for. References are closed forms, a wave computed by its surface alone, and others' results.
import assert from 'node:assert/strict';
import test from 'node:test';
import {behindPlane,createFreeSurface,FREE_SURFACE_FORMAT,planeFor} from '../src/free-surface.js';
import {coverGrid} from '../src/plane-shapes.js';
import {createOverturningWave} from '../support/overturning-wave.mjs';

const WATER={density:1000,viscosity:1e-3}, AIR={density:1.2,viscosity:1.8e-5}, STILL={density:1000,viscosity:0}, g=9.81;
const build=(spec,options)=>createFreeSurface({format:FREE_SURFACE_FORMAT,liquid:WATER,...spec},options);
const cells=(nx,ny,nz,share)=>{const out=new Float64Array(nx*ny*nz);for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)out[i+nx*(j+ny*k)]=Math.max(0,Math.min(1,share(i,j,k)));return out;};
const most=lists=>Object.values(lists).reduce((top,list)=>list.reduce((a,v)=>Math.max(a,Math.abs(v)),top),0);
// What a disc or a ball leaves in each cell, by columns told exactly.
const round=(nx,ny,nz,[x,y,z],R,many=nz>1?16:200)=>{
  const out=new Float64Array(nx*ny*nz);
  for(let k=0;k<nz;k++)for(let i=0;i<nx;i++)for(let a=0;a<many;a++)for(let b=0;b<(nz>1?many:1);b++){
    const X=i+(a+.5)/many-x, Z=nz>1?k+(b+.5)/many-z:0, rest=R*R-X*X-Z*Z;
    if(rest<=0)continue;
    const s=Math.sqrt(rest);
    for(let j=Math.max(0,Math.floor(y-s));j<=Math.min(ny-1,Math.floor(y+s));j++)out[i+nx*(j+ny*k)]+=Math.max(0,Math.min(j+1,y+s)-Math.max(j,y-s))/(nz>1?many*many:many);
  }
  return out.map(v=>v>1-1e-9?1:v);
};

test('a plane in a cube has behind it what the three slices of a corner leave, and is found again from that', () => {
  let seed=7;const next=()=>{seed=seed*1103515245%2147483647;return seed/2147483647;};
  const cube=x=>x>0?x*x*x:0;
  let worst=0, back=0;
  for(let shot=0;shot<20000;shot++){
    const a=.05+next(), b=.05+next(), c=.05+next(), d=next()*(a+b+c), share=behindPlane(a,b,c,d);
    // Inclusion and exclusion over the eight corners, for normals that lose no digits by it.
    const slices=(cube(d)-cube(d-a)-cube(d-b)-cube(d-c)+cube(d-a-b)+cube(d-a-c)+cube(d-b-c)-cube(d-a-b-c))/(6*a*b*c);
    worst=Math.max(worst,Math.abs(share-slices));
  }
  for(let shot=0;shot<20000;shot++){
    const a=10**(-20*next()), b=10**(-20*next()), share=next()<.5?10**(-15*next()):next(), at=planeFor(a,1,b,share);
    back=Math.max(back,Math.abs(behindPlane(a,1,b,at)-share)/share);
  }
  assert.ok(worst<1e-13&&back<1e-14,`${worst} ${back}`);
  assert.equal(behindPlane(0,1,0,.3),.3);
  assert.equal(planeFor(0,0,2,.25),.5);
});

test('water that lies level stays where it is, round blocks and through a hole, under the weight that is over it', () => {
  const level=8.3, flat=[16,12,1], deep=[10,12,8], h=.01;
  for(const [name,[nx,ny,nz],more] of [
    ['bare',flat,{}],['on a line of the grid',flat,{level:8}],['with its tension',flat,{tension:.072}],
    ['round blocks',flat,{solids:[{from:[3,0,0],to:[6,4,1]},{from:[10,6,0],to:[14,7,1]}]}],
    ['in three directions',deep,{tension:.072,solids:[{from:[0,5,0],to:[10,6,8],through:{axis:'y',openings:[{x:.05,y:.04,radius:.02}]}}]}],
    ['weighing along another axis',[12,10,8],{along:0,tension:.072}],
  ]){
    const {level:top=level,along=1,...spec}=more, w=build({nx,ny,nz,cell:h,gravity:[0,1,2].map(d=>d===along?-g:0),fill:cells(nx,ny,nz,(i,j)=>top-[i,j][along]),...spec}), before=w.ledger().volume, {steps}=w.advance(1);
    // No faster than what is left of a cell to be made or lost in a step.
    assert.ok(most(w.speed())<1e-7*h/.015,`${name}: ${most(w.speed())}`);
    assert.ok(Math.abs(w.ledger().volume-before)<1e-16&&steps>=40,name);
    // Under it, what weighs on each place: liquid up to the level, and gas over that.
    const p=w.pressure(), at=(i,j,k)=>p[i+nx*(j+ny*k)], under=v=>g*h*((v<top?1000*(top-v):0)-(v<top?0:1.2*(v-top)));
    const [low,high]=along===1?[at(1,1,0),at(1,ny-2,0)]:[at(1,1,0),at(nx-2,1,0)], n=along===1?ny:nx;
    if(!spec.solids||nz===1)assert.ok(Math.abs(low-high-(under(1.5)-under(n-1.5)))<1e-4,`${name}: ${low-high} for ${under(1.5)-under(n-1.5)}`);
  }
});

test('a standing wave beats as two liquids of their depths do, second order, and keeps its height', () => {
  const L=1, H=.5, a=.01, k=Math.PI/L, omega=Math.sqrt(g*k*998.8/(1000/Math.tanh(k*H)+1.2/Math.tanh(k*(L-H)))), T=2*Math.PI/omega, off=[], kept=[];
  for(const n of [16,32,64]){
    const h=L/n, w=build({nx:n,ny:n,cell:h,slip:true,liquid:STILL,gas:{density:1.2,viscosity:0},fill:cells(n,n,1,(i,j)=>(H+a*(Math.sin(k*(i+1)*h)-Math.sin(k*i*h))/(k*h))/h-j)}), seen=[];
    for(let q=0;q<80;q++){w.advance(T/40);const f=w.fraction();let s=0;for(let i=0;i<n;i++){let e=0;for(let j=0;j<n;j++)e+=f[i+n*j];s+=(e*h-H)*Math.cos(k*(i+.5)*h);}seen.push(2*s/n/a);}
    const zeros=[];for(let q=1;q<seen.length;q++)if(seen[q-1]*seen[q]<0)zeros.push(q+seen[q-1]/(seen[q-1]-seen[q]));
    off.push(Math.abs(2*(zeros.at(-1)-zeros[0])/(zeros.length-1)/40-1));kept.push(seen[79]);
  }
  assert.ok(off[0]<5e-3&&off[1]<off[0]/2.5&&off[2]<off[1]/3,off.join());
  assert.ok(kept.every((v,q)=>Math.abs(v-1)<[8e-3,2e-3,1e-3][q]),kept.join());
  // And what is thick takes from it 2 ν k² of its height a second.
  const n=32, h=L/n, nu=2e-3, w=build({nx:n,ny:n,cell:h,slip:true,liquid:{density:1000,viscosity:1000*nu},gas:{density:1.2,viscosity:0},fill:cells(n,n,1,(i,j)=>(H+a*(Math.sin(k*(i+1)*h)-Math.sin(k*i*h))/(k*h))/h-j)});
  let top=0;
  for(let q=0;q<124;q++){w.advance(T/40);if(q<116)continue;const f=w.fraction();let s=0;for(let i=0;i<n;i++){let e=0;for(let j=0;j<n;j++)e+=f[i+n*j];s+=(e*h-H)*Math.cos(k*(i+.5)*h);}top=Math.max(top,2*s/n/a);}
  const pace=-Math.log(top)/(2*nu*k*k*3*T);
  assert.ok(Math.abs(pace-.98)<.05,`${pace}`);
});

// A steep wave of one metre over half a metre of water, that turns over within half a second: what the surface alone does.
const WAVE={L:1,H:.5,a:.09}, K=2*Math.PI/WAVE.L, OMEGA=Math.sqrt(g*K*Math.tanh(K*WAVE.H)), B=WAVE.a*g/OMEGA/Math.cosh(K*WAVE.H);
const under=(surface,n)=>{
  // What a line that comes round after a metre covers of each cell: five lengths of it, the one in the middle.
  const points=[[0,0],[5*WAVE.L,0]], line=[];
  for(let r=-1;r<6;r++)surface.x.forEach((x,q)=>line.push([x+r*WAVE.L,surface.y[q]]));
  const from=line.findIndex(([x])=>x>=0), to=line.findLastIndex(([x])=>x<=5*WAVE.L);
  points.push([5*WAVE.L,line[to][1]],...line.slice(from,to+1).reverse(),[0,line[from][1]]);
  const {cover}=coverGrid({nx:5*n,ny:n,dx:WAVE.L/n,dy:WAVE.L/n,points}), out=new Float64Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)out[i+n*j]=Math.min(1,cover[2*n+i+5*n*j]);
  return out;
};
function breaker(n,more={}){
  const h=WAVE.L/n, N=96, x=Array.from({length:N},(_,q)=>q*WAVE.L/N), fill=under({x,y:x.map(v=>WAVE.H+WAVE.a*Math.cos(K*v))},n), psi=(i,j)=>B*Math.sinh(K*j*h)*Math.cos(K*i*h), flow={x:new Float64Array(n*n),y:new Float64Array(n*n)};
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const c=i+n*j;if(fill[c]>0||fill[j*n+(i+n-1)%n]>0)flow.x[c]=(psi(i,j+1)-psi(i,j))/h;if(j>0&&(fill[c]>0||fill[c-n]>0))flow.y[c]=(psi(i,j)-psi(i+1,j))/h;}
  return build({nx:n,ny:n,cell:h,wrap:['x'],slip:true,fill,flow,...more});
}

test('a wave that turns over goes as its surface alone does', () => {
  const N=128, x=Array.from({length:N},(_,q)=>q*WAVE.L/N), y=x.map(v=>WAVE.H+WAVE.a*Math.cos(K*v));
  const alone=createOverturningWave({length:WAVE.L,gravity:g,x,y,phi:x.map((v,q)=>B*Math.cosh(K*y[q])*Math.sin(K*v))}), first=alone.measure(), stops=[.2,.3,.4], shapes=[];
  for(const t of stops){alone.advance(t-alone.time,.001);shapes.push(alone.surface());}
  // It has turned over: the line goes back on itself. And it is what it was in all.
  const last=alone.measure();
  assert.ok(last.steepest<-.01&&Math.abs(last.volume-first.volume)<1e-5&&Math.abs(last.energy/first.energy-1)<1e-3,JSON.stringify(last));
  const far=[32,64].map(n=>{const w=breaker(n,{liquid:STILL,gas:{density:1,viscosity:0}});return stops.map((t,q)=>{w.advance(t-(stops[q-1]??0));const f=w.fraction(), e=under(shapes[q],n);let d=0;for(let c=0;c<f.length;c++)d+=Math.abs(f[c]-e[c]);return d/n/n*WAVE.L;});});
  // Metres between the two, on average along it: a tenth of a cell, whatever the cell.
  assert.ok(far[0].every(d=>d<.0048)&&far[1].every((d,q)=>d<.0019&&d<.55*far[0][q]),JSON.stringify(far));console.log(JSON.stringify(far),JSON.stringify(last),JSON.stringify(first));
});

test('what breaks takes air under and throws drops, loses what it had, and no water', () => {
  const w=breaker(64,{tension:.072}), h=WAVE.L/64, start=w.ledger().volume, energies=[];
  let caught=0, thrown=0, bubbles=0;
  for(let q=0;q<13;q++){
    w.advance(.1);
    const {moving,lifted,surface}=w.energy(), water=w.pieces('liquid'), gas=w.pieces('gas');
    energies.push((moving+lifted+surface)/h-(1000*WAVE.H**2/2+1.2*.375)*g);
    for(const [all,pieces] of [[start,water],[WAVE.L**2*h-start,gas]])assert.ok(Math.abs(pieces.reduce((a,p)=>a+p.volume,0)/all-1)<1e-6);
    caught=Math.max(caught,gas.slice(1).filter(p=>p.middle[1]<.55).reduce((a,p)=>a+p.volume/h,0));thrown=Math.max(thrown,water.length-1);bubbles=Math.max(bubbles,gas.length-1);
    assert.ok(Math.abs(w.ledger().residual)<1e-16);
  }
  // J a metre: as much as at first until it breaks, then less and less.
  assert.ok(Math.abs(energies[0]-46.7)<.3&&energies.slice(0,4).every(e=>Math.abs(e/energies[0]-1)<.005)&&energies.slice(6).every((e,q)=>e<energies[5+q])&&energies.at(-1)<.5*energies[0],energies.map(v=>v.toFixed(1)).join());
  assert.ok(caught>3e-4&&thrown>=3&&bubbles>=5,`${caught} ${thrown} ${bubbles}`);
});
