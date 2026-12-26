// A liquid and its gas resolved on a grid: planes in cubes, rest, waves that beat, turn over and break, drops, bubbles, jets,
// and every litre accounted for. References are closed forms, a wave computed by its surface alone, and others' results.
import assert from 'node:assert/strict';
import test from 'node:test';
import {behindPlane,planeFor} from '../src/cell-planes.js';
import {createFreeSurface,FREE_SIDES,FREE_SURFACE_FORMAT} from '../src/free-surface.js';
import {coverGrid} from '../src/plane-shapes.js';
import {createOverturningWave} from '../support/overturning-wave.mjs';

const WATER={density:1000,viscosity:1e-3}, AIR={density:1.2,viscosity:1.8e-5}, STILL={density:1000,viscosity:0}, g=9.81;
const build=(spec,options)=>createFreeSurface({format:FREE_SURFACE_FORMAT,liquid:WATER,...spec},options);
const cells=(nx,ny,nz,share)=>{const out=new Float64Array(nx*ny*nz);for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)out[i+nx*(j+ny*k)]=Math.max(0,Math.min(1,share(i,j,k)));return out;};
// The same to the bit, and told in a word when it is not.
const same=(one,two)=>JSON.stringify(one)===JSON.stringify(two);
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

test('what turns keeps turning, and a swell has no more than it had, whatever the length of the steps', () => {
  // Two eddies in a box that holds nothing back.
  const n=32, h=1/n, psi=(i,j)=>Math.sin(Math.PI*i*h)*Math.sin(Math.PI*j*h)/Math.PI+.3*Math.sin(2*Math.PI*i*h)*Math.sin(Math.PI*j*h)/2/Math.PI, flow={x:cells(n,n,1,()=>0),y:cells(n,n,1,()=>0)};
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){flow.x[i+n*j]=(psi(i,j+1)-psi(i,j))/h;flow.y[i+n*j]=(psi(i,j)-psi(i+1,j))/h;}
  const box=build({nx:n,ny:n,cell:h,gravity:[0,0,0],slip:true,liquid:{density:1,viscosity:0},gas:{density:1,viscosity:0},fill:1,flow}), began=box.energy().moving;box.advance(4);
  assert.ok(Math.abs(box.energy().moving/began-1)<6e-3,`${box.energy().moving/began}`);
  // A swell so high that its steps are shorter when it falls than when it stands.
  const m=48, L=1, H=.5, a=.06, k=Math.PI/L, T=2*Math.PI/Math.sqrt(g*k*998.8/(1000/Math.tanh(k*H)+1.2/Math.tanh(k*(L-H)))), swell=build({nx:m,ny:m,cell:L/m,slip:true,liquid:STILL,gas:{density:1.2,viscosity:0},fill:cells(m,m,1,(i,j)=>(H+a*(Math.sin(k*(i+1)*L/m)-Math.sin(k*i*L/m))/(k*L/m))*m/L-j)});
  const level=(1000*g*H*H/2+1.2*g*.375)*L/m, has=()=>{const e=swell.energy();return e.moving+e.lifted-level;}, had=has(), taken=new Set();let steps=0;
  for(let q=0;q<120;q++){const r=swell.advance(T/40);steps+=r.steps;taken.add(r.steps);}
  assert.ok(taken.size>1&&steps<400&&has()/had<1.001&&has()/had>.99,`${has()/had} ${steps} ${[...taken]}`);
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
  assert.ok(far[0].every(d=>d<.0048)&&far[1].every((d,q)=>d<.0019&&d<.55*far[0][q]),JSON.stringify(far));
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
  assert.ok(caught>3e-4&&thrown>=2&&bubbles>=5,`${caught} ${thrown} ${bubbles}`);
});

test('a drop thrown in still air goes on the way of a stone, round or not', () => {
  for(const [tension,R,off,bent] of [[0,4,.12,.05],[.072,4,.12,.03]]){
    const n=48, h=1e-3, v=[.6,.3], fill=round(n,n,1,[12.3,30.2,0],R), flow={x:new Float64Array(n*n),y:new Float64Array(n*n)};
    fill.forEach((share,c)=>{if(share>0||(c%n>0&&fill[c-1]>0))flow.x[c]=v[0];if(share>0||(c>=n&&fill[c-n]>0))flow.y[c]=v[1];});
    const w=build({nx:n,ny:n,cell:h,tension,slip:true,fill,flow}), see=()=>{const f=w.fraction();let m=0;const a=[0,0],b=[0,0];f.forEach((share,c)=>{const p=[c%n+.5,Math.floor(c/n)+.5];m+=share;p.forEach((x,e)=>{a[e]+=share*x;b[e]+=share*x*x;});});return {at:a.map(x=>x/m),wide:b.map((x,e)=>Math.sqrt(x/m-(a[e]/m)**2))};}, first=see();
    for(let q=1;q<=4;q++){
      const t=q*.01;w.advance(.01);const {at,wide}=see();
      assert.ok(Math.abs(at[0]-first.at[0]-v[0]*t/h)<off&&Math.abs(at[1]-first.at[1]-(v[1]*t-g*t*t/2)/h)<off,`${tension} ${t} ${at.map((x,e)=>x-first.at[e]-[v[0]*t,v[1]*t-g*t*t/2][e]/h)}`);
      assert.ok(wide.every((x,e)=>Math.abs(x/first.wide[e]-1)<bent),`${wide.map((x,e)=>x/first.wide[e])}`);
    }
  }
});

test('a drop at rest is as hard inside as its skin is bent, and stirs nothing', () => {
  const off=[];
  for(const n of [16,32]){
    const R=.2, sigma=1, D=2*R, mu=Math.sqrt(sigma*D/12000), w=build({nx:n,ny:n,cell:1/n,gravity:[0,0,0],liquid:{density:1,viscosity:mu},gas:{density:1e-3,viscosity:mu/1000},tension:sigma,slip:true,fill:round(n,n,1,[n/2,n/2,0],R*n)});
    w.advance(6*D/Math.sqrt(sigma/D));
    const p=w.pressure();off.push(Math.abs((p[n/2+n*n/2]-p[0])*R/sigma-1));
    assert.ok(most(w.speed())/Math.sqrt(sigma/D)<1e-3,`${most(w.speed())}`);
  }
  assert.ok(off[0]<.06&&off[1]<off[0]/3,off.join());
  // A ball: twice as much.
  const n=16, w=build({nx:n,ny:n,nz:n,cell:1/n,gravity:[0,0,0],liquid:{density:1,viscosity:.01},gas:{density:1e-3,viscosity:1e-5},tension:1,slip:true,fill:round(n,n,n,[8,8,8],5)});
  w.advance(1);const p=w.pressure();
  assert.ok(Math.abs((p[8+n*(8+n*8)]-p[0])*5/n/2-1)<.05&&most(w.speed())<.1,`${(p[8+n*(8+n*8)]-p[0])*5/n/2} ${most(w.speed())}`);
});

test('a bubble rises as three codes have found it to', () => {
  // Hysing and others (2009), their first case: 0.2417 m/s at the most, at 0.9213 s; its middle at 1.0813 m after 3 s.
  const told=[20,40].map(n=>{
    const h=1/n, w=build({nx:n,ny:2*n,cell:h,gravity:[0,-.98,0],liquid:{density:1000,viscosity:10},gas:{density:100,viscosity:1},tension:24.5,slip:['-x','+x'],fill:round(n,2*n,1,[n/2,n/2,0],n/4).map(v=>1-v)}), rise=[];
    for(let q=0;q<60;q++){w.advance(.05);const f=w.fraction(), v=w.speed().y;let m=0,y=0,s=0;f.forEach((share,c)=>{const b=1-share;m+=b;y+=b*(Math.floor(c/n)+.5)*h;s+=b*(v[c]+(c+n<f.length?v[c+n]:0))/2;});rise.push([s/m,y/m]);}
    const top=rise.reduce((best,v)=>v[0]>best[0]?v:best);
    return {top:top[0],when:.05*(rise.indexOf(top)+1),at:rise.at(-1)[1]};
  });
  assert.ok(Math.abs(told[0].top-.2417)<2.5e-3&&Math.abs(told[1].top-.2417)<5e-4&&Math.abs(told[1].when-.9213)<=.05&&told.every(({at})=>Math.abs(at-1.0813)<.003),JSON.stringify(told));
});

test('a jet that is pushed through a slot narrows by what von Mises says', () => {
  // Between two walls 2 m apart, a slot of 1 m, nothing that weighs: how wide the jet is, over the slot.
  const slot=.5;let narrow=.6;for(let q=0;q<100;q++){const v=narrow*slot;narrow=1/(1+2/Math.PI*(1/v-v)*Math.atan(v));}
  assert.ok(Math.abs(narrow-.6444)<1e-4);
  const wide=[16,32].map(n=>{
    const h=1/n, down=Math.round(1.25*n), ny=2*down+1, w=build({nx:n,ny,cell:h,gravity:[0,0,0],liquid:STILL,gas:{density:1,viscosity:0},slip:true,open:['-y'],
      solids:[{from:[0,down,0],to:[n,down+1,1],through:{axis:'y',openings:[{points:[[0,0],[slot,0],[slot,h],[0,h]]}]}}],fill:cells(n,ny,1,(i,j)=>j<down?0:1)});
    for(let q=0;q<12;q++){const {came,residual}=w.advance(.15,{given:{'+y':new Float64Array(n).fill(h*h*.15)}});assert.ok(Math.abs(came-h*.15)<1e-15&&Math.abs(residual)<1e-15);}
    const f=w.fraction();let s=0;for(let i=0;i<n;i++)s+=f[i+n*(down-1-n)];
    return s*h/slot;
  });
  // First order: the lip is as thick as a cell.
  assert.ok(wide[0]-narrow<.1&&wide[1]-narrow<.5*(wide[0]-narrow)&&Math.abs(2*wide[1]-wide[0]-narrow)<.02,`${wide} for ${narrow}`);
});

test('a bore is as high as its speed asks, rolls over what it runs into, and takes air along', () => {
  const h1=.1, h2=.25, c=Math.sqrt(g*h2*(h1+h2)/(2*h1)), u=c*(h2-h1)/h2, m=8, h=h1/m, nx=18*m, ny=5*m, N=12, T=12*h1/c, w=build({nx,ny,cell:h,slip:true,open:['+y'],tension:.072,fill:cells(nx,ny,1,(i,j)=>j<m?1:0)});
  const given=new Float64Array(ny).map((_,j)=>Math.max(0,Math.min(1,h2/h-j))*u*h*h*T/N);
  let rolls=0, caught=0, depth;
  for(let q=0;q<N;q++){
    w.advance(T/N,{given:{'-x':given}});
    const f=w.fraction(), v=w.speed().x;depth=Array.from({length:nx},(_,i)=>{let s=0;for(let j=0;j<ny;j++)s+=f[i+nx*j];return s*h;});
    if(q<N/2)continue;
    // Water that goes faster than the bore: it runs down its face.
    for(let s=0;s<f.length;s++)if(f[s]>.5&&s%nx<nx-1&&(v[s]+v[s+1])/2>c)rolls+=h*h/(N/2);
    caught+=w.pieces('gas').slice(1).reduce((a,p)=>a+p.volume/h,0)/(N/2);
  }
  const toe=depth.findLastIndex(d=>d>1.2*h1), behind=depth.slice(m,toe-6*m).reduce((a,b)=>a+b)/(toe-7*m);
  assert.ok(Math.abs(behind/h2-1)<.03&&rolls>.5*h1*h1&&caught>.2*h1*h1&&Math.abs(w.ledger().residual)<1e-15,`${behind/h2} ${rolls/h1/h1} ${caught/h1/h1}`);
});

test('what is the same all the way across is one slice of itself, and falls as well along any axis', () => {
  const n=20, m=14, h=.05, high=(i,j)=>Math.min(1,Math.max(0,7.4-i))*Math.min(1,Math.max(0,10.7-j)), more={slip:true,tolerance:1e-10};
  const one=build({...more,nx:n,ny:m,cell:h,fill:cells(n,m,1,high)}), many=build({...more,nx:n,ny:m,nz:5,cell:h,fill:cells(n,m,5,high)}), turned=build({...more,nx:m,ny:5,nz:n,cell:h,gravity:[-g,0,0],fill:cells(m,5,n,(j,k,i)=>high(i,j))});
  for(let q=0;q<4;q++)for(const w of [one,many,turned])w.advance(.05);
  const f=one.fraction(), a=many.fraction(), b=turned.fraction();let same=0, near=0;
  for(let k=0;k<5;k++)for(let j=0;j<m;j++)for(let i=0;i<n;i++){same=Math.max(same,Math.abs(f[i+n*j]-a[i+n*(j+m*k)]));near+=Math.abs(f[i+n*j]-b[j+m*(k+5*i)])/5;}
  assert.ok(same<1e-7,`${same}`);
  // Turned, the axes take their turns in another order: as far apart as a step is long.
  assert.ok(near<.35,`${near}`);
});

test('a film that runs down a wall is as fast as its thickness asks', () => {
  // Nusselt: u(y) = g sin θ (H y − y²/2)/ν on a floor that holds it.
  const nx=4, ny=20, h=1e-3, H=.012, nu=4e-4, slope=.02, w=build({nx,ny,cell:h,wrap:['x'],slip:['+y'],gravity:[g*Math.sin(slope),-g*Math.cos(slope),0],liquid:{density:1000,viscosity:1000*nu},gas:{density:1.2,viscosity:1.8e-5},fill:cells(nx,ny,1,(i,j)=>H/h-j)});
  w.advance(6*H*H/nu);
  const u=w.speed().x, top=g*Math.sin(slope)*H*H/2/nu;let worst=0;
  for(let j=0;j<12;j++){const y=(j+.5)*h;worst=Math.max(worst,Math.abs(u[nx*j]-g*Math.sin(slope)*(H*y-y*y/2)/nu)/top);}
  assert.ok(worst<.005,`${worst}`);
});

test('a trickle thinner than a cell falls from where it comes in, and does not hang', () => {
  const nx=6, ny=8, h=.025, w=build({nx,ny,cell:h,open:['+y'],liquid:{density:1200,viscosity:.12},tension:.05}), given=new Float64Array(ny);given[ny-1]=2e-7;
  let steps=0;for(let q=0;q<8;q++)steps+=w.advance(.05,{given:{'-x':given}}).steps;
  // In 0.4 s it has had time to fall 0.8 m, and has 0.2.
  const f=w.fraction();let low=0, high=0;f.forEach((share,c)=>{if(c<nx)low+=share;if(c>=nx*(ny-2))high+=share;});
  assert.ok(low>.6*w.ledger().volume/h**3&&high<.15*w.ledger().volume/h**3&&steps<250,`${low} ${high} ${w.ledger().volume/h**3} ${steps}`);
  // A strip of two fifths of a cell in still air goes as fast as a stone.
  const strip=build({nx:16,ny:24,cell:.005,slip:true,fill:cells(16,24,1,(i,j)=>i>=5&&i<10&&j===18?.4:0)});
  for(let q=1;q<=4;q++){strip.advance(.02);const all=strip.pieces(), fast=all.reduce((sum,p)=>sum+p.volume*p.speed[1],0)/all.reduce((sum,p)=>sum+p.volume,0);assert.ok(Math.abs(fast/(-g*.02*q)-1)<(q===1?.12:.07),`${q} ${fast/(-g*.02*q)}`);}
});

test('every litre is somewhere: through walls, through a hole, out of an open side; kept, refused', () => {
  const nx=12, ny=12, nz=8, h=.01, spec={nx,ny,nz,cell:h,open:['+y','-y'],tension:.07,fill:cells(nx,ny,nz,(i,j)=>j<5?0:9.4-j),solids:[{from:[0,4,0],to:[nx,5,nz],through:{axis:'y',openings:[{x:.06,y:.04,radius:.018}]}},{from:[8,5,0],to:[11,8,3]}]};
  const w=build(spec), start=w.ledger().volume, side=new Float64Array(ny*nz);side[8+ny*3]=2e-7;side[8+ny*4]=1e-7;
  let came=0, left=0;
  for(let q=0;q<6;q++){const r=w.advance(.02,{given:{'-x':side}});came+=r.came;left+=r.out['-y'].reduce((a,b)=>a+b,0);assert.ok(Math.abs(r.residual)<1e-17);}
  assert.ok(Math.abs(came-6*3e-7)<1e-18&&left>1e-6&&Math.abs(w.ledger().volume-start-came+left)<1e-17,`${came} ${left}`);
  // Brought back from text, it goes on to the bit.
  const saved=JSON.parse(JSON.stringify(w.checkpoint())), again=build(spec,{checkpoint:saved});
  for(const one of [w,again]){one.advance(.03,{given:{'-x':side}});one.advance(.03);}
  assert.ok(same(again.checkpoint(),w.checkpoint()));
  // What is given no more comes no more.
  assert.ok(Math.abs(w.ledger().residual)<1e-17&&Math.abs(w.ledger().entered-7*3e-7)<1e-18,`${w.ledger().residual} ${w.ledger().entered}`);
  assert.throws(()=>build({...spec,tension:.06},{checkpoint:saved}),/another free surface/);
  // A wall that asks for liquid where there is none, or more than a room without a way out can take: nothing moves.
  const before=w.checkpoint(), dry=new Float64Array(ny*nz);dry[11+ny*2]=-1e-8;
  assert.throws(()=>w.advance(.02,{given:{'+x':dry}}),/less liquid than a face is to let out/);
  assert.throws(()=>w.advance(.02,{given:{'+y':new Float64Array(nx*nz).fill(1e-9)}}),/no wall/);
  assert.throws(()=>w.advance(0),RangeError);
  assert.ok(same(w.checkpoint(),before));
  // Unless it may have it from where there is some: from the surface of the water under it. But not more than there is.
  const near=build(spec,{checkpoint:before}), took=near.advance(.02,{given:{'+x':dry},nearby:true}), left_=build(spec,{checkpoint:before}), as=left_.advance(.02), f=left_.fraction(), off=near.fraction().map((v,c)=>f[c]-v);
  assert.ok(took.came===-1e-8&&off.filter(v=>v>1e-3).length===1&&Math.abs(off.reduce((a,b)=>a+b,0)*h**3-1e-8-took.gone+as.gone)<1e-16&&Math.abs(took.residual)<1e-17,`${took.came} ${off.filter(v=>v>1e-3).length} ${took.residual} ${off.reduce((a,b)=>a+b,0)*h**3-1e-8-took.gone+as.gone} ${took.gone} ${as.gone}`);
  const damp=build({nx:4,ny:4,cell:h,open:['+y'],fill:cells(4,4,1,(i,j)=>j===0?.1:0)});
  assert.throws(()=>damp.advance(.02,{given:{'-y':new Float64Array(4).fill(-2e-7)},nearby:true}),/more than there is/);
  damp.advance(.02,{given:{'-y':[-4e-7,0,0,0]},nearby:true});assert.ok(Math.abs(damp.ledger().volume)<1e-20);
  // What the cells hold is what there is, none of it in a block; and all that its walls can be asked for at once is there.
  const all=list=>list.reduce((a,b)=>a+b,0), asked=one=>FREE_SIDES.filter(side=>one.nz>1||side[1]!=='z').reduce((sum,side)=>sum+all(one.wall(side).holds),0);
  assert.ok(Math.abs(all(w.fraction())*h**3-w.ledger().volume)<1e-17&&asked(w)<=w.ledger().volume+1e-17,`${asked(w)}`);
  const puddle=build({nx:5,ny:4,nz:4,cell:h,open:['+y'],fill:cells(5,4,4,(i,j)=>j===0?.3:0)});assert.ok(Math.abs(asked(puddle)-puddle.ledger().volume)<1e-18);
  const shut=build({...spec,open:[]});
  assert.throws(()=>shut.advance(.02,{given:{'-x':side}}),/no way out/);
  // As much out as in: a room that is shut can do that.
  const drink=new Float64Array(nx*nz);drink[0]=-3e-7;
  const pool=build({nx,ny,nz,cell:h,fill:cells(nx,ny,nz,(i,j)=>5.5-j)}), level=pool.ledger().volume;pool.advance(.05,{given:{'-x':side,'-y':drink}});
  assert.ok(Math.abs(pool.ledger().volume-level)<1e-18);
  for(const bad of [{nx:3},{nz:2},{open:['-w']},{open:['-x'],wrap:['x']},{solids:[{from:[0,0,0],to:[13,1,1]}]},{fill:[1]},{gravity:[0,-g]},{liquid:{density:0,viscosity:0}},{tolerance:1}])assert.throws(()=>build({...spec,...bad}),RangeError,JSON.stringify(bad));
  w.dispose();assert.throws(()=>w.advance(.1),/disposed/);
});

test('its skin is a body that holds what the cells hold', () => {
  // Out of the triangles alone: volume by the divergence theorem, and sides that each have another one against them.
  const measure=({positions:p,normals,indices:q})=>{
    let volume=0, area=0;const sides=new Map(), at=i=>[p[3*i],p[3*i+1],p[3*i+2]], key=i=>at(i).map(v=>v.toFixed(10)).join();
    for(let t=0;t<q.length;t+=3){
      const [a,b,c]=[at(q[t]),at(q[t+1]),at(q[t+2])], u=b.map((v,e)=>v-a[e]), v=c.map((x,e)=>x-a[e]), n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      volume+=a.reduce((s,x,e)=>s+x*n[e],0)/6;area+=Math.hypot(...n)/2;
      for(let e=0;e<3;e++){const one=key(q[t+e]), two=key(q[t+(e+1)%3]);if((sides.get(two+one)??0)>0)sides.set(two+one,sides.get(two+one)-1);else sides.set(one+two,(sides.get(one+two)??0)+1);}
    }
    assert.ok(normals.every(Number.isFinite));
    return {volume,area,open:[...sides.values()].reduce((a,b)=>a+b,0)};
  };
  const ball=build({nx:20,ny:20,nz:20,cell:.1,gravity:[0,0,0],fill:round(20,20,20,[10.2,9.7,10.1],7)}), of=measure(ball.surface({closed:true})), R=.7;
  assert.ok(of.open===0&&Math.abs(of.volume/(4/3*Math.PI*R**3)-1)<.015&&Math.abs(of.area/(4*Math.PI*R*R)-1)<.01,JSON.stringify(of));
  const pool=build({nx:10,ny:8,nz:6,cell:.1,solids:[{from:[3,0,2],to:[5,3,4]},{from:[7,0,0],to:[8,8,6]}],fill:cells(10,8,6,(i,j)=>4.3+.2*(i-4.5)-j)}), held=pool.ledger().volume, whole=measure(pool.surface({closed:true})), bare=measure(pool.surface());
  assert.ok(whole.open===0&&Math.abs(whole.volume/held-1)<.004,`${whole.volume} ${held}`);
  assert.ok(Math.abs(bare.area-9*6*.01*Math.sqrt(1+.04))<.01*bare.area&&bare.area<whole.area/4,`${bare.area}`);
  // Thrown about, it is still a body.
  const w=breaker(32);w.advance(.9);const torn=measure(w.surface({closed:true}));
  assert.ok(torn.open===0&&Math.abs(torn.volume/w.ledger().volume-1)<.02,JSON.stringify(torn));
});

test('closed compartments keep their individual volumes beside a vented room', () => {
  const nx=19, ny=8, nz=5;
  const solids=[4,9,14].map(i=>({from:[i,0,0],to:[i+1,ny,nz]}));
  const water=createFreeSurface({format:FREE_SURFACE_FORMAT,nx,ny,nz,cell:.015,slip:['+y','-y'],
    wrap:['z'], open:['+x'], solids, liquid:{density:1000,viscosity:.001},
    fill:Float64Array.from({length:nx*ny*nz},(_,i)=>Number(i%nx%5<3 && Math.floor(i/nx)%ny<6))});
  const totals=()=>{
    const rooms=[0,0,0,0];
    water.fraction().forEach((value,i)=>{rooms[Math.floor((i%nx)/5)]+=value;});
    return rooms;
  };
  const start=totals();
  for (let i=0;i<10;i++) water.advance(.01);
  const end=totals();
  for (let i=0;i<3;i++) assert.ok(Math.abs(end[i]-start[i])<1e-9);
  assert.ok(end[3]<start[3]);
  water.dispose();
});
